import type { OrderStatus } from './order.js';

export const NEXT_ORDER_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  PLACED: 'ACCEPTED',
  ACCEPTED: 'PREPARING',
  PREPARING: 'OUT_FOR_DELIVERY',
  OUT_FOR_DELIVERY: 'DELIVERED',
};

export const CANCELLABLE_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'PLACED',
  'ACCEPTED',
]);

export type LifecycleErrorCode = 'ORDER_NOT_FOUND' | 'ORDER_CANNOT_CANCEL';

export interface OrderRecord {
  id: string;
  userId: string;
  restaurantId: string;
  status: OrderStatus;
  subtotal: number;
  deliveryFee: number;
  total: number;
  etaMinutes: number;
  nextTransitionAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderEventRecord {
  id: string;
  orderId: string;
  status: OrderStatus;
  note: string | null;
  createdAt: Date;
}

export interface LifecycleTx {
  getOrderById(orderId: string): Promise<OrderRecord | null>;
  getOrderEvents(orderId: string): Promise<OrderEventRecord[]>;
  getDueOrders(now: Date): Promise<OrderRecord[]>;
  updateOrderStatus(params: {
    orderId: string;
    expectedStatus: OrderStatus;
    nextStatus: OrderStatus;
    nextTransitionAt: Date | null;
    now: Date;
  }): Promise<boolean>;
  appendOrderEvent(event: {
    orderId: string;
    status: OrderStatus;
    note: string;
    now: Date;
  }): Promise<void>;
}

export interface LifecycleStore {
  withTransaction<T>(fn: (tx: LifecycleTx) => Promise<T>): Promise<T>;
}

export interface LifecycleError {
  ok: false;
  code: LifecycleErrorCode;
  message: string;
  nextStep: string;
}

export interface TrackOrderSuccess {
  ok: true;
  order: {
    id: string;
    status: OrderStatus;
    total: number;
    etaMinutes: number;
    nextTransitionAt: string | null;
    timeline: Array<{
      status: OrderStatus;
      note: string | null;
      createdAt: string;
    }>;
  };
}

export interface CancelOrderSuccess {
  ok: true;
  order_id: string;
  status: 'CANCELLED';
}

export type TrackOrderResult = TrackOrderSuccess | LifecycleError;
export type CancelOrderResult = CancelOrderSuccess | LifecycleError;

export interface OrderTransitionNotification {
  orderId: string;
  userId: string;
  fromStatus: OrderStatus;
  toStatus: OrderStatus;
  at: Date;
}

/**
 * Returns the current status and event timeline for an order owned by `userId`.
 */
export async function trackOrder(
  store: LifecycleStore,
  userId: string,
  orderId: string,
): Promise<TrackOrderResult> {
  return store.withTransaction(async (tx) => {
    const order = await tx.getOrderById(orderId);
    if (!order || order.userId !== userId) {
      return {
        ok: false,
        code: 'ORDER_NOT_FOUND',
        message: 'Order was not found for this user.',
        nextStep: 'Check the order_id and try again.',
      };
    }

    const events = await tx.getOrderEvents(order.id);
    const sorted = [...events].sort(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
    );

    return {
      ok: true,
      order: {
        id: order.id,
        status: order.status,
        total: order.total,
        etaMinutes: order.etaMinutes,
        nextTransitionAt: order.nextTransitionAt ? order.nextTransitionAt.toISOString() : null,
        timeline: sorted.map((e) => ({
          status: e.status,
          note: e.note,
          createdAt: e.createdAt.toISOString(),
        })),
      },
    };
  });
}

/**
 * Cancels an order owned by `userId` if it is in PLACED or ACCEPTED state.
 */
export async function cancelOrder(
  store: LifecycleStore,
  userId: string,
  orderId: string,
  now: Date = new Date(),
): Promise<CancelOrderResult> {
  return store.withTransaction(async (tx) => {
    const order = await tx.getOrderById(orderId);
    if (!order || order.userId !== userId) {
      return {
        ok: false,
        code: 'ORDER_NOT_FOUND',
        message: 'Order was not found for this user.',
        nextStep: 'Check the order_id and try again.',
      };
    }

    if (!CANCELLABLE_ORDER_STATUSES.has(order.status)) {
      return {
        ok: false,
        code: 'ORDER_CANNOT_CANCEL',
        message: `Order in status "${order.status}" can no longer be cancelled.`,
        nextStep: 'Orders can only be cancelled while PLACED or ACCEPTED.',
      };
    }

    const updated = await tx.updateOrderStatus({
      orderId: order.id,
      expectedStatus: order.status,
      nextStatus: 'CANCELLED',
      nextTransitionAt: null,
      now,
    });

    if (!updated) {
      return {
        ok: false,
        code: 'ORDER_CANNOT_CANCEL',
        message: 'Order state changed before cancellation could complete.',
        nextStep: 'Call track_order to inspect the latest order status.',
      };
    }

    await tx.appendOrderEvent({
      orderId: order.id,
      status: 'CANCELLED',
      note: 'Order cancelled by user',
      now,
    });

    return {
      ok: true,
      order_id: order.id,
      status: 'CANCELLED',
    };
  });
}

/**
 * Advances all orders whose `nextTransitionAt <= now` by one lifecycle step.
 * Stores the next transition timestamp in the DB so restarts never lose progress.
 */
export async function advanceDueOrders(
  store: LifecycleStore,
  now: Date = new Date(),
  stepSeconds: number = 30,
): Promise<OrderTransitionNotification[]> {
  if (stepSeconds <= 0) {
    throw new Error('stepSeconds must be positive');
  }

  return store.withTransaction(async (tx) => {
    const due = await tx.getDueOrders(now);
    const transitions: OrderTransitionNotification[] = [];

    for (const order of due) {
      const nextStatus = NEXT_ORDER_STATUS[order.status];
      if (!nextStatus) continue;

      const nextTransitionAt =
        nextStatus === 'DELIVERED' ? null : new Date(now.getTime() + stepSeconds * 1000);

      const updated = await tx.updateOrderStatus({
        orderId: order.id,
        expectedStatus: order.status,
        nextStatus,
        nextTransitionAt,
        now,
      });

      if (!updated) continue;

      await tx.appendOrderEvent({
        orderId: order.id,
        status: nextStatus,
        note: `Order moved to ${nextStatus}`,
        now,
      });

      transitions.push({
        orderId: order.id,
        userId: order.userId,
        fromStatus: order.status,
        toStatus: nextStatus,
        at: now,
      });
    }

    return transitions;
  });
}
