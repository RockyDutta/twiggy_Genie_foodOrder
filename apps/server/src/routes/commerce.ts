import {
  addToCart,
  cancelOrder,
  deriveUsualOrders,
  getMenu,
  getTimeOfDaySuggestions,
  previewOrder,
  placeOrder,
  searchRestaurants,
  trackOrder,
  validateUsualOrder,
  viewCart,
} from '@twiggy/core';
import { Hono, type MiddlewareHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';
import type { CommerceStore } from '../commerce/store.js';
import { jsonError } from '../middleware/error.js';
import type { AppVariables } from '../middleware/requireAuth.js';

function mapCoreErrorStatus(code: string): ContentfulStatusCode {
  switch (code) {
    case 'DISH_NOT_FOUND':
    case 'RESTAURANT_NOT_FOUND':
    case 'ORDER_NOT_FOUND':
    case 'CONFIRMATION_NOT_FOUND':
      return 404;
    case 'DIFFERENT_RESTAURANT':
    case 'RESTAURANT_CLOSED':
    case 'CART_CHANGED':
    case 'HIGH_VALUE_RECONFIRM':
    case 'ORDER_CANNOT_CANCEL':
    case 'CONFIRMATION_USED':
    case 'CONFIRMATION_EXPIRED':
      return 409;
    case 'DIET_CONFLICT':
    case 'ALLERGEN_CONFLICT':
    case 'BUDGET_EXCEEDED':
    case 'ETA_EXCEEDED':
    case 'CITY_MISMATCH':
      return 422;
    default:
      return 400;
  }
}

const searchQuerySchema = z.object({
  query: z.string().optional(),
  cuisine: z.string().optional(),
  veg: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  max_price: z.coerce.number().int().min(0).optional(),
  min_rating: z.coerce.number().min(0).max(5).optional(),
  max_eta_min: z.coerce.number().int().min(1).optional(),
  spice_min: z.coerce.number().int().min(0).optional(),
  exclude_allergens: z
    .string()
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

const menuQuerySchema = z.object({
  exclude_allergens: z
    .string()
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .optional(),
});

const addToCartBodySchema = z.object({
  dish_id: z.string().min(1),
  quantity: z.number().int().min(0),
  mode: z.enum(['add', 'set']).optional(),
  replace_dish_id: z.string().min(1).optional(),
  exclude_allergens: z.array(z.string()).optional(),
});

const previewOrderBodySchema = z.object({
  max_total: z.number().int().min(0).optional(),
  max_eta_min: z.number().int().min(1).optional(),
});

const placeOrderBodySchema = z.object({
  confirmation_id: z.string().optional(),
});

export interface CommerceRouterOptions {
  commerceStore: CommerceStore;
  requireAuth: MiddlewareHandler<{ Variables: AppVariables }>;
  orderStepSeconds?: number;
  streamPollMs?: number;
  now?: () => Date;
}

const FINAL_ORDER_STATUSES = new Set(['DELIVERED', 'CANCELLED']);

function formatSseEvent(event: string, data: unknown): Uint8Array {
  return new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/**
 * Thin Zod-validated REST wrappers around packages/core commerce functions.
 */
export function createCommerceRouter(
  options: CommerceRouterOptions,
): Hono<{ Variables: AppVariables }> {
  const router = new Hono<{ Variables: AppVariables }>();
  const nowFn = options.now ?? (() => new Date());
  const stepSeconds = options.orderStepSeconds ?? 30;
  const streamPollMs = options.streamPollMs ?? 1000;

  router.use('/api/restaurants*', options.requireAuth);
  router.use('/api/cart*', options.requireAuth);
  router.use('/api/orders*', options.requireAuth);
  router.use('/api/preferences*', options.requireAuth);

  router.get('/api/restaurants', async (c) => {
    const parsed = searchQuerySchema.safeParse(c.req.query());
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues.map((i) => `${i.path.join('.') || 'query'}: ${i.message}`).join('; '),
      );
    }

    const user = c.get('user');
    const cityRestaurants = await options.commerceStore.listRestaurantsByCity(user.city);
    const cityDishes = await options.commerceStore.listDishesByRestaurantIds(
      cityRestaurants.map((r) => r.id),
    );

    const result = searchRestaurants({
      user,
      restaurants: cityRestaurants,
      dishes: cityDishes,
      filters: parsed.data,
      now: nowFn(),
    });

    return c.json(result);
  });

  router.get('/api/restaurants/:id/menu', async (c) => {
    const parsed = menuQuerySchema.safeParse(c.req.query());
    if (!parsed.success) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid query parameters.');
    }

    const user = c.get('user');
    const restaurant = await options.commerceStore.getRestaurantById(c.req.param('id'));
    if (!restaurant || restaurant.city.trim().toLowerCase() !== user.city.trim().toLowerCase()) {
      return jsonError(c, 404, 'RESTAURANT_NOT_FOUND', 'Restaurant was not found in your city.');
    }

    const restaurantDishes = await options.commerceStore.getDishesByRestaurant(restaurant.id);
    const menu = getMenu({
      user,
      restaurant,
      dishes: restaurantDishes,
      excludeAllergens: parsed.data.exclude_allergens,
      now: nowFn(),
    });

    return c.json(menu);
  });

  router.get('/api/cart', async (c) => {
    const cart = await viewCart(options.commerceStore, c.get('user'), nowFn());
    return c.json({ cart });
  });

  router.post('/api/cart/items', async (c) => {
    const rawBody = await c.req.json().catch(() => null);
    const parsed = addToCartBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
      );
    }

    const res = await addToCart(options.commerceStore, c.get('user'), parsed.data, nowFn());
    if (!res.ok) {
      return jsonError(c, mapCoreErrorStatus(res.code), res.code, res.message, res.nextStep);
    }

    return c.json({ cart: res.cart });
  });

  router.post('/api/orders/preview', async (c) => {
    const rawBody = await c.req.json().catch(() => ({}));
    const parsed = previewOrderBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
      );
    }

    const res = await previewOrder(options.commerceStore, c.get('user'), parsed.data, nowFn());
    if (!res.ok) {
      return jsonError(c, mapCoreErrorStatus(res.code), res.code, res.message, res.nextStep);
    }

    return c.json(res);
  });

  router.post('/api/orders', async (c) => {
    const rawBody = await c.req.json().catch(() => ({}));
    const parsed = placeOrderBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(c, 400, 'VALIDATION_ERROR', 'Invalid order placement payload.');
    }

    const res = await placeOrder(
      options.commerceStore,
      c.get('user'),
      parsed.data,
      nowFn(),
      undefined,
      stepSeconds,
    );
    if (!res.ok) {
      const status = mapCoreErrorStatus(res.code);
      return c.json(
        {
          error: {
            code: res.code,
            message: res.message,
            nextStep: res.nextStep,
            ...(res.new_confirmation_id
              ? { new_confirmation_id: res.new_confirmation_id }
              : {}),
          },
        },
        status,
      );
    }

    return c.json(res, 201);
  });

  router.get('/api/orders', async (c) => {
    const list = await options.commerceStore.listOrdersByUser(c.get('userId'));
    return c.json({ orders: list });
  });

  router.get('/api/preferences/usual', async (c) => {
    const user = c.get('user');
    const pastOrders = options.commerceStore.listOrdersWithItemsByUser
      ? await options.commerceStore.listOrdersWithItemsByUser(user.id)
      : [];
    const usuals = deriveUsualOrders(pastOrders);
    const enriched = [];

    for (const usual of usuals) {
      const restaurant = await options.commerceStore.getRestaurantById(usual.restaurantId);
      const restDishes = restaurant
        ? await options.commerceStore.getDishesByRestaurant(restaurant.id)
        : [];
      const validation = validateUsualOrder({
        user,
        restaurant,
        dishes: restDishes,
        usual,
        now: nowFn(),
      });
      enriched.push({
        ...usual,
        lastOrderedAt: usual.lastOrderedAt.toISOString(),
        ...validation,
      });
    }

    return c.json({ usualOrders: enriched });
  });

  router.get('/api/suggestions/time-of-day', (c) => {
    return c.json(getTimeOfDaySuggestions(nowFn()));
  });

  router.get('/api/orders/:id', async (c) => {
    const res = await trackOrder(options.commerceStore, c.get('userId'), c.req.param('id'));
    if (!res.ok) {
      return jsonError(c, mapCoreErrorStatus(res.code), res.code, res.message, res.nextStep);
    }
    return c.json(res);
  });

  router.get('/api/orders/:id/stream', async (c) => {
    const userId = c.get('userId');
    const orderId = c.req.param('id');
    const initial = await trackOrder(options.commerceStore, userId, orderId);
    if (!initial.ok) {
      return jsonError(c, mapCoreErrorStatus(initial.code), initial.code, initial.message, initial.nextStep);
    }

    const abortSignal = c.req.raw.signal;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        let lastStatus = '';
        let lastTimelineLen = -1;
        let timer: ReturnType<typeof setInterval> | null = null;

        const cleanup = () => {
          if (timer) {
            clearInterval(timer);
            timer = null;
          }
          if (!closed) {
            closed = true;
            try {
              controller.close();
            } catch {
              // Stream may already be closed
            }
          }
        };

        const emitOrder = (order: {
          id: string;
          status: string;
          total: number;
          etaMinutes: number;
          nextTransitionAt: string | null;
          timeline: Array<{ status: string; note: string | null; createdAt: string }>;
        }) => {
          if (closed) return;
          if (order.status !== lastStatus || order.timeline.length !== lastTimelineLen) {
            lastStatus = order.status;
            lastTimelineLen = order.timeline.length;
            controller.enqueue(formatSseEvent('status', order));
          }
          if (FINAL_ORDER_STATUSES.has(order.status)) {
            controller.enqueue(formatSseEvent('done', { id: order.id, status: order.status }));
            cleanup();
          }
        };

        abortSignal.addEventListener('abort', cleanup, { once: true });

        emitOrder(initial.order);
        if (closed) return;

        timer = setInterval(() => {
          void trackOrder(options.commerceStore, userId, orderId)
            .then((next) => {
              if (!next.ok) {
                if (!closed) {
                  controller.enqueue(
                    formatSseEvent('error', { code: next.code, message: next.message }),
                  );
                }
                cleanup();
                return;
              }
              emitOrder(next.order);
            })
            .catch(() => {
              cleanup();
            });
        }, streamPollMs);
      },
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    });
  });

  router.post('/api/orders/:id/cancel', async (c) => {
    const res = await cancelOrder(
      options.commerceStore,
      c.get('userId'),
      c.req.param('id'),
      nowFn(),
    );
    if (!res.ok) {
      return jsonError(c, mapCoreErrorStatus(res.code), res.code, res.message, res.nextStep);
    }
    return c.json(res);
  });

  return router;
}
