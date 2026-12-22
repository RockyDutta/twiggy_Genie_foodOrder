import { describe, expect, it } from 'vitest';
import {
  advanceDueOrders,
  cancelOrder,
  trackOrder,
  type LifecycleStore,
  type LifecycleTx,
  type OrderEventRecord,
  type OrderRecord,
} from './lifecycle.js';
import type { OrderStatus } from './order.js';

function createInMemoryLifecycleStore(initialOrders: OrderRecord[]) {
  const orders = new Map<string, OrderRecord>(initialOrders.map((o) => [o.id, { ...o }]));
  const events = new Map<string, OrderEventRecord[]>(
    initialOrders.map((o) => [
      o.id,
      [{ id: `evt-${o.id}-0`, orderId: o.id, status: o.status, note: 'Initial', createdAt: o.createdAt }],
    ]),
  );
  let seq = 1;

  function makeStore(): LifecycleStore {
    return {
      async withTransaction<T>(fn: (tx: LifecycleTx) => Promise<T>): Promise<T> {
        const tx: LifecycleTx = {
          async getOrderById(orderId) {
            const o = orders.get(orderId);
            return o ? { ...o } : null;
          },
          async getOrderEvents(orderId) {
            return (events.get(orderId) ?? []).map((e) => ({ ...e }));
          },
          async getDueOrders(now) {
            return Array.from(orders.values())
              .filter(
                (o) =>
                  o.nextTransitionAt !== null &&
                  o.nextTransitionAt.getTime() <= now.getTime() &&
                  o.status !== 'DELIVERED' &&
                  o.status !== 'CANCELLED',
              )
              .map((o) => ({ ...o }));
          },
          async updateOrderStatus({ orderId, expectedStatus, nextStatus, nextTransitionAt, now }) {
            const o = orders.get(orderId);
            if (!o || o.status !== expectedStatus) return false;
            o.status = nextStatus;
            o.nextTransitionAt = nextTransitionAt;
            o.updatedAt = now;
            return true;
          },
          async appendOrderEvent({ orderId, status, note, now }) {
            const list = events.get(orderId) ?? [];
            list.push({
              id: `evt-${orderId}-${seq++}`,
              orderId,
              status,
              note,
              createdAt: now,
            });
            events.set(orderId, list);
          },
        };
        return fn(tx);
      },
    };
  }

  return { makeStore, orders };
}

function makeOrder(id: string, status: OrderStatus, createdAt: Date, nextTransitionAt: Date | null): OrderRecord {
  return {
    id,
    userId: 'user-a',
    restaurantId: 'r1',
    status,
    subtotal: 200,
    deliveryFee: 30,
    total: 230,
    etaMinutes: 20,
    nextTransitionAt,
    createdAt,
    updatedAt: createdAt,
  };
}

describe('trackOrder and cancelOrder', () => {
  it('enforces owner-only access on trackOrder and cancelOrder', async () => {
    const t0 = new Date('2026-12-22T06:00:00.000Z');
    const { makeStore } = createInMemoryLifecycleStore([
      makeOrder('ord-1', 'PLACED', t0, new Date(t0.getTime() + 1000)),
    ]);
    const store = makeStore();

    const foreignTrack = await trackOrder(store, 'user-b', 'ord-1');
    expect(foreignTrack.ok).toBe(false);
    if (!foreignTrack.ok) expect(foreignTrack.code).toBe('ORDER_NOT_FOUND');

    const foreignCancel = await cancelOrder(store, 'user-b', 'ord-1', t0);
    expect(foreignCancel.ok).toBe(false);
    if (!foreignCancel.ok) expect(foreignCancel.code).toBe('ORDER_NOT_FOUND');

    const ownTrack = await trackOrder(store, 'user-a', 'ord-1');
    expect(ownTrack.ok).toBe(true);
    if (ownTrack.ok) {
      expect(ownTrack.order.status).toBe('PLACED');
      expect(ownTrack.order.timeline).toHaveLength(1);
    }
  });

  const cancelCases: Array<{ status: OrderStatus; allowed: boolean }> = [
    { status: 'PLACED', allowed: true },
    { status: 'ACCEPTED', allowed: true },
    { status: 'PREPARING', allowed: false },
    { status: 'OUT_FOR_DELIVERY', allowed: false },
    { status: 'DELIVERED', allowed: false },
    { status: 'CANCELLED', allowed: false },
  ];

  for (const { status, allowed } of cancelCases) {
    it(`cancelOrder in status=${status} -> allowed=${allowed}`, async () => {
      const t0 = new Date('2026-12-22T06:00:00.000Z');
      const { makeStore } = createInMemoryLifecycleStore([
        makeOrder(
          'ord-1',
          status,
          t0,
          status === 'DELIVERED' || status === 'CANCELLED' ? null : new Date(t0.getTime() + 1000),
        ),
      ]);
      const store = makeStore();

      const res = await cancelOrder(store, 'user-a', 'ord-1', new Date(t0.getTime() + 500));
      expect(res.ok).toBe(allowed);
      if (allowed && res.ok) {
        expect(res.status).toBe('CANCELLED');
        const tracked = await trackOrder(store, 'user-a', 'ord-1');
        expect(tracked.ok).toBe(true);
        if (tracked.ok) {
          expect(tracked.order.nextTransitionAt).toBeNull();
          expect(tracked.order.timeline.map((e) => e.status)).toEqual([status, 'CANCELLED']);
        }
      } else if (!allowed && !res.ok) {
        expect(res.code).toBe('ORDER_CANNOT_CANCEL');
      }
    });
  }
});

describe('advanceDueOrders', () => {
  it('advances PLACED -> DELIVERED with stepSeconds=1 and ignores cancelled orders', async () => {
    const t0 = new Date('2026-12-22T06:00:00.000Z');
    const { makeStore } = createInMemoryLifecycleStore([
      makeOrder('ord-active', 'PLACED', t0, new Date(t0.getTime() + 1000)),
      makeOrder('ord-cancelled', 'CANCELLED', t0, null),
    ]);
    const store = makeStore();

    // Before due time -> nothing advances
    expect(await advanceDueOrders(store, new Date(t0.getTime() + 500), 1)).toEqual([]);

    // Step 1: PLACED -> ACCEPTED
    await advanceDueOrders(store, new Date(t0.getTime() + 1000), 1);
    // Step 2: ACCEPTED -> PREPARING
    await advanceDueOrders(store, new Date(t0.getTime() + 2000), 1);
    // Step 3: PREPARING -> OUT_FOR_DELIVERY
    await advanceDueOrders(store, new Date(t0.getTime() + 3000), 1);
    // Step 4: OUT_FOR_DELIVERY -> DELIVERED
    await advanceDueOrders(store, new Date(t0.getTime() + 4000), 1);

    const tracked = await trackOrder(store, 'user-a', 'ord-active');
    expect(tracked.ok).toBe(true);
    if (tracked.ok) {
      expect(tracked.order.status).toBe('DELIVERED');
      expect(tracked.order.nextTransitionAt).toBeNull();
      expect(tracked.order.timeline.map((e) => e.status)).toEqual([
        'PLACED',
        'ACCEPTED',
        'PREPARING',
        'OUT_FOR_DELIVERY',
        'DELIVERED',
      ]);
    }

    const cancelled = await trackOrder(store, 'user-a', 'ord-cancelled');
    expect(cancelled.ok).toBe(true);
    if (cancelled.ok) {
      expect(cancelled.order.status).toBe('CANCELLED');
    }
  });

  it('recovers cleanly after a simulated restart without losing transition state', async () => {
    const t0 = new Date('2026-12-22T06:00:00.000Z');
    const { makeStore } = createInMemoryLifecycleStore([
      makeOrder('ord-1', 'PLACED', t0, new Date(t0.getTime() + 1000)),
    ]);

    // Store instance 1 advances to ACCEPTED
    const storeBeforeRestart = makeStore();
    await advanceDueOrders(storeBeforeRestart, new Date(t0.getTime() + 1000), 1);

    // Simulated restart: brand new store instance reading persisted DB state
    const storeAfterRestart = makeStore();
    await advanceDueOrders(storeAfterRestart, new Date(t0.getTime() + 2000), 1);
    await advanceDueOrders(storeAfterRestart, new Date(t0.getTime() + 3000), 1);
    await advanceDueOrders(storeAfterRestart, new Date(t0.getTime() + 4000), 1);

    const tracked = await trackOrder(storeAfterRestart, 'user-a', 'ord-1');
    expect(tracked.ok).toBe(true);
    if (tracked.ok) {
      expect(tracked.order.status).toBe('DELIVERED');
    }
  });
});
