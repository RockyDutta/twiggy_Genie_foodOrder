import type {
  CartItemRecord,
  CartRecord,
  CartStore,
  CartTx,
  CatalogDish,
  CatalogRestaurant,
  ConfirmationRecord,
  CreateOrderInput,
  LifecycleStore,
  LifecycleTx,
  OrderEventRecord,
  OrderRecord,
  OrderStatus,
  OrderStore,
  OrderTx,
  PastOrderSummary,
} from '@twiggy/core';
import {
  cartItems,
  carts,
  confirmations,
  type Database,
  dishes,
  orderEvents,
  orderItems,
  orders,
  restaurants,
} from '@twiggy/db';
import { and, desc, eq, gt, inArray, isNull, lte, ne, sql } from 'drizzle-orm';

export interface CommerceStore extends CartStore, OrderStore, LifecycleStore {
  withTransaction<T>(fn: (tx: CartTx & OrderTx & LifecycleTx) => Promise<T>): Promise<T>;
  listRestaurantsByCity(city: string): Promise<CatalogRestaurant[]>;
  listDishesByRestaurantIds(restaurantIds: string[]): Promise<CatalogDish[]>;
  getRestaurantById(restaurantId: string): Promise<CatalogRestaurant | null>;
  getDishesByRestaurant(restaurantId: string): Promise<CatalogDish[]>;
  listOrdersByUser(userId: string): Promise<OrderRecord[]>;
  listOrdersWithItemsByUser?(userId: string): Promise<PastOrderSummary[]>;
}

/**
 * Drizzle-backed CommerceStore executing Cart, Order, and Lifecycle operations inside Postgres transactions.
 */
export function createDrizzleCommerceStore(db: Database): CommerceStore {
  type DbTx = Parameters<Parameters<Database['transaction']>[0]>[0] | Database;

  function makeTx(tx: DbTx): CartTx & OrderTx & LifecycleTx {
    return {
      async getOrCreateCart(userId: string): Promise<CartRecord> {
        const [existing] = await tx
          .select()
          .from(carts)
          .where(eq(carts.userId, userId))
          .limit(1);
        if (existing) {
          return existing;
        }
        const [created] = await tx
          .insert(carts)
          .values({ userId, restaurantId: null, excludedAllergens: [] })
          .returning();
        if (!created) throw new Error('Failed to create cart');
        return created;
      },

      async getCartItems(cartId: string): Promise<CartItemRecord[]> {
        return tx
          .select({ dishId: cartItems.dishId, quantity: cartItems.quantity })
          .from(cartItems)
          .where(eq(cartItems.cartId, cartId));
      },

      async upsertCartItem(cartId: string, dishId: string, quantity: number): Promise<void> {
        await tx
          .insert(cartItems)
          .values({ cartId, dishId, quantity })
          .onConflictDoUpdate({
            target: [cartItems.cartId, cartItems.dishId],
            set: { quantity },
          });
      },

      async deleteCartItem(cartId: string, dishId: string): Promise<void> {
        await tx
          .delete(cartItems)
          .where(and(eq(cartItems.cartId, cartId), eq(cartItems.dishId, dishId)));
      },

      async updateCart(
        cartId: string,
        patch: { restaurantId?: string | null; excludedAllergens?: string[] },
      ): Promise<void> {
        await tx
          .update(carts)
          .set({ ...patch, updatedAt: new Date() })
          .where(eq(carts.id, cartId));
      },

      async clearCart(cartId: string): Promise<void> {
        await tx.delete(cartItems).where(eq(cartItems.cartId, cartId));
        await tx
          .update(carts)
          .set({ restaurantId: null, updatedAt: new Date() })
          .where(eq(carts.id, cartId));
      },

      async getDishById(dishId: string): Promise<CatalogDish | null> {
        const [row] = await tx.select().from(dishes).where(eq(dishes.id, dishId)).limit(1);
        return row ?? null;
      },

      async getRestaurantById(restaurantId: string): Promise<CatalogRestaurant | null> {
        const [row] = await tx
          .select()
          .from(restaurants)
          .where(eq(restaurants.id, restaurantId))
          .limit(1);
        return row ?? null;
      },

      async createConfirmation(record: ConfirmationRecord): Promise<void> {
        await tx.insert(confirmations).values({
          id: record.id,
          userId: record.userId,
          cartHash: record.cartHash,
          total: record.total,
          expiresAt: record.expiresAt,
          usedAt: record.usedAt,
          secondStepRequired: record.secondStepRequired,
          parentConfirmationId: record.parentConfirmationId,
        });
      },

      async getConfirmationById(id: string): Promise<ConfirmationRecord | null> {
        const [row] = await tx
          .select()
          .from(confirmations)
          .where(eq(confirmations.id, id))
          .limit(1);
        return row ?? null;
      },

      async claimConfirmation(id: string, userId: string, now: Date): Promise<boolean> {
        const claimed = await tx
          .update(confirmations)
          .set({ usedAt: now })
          .where(
            and(
              eq(confirmations.id, id),
              eq(confirmations.userId, userId),
              isNull(confirmations.usedAt),
              gt(confirmations.expiresAt, now),
            ),
          )
          .returning({ id: confirmations.id });

        return claimed.length === 1;
      },

      async createOrder(input: CreateOrderInput): Promise<void> {
        await tx.insert(orders).values({
          id: input.id,
          userId: input.userId,
          restaurantId: input.restaurantId,
          status: input.status,
          subtotal: input.subtotal,
          deliveryFee: input.deliveryFee,
          total: input.total,
          etaMinutes: input.etaMinutes,
          nextTransitionAt: input.nextTransitionAt,
        });

        if (input.items.length > 0) {
          await tx.insert(orderItems).values(
            input.items.map((item) => ({
              orderId: input.id,
              dishId: item.dishId,
              dishNameSnapshot: item.dishNameSnapshot,
              unitPriceSnapshot: item.unitPriceSnapshot,
              quantity: item.quantity,
            })),
          );
        }

        await tx.insert(orderEvents).values({
          orderId: input.id,
          status: input.status,
          note: input.eventNote,
        });
      },

      async getOrderById(orderId: string): Promise<OrderRecord | null> {
        const [row] = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1);
        return row ?? null;
      },

      async getOrderEvents(orderId: string): Promise<OrderEventRecord[]> {
        return tx.select().from(orderEvents).where(eq(orderEvents.orderId, orderId));
      },

      async getDueOrders(now: Date): Promise<OrderRecord[]> {
        return tx
          .select()
          .from(orders)
          .where(
            and(
              lte(orders.nextTransitionAt, now),
              ne(orders.status, 'DELIVERED'),
              ne(orders.status, 'CANCELLED'),
            ),
          );
      },

      async updateOrderStatus(params: {
        orderId: string;
        expectedStatus: OrderStatus;
        nextStatus: OrderStatus;
        nextTransitionAt: Date | null;
        now: Date;
      }): Promise<boolean> {
        const updated = await tx
          .update(orders)
          .set({
            status: params.nextStatus,
            nextTransitionAt: params.nextTransitionAt,
            updatedAt: params.now,
          })
          .where(and(eq(orders.id, params.orderId), eq(orders.status, params.expectedStatus)))
          .returning({ id: orders.id });

        return updated.length === 1;
      },

      async appendOrderEvent(event: {
        orderId: string;
        status: OrderStatus;
        note: string;
        now: Date;
      }): Promise<void> {
        await tx.insert(orderEvents).values({
          orderId: event.orderId,
          status: event.status,
          note: event.note,
          createdAt: event.now,
        });
      },
    };
  }

  return {
    async withTransaction<T>(fn: (tx: CartTx & OrderTx & LifecycleTx) => Promise<T>): Promise<T> {
      return db.transaction(async (tx) => fn(makeTx(tx)));
    },

    async listRestaurantsByCity(city: string): Promise<CatalogRestaurant[]> {
      return db
        .select()
        .from(restaurants)
        .where(sql`lower(trim(${restaurants.city})) = ${city.trim().toLowerCase()}`);
    },

    async listDishesByRestaurantIds(restaurantIds: string[]): Promise<CatalogDish[]> {
      if (restaurantIds.length === 0) return [];
      return db.select().from(dishes).where(inArray(dishes.restaurantId, restaurantIds));
    },

    async getRestaurantById(restaurantId: string): Promise<CatalogRestaurant | null> {
      const [row] = await db
        .select()
        .from(restaurants)
        .where(eq(restaurants.id, restaurantId))
        .limit(1);
      return row ?? null;
    },

    async getDishesByRestaurant(restaurantId: string): Promise<CatalogDish[]> {
      return db.select().from(dishes).where(eq(dishes.restaurantId, restaurantId));
    },

    async listOrdersByUser(userId: string): Promise<OrderRecord[]> {
      return db
        .select()
        .from(orders)
        .where(eq(orders.userId, userId))
        .orderBy(desc(orders.createdAt));
    },

    async listOrdersWithItemsByUser(userId: string): Promise<PastOrderSummary[]> {
      const userOrders = await db
        .select({
          orderId: orders.id,
          restaurantId: orders.restaurantId,
          restaurantName: restaurants.name,
          status: orders.status,
          createdAt: orders.createdAt,
        })
        .from(orders)
        .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
        .where(eq(orders.userId, userId))
        .orderBy(desc(orders.createdAt));

      if (userOrders.length === 0) return [];
      const orderIds = userOrders.map((o) => o.orderId);
      const itemRows = await db
        .select({
          orderId: orderItems.orderId,
          dishId: orderItems.dishId,
          dishName: orderItems.dishNameSnapshot,
          quantity: orderItems.quantity,
        })
        .from(orderItems)
        .where(inArray(orderItems.orderId, orderIds));

      return userOrders.map((o) => ({
        orderId: o.orderId,
        restaurantId: o.restaurantId,
        restaurantName: o.restaurantName,
        status: o.status,
        createdAt: o.createdAt,
        items: itemRows
          .filter((i) => i.orderId === o.orderId)
          .map((i) => ({ dishId: i.dishId, dishName: i.dishName, quantity: i.quantity })),
      }));
    },
  };
}
