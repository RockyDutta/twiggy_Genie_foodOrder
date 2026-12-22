import {
  advanceDueOrders,
  type LifecycleStore,
  type OrderTransitionNotification,
} from '@twiggy/core';

export interface OrderSimulatorOptions {
  store: LifecycleStore;
  stepSeconds: number;
  intervalMs?: number;
  onTransitions?: (transitions: OrderTransitionNotification[]) => void;
  onError?: (err: unknown) => void;
}

export interface OrderSimulatorHandle {
  stop: () => void;
  tick: () => Promise<OrderTransitionNotification[]>;
}

/**
 * Starts a background interval that periodically advances due orders.
 */
export function startOrderSimulator(options: OrderSimulatorOptions): OrderSimulatorHandle {
  const intervalMs = options.intervalMs ?? Math.min(1000, Math.max(100, options.stepSeconds * 500));
  let running = false;

  const tick = async (): Promise<OrderTransitionNotification[]> => {
    if (running) return [];
    running = true;
    try {
      const transitions = await advanceDueOrders(
        options.store,
        new Date(),
        options.stepSeconds,
      );
      if (transitions.length > 0 && options.onTransitions) {
        options.onTransitions(transitions);
      }
      return transitions;
    } catch (err) {
      options.onError?.(err);
      return [];
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    void tick();
  }, intervalMs);
  timer.unref?.();

  return {
    stop: () => clearInterval(timer),
    tick,
  };
}
