'use client';

import { useEffect, useState } from 'react';
import { streamOrderStatus, type OrderTrackingData } from '@/lib/api';

const STEPS = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;

const STEP_LABELS: Record<string, string> = {
  PLACED: 'Placed',
  ACCEPTED: 'Accepted',
  PREPARING: 'Preparing',
  OUT_FOR_DELIVERY: 'On the way',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

export function OrderTracker({ orderId }: { orderId: string }) {
  const [order, setOrder] = useState<OrderTrackingData | null>(null);
  const [connState, setConnState] = useState<'live' | 'reconnecting' | 'done' | 'error'>('live');

  useEffect(() => {
    const controller = new AbortController();
    void streamOrderStatus({
      orderId,
      signal: controller.signal,
      onStatus: (data) => setOrder(data),
      onConnectionState: (state) => setConnState(state),
    });

    return () => {
      controller.abort();
    };
  }, [orderId]);

  const isCancelled = order?.status === 'CANCELLED';
  const currentStepIdx = order ? STEPS.indexOf(order.status as (typeof STEPS)[number]) : 0;

  const badge =
    connState === 'done'
      ? { label: isCancelled ? 'Cancelled' : 'Delivered', className: 'bg-emerald-100 text-emerald-700' }
      : connState === 'reconnecting'
        ? { label: 'Reconnecting…', className: 'bg-amber-100 text-amber-800' }
        : connState === 'error'
          ? { label: 'Disconnected', className: 'bg-red-100 text-red-700' }
          : { label: 'Live', className: 'bg-blue-100 text-blue-700' };

  return (
    <div className="mt-3 rounded-xl border border-stone-200 bg-stone-50 p-4 text-sm">
      <div className="flex items-center justify-between gap-2">
        <div className="font-bold text-stone-900">
          Order Tracking{' '}
          <span className="font-mono text-xs font-normal text-stone-500">
            #{orderId.slice(0, 8)}
          </span>
        </div>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${badge.className}`}>
          {badge.label}
        </span>
      </div>

      {isCancelled ? (
        <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
          This order was cancelled.
        </div>
      ) : (
        <div className="mt-3 flex items-center gap-1">
          {STEPS.map((step, idx) => {
            const done = idx <= currentStepIdx;
            return (
              <div key={step} className="flex-1">
                <div
                  className={`h-2 rounded-full transition-colors ${
                    done ? 'bg-brand-500' : 'bg-stone-200'
                  }`}
                />
                <div
                  className={`mt-1 text-center text-[10px] font-medium ${
                    done ? 'text-stone-800' : 'text-stone-400'
                  }`}
                >
                  {STEP_LABELS[step]}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {order && (
        <div className="mt-3 flex items-center justify-between border-t border-stone-200 pt-2 text-xs text-stone-600">
          <span>Total: ₹{order.total}</span>
          <span>ETA: {order.etaMinutes} min</span>
        </div>
      )}

      {order && order.timeline.length > 0 && (
        <ul className="mt-2 space-y-1 border-t border-stone-200 pt-2 text-[11px] text-stone-500">
          {order.timeline.map((evt, i) => (
            <li key={`${evt.status}-${i}`} className="flex justify-between gap-2">
              <span className="font-medium text-stone-700">
                {STEP_LABELS[evt.status] ?? evt.status}
              </span>
              <span>{evt.note ?? ''}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
