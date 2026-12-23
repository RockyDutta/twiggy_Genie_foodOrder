import { describe, expect, it } from 'vitest';
import type { CartItemRecord, CartRecord } from './cart.js';
import type { CatalogDish, CatalogRestaurant } from './catalog.js';
import {
  placeOrder,
  previewOrder,
  type ConfirmationRecord,
  type CreateOrderInput,
  type OrderStore,
  type OrderTx,
  type OrderUser,
} from './order.js';

const openNow = new Date(Date.UTC(2026, 11, 22, 7, 30)); // 13:00 IST
const nearClose = new Date(Date.UTC(2026, 11, 22, 17, 25)); // 22:55 IST (open, 5 min before close)
const justClosed = new Date(Date.UTC(2026, 11, 22, 17, 31)); // 23:01 IST (closed, within 10-min TTL)

const userA: OrderUser = {
  id: 'user-a',
  city: 'Pune',
  lat: 18.5204,
  lng: 73.8567,
  diet: 'veg',
  allergens: ['peanut'],
  defaultBudget: 500,
};

const userB: OrderUser = {
  id: 'user-b',
  city: 'Pune',
  lat: 18.5204,
  lng: 73.8567,
  diet: 'veg',
  allergens: [],
  defaultBudget: 500,
};

const restaurant: CatalogRestaurant = {
  id: 'r1',
  name: 'Spice Villa',
  city: 'Pune',
  cuisine: 'North Indian',
  rating: 4.5,
  lat: 18.5204,
  lng: 73.8567,
  openingHours: { open: '10:00', close: '23:00' },
};

// Note: delivery fee = 30, so dish prices are chosen to hit exact totals like 500, 501, 2000, 2001
const dishes: CatalogDish[] = [
  {
    id: 'd-470',
    restaurantId: 'r1',
    name: 'Thali',
    price: 470, // + 30 delivery = 500
    veg: true,
    containsEgg: false,
    jain: false,
    spice: 2,
    allergens: [],
    prepMin: 15,
    rating: 4.5,
  },
  {
    id: 'd-471',
    restaurantId: 'r1',
    name: 'Deluxe Thali',
    price: 471, // + 30 delivery = 501
    veg: true,
    containsEgg: false,
    jain: false,
    spice: 2,
    allergens: [],
    prepMin: 15,
    rating: 4.5,
  },
  {
    id: 'd-1970',
    restaurantId: 'r1',
    name: 'Family Feast',
    price: 1970, // + 30 delivery = 2000
    veg: true,
    containsEgg: false,
    jain: false,
    spice: 2,
    allergens: [],
    prepMin: 25,
    rating: 4.6,
  },
  {
    id: 'd-1971',
    restaurantId: 'r1',
    name: 'Grand Feast',
    price: 1971, // + 30 delivery = 2001
    veg: true,
    containsEgg: false,
    jain: false,
    spice: 2,
    allergens: [],
    prepMin: 25,
    rating: 4.6,
  },
];

function createInMemoryOrderStore(initialCartItems: CartItemRecord[]) {
  let carts = new Map<string, CartRecord>([
    [
      userA.id,
      { id: 'cart-a', userId: userA.id, restaurantId: 'r1', excludedAllergens: [] },
    ],
  ]);
  let cartItems = new Map<string, CartItemRecord[]>([
    ['cart-a', initialCartItems.map((i) => ({ ...i }))],
  ]);
  let confirmations = new Map<string, ConfirmationRecord>();
  const createdOrders: CreateOrderInput[] = [];
  let txLock = Promise.resolve();

  const store: OrderStore = {
    withTransaction<T>(fn: (tx: OrderTx) => Promise<T>): Promise<T> {
      const run = txLock.then(async () => {
        const cartsSnap = new Map(
          Array.from(carts.entries()).map(([k, v]) => [
            k,
            { ...v, excludedAllergens: [...v.excludedAllergens] },
          ]),
        );
        const itemsSnap = new Map(
          Array.from(cartItems.entries()).map(([k, v]) => [k, v.map((i) => ({ ...i }))]),
        );
        const confSnap = new Map(
          Array.from(confirmations.entries()).map(([k, v]) => [k, { ...v }]),
        );
        const ordersLenSnap = createdOrders.length;

        const tx: OrderTx = {
          async getOrCreateCart(userId) {
            let cart = carts.get(userId);
            if (!cart) {
              cart = { id: `cart-${userId}`, userId, restaurantId: null, excludedAllergens: [] };
              carts.set(userId, cart);
            }
            return cart;
          },
          async getCartItems(cartId) {
            return (cartItems.get(cartId) ?? []).map((i) => ({ ...i }));
          },
          async clearCart(cartId) {
            cartItems.set(cartId, []);
            const cart = Array.from(carts.values()).find((c) => c.id === cartId);
            if (cart) cart.restaurantId = null;
          },
          async getDishById(dishId) {
            return dishes.find((d) => d.id === dishId) ?? null;
          },
          async getRestaurantById(restaurantId) {
            return restaurantId === restaurant.id ? restaurant : null;
          },
          async createConfirmation(record) {
            confirmations.set(record.id, { ...record });
          },
          async getConfirmationById(id) {
            const c = confirmations.get(id);
            return c ? { ...c } : null;
          },
          async claimConfirmation(id, userId, now) {
            const c = confirmations.get(id);
            if (!c || c.userId !== userId || c.usedAt !== null || c.expiresAt <= now) {
              return false;
            }
            c.usedAt = now;
            return true;
          },
          async createOrder(input) {
            // Simulate async DB insert so concurrent calls actually overlap if unlocked
            await Promise.resolve();
            createdOrders.push(input);
          },
        };

        try {
          return await fn(tx);
        } catch (err) {
          carts = cartsSnap;
          cartItems = itemsSnap;
          confirmations = confSnap;
          createdOrders.length = ordersLenSnap;
          throw err;
        }
      });

      txLock = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    },
  };

  return {
    store,
    createdOrders,
    mutateCartItem(dishId: string, quantity: number) {
      cartItems.set('cart-a', [{ dishId, quantity }]);
    },
  };
}

describe('previewOrder and placeOrder', () => {
  it('rejects missing, random, and other user confirmation_id', async () => {
    const { store } = createInMemoryOrderStore([{ dishId: 'd-470', quantity: 1 }]);
    const preview = await previewOrder(store, userA, {}, openNow);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;

    const noId = await placeOrder(store, userA, {}, openNow);
    expect(noId.ok).toBe(false);
    if (!noId.ok) expect(noId.code).toBe('CONFIRMATION_REQUIRED');

    const randomId = await placeOrder(
      store,
      userA,
      { confirmation_id: '00000000-0000-0000-0000-000000000000' },
      openNow,
    );
    expect(randomId.ok).toBe(false);
    if (!randomId.ok) expect(randomId.code).toBe('CONFIRMATION_NOT_FOUND');

    const otherUser = await placeOrder(
      store,
      userB,
      { confirmation_id: preview.confirmation_id },
      openNow,
    );
    expect(otherUser.ok).toBe(false);
    if (!otherUser.ok) expect(otherUser.code).toBe('CONFIRMATION_NOT_FOUND');
  });

  it('rejects expired and already-used confirmation_id', async () => {
    const { store } = createInMemoryOrderStore([{ dishId: 'd-470', quantity: 1 }]);
    const preview = await previewOrder(store, userA, {}, openNow, 60_000);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;

    // Expired
    const expired = await placeOrder(
      store,
      userA,
      { confirmation_id: preview.confirmation_id },
      new Date(openNow.getTime() + 60_001),
    );
    expect(expired.ok).toBe(false);
    if (!expired.ok) expect(expired.code).toBe('CONFIRMATION_EXPIRED');

    // Valid use, then reuse
    const ok = await placeOrder(
      store,
      userA,
      { confirmation_id: preview.confirmation_id },
      openNow,
    );
    expect(ok.ok).toBe(true);

    const reused = await placeOrder(
      store,
      userA,
      { confirmation_id: preview.confirmation_id },
      openNow,
    );
    expect(reused.ok).toBe(false);
    if (!reused.ok) expect(reused.code).toBe('CONFIRMATION_USED');
  });

  it('invalidates confirmation when cart changes after preview', async () => {
    const { store, mutateCartItem } = createInMemoryOrderStore([{ dishId: 'd-470', quantity: 1 }]);
    const preview = await previewOrder(store, userA, {}, openNow);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;

    mutateCartItem('d-470', 2);

    const res = await placeOrder(
      store,
      userA,
      { confirmation_id: preview.confirmation_id },
      openNow,
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('CART_CHANGED');
  });

  it('rejects placement if restaurant closes after preview', async () => {
    const { store } = createInMemoryOrderStore([{ dishId: 'd-470', quantity: 1 }]);
    const preview = await previewOrder(store, userA, {}, nearClose);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;

    const res = await placeOrder(
      store,
      userA,
      { confirmation_id: preview.confirmation_id },
      justClosed,
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('RESTAURANT_CLOSED');
  });

  it('enforces budget exactly at limit, 1 over, and max_total override', async () => {
    // Total = 470 + 30 = 500 (exactly at defaultBudget 500) -> allowed
    const atBudget = createInMemoryOrderStore([{ dishId: 'd-470', quantity: 1 }]);
    const okPreview = await previewOrder(atBudget.store, userA, {}, openNow);
    expect(okPreview.ok).toBe(true);

    // Total = 471 + 30 = 501 (1 over defaultBudget 500) -> BUDGET_EXCEEDED
    const overBudget = createInMemoryOrderStore([{ dishId: 'd-471', quantity: 1 }]);
    const failPreview = await previewOrder(overBudget.store, userA, {}, openNow);
    expect(failPreview.ok).toBe(false);
    if (!failPreview.ok) expect(failPreview.code).toBe('BUDGET_EXCEEDED');

    // max_total override (600) allows 501
    const higherOverride = await previewOrder(overBudget.store, userA, { max_total: 600 }, openNow);
    expect(higherOverride.ok).toBe(true);

    // max_total override (400) rejects 500 even though defaultBudget is 500
    const lowerOverride = await previewOrder(atBudget.store, userA, { max_total: 400 }, openNow);
    expect(lowerOverride.ok).toBe(false);
    if (!lowerOverride.ok) expect(lowerOverride.code).toBe('BUDGET_EXCEEDED');
  });

  it('allows total 2000 directly and requires high-value two-step ack for total 2001', async () => {
    // Total = 1970 + 30 = 2000 -> direct placement
    const exact2000 = createInMemoryOrderStore([{ dishId: 'd-1970', quantity: 1 }]);
    const p2000 = await previewOrder(exact2000.store, userA, { max_total: 5000 }, openNow);
    expect(p2000.ok).toBe(true);
    if (!p2000.ok) return;
    expect(p2000.extra_confirmation_required).toBe(false);

    const place2000 = await placeOrder(
      exact2000.store,
      userA,
      { confirmation_id: p2000.confirmation_id },
      openNow,
    );
    expect(place2000.ok).toBe(true);
    expect(exact2000.createdOrders).toHaveLength(1);

    // Total = 1971 + 30 = 2001 -> HIGH_VALUE_RECONFIRM flow
    const over2000 = createInMemoryOrderStore([{ dishId: 'd-1971', quantity: 1 }]);
    const p2001 = await previewOrder(over2000.store, userA, { max_total: 5000 }, openNow);
    expect(p2001.ok).toBe(true);
    if (!p2001.ok) return;
    expect(p2001.extra_confirmation_required).toBe(true);

    const firstPlace = await placeOrder(
      over2000.store,
      userA,
      { confirmation_id: p2001.confirmation_id },
      openNow,
    );
    expect(firstPlace.ok).toBe(false);
    if (firstPlace.ok) return;
    expect(firstPlace.code).toBe('HIGH_VALUE_RECONFIRM');
    expect(firstPlace.new_confirmation_id).toBeTruthy();
    expect(over2000.createdOrders).toHaveLength(0);

    // Old confirmation_id cannot be reused
    const retryOld = await placeOrder(
      over2000.store,
      userA,
      { confirmation_id: p2001.confirmation_id },
      openNow,
    );
    expect(retryOld.ok).toBe(false);
    if (!retryOld.ok) expect(retryOld.code).toBe('CONFIRMATION_USED');

    // Second place with new_confirmation_id succeeds
    const secondPlace = await placeOrder(
      over2000.store,
      userA,
      { confirmation_id: firstPlace.new_confirmation_id },
      openNow,
    );
    expect(secondPlace.ok).toBe(true);
    expect(over2000.createdOrders).toHaveLength(1);
  });

  it('creates only one order when two placeOrder calls race concurrently', async () => {
    const { store, createdOrders } = createInMemoryOrderStore([{ dishId: 'd-470', quantity: 1 }]);
    const preview = await previewOrder(store, userA, {}, openNow);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;

    const [res1, res2] = await Promise.all([
      placeOrder(store, userA, { confirmation_id: preview.confirmation_id }, openNow),
      placeOrder(store, userA, { confirmation_id: preview.confirmation_id }, openNow),
    ]);

    const successes = [res1, res2].filter((r) => r.ok);
    const failures = [res1, res2].filter((r) => !r.ok);

    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect(failures[0] && !failures[0].ok).toBeTruthy();
    if (failures[0] && !failures[0].ok) {
      expect(failures[0].code).toBe('CONFIRMATION_USED');
    }
    expect(createdOrders).toHaveLength(1);
  });

  it('rejects previewOrder with ETA_EXCEEDED when etaMinutes > max_eta_min (T13 regression)', async () => {
    // d-470 has prepMin=15 at same coordinates -> etaMinutes=15
    const { store } = createInMemoryOrderStore([{ dishId: 'd-470', quantity: 1 }]);

    const okAtLimit = await previewOrder(store, userA, { max_eta_min: 15 }, openNow);
    expect(okAtLimit.ok).toBe(true);

    const tooSlow = await previewOrder(store, userA, { max_eta_min: 14 }, openNow);
    expect(tooSlow.ok).toBe(false);
    if (!tooSlow.ok) {
      expect(tooSlow.code).toBe('ETA_EXCEEDED');
    }
  });
});
