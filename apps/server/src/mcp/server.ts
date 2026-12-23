import {
  addToCart,
  cancelOrder,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
} from '@twiggy/core';
import { createMcpHandler, McpServer, type McpHttpHandler } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { AuthUser } from '../auth/store.js';
import type { CommerceStore } from '../commerce/store.js';

export interface TwiggyMcpOptions {
  commerceStore: CommerceStore;
  orderStepSeconds?: number;
  now?: () => Date;
}

const safeDishSchema = z.object({
  id: z.string(),
  restaurantId: z.string(),
  name: z.string(),
  price: z.number(),
  veg: z.boolean(),
  containsEgg: z.boolean(),
  jain: z.boolean(),
  spice: z.number(),
  allergens: z.array(z.string()),
  prepMin: z.number(),
  rating: z.number(),
});

const cartOutputSchema = z.object({
  cartId: z.string(),
  restaurant: z
    .object({
      id: z.string(),
      name: z.string(),
      open: z.boolean(),
    })
    .nullable(),
  items: z.array(
    z.object({
      dishId: z.string(),
      name: z.string(),
      unitPrice: z.number(),
      quantity: z.number(),
      lineTotal: z.number(),
      prepMin: z.number(),
      allergens: z.array(z.string()),
    }),
  ),
  subtotal: z.number(),
  deliveryFee: z.number(),
  total: z.number(),
  etaMinutes: z.number(),
  excludedAllergens: z.array(z.string()),
});

function toolJsonResult<T extends object>(data: T) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
    structuredContent: data as Record<string, unknown>,
  };
}

function toolErrorResult(
  code: string,
  message: string,
  nextStep: string,
  extra?: Record<string, unknown>,
) {
  const payload = { ok: false, code, message, nextStep, ...extra };
  return {
    isError: true as const,
    content: [{ type: 'text' as const, text: JSON.stringify(payload) }],
  };
}

/**
 * Creates the Streamable HTTP MCP handler for Twiggy using @modelcontextprotocol/server v2.
 * Exposes all 8 typed tools; user identity comes strictly from validated authInfo.
 */
export function createTwiggyMcpHandler(options: TwiggyMcpOptions): McpHttpHandler {
  const nowFn = options.now ?? (() => new Date());
  const stepSeconds = options.orderStepSeconds ?? 30;

  return createMcpHandler((ctx) => {
    const user = ctx.authInfo?.extra?.user as AuthUser | undefined;
    const server = new McpServer({
      name: 'twiggy-mcp',
      version: '0.1.0',
    });

    server.registerTool(
      'search_restaurants',
      {
        title: 'Search Restaurants',
        description:
          'Step 1 of ordering: Search restaurants and matching safe dishes in the authenticated user city. Prices are in INR (integer rupees) and max_eta_min is in minutes. Server enforces city, user diet profile, and user allergens automatically. Call get_menu or add_to_cart next.',
        inputSchema: z.object({
          query: z.string().optional().describe('Optional dish, cuisine, or restaurant name query'),
          cuisine: z.string().optional().describe('Optional cuisine filter'),
          veg: z.boolean().optional().describe('If true, restrict to vegetarian dishes'),
          max_price: z.number().int().min(0).optional().describe('Max dish price in INR'),
          min_rating: z.number().min(0).max(5).optional().describe('Minimum restaurant rating (0-5)'),
          max_eta_min: z.number().int().min(1).optional().describe('Maximum ETA in minutes'),
          spice_min: z.number().int().min(0).optional().describe('Minimum spice level'),
          exclude_allergens: z
            .array(z.string())
            .optional()
            .describe('Additional allergens to exclude for this search'),
          limit: z.number().int().min(1).max(50).optional().describe('Max restaurants to return'),
        }),
        outputSchema: z.object({
          restaurants: z.array(
            z.object({
              id: z.string(),
              name: z.string(),
              city: z.string(),
              cuisine: z.string(),
              rating: z.number(),
              open: z.boolean(),
              etaMinutes: z.number(),
              dishes: z.array(safeDishSchema),
            }),
          ),
        }),
        annotations: { readOnlyHint: true },
      },
      async (args) => {
        if (!user) {
          return toolErrorResult(
            'UNAUTHORIZED',
            'Missing authenticated user.',
            'Authenticate with a bearer token.',
          );
        }

        const cityRestaurants = await options.commerceStore.listRestaurantsByCity(user.city);
        const cityDishes = await options.commerceStore.listDishesByRestaurantIds(
          cityRestaurants.map((r) => r.id),
        );

        const result = searchRestaurants({
          user,
          restaurants: cityRestaurants,
          dishes: cityDishes,
          filters: args,
          now: nowFn(),
        });

        return toolJsonResult(result);
      },
    );

    server.registerTool(
      'get_menu',
      {
        title: 'Get Restaurant Menu',
        description:
          'Step 2 of ordering: Fetch the menu for a restaurant in the user city. Unsafe dishes violating diet or allergens are hidden and counted in hiddenCount. Prices are in INR and ETA in minutes. Call add_to_cart next.',
        inputSchema: z.object({
          restaurant_id: z.string().min(1).describe('Target restaurant ID'),
          exclude_allergens: z
            .array(z.string())
            .optional()
            .describe('Additional allergens to exclude'),
        }),
        outputSchema: z.object({
          restaurant: z.object({
            id: z.string(),
            name: z.string(),
            city: z.string(),
            cuisine: z.string(),
            rating: z.number(),
            open: z.boolean(),
            etaMinutes: z.number(),
          }),
          dishes: z.array(safeDishSchema),
          hiddenCount: z.number().int(),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ restaurant_id, exclude_allergens }) => {
        if (!user) {
          return toolErrorResult(
            'UNAUTHORIZED',
            'Missing authenticated user.',
            'Authenticate with a bearer token.',
          );
        }

        const restaurant = await options.commerceStore.getRestaurantById(restaurant_id);
        if (!restaurant || restaurant.city.trim().toLowerCase() !== user.city.trim().toLowerCase()) {
          return toolErrorResult(
            'RESTAURANT_NOT_FOUND',
            `Restaurant "${restaurant_id}" was not found in your city (${user.city}).`,
            'Call search_restaurants to find a valid restaurant in your city.',
          );
        }

        const restaurantDishes = await options.commerceStore.getDishesByRestaurant(restaurant.id);
        const menu = getMenu({
          user,
          restaurant,
          dishes: restaurantDishes,
          excludeAllergens: exclude_allergens,
          now: nowFn(),
        });

        return toolJsonResult(menu);
      },
    );

    server.registerTool(
      'add_to_cart',
      {
        title: 'Add or Update Cart Item',
        description:
          'Step 3 of ordering: Add, set, remove (quantity=0), or atomically replace (replace_dish_id) a dish in the cart. Server enforces diet, allergens (including persisted exclude_allergens), open status, one restaurant per cart, and quantity limits (0-20). If DIFFERENT_RESTAURANT occurs, clear existing items with quantity=0 first. Call view_cart or preview_order next.',
        inputSchema: z.object({
          dish_id: z.string().min(1).describe('Dish ID to add, update, or remove'),
          quantity: z
            .number()
            .int()
            .min(0)
            .describe('Integer quantity (0 removes the item; max 20)'),
          mode: z
            .enum(['add', 'set'])
            .optional()
            .describe('add (default) increments existing quantity; set overwrites it'),
          replace_dish_id: z
            .string()
            .min(1)
            .optional()
            .describe('Existing dish ID in cart to atomically replace'),
          exclude_allergens: z
            .array(z.string())
            .optional()
            .describe('Extra allergens to exclude and persist on the cart'),
        }),
        outputSchema: cartOutputSchema,
        annotations: { readOnlyHint: false, destructiveHint: false },
      },
      async (args) => {
        if (!user) {
          return toolErrorResult(
            'UNAUTHORIZED',
            'Missing authenticated user.',
            'Authenticate with a bearer token.',
          );
        }

        const res = await addToCart(options.commerceStore, user, args, nowFn());
        if (!res.ok) {
          return toolErrorResult(res.code, res.message, res.nextStep);
        }
        return toolJsonResult(res.cart);
      },
    );

    server.registerTool(
      'view_cart',
      {
        title: 'View Cart',
        description:
          'Inspect the authenticated user current cart, line items, subtotal, deliveryFee, total payable (in INR), ETA (in minutes), and persisted excludedAllergens. Call before modifying items or calling preview_order.',
        inputSchema: z.object({}),
        outputSchema: cartOutputSchema,
        annotations: { readOnlyHint: true },
      },
      async () => {
        if (!user) {
          return toolErrorResult(
            'UNAUTHORIZED',
            'Missing authenticated user.',
            'Authenticate with a bearer token.',
          );
        }

        const cart = await viewCart(options.commerceStore, user, nowFn());
        return toolJsonResult(cart);
      },
    );

    server.registerTool(
      'preview_order',
      {
        title: 'Preview Order',
        description:
          'Step 4 of ordering: Re-checks diet, allergens, open status, budget (total payable in INR, fees included), and optional ETA limit (in minutes), and issues a single-use confirmation_id. Pass max_total only if the user explicitly stated a budget, and pass max_eta_min whenever the user specifies a delivery time limit (returns ETA_EXCEEDED if exceeded). If extra_confirmation_required is true (total > ₹2000), expect HIGH_VALUE_RECONFIRM on the first place_order call. Call place_order next.',
        inputSchema: z.object({
          max_total: z
            .number()
            .int()
            .min(0)
            .optional()
            .describe('Optional user-stated budget override in INR (total payable including fees)'),
          max_eta_min: z
            .number()
            .int()
            .min(1)
            .optional()
            .describe('Optional user-stated maximum delivery ETA in minutes'),
        }),
        outputSchema: z.object({
          ok: z.literal(true),
          confirmation_id: z.string(),
          expires_at: z.string(),
          extra_confirmation_required: z.boolean(),
          summary: z.object({
            restaurant: z.object({ id: z.string(), name: z.string() }),
            items: cartOutputSchema.shape.items,
            subtotal: z.number(),
            deliveryFee: z.number(),
            total: z.number(),
            etaMinutes: z.number(),
            allergensChecked: z.array(z.string()),
          }),
        }),
        annotations: { readOnlyHint: false, destructiveHint: false },
      },
      async (args) => {
        if (!user) {
          return toolErrorResult(
            'UNAUTHORIZED',
            'Missing authenticated user.',
            'Authenticate with a bearer token.',
          );
        }

        const res = await previewOrder(options.commerceStore, user, args, nowFn());
        if (!res.ok) {
          return toolErrorResult(res.code, res.message, res.nextStep);
        }
        return toolJsonResult(res);
      },
    );

    server.registerTool(
      'place_order',
      {
        title: 'Place Order',
        description:
          'Step 5 of ordering (destructive): Places the order using a valid, unexpired, unused confirmation_id from preview_order. If total > ₹2000, the first call returns HIGH_VALUE_RECONFIRM with a new_confirmation_id; confirm again with the user and call place_order with that new_confirmation_id. On CART_CHANGED or CONFIRMATION_EXPIRED, call preview_order again.',
        inputSchema: z.object({
          confirmation_id: z
            .string()
            .optional()
            .describe('Confirmation ID returned by preview_order (or new_confirmation_id after HIGH_VALUE_RECONFIRM)'),
        }),
        outputSchema: z.object({
          ok: z.literal(true),
          order_id: z.string(),
          status: z.string(),
          total: z.number(),
          etaMinutes: z.number(),
        }),
        annotations: { destructiveHint: true },
      },
      async (args) => {
        if (!user) {
          return toolErrorResult(
            'UNAUTHORIZED',
            'Missing authenticated user.',
            'Authenticate with a bearer token.',
          );
        }

        const res = await placeOrder(
          options.commerceStore,
          user,
          args,
          nowFn(),
          undefined,
          stepSeconds,
        );
        if (!res.ok) {
          return toolErrorResult(
            res.code,
            res.message,
            res.nextStep,
            res.new_confirmation_id ? { new_confirmation_id: res.new_confirmation_id } : undefined,
          );
        }
        return toolJsonResult(res);
      },
    );

    server.registerTool(
      'track_order',
      {
        title: 'Track Order',
        description:
          'Fetch the live status, total (INR), ETA (minutes), and chronological event timeline for an order owned by the authenticated user.',
        inputSchema: z.object({
          order_id: z.string().min(1).describe('Order ID returned by place_order'),
        }),
        outputSchema: z.object({
          ok: z.literal(true),
          order: z.object({
            id: z.string(),
            status: z.string(),
            total: z.number(),
            etaMinutes: z.number(),
            nextTransitionAt: z.string().nullable(),
            timeline: z.array(
              z.object({
                status: z.string(),
                note: z.string().nullable(),
                createdAt: z.string(),
              }),
            ),
          }),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ order_id }) => {
        if (!user) {
          return toolErrorResult(
            'UNAUTHORIZED',
            'Missing authenticated user.',
            'Authenticate with a bearer token.',
          );
        }

        const res = await trackOrder(options.commerceStore, user.id, order_id);
        if (!res.ok) {
          return toolErrorResult(res.code, res.message, res.nextStep);
        }
        return toolJsonResult(res);
      },
    );

    server.registerTool(
      'cancel_order',
      {
        title: 'Cancel Order',
        description:
          'Cancel an order owned by the authenticated user (destructive). Only allowed while order status is PLACED or ACCEPTED; later states return ORDER_CANNOT_CANCEL.',
        inputSchema: z.object({
          order_id: z.string().min(1).describe('Order ID to cancel'),
        }),
        outputSchema: z.object({
          ok: z.literal(true),
          order_id: z.string(),
          status: z.literal('CANCELLED'),
        }),
        annotations: { destructiveHint: true },
      },
      async ({ order_id }) => {
        if (!user) {
          return toolErrorResult(
            'UNAUTHORIZED',
            'Missing authenticated user.',
            'Authenticate with a bearer token.',
          );
        }

        const res = await cancelOrder(options.commerceStore, user.id, order_id, nowFn());
        if (!res.ok) {
          return toolErrorResult(res.code, res.message, res.nextStep);
        }
        return toolJsonResult(res);
      },
    );

    return server;
  });
}
