import { createHash, randomUUID } from 'node:crypto';
import {
  calculateDeliveryFee,
  type CartItemRecord,
  type CartRecord,
  type CartViewItem,
} from './cart.js';
import type { CatalogDish, CatalogRestaurant, CatalogUser } from './catalog.js';
import { calculateEtaMinutes } from './eta.js';
import { isOpen } from './hours.js';
import { assertDishAllowed } from './safety.js';

export const CONFIRMATION_TTL_MS = 10 * 60 * 1000;
export const HIGH_VALUE_THRESHOLD = 2000;
export const INITIAL_ORDER_TRANSITION_DELAY_MS = 30 * 1000;

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export type OrderErrorCode =
  | 'EMPTY_CART'
  | 'RESTAURANT_CLOSED'
  | 'RESTAURANT_NOT_FOUND'
  | 'DISH_NOT_FOUND'
  | 'CITY_MISMATCH'
  | 'DIET_CONFLICT'
  | 'ALLERGEN_CONFLICT'
  | 'BUDGET_EXCEEDED'
  | 'ETA_EXCEEDED'
  | 'CONFIRMATION_REQUIRED'
  | 'CONFIRMATION_NOT_FOUND'
  | 'CONFIRMATION_EXPIRED'
  | 'CONFIRMATION_USED'
  | 'CART_CHANGED'
  | 'HIGH_VALUE_RECONFIRM';

export interface OrderUser extends CatalogUser {
  id: string;
  defaultBudget?: number | null;
}

export interface ConfirmationRecord {
  id: string;
  userId: string;
  cartHash: string;
  total: number;
  expiresAt: Date;
  usedAt: Date | null;
  secondStepRequired: boolean;
  parentConfirmationId: string | null;
}

export interface CreateOrderInput {
  id: string;
  userId: string;
  restaurantId: string;
  status: OrderStatus;
  subtotal: number;
  deliveryFee: number;
  total: number;
  etaMinutes: number;
  nextTransitionAt: Date | null;
  items: Array<{
    dishId: string;
    dishNameSnapshot: string;
    unitPriceSnapshot: number;
    quantity: number;
  }>;
  eventNote: string;
}

export interface OrderTx {
  getOrCreateCart(userId: string): Promise<CartRecord>;
  getCartItems(cartId: string): Promise<CartItemRecord[]>;
  clearCart(cartId: string): Promise<void>;
  getDishById(dishId: string): Promise<CatalogDish | null>;
  getRestaurantById(restaurantId: string): Promise<CatalogRestaurant | null>;
  createConfirmation(record: ConfirmationRecord): Promise<void>;
  getConfirmationById(id: string): Promise<ConfirmationRecord | null>;
  /**
   * Atomically marks a confirmation as used if owned by userId, unused, and unexpired.
   * Returns true if claimed, false if already used/expired/missing.
   */
  claimConfirmation(id: string, userId: string, now: Date): Promise<boolean>;
  createOrder(input: CreateOrderInput): Promise<void>;
}

export interface OrderStore {
  withTransaction<T>(fn: (tx: OrderTx) => Promise<T>): Promise<T>;
}

export interface PreviewOrderInput {
  max_total?: number;
  max_eta_min?: number;
}

export interface PreviewOrderSuccess {
  ok: true;
  confirmation_id: string;
  expires_at: string;
  extra_confirmation_required: boolean;
  summary: {
    restaurant: { id: string; name: string };
    items: CartViewItem[];
    subtotal: number;
    deliveryFee: number;
    total: number;
    etaMinutes: number;
    allergensChecked: string[];
  };
}

export interface PlaceOrderInput {
  confirmation_id?: string;
}

export interface PlaceOrderSuccess {
  ok: true;
  order_id: string;
  status: OrderStatus;
  total: number;
  etaMinutes: number;
}

export interface OrderError {
  ok: false;
  code: OrderErrorCode;
  message: string;
  nextStep: string;
  new_confirmation_id?: string;
}

export type PreviewOrderResult = PreviewOrderSuccess | OrderError;
export type PlaceOrderResult = PlaceOrderSuccess | OrderError;

class OrderAbortError extends Error {
  readonly errorResult: OrderError;
  constructor(errorResult: OrderError) {
    super(errorResult.message);
    this.errorResult = errorResult;
  }
}

function abort(
  code: OrderErrorCode,
  message: string,
  nextStep: string,
  extra?: { new_confirmation_id?: string },
): never {
  throw new OrderAbortError({
    ok: false,
    code,
    message,
    nextStep,
    ...(extra?.new_confirmation_id ? { new_confirmation_id: extra.new_confirmation_id } : {}),
  });
}

/**
 * Computes a deterministic SHA-256 hash of the cart's restaurant, items, prices, and excluded allergens.
 */
export function computeCartHash(
  restaurantId: string,
  items: readonly CartViewItem[],
  excludedAllergens: readonly string[],
): string {
  const canonicalItems = [...items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((i) => `${i.dishId}:${i.quantity}:${i.unitPrice}`);
  const canonicalAllergens = [...excludedAllergens].sort();
  const payload = JSON.stringify({
    restaurantId,
    items: canonicalItems,
    excludedAllergens: canonicalAllergens,
  });
  return createHash('sha256').update(payload).digest('hex');
}

async function validateCartForCheckout(
  tx: OrderTx,
  user: OrderUser,
  now: Date,
): Promise<{
  cart: CartRecord;
  restaurant: CatalogRestaurant;
  items: CartViewItem[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  etaMinutes: number;
  cartHash: string;
  allergensChecked: string[];
}> {
  const cart = await tx.getOrCreateCart(user.id);
  const rawItems = await tx.getCartItems(cart.id);
  if (rawItems.length === 0 || !cart.restaurantId) {
    abort(
      'EMPTY_CART',
      'Your cart is empty.',
      'Add at least one dish to your cart before previewing or placing an order.',
    );
  }

  const restaurant = await tx.getRestaurantById(cart.restaurantId);
  if (!restaurant) {
    abort(
      'RESTAURANT_NOT_FOUND',
      `Restaurant "${cart.restaurantId}" was not found.`,
      'Clear your cart and choose another restaurant.',
    );
  }

  if (restaurant.city.trim().toLowerCase() !== user.city.trim().toLowerCase()) {
    abort(
      'CITY_MISMATCH',
      `Restaurant "${restaurant.name}" is outside your city (${user.city}).`,
      'Choose a restaurant in your city.',
    );
  }

  if (!isOpen(restaurant.openingHours, now)) {
    abort(
      'RESTAURANT_CLOSED',
      `Restaurant "${restaurant.name}" is currently closed.`,
      'Choose an open restaurant or wait until it opens.',
    );
  }

  const items: CartViewItem[] = [];
  for (const rawItem of rawItems) {
    const dish = await tx.getDishById(rawItem.dishId);
    if (!dish) {
      abort(
        'DISH_NOT_FOUND',
        `Dish "${rawItem.dishId}" is no longer available.`,
        'Remove unavailable items from your cart.',
      );
    }

    const safety = assertDishAllowed(user, dish, cart.excludedAllergens);
    if (!safety.ok) {
      abort(safety.code, safety.message, safety.nextStep);
    }

    items.push({
      dishId: dish.id,
      name: dish.name,
      unitPrice: dish.price,
      quantity: rawItem.quantity,
      lineTotal: dish.price * rawItem.quantity,
      prepMin: dish.prepMin,
      allergens: dish.allergens ? [...dish.allergens] : [],
    });
  }

  const subtotal = items.reduce((sum, i) => sum + i.lineTotal, 0);
  const deliveryFee = calculateDeliveryFee(subtotal);
  const total = subtotal + deliveryFee;
  const etaMinutes = calculateEtaMinutes({
    prepTimes: items.map((i) => i.prepMin),
    from: { lat: restaurant.lat, lng: restaurant.lng },
    to: { lat: user.lat, lng: user.lng },
  });

  const cartHash = computeCartHash(restaurant.id, items, cart.excludedAllergens);
  const allergensChecked = Array.from(
    new Set([...(user.allergens ?? []), ...cart.excludedAllergens]),
  );

  return {
    cart,
    restaurant,
    items,
    subtotal,
    deliveryFee,
    total,
    etaMinutes,
    cartHash,
    allergensChecked,
  };
}

/**
 * Re-validates the cart, safety guardrails, open status, and budget,
 * and issues a single-use expiring confirmation_id.
 */
export async function previewOrder(
  store: OrderStore,
  user: OrderUser,
  input: PreviewOrderInput = {},
  now: Date = new Date(),
  ttlMs: number = CONFIRMATION_TTL_MS,
): Promise<PreviewOrderResult> {
  try {
    return await store.withTransaction(async (tx) => {
      const checked = await validateCartForCheckout(tx, user, now);

      const effectiveBudget =
        input.max_total !== undefined ? input.max_total : user.defaultBudget;

      if (effectiveBudget != null && checked.total > effectiveBudget) {
        abort(
          'BUDGET_EXCEEDED',
          `Order total ₹${checked.total} exceeds budget of ₹${effectiveBudget}.`,
          'Remove items or confirm a higher budget.',
        );
      }

      if (input.max_eta_min !== undefined && checked.etaMinutes > input.max_eta_min) {
        abort(
          'ETA_EXCEEDED',
          `Estimated delivery time (${checked.etaMinutes} min) exceeds requested maximum of ${input.max_eta_min} min.`,
          'Choose a faster dish or a closer restaurant, or confirm a longer delivery time.',
        );
      }

      const confirmationId = randomUUID();
      const expiresAt = new Date(now.getTime() + ttlMs);
      const extraConfirmationRequired = checked.total > HIGH_VALUE_THRESHOLD;

      await tx.createConfirmation({
        id: confirmationId,
        userId: user.id,
        cartHash: checked.cartHash,
        total: checked.total,
        expiresAt,
        usedAt: null,
        secondStepRequired: extraConfirmationRequired,
        parentConfirmationId: null,
      });

      return {
        ok: true,
        confirmation_id: confirmationId,
        expires_at: expiresAt.toISOString(),
        extra_confirmation_required: extraConfirmationRequired,
        summary: {
          restaurant: {
            id: checked.restaurant.id,
            name: checked.restaurant.name,
          },
          items: checked.items,
          subtotal: checked.subtotal,
          deliveryFee: checked.deliveryFee,
          total: checked.total,
          etaMinutes: checked.etaMinutes,
          allergensChecked: checked.allergensChecked,
        },
      };
    });
  } catch (err) {
    if (err instanceof OrderAbortError) {
      return err.errorResult;
    }
    throw err;
  }
}

/**
 * Atomically verifies a confirmation_id, re-checks cart/open/safety, enforces two-step
 * confirmation above ₹2,000, and places the order in a single transaction.
 */
export async function placeOrder(
  store: OrderStore,
  user: OrderUser,
  input: PlaceOrderInput,
  now: Date = new Date(),
  ttlMs: number = CONFIRMATION_TTL_MS,
  stepSeconds: number = INITIAL_ORDER_TRANSITION_DELAY_MS / 1000,
): Promise<PlaceOrderResult> {
  const confirmationId = input.confirmation_id?.trim();
  if (!confirmationId) {
    return {
      ok: false,
      code: 'CONFIRMATION_REQUIRED',
      message: 'A valid confirmation_id from preview_order is required to place an order.',
      nextStep: 'Call preview_order first to obtain a confirmation_id.',
    };
  }

  try {
    return await store.withTransaction(async (tx) => {
      const confirmation = await tx.getConfirmationById(confirmationId);
      if (!confirmation || confirmation.userId !== user.id) {
        abort(
          'CONFIRMATION_NOT_FOUND',
          'Confirmation ID was not found for this user.',
          'Call preview_order to generate a new confirmation_id.',
        );
      }

      if (confirmation.usedAt !== null) {
        abort(
          'CONFIRMATION_USED',
          'This confirmation_id has already been used.',
          'Call preview_order to generate a new confirmation_id.',
        );
      }

      if (confirmation.expiresAt.getTime() <= now.getTime()) {
        abort(
          'CONFIRMATION_EXPIRED',
          'This confirmation_id has expired.',
          'Call preview_order to generate a fresh confirmation_id.',
        );
      }

      const checked = await validateCartForCheckout(tx, user, now);

      if (checked.cartHash !== confirmation.cartHash) {
        abort(
          'CART_CHANGED',
          'Your cart changed after preview_order was called.',
          'Call preview_order again to get an updated confirmation_id.',
        );
      }

      // Atomically claim the confirmation to prevent concurrent double-placement
      const claimed = await tx.claimConfirmation(confirmation.id, user.id, now);
      if (!claimed) {
        abort(
          'CONFIRMATION_USED',
          'This confirmation_id has already been used or expired.',
          'Call preview_order to generate a new confirmation_id.',
        );
      }

      if (confirmation.secondStepRequired) {
        const secondConfirmationId = randomUUID();
        await tx.createConfirmation({
          id: secondConfirmationId,
          userId: user.id,
          cartHash: checked.cartHash,
          total: checked.total,
          expiresAt: new Date(now.getTime() + ttlMs),
          usedAt: null,
          secondStepRequired: false,
          parentConfirmationId: confirmation.id,
        });

        // Commit the consumed first confirmation + newly issued second confirmation,
        // and return HIGH_VALUE_RECONFIRM without throwing/rolling back.
        return {
          ok: false as const,
          code: 'HIGH_VALUE_RECONFIRM' as const,
          message: `Order total ₹${checked.total} exceeds ₹${HIGH_VALUE_THRESHOLD}. Explicit re-confirmation is required.`,
          nextStep: `Ask the user to confirm again, then call place_order with new_confirmation_id "${secondConfirmationId}".`,
          new_confirmation_id: secondConfirmationId,
        };
      }

      const orderId = randomUUID();
      await tx.createOrder({
        id: orderId,
        userId: user.id,
        restaurantId: checked.restaurant.id,
        status: 'PLACED',
        subtotal: checked.subtotal,
        deliveryFee: checked.deliveryFee,
        total: checked.total,
        etaMinutes: checked.etaMinutes,
        nextTransitionAt: new Date(now.getTime() + stepSeconds * 1000),
        items: checked.items.map((i) => ({
          dishId: i.dishId,
          dishNameSnapshot: i.name,
          unitPriceSnapshot: i.unitPrice,
          quantity: i.quantity,
        })),
        eventNote: 'Order placed',
      });

      await tx.clearCart(checked.cart.id);

      return {
        ok: true,
        order_id: orderId,
        status: 'PLACED',
        total: checked.total,
        etaMinutes: checked.etaMinutes,
      };
    });
  } catch (err) {
    if (err instanceof OrderAbortError) {
      return err.errorResult;
    }
    throw err;
  }
}
