import { describe, expect, it } from 'vitest';
import type { CatalogDish, CatalogRestaurant } from './catalog.js';
import {
  deriveUsualOrders,
  validateUsualOrder,
  type PastOrderSummary,
} from './preferences.js';

const openNow = new Date(Date.UTC(2026, 11, 22, 7, 30)); // 13:00 IST

const restaurant: CatalogRestaurant = {
  id: 'R001',
  name: 'Chaat Hub 1',
  city: 'Bengaluru',
  cuisine: 'South Indian',
  rating: 4.5,
  lat: 12.97,
  lng: 77.59,
  openingHours: { open: '10:00', close: '23:00', is_open: true },
};

const dishes: CatalogDish[] = [
  {
    id: 'D0001',
    restaurantId: 'R001',
    name: 'Mysore Masala Dosa',
    price: 343,
    veg: true,
    containsEgg: false,
    jain: false,
    spice: 4,
    allergens: [],
    prepMin: 10,
    rating: 4.1,
  },
  {
    id: 'D0010',
    restaurantId: 'R001',
    name: 'Lemon Rice',
    price: 228,
    veg: true,
    containsEgg: false,
    jain: true,
    spice: 2,
    allergens: ['peanut'],
    prepMin: 25,
    rating: 3.9,
  },
];

describe('deriveUsualOrders', () => {
  it('picks the most repeated non-cancelled order per restaurant and breaks ties by recency', () => {
    const orders: PastOrderSummary[] = [
      {
        orderId: 'o1',
        restaurantId: 'R001',
        restaurantName: 'Chaat Hub 1',
        status: 'DELIVERED',
        createdAt: new Date('2026-12-20T10:00:00Z'),
        items: [{ dishId: 'D0001', dishName: 'Mysore Masala Dosa', quantity: 1 }],
      },
      {
        orderId: 'o2',
        restaurantId: 'R001',
        restaurantName: 'Chaat Hub 1',
        status: 'DELIVERED',
        createdAt: new Date('2026-12-21T10:00:00Z'),
        items: [{ dishId: 'D0001', dishName: 'Mysore Masala Dosa', quantity: 1 }],
      },
      {
        orderId: 'o3',
        restaurantId: 'R001',
        restaurantName: 'Chaat Hub 1',
        status: 'CANCELLED',
        createdAt: new Date('2026-12-22T10:00:00Z'),
        items: [{ dishId: 'D0010', dishName: 'Lemon Rice', quantity: 3 }],
      },
      {
        orderId: 'o4',
        restaurantId: 'R001',
        restaurantName: 'Chaat Hub 1',
        status: 'DELIVERED',
        createdAt: new Date('2026-12-22T11:00:00Z'),
        items: [{ dishId: 'D0010', dishName: 'Lemon Rice', quantity: 1 }],
      },
    ];

    const usuals = deriveUsualOrders(orders);
    expect(usuals).toHaveLength(1);
    expect(usuals[0]?.count).toBe(2);
    expect(usuals[0]?.items[0]?.dishId).toBe('D0001');
  });
});

describe('validateUsualOrder', () => {
  it('returns safe=true when open and compliant', () => {
    const [usual] = deriveUsualOrders([
      {
        orderId: 'o1',
        restaurantId: 'R001',
        status: 'DELIVERED',
        createdAt: openNow,
        items: [{ dishId: 'D0001', dishName: 'Mysore Masala Dosa', quantity: 1 }],
      },
    ]);

    const res = validateUsualOrder({
      user: { city: 'Bengaluru', lat: 12.97, lng: 77.59, diet: 'veg', allergens: [] },
      restaurant,
      dishes,
      usual: usual!,
      now: openNow,
    });
    expect(res).toEqual({ safe: true, open: true, issues: [] });
  });

  it('flags newly added allergen, stricter diet change, and closed restaurant', () => {
    const [usualPeanut] = deriveUsualOrders([
      {
        orderId: 'o1',
        restaurantId: 'R001',
        status: 'DELIVERED',
        createdAt: openNow,
        items: [{ dishId: 'D0010', dishName: 'Lemon Rice', quantity: 1 }],
      },
    ]);

    const allergenCheck = validateUsualOrder({
      user: { city: 'Bengaluru', lat: 12.97, lng: 77.59, diet: 'veg', allergens: ['peanut'] },
      restaurant,
      dishes,
      usual: usualPeanut!,
      now: openNow,
    });
    expect(allergenCheck.safe).toBe(false);
    expect(allergenCheck.issues[0]?.code).toBe('ALLERGEN_CONFLICT');

    const [usualNonJain] = deriveUsualOrders([
      {
        orderId: 'o2',
        restaurantId: 'R001',
        status: 'DELIVERED',
        createdAt: openNow,
        items: [{ dishId: 'D0001', dishName: 'Mysore Masala Dosa', quantity: 1 }],
      },
    ]);

    const dietCheck = validateUsualOrder({
      user: { city: 'Bengaluru', lat: 12.97, lng: 77.59, diet: 'jain', allergens: [] },
      restaurant,
      dishes,
      usual: usualNonJain!,
      now: openNow,
    });
    expect(dietCheck.safe).toBe(false);
    expect(dietCheck.issues[0]?.code).toBe('DIET_CONFLICT');

    const closedCheck = validateUsualOrder({
      user: { city: 'Bengaluru', lat: 12.97, lng: 77.59, diet: 'veg', allergens: [] },
      restaurant: { ...restaurant, openingHours: { open: '10:00', close: '23:00', is_open: false } },
      dishes,
      usual: usualNonJain!,
      now: openNow,
    });
    expect(closedCheck.safe).toBe(false);
    expect(closedCheck.open).toBe(false);
  });
});
