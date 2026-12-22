import type { CatalogDish, CatalogRestaurant, CatalogUser } from './catalog.js';
import { calculateEtaMinutes } from './eta.js';
import { isOpen } from './hours.js';
import { assertDishAllowed, normaliseAllergen } from './safety.js';

export const MAX_CART_ITEM_QUANTITY = 20;
export const MAX_CART_TOTAL_ITEMS = 50;
export const DEFAULT_DELIVERY_FEE = 30;

export type CartErrorCode =
  | 'ALLERGEN_CONFLICT'
  | 'DIET_CONFLICT'
  | 'RESTAURANT_CLOSED'
  | 'DIFFERENT_RESTAURANT'
  | 'DISH_NOT_FOUND'
  | 'RESTAURANT_NOT_FOUND'
  | 'DISH_NOT_IN_CART'
  | 'INVALID_QUANTITY'
  | 'CITY_MISMATCH';

export interface CartRecord {
  id: string;
  userId: string;
  restaurantId: string | null;
  excludedAllergens: string[];
}

export interface CartItemRecord {
  dishId: string;
  quantity: number;
}

export interface CartTx {
  getOrCreateCart(userId: string): Promise<CartRecord>;
  getCartItems(cartId: string): Promise<CartItemRecord[]>;
  upsertCartItem(cartId: string, dishId: string, quantity: number): Promise<void>;
  deleteCartItem(cartId: string, dishId: string): Promise<void>;
  updateCart(
    cartId: string,
    patch: { restaurantId?: string | null; excludedAllergens?: string[] },
  ): Promise<void>;
  getDishById(dishId: string): Promise<CatalogDish | null>;
  getRestaurantById(restaurantId: string): Promise<CatalogRestaurant | null>;
}

export interface CartStore {
  withTransaction<T>(fn: (tx: CartTx) => Promise<T>): Promise<T>;
}

export interface AddToCartInput {
  dish_id: string;
  quantity: number;
  mode?: 'add' | 'set';
  replace_dish_id?: string;
  exclude_allergens?: readonly string[];
}

export interface CartViewItem {
  dishId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  prepMin: number;
  allergens: string[];
}

export interface CartView {
  cartId: string;
  restaurant: {
    id: string;
    name: string;
    open: boolean;
  } | null;
  items: CartViewItem[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  etaMinutes: number;
  excludedAllergens: string[];
}

export interface CartError {
  ok: false;
  code: CartErrorCode;
  message: string;
  nextStep: string;
}

export type CartResult = { ok: true; cart: CartView } | CartError;

class CartAbortError extends Error {
  readonly errorResult: CartError;
  constructor(errorResult: CartError) {
    super(errorResult.message);
    this.errorResult = errorResult;
  }
}

function abort(code: CartErrorCode, message: string, nextStep: string): never {
  throw new CartAbortError({ ok: false, code, message, nextStep });
}

function mergeExcludedAllergens(
  existing: readonly string[],
  incoming?: readonly string[],
): string[] {
  const set = new Set<string>();
  for (const a of existing) {
    const norm = normaliseAllergen(a);
    if (norm) set.add(norm);
  }
  if (incoming) {
    for (const a of incoming) {
      const norm = normaliseAllergen(a);
      if (norm) set.add(norm);
    }
  }
  return Array.from(set);
}

/**
 * Deterministic delivery fee: 0 for an empty cart, flat integer fee otherwise.
 */
export function calculateDeliveryFee(subtotal: number): number {
  return subtotal > 0 ? DEFAULT_DELIVERY_FEE : 0;
}

async function buildCartView(
  tx: CartTx,
  user: CatalogUser & { id: string },
  cart: CartRecord,
  now: Date,
): Promise<CartView> {
  const rawItems = await tx.getCartItems(cart.id);
  if (rawItems.length === 0 || !cart.restaurantId) {
    return {
      cartId: cart.id,
      restaurant: null,
      items: [],
      subtotal: 0,
      deliveryFee: 0,
      total: 0,
      etaMinutes: 0,
      excludedAllergens: [...cart.excludedAllergens],
    };
  }

  const restaurant = await tx.getRestaurantById(cart.restaurantId);
  const items: CartViewItem[] = [];

  for (const item of rawItems) {
    const dish = await tx.getDishById(item.dishId);
    if (!dish) continue;
    items.push({
      dishId: dish.id,
      name: dish.name,
      unitPrice: dish.price,
      quantity: item.quantity,
      lineTotal: dish.price * item.quantity,
      prepMin: dish.prepMin,
      allergens: dish.allergens ? [...dish.allergens] : [],
    });
  }

  const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
  const deliveryFee = calculateDeliveryFee(subtotal);
  const total = subtotal + deliveryFee;

  const etaMinutes =
    restaurant && items.length > 0
      ? calculateEtaMinutes({
          prepTimes: items.map((i) => i.prepMin),
          from: { lat: restaurant.lat, lng: restaurant.lng },
          to: { lat: user.lat, lng: user.lng },
        })
      : 0;

  return {
    cartId: cart.id,
    restaurant: restaurant
      ? {
          id: restaurant.id,
          name: restaurant.name,
          open: isOpen(restaurant.openingHours, now),
        }
      : null,
    items,
    subtotal,
    deliveryFee,
    total,
    etaMinutes,
    excludedAllergens: [...cart.excludedAllergens],
  };
}

/**
 * Returns the authenticated user's cart with computed totals and ETA.
 */
export async function viewCart(
  store: CartStore,
  user: CatalogUser & { id: string },
  now: Date = new Date(),
): Promise<CartView> {
  return store.withTransaction(async (tx) => {
    const cart = await tx.getOrCreateCart(user.id);
    return buildCartView(tx, user, cart, now);
  });
}

/**
 * Atomically adds, sets, removes (quantity = 0), or replaces (replace_dish_id) a dish in the cart.
 * Persists request-level exclude_allergens on the cart and rolls back on any validation failure.
 */
export async function addToCart(
  store: CartStore,
  user: CatalogUser & { id: string },
  input: AddToCartInput,
  now: Date = new Date(),
): Promise<CartResult> {
  if (!Number.isInteger(input.quantity) || input.quantity < 0 || input.quantity > MAX_CART_ITEM_QUANTITY) {
    return {
      ok: false,
      code: 'INVALID_QUANTITY',
      message: `Quantity must be an integer between 0 and ${MAX_CART_ITEM_QUANTITY}.`,
      nextStep: `Provide a quantity between 0 and ${MAX_CART_ITEM_QUANTITY}.`,
    };
  }

  try {
    const cartView = await store.withTransaction(async (tx) => {
      const cart = await tx.getOrCreateCart(user.id);
      const currentItems = await tx.getCartItems(cart.id);
      const mode = input.mode ?? 'add';

      if (input.replace_dish_id) {
        const hasTarget = currentItems.some((i) => i.dishId === input.replace_dish_id);
        if (!hasTarget) {
          abort(
            'DISH_NOT_IN_CART',
            `Dish "${input.replace_dish_id}" is not in your cart to replace.`,
            'Call view_cart to inspect current cart items.',
          );
        }
      }

      // Removal path (quantity === 0)
      if (input.quantity === 0) {
        await tx.deleteCartItem(cart.id, input.dish_id);
        const remaining = currentItems.filter((i) => i.dishId !== input.dish_id);
        const nextRestaurantId = remaining.length === 0 ? null : cart.restaurantId;
        const mergedAllergens = mergeExcludedAllergens(
          cart.excludedAllergens,
          input.exclude_allergens,
        );
        await tx.updateCart(cart.id, {
          restaurantId: nextRestaurantId,
          excludedAllergens: mergedAllergens,
        });
        const updatedCart: CartRecord = {
          ...cart,
          restaurantId: nextRestaurantId,
          excludedAllergens: mergedAllergens,
        };
        return buildCartView(tx, user, updatedCart, now);
      }

      const dish = await tx.getDishById(input.dish_id);
      if (!dish) {
        abort(
          'DISH_NOT_FOUND',
          `Dish "${input.dish_id}" was not found.`,
          'Search for a valid dish before adding to cart.',
        );
      }

      const restaurant = await tx.getRestaurantById(dish.restaurantId);
      if (!restaurant) {
        abort(
          'RESTAURANT_NOT_FOUND',
          `Restaurant "${dish.restaurantId}" was not found.`,
          'Search for a valid restaurant.',
        );
      }

      if (restaurant.city.trim().toLowerCase() !== user.city.trim().toLowerCase()) {
        abort(
          'CITY_MISMATCH',
          `Restaurant "${restaurant.name}" is in ${restaurant.city}, outside your city (${user.city}).`,
          'Choose a restaurant in your city.',
        );
      }

      if (!isOpen(restaurant.openingHours, now)) {
        abort(
          'RESTAURANT_CLOSED',
          `Restaurant "${restaurant.name}" is currently closed.`,
          'Choose an open restaurant.',
        );
      }

      if (cart.restaurantId !== null && cart.restaurantId !== restaurant.id && currentItems.length > 0) {
        abort(
          'DIFFERENT_RESTAURANT',
          'Your cart already contains items from another restaurant.',
          'Clear your current cart before ordering from a different restaurant.',
        );
      }

      const mergedAllergens = mergeExcludedAllergens(
        cart.excludedAllergens,
        input.exclude_allergens,
      );

      const safety = assertDishAllowed(user, dish, mergedAllergens);
      if (!safety.ok) {
        abort(safety.code, safety.message, safety.nextStep);
      }

      const existingItem = currentItems.find((i) => i.dishId === input.dish_id);
      const nextQuantity =
        mode === 'set' || input.replace_dish_id === input.dish_id
          ? input.quantity
          : (existingItem?.quantity ?? 0) + input.quantity;

      if (nextQuantity > MAX_CART_ITEM_QUANTITY) {
        abort(
          'INVALID_QUANTITY',
          `Total quantity for "${dish.name}" cannot exceed ${MAX_CART_ITEM_QUANTITY}.`,
          `Reduce quantity to ${MAX_CART_ITEM_QUANTITY} or less.`,
        );
      }

      const otherItemsTotal = currentItems
        .filter((i) => i.dishId !== input.dish_id && i.dishId !== input.replace_dish_id)
        .reduce((sum, i) => sum + i.quantity, 0);

      if (otherItemsTotal + nextQuantity > MAX_CART_TOTAL_ITEMS) {
        abort(
          'INVALID_QUANTITY',
          `Total items in cart cannot exceed ${MAX_CART_TOTAL_ITEMS}.`,
          'Reduce item quantities before adding more.',
        );
      }

      if (input.replace_dish_id && input.replace_dish_id !== input.dish_id) {
        await tx.deleteCartItem(cart.id, input.replace_dish_id);
      }

      await tx.upsertCartItem(cart.id, input.dish_id, nextQuantity);
      await tx.updateCart(cart.id, {
        restaurantId: restaurant.id,
        excludedAllergens: mergedAllergens,
      });

      const updatedCart: CartRecord = {
        ...cart,
        restaurantId: restaurant.id,
        excludedAllergens: mergedAllergens,
      };
      return buildCartView(tx, user, updatedCart, now);
    });

    return { ok: true, cart: cartView };
  } catch (err) {
    if (err instanceof CartAbortError) {
      return err.errorResult;
    }
    throw err;
  }
}
