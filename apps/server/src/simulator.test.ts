import type { LifecycleStore, LifecycleTx, OrderEventRecord, OrderRecord } from '@twiggy/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startOrderSimulator } from './simulator.js';

describe('startOrderSimulator with fake clock', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('drives an order from PLACED to DELIVERED with ORDER_STEP_SECONDS=1', async () => {
    vi.useFakeTimers();
    const t0 = new Date('2026-12-22T06:00:00.000Z');
    vi.setSystemTime(t0);

    const order: OrderRecord = {
      id: 'ord-sim-1',
      userId: 'user-1',
      restaurantId: 'r1',
      status: 'PLACED',
      subtotal: 200,
      deliveryFee: 30,
      total: 230,
      etaMinutes: 20,
      nextTransitionAt: new Date(t0.getTime() + 1000),
      createdAt: t0,
      updatedAt: t0,
    };
    const events: OrderEventRecord[] = [];

    const store: LifecycleStore = {
      async withTransaction<T>(fn: (tx: LifecycleTx) => Promise<T>): Promise<T> {
        const tx: LifecycleTx = {
          async getOrderById(id) {
            return id === order.id ? { ...order } : null;
          },
          async getOrderEvents() {
            return [...events];
          },
          async getDueOrders(now) {
            if (
              order.nextTransitionAt &&
              order.nextTransitionAt.getTime() <= now.getTime() &&
              order.status !== 'DELIVERED' &&
              order.status !== 'CANCELLED'
            ) {
              return [{ ...order }];
            }
            return [];
          },
          async updateOrderStatus({ orderId, expectedStatus, nextStatus, nextTransitionAt, now }) {
            if (orderId !== order.id || order.status !== expectedStatus) return false;
            order.status = nextStatus;
            order.nextTransitionAt = nextTransitionAt;
            order.updatedAt = now;
            return true;
          },
          async appendOrderEvent({ orderId, status, note, now }) {
            events.push({
              id: `evt-${events.length + 1}`,
              orderId,
              status,
              note,
              createdAt: now,
            });
          },
        };
        return fn(tx);
      },
    };

    const handle = startOrderSimulator({
      store,
      stepSeconds: 1,
      intervalMs: 1000,
    });

    await vi.advanceTimersByTimeAsync(1000);
    expect(order.status).toBe('ACCEPTED');

    await vi.advanceTimersByTimeAsync(1000);
    expect(order.status).toBe('PREPARING');

    await vi.advanceTimersByTimeAsync(1000);
    expect(order.status).toBe('OUT_FOR_DELIVERY');

    await vi.advanceTimersByTimeAsync(1000);
    expect(order.status).toBe('DELIVERED');
    expect(order.nextTransitionAt).toBeNull();

    handle.stop();
  });
});
