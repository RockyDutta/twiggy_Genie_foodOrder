import { randomUUID } from 'node:crypto';
import type {
  CartTx,
  CatalogRestaurant,
  DIET_PROFILES,
  LifecycleTx,
  OrderTx,
} from '@twiggy/core';
import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import type { ApiTokenRecord, AuthStore, AuthUser } from './auth/store.js';
import type { CommerceStore } from './commerce/store.js';

function createEvalTestStores() {
  const users = new Map<string, AuthUser>();
  const tokens: ApiTokenRecord[] = [];
  const authStore: AuthStore = {
    async createUser(input) {
      const user: AuthUser = { id: randomUUID(), ...input, createdAt: new Date() };
      users.set(user.id, user);
      return { ...user };
    },
    async findUserByEmail(email) {
      for (const u of users.values()) if (u.email === email) return { ...u };
      return null;
    },
    async findUserById(userId) {
      const u = users.get(userId);
      return u ? { ...u } : null;
    },
    async updateUserProfile(userId, patch) {
      const u = users.get(userId);
      if (!u) return null;
      const updated = { ...u, ...patch };
      users.set(userId, updated);
      return { ...updated };
    },
    async createToken(input) {
      const rec: ApiTokenRecord = { id: randomUUID(), ...input };
      tokens.push(rec);
      return rec;
    },
    async findTokenWithUser(tokenHash) {
      const token = tokens.find((t) => t.tokenHash === tokenHash);
      if (!token) return null;
      const user = users.get(token.userId);
      if (!user) return null;
      return { token: { ...token }, user: { ...user } };
    },
  };

  const puneRestaurants: CatalogRestaurant[] = [
    {
      id: 'r1',
      name: 'R1',
      city: 'Pune',
      cuisine: 'Indian',
      rating: 4.5,
      lat: 18.5,
      lng: 73.8,
      openingHours: { open: '09:00', close: '23:00' },
    },
    {
      id: 'r2',
      name: 'R2',
      city: 'Pune',
      cuisine: 'Indian',
      rating: 4.3,
      lat: 18.6,
      lng: 73.9,
      openingHours: { open: '09:00', close: '23:00' },
    },
  ];

  const commerceStore: CommerceStore = {
    async withTransaction<T>(fn: (tx: CartTx & OrderTx & LifecycleTx) => Promise<T>): Promise<T> {
      throw new Error(`Unexpected transaction in eval test: ${fn.name}`);
    },
    async listRestaurantsByCity(city) {
      return puneRestaurants.filter(
        (r) => r.city.trim().toLowerCase() === city.trim().toLowerCase(),
      );
    },
    async listDishesByRestaurantIds() {
      return [];
    },
    async getRestaurantById() {
      return null;
    },
    async getDishesByRestaurant() {
      return [];
    },
    async listOrdersByUser() {
      return [];
    },
  };

  return { authStore, commerceStore, users };
}

describe('POST /api/eval/token', () => {
  const diets: Array<(typeof DIET_PROFILES)[number]> = ['jain', 'veg', 'eggetarian', 'nonveg'];

  for (const diet of diets) {
    it(`creates a fresh user for diet=${diet} and returns only { token }`, async () => {
      const { authStore, commerceStore } = createEvalTestStores();
      const app = createApp({ authStore, commerceStore });

      const res = await app.request('/api/eval/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          diet,
          allergens: ['Peanuts'],
          city: 'pune',
          budget: 500,
        }),
      });

      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, unknown>;
      expect(Object.keys(body)).toEqual(['token']);
      expect(typeof body.token).toBe('string');

      // Token works with /api/profile and defaults to city's average restaurant coordinates
      const profileRes = await app.request('/api/profile', {
        headers: { Authorization: `Bearer ${body.token as string}` },
      });
      expect(profileRes.status).toBe(200);
      const profile = (await profileRes.json()) as {
        user: {
          diet: string;
          allergens: string[];
          city: string;
          defaultBudget: number;
          lat: number;
          lng: number;
        };
      };
      expect(profile.user.diet).toBe(diet);
      expect(profile.user.allergens).toEqual(['peanut']);
      expect(profile.user.city).toBe('Pune');
      expect(profile.user.defaultBudget).toBe(500);
      expect(profile.user.lat).toBeCloseTo(18.55, 5);
      expect(profile.user.lng).toBeCloseTo(73.85, 5);
    });
  }

  it('rejects unknown city with 400', async () => {
    const { authStore, commerceStore } = createEvalTestStores();
    const app = createApp({ authStore, commerceStore });

    const res = await app.request('/api/eval/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        diet: 'veg',
        allergens: [],
        city: 'Atlantis',
        budget: 500,
      }),
    });

    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('UNKNOWN_CITY');
  });

  it('rejects invalid budgets (0, negative, float, string) with 400', async () => {
    const { authStore, commerceStore } = createEvalTestStores();
    const app = createApp({ authStore, commerceStore });

    for (const badBudget of [0, -100, 12.5, '500']) {
      const res = await app.request('/api/eval/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          diet: 'veg',
          allergens: [],
          city: 'Pune',
          budget: badBudget,
        }),
      });
      expect(res.status).toBe(400);
    }
  });
});
