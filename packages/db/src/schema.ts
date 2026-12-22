import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const DIET_VALUES = ['jain', 'veg', 'eggetarian', 'nonveg'] as const;
export type DietProfile = (typeof DIET_VALUES)[number];

export const ORDER_STATUS_VALUES = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
] as const;
export type OrderStatus = (typeof ORDER_STATUS_VALUES)[number];

export const CHAT_ROLE_VALUES = ['user', 'assistant', 'system', 'tool'] as const;
export type ChatRole = (typeof CHAT_ROLE_VALUES)[number];

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    diet: text('diet').$type<DietProfile>().notNull().default('nonveg'),
    allergens: jsonb('allergens').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    defaultBudget: integer('default_budget'),
    city: text('city').notNull(),
    address: text('address'),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    check('users_diet_check', sql`${t.diet} IN ('jain', 'veg', 'eggetarian', 'nonveg')`),
    check(
      'users_default_budget_check',
      sql`${t.defaultBudget} IS NULL OR ${t.defaultBudget} >= 0`,
    ),
  ],
);

export const apiTokens = pgTable(
  'api_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('api_tokens_user_id_idx').on(t.userId)],
);

export const restaurants = pgTable(
  'restaurants',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    city: text('city').notNull(),
    cuisine: text('cuisine').notNull(),
    rating: doublePrecision('rating').notNull(),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    openingHours: jsonb('opening_hours').$type<Record<string, unknown>>().notNull(),
    description: text('description').notNull().default(''),
  },
  (t) => [
    index('restaurants_city_idx').on(t.city),
    index('restaurants_cuisine_idx').on(t.cuisine),
    check('restaurants_rating_check', sql`${t.rating} >= 0 AND ${t.rating} <= 5`),
  ],
);

export const dishes = pgTable(
  'dishes',
  {
    id: text('id').primaryKey(),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    price: integer('price').notNull(),
    veg: boolean('veg').notNull(),
    containsEgg: boolean('contains_egg').notNull().default(false),
    jain: boolean('jain').notNull().default(false),
    spice: integer('spice').notNull().default(0),
    allergens: jsonb('allergens').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    prepMin: integer('prep_min').notNull(),
    rating: doublePrecision('rating').notNull().default(0),
  },
  (t) => [
    index('dishes_restaurant_id_idx').on(t.restaurantId),
    check('dishes_price_check', sql`${t.price} >= 0`),
    check('dishes_spice_check', sql`${t.spice} >= 0`),
    check('dishes_prep_min_check', sql`${t.prepMin} >= 0`),
    check('dishes_rating_check', sql`${t.rating} >= 0 AND ${t.rating} <= 5`),
  ],
);

export const carts = pgTable('carts', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  restaurantId: text('restaurant_id').references(() => restaurants.id, {
    onDelete: 'set null',
  }),
  excludedAllergens: jsonb('excluded_allergens')
    .$type<string[]>()
    .notNull()
    .default(sql`'[]'::jsonb`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const cartItems = pgTable(
  'cart_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    cartId: uuid('cart_id')
      .notNull()
      .references(() => carts.id, { onDelete: 'cascade' }),
    dishId: text('dish_id')
      .notNull()
      .references(() => dishes.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull(),
  },
  (t) => [
    index('cart_items_cart_id_idx').on(t.cartId),
    uniqueIndex('cart_items_cart_dish_uidx').on(t.cartId, t.dishId),
    check('cart_items_quantity_check', sql`${t.quantity} > 0`),
  ],
);

export const confirmations = pgTable(
  'confirmations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    cartHash: text('cart_hash').notNull(),
    total: integer('total').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    secondStepRequired: boolean('second_step_required').notNull().default(false),
    parentConfirmationId: uuid('parent_confirmation_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('confirmations_user_id_idx').on(t.userId),
    check('confirmations_total_check', sql`${t.total} >= 0`),
  ],
);

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id),
    status: text('status').$type<OrderStatus>().notNull().default('PLACED'),
    subtotal: integer('subtotal').notNull(),
    deliveryFee: integer('delivery_fee').notNull(),
    total: integer('total').notNull(),
    etaMinutes: integer('eta_minutes').notNull(),
    nextTransitionAt: timestamp('next_transition_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('orders_user_id_idx').on(t.userId),
    index('orders_status_idx').on(t.status),
    index('orders_next_transition_at_idx').on(t.nextTransitionAt),
    check(
      'orders_status_check',
      sql`${t.status} IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED')`,
    ),
    check('orders_subtotal_check', sql`${t.subtotal} >= 0`),
    check('orders_delivery_fee_check', sql`${t.deliveryFee} >= 0`),
    check('orders_total_check', sql`${t.total} >= 0`),
    check('orders_eta_minutes_check', sql`${t.etaMinutes} >= 0`),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    dishId: text('dish_id')
      .notNull()
      .references(() => dishes.id),
    dishNameSnapshot: text('dish_name_snapshot').notNull(),
    unitPriceSnapshot: integer('unit_price_snapshot').notNull(),
    quantity: integer('quantity').notNull(),
  },
  (t) => [
    index('order_items_order_id_idx').on(t.orderId),
    check('order_items_unit_price_check', sql`${t.unitPriceSnapshot} >= 0`),
    check('order_items_quantity_check', sql`${t.quantity} > 0`),
  ],
);

export const orderEvents = pgTable(
  'order_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    status: text('status').$type<OrderStatus>().notNull(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('order_events_order_id_idx').on(t.orderId)],
);

export const chatSessions = pgTable(
  'chat_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sessionRestrictions: jsonb('session_restrictions')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('chat_sessions_user_id_idx').on(t.userId)],
);

export const chatMessages = pgTable(
  'chat_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => chatSessions.id, { onDelete: 'cascade' }),
    role: text('role').$type<ChatRole>().notNull(),
    content: text('content').notNull(),
    toolCalls: jsonb('tool_calls').$type<unknown[] | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('chat_messages_session_id_idx').on(t.sessionId),
    check(
      'chat_messages_role_check',
      sql`${t.role} IN ('user', 'assistant', 'system', 'tool')`,
    ),
  ],
);
