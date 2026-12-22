import { describe, expect, it } from 'vitest';
import {
  addToCart,
  MAX_CART_ITEM_QUANTITY,
  viewCart,
  type CartItemRecord,
  type CartRecord,
  type CartStore,
  type CartTx,
} from './cart.js';
import type { CatalogDish, CatalogRestaurant, CatalogUser } from './catalog.js';

const openNow = new Date(Date.UTC(2026, 11, 22, 7, 30)); // 13:00 IST

const puneUser: CatalogUser & { id: string } = {
  id: 'user-1',
  city: 'Pune',
  lat: 18.5204,
  lng: 73.8567,
  diet: 'veg',
  allergens: ['peanut'],
};

const restaurants: CatalogRestaurant[] = [
  {
    id: 'r1',
    name: 'Spice Villa',
    city: 'Pune',
    cuisine: 'North Indian',
    rating: 4.5,
    lat: 18.5204,
    lng: 73.8567,
    openingHours: { open: '10:00', close: '23:00' },
  },
  {
    id: 'r2',
    name: 'South Express',
    city: 'Pune',
    cuisine: 'South Indian',
    rating: 4.2,
    lat: 18.5204,
    lng: 73.8567,
    openingHours: { open: '10:00', close: '23:00' },
  },
  {
    id: 'r-closed',
    name: 'Night Owl',
    city: 'Pune',
    cuisine: 'Fast Food',
    rating: 4.0,
    lat: 18.5204,
    lng: 73.8567,
    openingHours: { open: '20:00', close: '23:00' },
  },
];

const dishes: CatalogDish[] = [
  {
    id: 'd-paneer',
    restaurantId: 'r1',
    name: 'Paneer Tikka',
    price: 240,
    veg: true,
    containsEgg: false,
    jain: false,
    spice: 3,
    allergens: ['dairy'],
    prepMin: 15,
    rating: 4.6,
  },
  {
    id: 'd-dal',
    restaurantId: 'r1',
    name: 'Dal Tadka',
    price: 180,
    veg: true,
    containsEgg: false,
    jain: true,
    spice: 2,
    allergens: [],
    prepMin: 10,
    rating: 4.4,
  },
  {
    id: 'd-peanut',
    restaurantId: 'r1',
    name: 'Peanut Masala',
    price: 150,
    veg: true,
    containsEgg: false,
    jain: false,
    spice: 3,
    allergens: ['peanut'],
    prepMin: 10,
    rating: 4.1,
  },
  {
    id: 'd-chicken',
    restaurantId: 'r1',
    name: 'Butter Chicken',
    price: 320,
    veg: false,
    containsEgg: false,
    jain: false,
    spice: 3,
    allergens: ['dairy'],
    prepMin: 20,
    rating: 4.7,
  },
  {
    id: 'd-dosa',
    restaurantId: 'r2',
    name: 'Masala Dosa',
    price: 120,
    veg: true,
    containsEgg: false,
    jain: false,
    spice: 2,
    allergens: [],
    prepMin: 10,
    rating: 4.3,
  },
  {
    id: 'd-closed',
    restaurantId: 'r-closed',
    name: 'Veg Burger',
    price: 150,
    veg: true,
    containsEgg: false,
    jain: false,
    spice: 1,
    allergens: [],
    prepMin: 12,
    rating: 4.0,
  },
];

function createInMemoryCartStore(): CartStore {
  let carts = new Map<string, CartRecord>();
  let items = new Map<string, CartItemRecord[]>();

  return {
    async withTransaction<T>(fn: (tx: CartTx) => Promise<T>): Promise<T> {
      // Snapshot state to simulate ACID rollback on error
      const cartsSnapshot = new Map(
        Array.from(carts.entries()).map(([k, v]) => [
          k,
          { ...v, excludedAllergens: [...v.excludedAllergens] },
        ]),
      );
      const itemsSnapshot = new Map(
        Array.from(items.entries()).map(([k, v]) => [k, v.map((i) => ({ ...i }))]),
      );

      const tx: CartTx = {
        async getOrCreateCart(userId) {
          let cart = carts.get(userId);
          if (!cart) {
            cart = { id: `cart-${userId}`, userId, restaurantId: null, excludedAllergens: [] };
            carts.set(userId, cart);
          }
          return cart;
        },
        async getCartItems(cartId) {
          return (items.get(cartId) ?? []).map((i) => ({ ...i }));
        },
        async upsertCartItem(cartId, dishId, quantity) {
          const list = items.get(cartId) ?? [];
          const idx = list.findIndex((i) => i.dishId === dishId);
          if (idx >= 0) {
            list[idx] = { dishId, quantity };
          } else {
            list.push({ dishId, quantity });
          }
          items.set(cartId, list);
        },
        async deleteCartItem(cartId, dishId) {
          const list = items.get(cartId) ?? [];
          items.set(
            cartId,
            list.filter((i) => i.dishId !== dishId),
          );
        },
        async updateCart(cartId, patch) {
          const cart = Array.from(carts.values()).find((c) => c.id === cartId);
          if (!cart) return;
          if (patch.restaurantId !== undefined) cart.restaurantId = patch.restaurantId;
          if (patch.excludedAllergens !== undefined) {
            cart.excludedAllergens = [...patch.excludedAllergens];
          }
        },
        async getDishById(dishId) {
          return dishes.find((d) => d.id === dishId) ?? null;
        },
        async getRestaurantById(restaurantId) {
          return restaurants.find((r) => r.id === restaurantId) ?? null;
        },
      };

      try {
        return await fn(tx);
      } catch (err) {
        carts = cartsSnapshot;
        items = itemsSnapshot;
        throw err;
      }
    },
  };
}

describe('cart operations', () => {
  it('supports add, set, and quantity=0 removal (clearing restaurantId when empty)', async () => {
    const store = createInMemoryCartStore();

    const empty = await viewCart(store, puneUser, openNow);
    expect(empty.items).toEqual([]);
    expect(empty.total).toBe(0);

    const added = await addToCart(
      store,
      puneUser,
      { dish_id: 'd-paneer', quantity: 2, mode: 'add' },
      openNow,
    );
    expect(added.ok).toBe(true);
    if (added.ok) {
      expect(added.cart.items[0]?.quantity).toBe(2);
      expect(added.cart.subtotal).toBe(480);
      expect(added.cart.deliveryFee).toBe(30);
      expect(added.cart.total).toBe(510);
      expect(added.cart.etaMinutes).toBe(15);
    }

    const setRes = await addToCart(
      store,
      puneUser,
      { dish_id: 'd-paneer', quantity: 1, mode: 'set' },
      openNow,
    );
    expect(setRes.ok).toBe(true);
    if (setRes.ok) {
      expect(setRes.cart.items[0]?.quantity).toBe(1);
    }

    const removed = await addToCart(
      store,
      puneUser,
      { dish_id: 'd-paneer', quantity: 0 },
      openNow,
    );
    expect(removed.ok).toBe(true);
    if (removed.ok) {
      expect(removed.cart.items).toEqual([]);
      expect(removed.cart.restaurant).toBeNull();
    }
  });

  it('rejects adding from a second restaurant', async () => {
    const store = createInMemoryCartStore();
    await addToCart(store, puneUser, { dish_id: 'd-paneer', quantity: 1 }, openNow);

    const second = await addToCart(store, puneUser, { dish_id: 'd-dosa', quantity: 1 }, openNow);
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.code).toBe('DIFFERENT_RESTAURANT');
    }
  });

  it('rejects closed restaurant', async () => {
    const store = createInMemoryCartStore();
    const res = await addToCart(store, puneUser, { dish_id: 'd-closed', quantity: 1 }, openNow);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('RESTAURANT_CLOSED');
    }
  });

  it('rejects allergen and diet conflicts and persists exclude_allergens on the cart', async () => {
    const store = createInMemoryCartStore();

    const allergenRes = await addToCart(
      store,
      puneUser,
      { dish_id: 'd-peanut', quantity: 1 },
      openNow,
    );
    expect(allergenRes.ok).toBe(false);
    if (!allergenRes.ok) {
      expect(allergenRes.code).toBe('ALLERGEN_CONFLICT');
    }

    const dietRes = await addToCart(
      store,
      puneUser,
      { dish_id: 'd-chicken', quantity: 1 },
      openNow,
    );
    expect(dietRes.ok).toBe(false);
    if (!dietRes.ok) {
      expect(dietRes.code).toBe('DIET_CONFLICT');
    }

    // Add Dal with extra exclusion 'Milk' (normalised -> 'dairy')
    const okDal = await addToCart(
      store,
      puneUser,
      { dish_id: 'd-dal', quantity: 1, exclude_allergens: ['Milk'] },
      openNow,
    );
    expect(okDal.ok).toBe(true);
    if (okDal.ok) {
      expect(okDal.cart.excludedAllergens).toEqual(['dairy']);
    }

    // Subsequent add of Paneer (contains 'dairy') must fail even without passing exclude_allergens again
    const blockedPaneer = await addToCart(
      store,
      puneUser,
      { dish_id: 'd-paneer', quantity: 1 },
      openNow,
    );
    expect(blockedPaneer.ok).toBe(false);
    if (!blockedPaneer.ok) {
      expect(blockedPaneer.code).toBe('ALLERGEN_CONFLICT');
    }
  });

  it('performs atomic replace and keeps old item if replacement fails', async () => {
    const store = createInMemoryCartStore();
    await addToCart(store, puneUser, { dish_id: 'd-paneer', quantity: 1 }, openNow);

    // Failed replace (Butter Chicken violates veg diet) -> old item d-paneer MUST remain
    const failedReplace = await addToCart(
      store,
      puneUser,
      { dish_id: 'd-chicken', quantity: 1, replace_dish_id: 'd-paneer' },
      openNow,
    );
    expect(failedReplace.ok).toBe(false);
    if (!failedReplace.ok) {
      expect(failedReplace.code).toBe('DIET_CONFLICT');
    }

    const afterFailed = await viewCart(store, puneUser, openNow);
    expect(afterFailed.items.map((i) => i.dishId)).toEqual(['d-paneer']);

    // Valid replace (d-dal replaces d-paneer)
    const okReplace = await addToCart(
      store,
      puneUser,
      { dish_id: 'd-dal', quantity: 2, replace_dish_id: 'd-paneer' },
      openNow,
    );
    expect(okReplace.ok).toBe(true);
    if (okReplace.ok) {
      expect(okReplace.cart.items.map((i) => ({ id: i.dishId, qty: i.quantity }))).toEqual([
        { id: 'd-dal', qty: 2 },
      ]);
    }
  });

  it('enforces quantity limits', async () => {
    const store = createInMemoryCartStore();

    const neg = await addToCart(store, puneUser, { dish_id: 'd-dal', quantity: -1 }, openNow);
    expect(neg.ok).toBe(false);
    if (!neg.ok) expect(neg.code).toBe('INVALID_QUANTITY');

    const floatQty = await addToCart(
      store,
      puneUser,
      { dish_id: 'd-dal', quantity: 1.5 },
      openNow,
    );
    expect(floatQty.ok).toBe(false);
    if (!floatQty.ok) expect(floatQty.code).toBe('INVALID_QUANTITY');

    const overMax = await addToCart(
      store,
      puneUser,
      { dish_id: 'd-dal', quantity: MAX_CART_ITEM_QUANTITY + 1 },
      openNow,
    );
    expect(overMax.ok).toBe(false);
    if (!overMax.ok) expect(overMax.code).toBe('INVALID_QUANTITY');

    // Accumulating past MAX_CART_ITEM_QUANTITY in 'add' mode also fails
    await addToCart(store, puneUser, { dish_id: 'd-dal', quantity: 15 }, openNow);
    const overAccum = await addToCart(
      store,
      puneUser,
      { dish_id: 'd-dal', quantity: 6, mode: 'add' },
      openNow,
    );
    expect(overAccum.ok).toBe(false);
    if (!overAccum.ok) expect(overAccum.code).toBe('INVALID_QUANTITY');
  });
});
