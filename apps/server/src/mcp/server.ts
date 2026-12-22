import { getMenu, searchRestaurants, viewCart } from '@twiggy/core';
import { createMcpHandler, McpServer, type McpHttpHandler } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { AuthUser } from '../auth/store.js';
import type { CommerceStore } from '../commerce/store.js';

export interface TwiggyMcpOptions {
  commerceStore: CommerceStore;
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

function toolJsonResult<T extends object>(data: T) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
    structuredContent: data as Record<string, unknown>,
  };
}

function toolErrorResult(code: string, message: string, nextStep: string) {
  const payload = { ok: false, code, message, nextStep };
  return {
    isError: true as const,
    content: [{ type: 'text' as const, text: JSON.stringify(payload) }],
  };
}

/**
 * Creates the Streamable HTTP MCP handler for Twiggy using @modelcontextprotocol/server v2.
 * User identity is strictly read from validated authInfo injected by Hono's requireAuth middleware.
 */
export function createTwiggyMcpHandler(options: TwiggyMcpOptions): McpHttpHandler {
  const nowFn = options.now ?? (() => new Date());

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
          'Step 1 of ordering: Search open and closed restaurants and matching safe dishes in the authenticated user city. Prices are in INR (integer rupees) and max_eta_min is in minutes. Server enforces city, user diet profile, and user allergens automatically. Call get_menu or add_to_cart next.',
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
          return toolErrorResult('UNAUTHORIZED', 'Missing authenticated user.', 'Authenticate with a bearer token.');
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
          return toolErrorResult('UNAUTHORIZED', 'Missing authenticated user.', 'Authenticate with a bearer token.');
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
      'view_cart',
      {
        title: 'View Cart',
        description:
          'Inspect the authenticated user current cart, line items, subtotal, deliveryFee, total payable (in INR), ETA (in minutes), and persisted excludedAllergens. Call before modifying items or calling preview_order.',
        inputSchema: z.object({}),
        outputSchema: z.object({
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
        }),
        annotations: { readOnlyHint: true },
      },
      async () => {
        if (!user) {
          return toolErrorResult('UNAUTHORIZED', 'Missing authenticated user.', 'Authenticate with a bearer token.');
        }

        const cart = await viewCart(options.commerceStore, user, nowFn());
        return toolJsonResult(cart);
      },
    );

    return server;
  });
}
