import { randomUUID } from 'node:crypto';
import {
  cancelOrder,
  trackOrder,
  viewCart,
  type CartItemRecord,
  type CartRecord,
  type CartStore,
  type CartTx,
  type LifecycleStore,
  type LifecycleTx,
  type OrderRecord,
} from '@twiggy/core';
import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import type { ApiTokenRecord, AuthStore, AuthUser } from './auth/store.js';
import { createRequireAuth } from './middleware/requireAuth.js';

function createInMemoryAuthStore(): {
  store: AuthStore;
  tokens: ApiTokenRecord[];
} {
  const users = new Map<string, AuthUser>();
  const tokens: ApiTokenRecord[] = [];

  const store: AuthStore = {
    async createUser(input) {
      const user: AuthUser = {
        id: randomUUID(),
        ...input,
        createdAt: new Date(),
      };
      users.set(user.id, user);
      return { ...user };
    },
    async findUserByEmail(email) {
      for (const u of users.values()) {
        if (u.email === email) return { ...u };
      }
      return null;
    },
    async findUserById(userId) {
      const u = users.get(userId);
      return u ? { ...u } : null;
    },
    async updateUserProfile(userId, patch) {
      const u = users.get(userId);
      if (!u) return null;
      const updated = { ...u, ...patch };
      users.set(userId, updated);
      return { ...updated };
    },
    async createToken(input) {
      const rec: ApiTokenRecord = {
        id: randomUUID(),
        userId: input.userId,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
      };
      tokens.push(rec);
      return rec;
    },
    async findTokenWithUser(tokenHash) {
      const token = tokens.find((t) => t.tokenHash === tokenHash);
      if (!token) return null;
      const user = users.get(token.userId);
      if (!user) return null;
      return { token: { ...token }, user: { ...user } };
    },
  };

  return { store, tokens };
}

describe('authentication and isolation', () => {
  it('supports signup, login, and profile get/patch without leaking passwordHash', async () => {
    const { store, tokens } = createInMemoryAuthStore();
    const app = createApp({ authStore: store });

    const signupRes = await app.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'Alice@Example.com',
        password: 'password123',
        diet: 'veg',
        allergens: ['Peanuts'],
        defaultBudget: 500,
        city: 'Pune',
      }),
    });

    expect(signupRes.status).toBe(201);
    const signupBody = (await signupRes.json()) as {
      token: string;
      user: Record<string, unknown>;
    };
    expect(signupBody.token).toBeTruthy();
    expect(signupBody.user.email).toBe('alice@example.com');
    expect(signupBody.user.allergens).toEqual(['peanut']);
    expect(signupBody.user).not.toHaveProperty('passwordHash');
    // Stored token must be hashed, never plaintext
    expect(tokens[0]?.tokenHash).not.toBe(signupBody.token);

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'password123' }),
    });
    expect(loginRes.status).toBe(200);
    const loginBody = (await loginRes.json()) as { token: string };

    const profileRes = await app.request('/api/profile', {
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    expect(profileRes.status).toBe(200);
    const profileBody = (await profileRes.json()) as { user: Record<string, unknown> };
    expect(profileBody.user.email).toBe('alice@example.com');
    expect(profileBody.user).not.toHaveProperty('passwordHash');

    const patchRes = await app.request('/api/profile', {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${loginBody.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ defaultBudget: 750, allergens: ['Groundnuts', 'Milk'] }),
    });
    expect(patchRes.status).toBe(200);
    const patchBody = (await patchRes.json()) as {
      user: { defaultBudget: number; allergens: string[] };
    };
    expect(patchBody.user.defaultBudget).toBe(750);
    expect(patchBody.user.allergens).toEqual(['peanut', 'dairy']);
  });

  it('rejects wrong password, missing token, and expired token with consistent error JSON', async () => {
    let nowMs = Date.UTC(2026, 11, 22, 6, 0, 0);
    const { store } = createInMemoryAuthStore();
    const app = createApp({ authStore: store, now: () => new Date(nowMs) });

    const signupRes = await app.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'bob@example.com',
        password: 'correct-password',
        city: 'Pune',
      }),
    });
    const { token } = (await signupRes.json()) as { token: string };

    // Wrong password
    const wrongPass = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'bob@example.com', password: 'wrong-password' }),
    });
    expect(wrongPass.status).toBe(401);
    const wrongPassBody = (await wrongPass.json()) as { error: { code: string } };
    expect(wrongPassBody.error.code).toBe('INVALID_CREDENTIALS');

    // No token
    const noToken = await app.request('/api/profile');
    expect(noToken.status).toBe(401);
    const noTokenBody = (await noToken.json()) as { error: { code: string } };
    expect(noTokenBody.error.code).toBe('UNAUTHORIZED');

    // Expired token (advance 8 days past 7-day TTL)
    nowMs += 8 * 24 * 60 * 60 * 1000;
    const expired = await app.request('/api/profile', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(expired.status).toBe(401);
    const expiredBody = (await expired.json()) as { error: { code: string } };
    expect(expiredBody.error.code).toBe('TOKEN_EXPIRED');
  });

  it('rate limits repeated auth requests with 429', async () => {
    const { store } = createInMemoryAuthStore();
    const app = createApp({ authStore: store, rateLimitMax: 2, rateLimitWindowMs: 60_000 });

    for (let i = 0; i < 2; i++) {
      const res = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '1.2.3.4' },
        body: JSON.stringify({ email: 'nobody@example.com', password: 'pass' }),
      });
      expect(res.status).toBe(401);
    }

    const limited = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '1.2.3.4' },
      body: JSON.stringify({ email: 'nobody@example.com', password: 'pass' }),
    });
    expect(limited.status).toBe(429);
    const body = (await limited.json()) as { error: { code: string } };
    expect(body.error.code).toBe('RATE_LIMITED');
  });

  it('prevents user A from reading or modifying user B cart or order', async () => {
    const { store } = createInMemoryAuthStore();
    const app = createApp({ authStore: store });

    // In-memory cart & order stores containing User B's data
    const userBId = 'user-b-fixed-id';
    const carts = new Map<string, CartRecord>([
      [userBId, { id: 'cart-b', userId: userBId, restaurantId: 'r1', excludedAllergens: [] }],
    ]);
    const cartItems = new Map<string, CartItemRecord[]>([
      ['cart-b', [{ dishId: 'd1', quantity: 2 }]],
    ]);
    const cartStore: CartStore = {
      async withTransaction<T>(fn: (tx: CartTx) => Promise<T>): Promise<T> {
        return fn({
          async getOrCreateCart(userId) {
            return (
              carts.get(userId) ?? {
                id: `cart-${userId}`,
                userId,
                restaurantId: null,
                excludedAllergens: [],
              }
            );
          },
          async getCartItems(cartId) {
            return cartItems.get(cartId) ?? [];
          },
          async upsertCartItem() {},
          async deleteCartItem() {},
          async updateCart() {},
          async getDishById(id) {
            return id === 'd1'
              ? {
                  id: 'd1',
                  restaurantId: 'r1',
                  name: 'Dal',
                  price: 150,
                  veg: true,
                  containsEgg: false,
                  jain: true,
                  spice: 1,
                  allergens: [],
                  prepMin: 10,
                  rating: 4.5,
                }
              : null;
          },
          async getRestaurantById() {
            return {
              id: 'r1',
              name: 'Spice Villa',
              city: 'Pune',
              cuisine: 'Indian',
              rating: 4.5,
              lat: 18.5204,
              lng: 73.8567,
              openingHours: { open: '00:00', close: '24:00' },
            };
          },
        });
      },
    };

    const orders = new Map<string, OrderRecord>();
    const lifecycleStore: LifecycleStore = {
      async withTransaction<T>(fn: (tx: LifecycleTx) => Promise<T>): Promise<T> {
        return fn({
          async getOrderById(id) {
            return orders.get(id) ?? null;
          },
          async getOrderEvents() {
            return [];
          },
          async getDueOrders() {
            return [];
          },
          async updateOrderStatus() {
            return false;
          },
          async appendOrderEvent() {},
        });
      },
    };

    // Register test-only routes BEFORE first app.request() call
    const requireAuth = createRequireAuth(store);
    app.get('/test/cart', requireAuth, async (c) => {
      const u = c.get('user');
      return c.json(await viewCart(cartStore, u));
    });
    app.get('/test/orders/:id', requireAuth, async (c) => {
      const res = await trackOrder(lifecycleStore, c.get('userId'), c.req.param('id'));
      return res.ok ? c.json(res) : c.json(res, 404);
    });
    app.post('/test/orders/:id/cancel', requireAuth, async (c) => {
      const res = await cancelOrder(lifecycleStore, c.get('userId'), c.req.param('id'));
      return res.ok ? c.json(res) : c.json(res, 404);
    });

    const signupA = await app.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'a@example.com', password: 'password123', city: 'Pune' }),
    });
    const { token: tokenA } = (await signupA.json()) as { token: string };

    const signupB = await app.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'b@example.com', password: 'password123', city: 'Pune' }),
    });
    const { token: tokenB, user: userB } = (await signupB.json()) as {
      token: string;
      user: { id: string };
    };

    carts.set(userB.id, {
      id: 'cart-b-real',
      userId: userB.id,
      restaurantId: 'r1',
      excludedAllergens: [],
    });
    cartItems.set('cart-b-real', [{ dishId: 'd1', quantity: 2 }]);
    orders.set('order-b', {
      id: 'order-b',
      userId: userB.id,
      restaurantId: 'r1',
      status: 'PLACED',
      subtotal: 300,
      deliveryFee: 30,
      total: 330,
      etaMinutes: 20,
      nextTransitionAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // User A sees only User A's empty cart (even if ?userId=userB is passed)
    const cartA = await app.request(`/test/cart?userId=${userB.id}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(cartA.status).toBe(200);
    expect(((await cartA.json()) as { items: unknown[] }).items).toEqual([]);

    // User A cannot track or cancel User B's order
    const trackA = await app.request('/test/orders/order-b', {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(trackA.status).toBe(404);

    const cancelA = await app.request('/test/orders/order-b/cancel', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(cancelA.status).toBe(404);

    // User B CAN track User B's own order
    const trackB = await app.request('/test/orders/order-b', {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    expect(trackB.status).toBe(200);
  });
});
