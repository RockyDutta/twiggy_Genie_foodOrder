import { randomUUID } from 'node:crypto';
import type {
  CartTx,
  LifecycleTx,
  OrderEventRecord,
  OrderRecord,
  OrderStatus,
  OrderTx,
} from '@twiggy/core';
import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import type { ApiTokenRecord, AuthStore, AuthUser } from './auth/store.js';
import type { CommerceStore } from './commerce/store.js';

function createStreamStores() {
  const users = new Map<string, AuthUser>();
  const tokens: ApiTokenRecord[] = [];
  const authStore: AuthStore = {
    async createUser(input) {
      const user: AuthUser = { id: randomUUID(), ...input, createdAt: new Date() };
      users.set(user.id, user);
      return { ...user };
    },
    async findUserByEmail(email) {
      for (const u of users.values()) if (u.email === email) return { ...u };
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
      const rec: ApiTokenRecord = { id: randomUUID(), ...input };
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

  const orders = new Map<string, OrderRecord>();
  const events = new Map<string, OrderEventRecord[]>();

  const commerceStore: CommerceStore = {
    async withTransaction<T>(fn: (tx: CartTx & OrderTx & LifecycleTx) => Promise<T>): Promise<T> {
      const tx = {
        async getOrderById(id: string) {
          const o = orders.get(id);
          return o ? { ...o } : null;
        },
        async getOrderEvents(id: string) {
          return (events.get(id) ?? []).map((e) => ({ ...e }));
        },
      } as unknown as CartTx & OrderTx & LifecycleTx;
      return fn(tx);
    },
    async listRestaurantsByCity() {
      return [];
    },
    async listDishesByRestaurantIds() {
      return [];
    },
    async getRestaurantById() {
      return null;
    },
    async getDishesByRestaurant() {
      return [];
    },
    async listOrdersByUser(userId) {
      return Array.from(orders.values()).filter((o) => o.userId === userId);
    },
  };

  function seedOrder(orderId: string, userId: string, status: OrderStatus) {
    const now = new Date();
    orders.set(orderId, {
      id: orderId,
      userId,
      restaurantId: 'R001',
      status,
      subtotal: 250,
      deliveryFee: 30,
      total: 280,
      etaMinutes: 20,
      nextTransitionAt: status === 'DELIVERED' || status === 'CANCELLED' ? null : now,
      createdAt: now,
      updatedAt: now,
    });
    events.set(orderId, [
      { id: randomUUID(), orderId, status, note: `Order ${status}`, createdAt: now },
    ]);
  }

  function advanceOrder(orderId: string, nextStatus: OrderStatus) {
    const o = orders.get(orderId);
    if (!o) return;
    const now = new Date();
    o.status = nextStatus;
    o.updatedAt = now;
    o.nextTransitionAt = nextStatus === 'DELIVERED' ? null : now;
    const list = events.get(orderId) ?? [];
    list.push({ id: randomUUID(), orderId, status: nextStatus, note: `Moved to ${nextStatus}`, createdAt: now });
    events.set(orderId, list);
  }

  return { authStore, commerceStore, seedOrder, advanceOrder };
}

describe('GET /api/orders/:id/stream', () => {
  it('returns 401 without bearer token and 404 for another user order', async () => {
    const { authStore, commerceStore, seedOrder } = createStreamStores();
    const app = createApp({ authStore, commerceStore, streamPollMs: 25 });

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
    const { user: userB } = (await signupB.json()) as { user: { id: string } };
    seedOrder('ord-b', userB.id, 'PLACED');

    const noToken = await app.request('/api/orders/ord-b/stream');
    expect(noToken.status).toBe(401);

    const foreign = await app.request('/api/orders/ord-b/stream', {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(foreign.status).toBe(404);
  });

  it('streams status updates until DELIVERED and closes automatically', async () => {
    const { authStore, commerceStore, seedOrder, advanceOrder } = createStreamStores();
    const app = createApp({ authStore, commerceStore, streamPollMs: 25 });

    const signup = await app.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'live@example.com', password: 'password123', city: 'Pune' }),
    });
    const { token, user } = (await signup.json()) as { token: string; user: { id: string } };
    seedOrder('ord-live', user.id, 'PLACED');

    const sequence: OrderStatus[] = ['ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
    let idx = 0;
    const feeder = setInterval(() => {
      const next = sequence[idx++];
      if (next) advanceOrder('ord-live', next);
      else clearInterval(feeder);
    }, 40);

    try {
      const res = await app.request('/api/orders/ord-live/stream', {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/event-stream');

      const sse = await res.text();
      expect(sse).toContain('"status":"PLACED"');
      expect(sse).toContain('"status":"DELIVERED"');
      expect(sse).toContain('event: done');
    } finally {
      clearInterval(feeder);
    }
  });
});
