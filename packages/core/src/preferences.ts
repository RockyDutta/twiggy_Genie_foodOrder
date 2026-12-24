import type { CatalogDish, CatalogRestaurant, CatalogUser } from './catalog.js';
import { isOpen } from './hours.js';
import type { OrderStatus } from './order.js';
import { assertDishAllowed } from './safety.js';

export interface PastOrderItem {
  dishId: string;
  dishName: string;
  quantity: number;
}

export interface PastOrderSummary {
  orderId: string;
  restaurantId: string;
  restaurantName?: string;
  status: OrderStatus;
  createdAt: Date;
  items: PastOrderItem[];
}

export interface UsualOrder {
  restaurantId: string;
  restaurantName?: string;
  count: number;
  lastOrderedAt: Date;
  items: PastOrderItem[];
}

export interface UsualOrderIssue {
  dishId: string;
  dishName: string;
  code: 'DISH_NOT_FOUND' | 'DIET_CONFLICT' | 'ALLERGEN_CONFLICT';
  message: string;
}

export interface UsualOrderValidationResult {
  safe: boolean;
  open: boolean;
  issues: UsualOrderIssue[];
}

function buildOrderSignature(items: readonly PastOrderItem[]): string {
  return [...items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((i) => `${i.dishId}:${i.quantity}`)
    .join('|');
}

/**
 * Derives the most repeated past (non-cancelled) order per restaurant for a single user.
 * Ties are broken by the most recent order timestamp.
 */
export function deriveUsualOrders(pastOrders: readonly PastOrderSummary[]): UsualOrder[] {
  const byRestaurant = new Map<
    string,
    Map<
      string,
      {
        restaurantName?: string;
        count: number;
        lastOrderedAt: Date;
        items: PastOrderItem[];
      }
    >
  >();

  for (const order of pastOrders) {
    if (order.status === 'CANCELLED' || order.items.length === 0) continue;

    const sig = buildOrderSignature(order.items);
    let sigMap = byRestaurant.get(order.restaurantId);
    if (!sigMap) {
      sigMap = new Map();
      byRestaurant.set(order.restaurantId, sigMap);
    }

    const existing = sigMap.get(sig);
    if (!existing) {
      sigMap.set(sig, {
        ...(order.restaurantName ? { restaurantName: order.restaurantName } : {}),
        count: 1,
        lastOrderedAt: order.createdAt,
        items: order.items.map((i) => ({ ...i })),
      });
    } else {
      existing.count += 1;
      if (order.createdAt.getTime() > existing.lastOrderedAt.getTime()) {
        existing.lastOrderedAt = order.createdAt;
        if (order.restaurantName) existing.restaurantName = order.restaurantName;
      }
    }
  }

  const results: UsualOrder[] = [];
  for (const [restaurantId, sigMap] of byRestaurant.entries()) {
    let best: UsualOrder | null = null;
    for (const candidate of sigMap.values()) {
      if (
        !best ||
        candidate.count > best.count ||
        (candidate.count === best.count &&
          candidate.lastOrderedAt.getTime() > best.lastOrderedAt.getTime())
      ) {
        best = {
          restaurantId,
          ...(candidate.restaurantName ? { restaurantName: candidate.restaurantName } : {}),
          count: candidate.count,
          lastOrderedAt: candidate.lastOrderedAt,
          items: candidate.items,
        };
      }
    }
    if (best) results.push(best);
  }

  return results.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return b.lastOrderedAt.getTime() - a.lastOrderedAt.getTime();
  });
}

/**
 * Re-validates a derived usual order against the current restaurant open status,
 * current menu dishes, and current user diet/allergen restrictions.
 */
export function validateUsualOrder(params: {
  user: CatalogUser;
  restaurant: CatalogRestaurant | null;
  dishes: readonly CatalogDish[];
  usual: UsualOrder;
  extraAllergens?: readonly string[];
  now?: Date;
}): UsualOrderValidationResult {
  const { user, restaurant, dishes, usual, extraAllergens, now = new Date() } = params;
  const open = restaurant ? isOpen(restaurant.openingHours, now) : false;
  const dishMap = new Map(dishes.map((d) => [d.id, d]));
  const issues: UsualOrderIssue[] = [];

  for (const item of usual.items) {
    const dish = dishMap.get(item.dishId);
    if (!dish) {
      issues.push({
        dishId: item.dishId,
        dishName: item.dishName,
        code: 'DISH_NOT_FOUND',
        message: `Dish "${item.dishName}" is no longer on the menu.`,
      });
      continue;
    }

    const safety = assertDishAllowed(user, dish, extraAllergens);
    if (!safety.ok) {
      issues.push({
        dishId: item.dishId,
        dishName: dish.name,
        code: safety.code,
        message: safety.message,
      });
    }
  }

  return {
    safe: open && issues.length === 0,
    open,
    issues,
  };
}
