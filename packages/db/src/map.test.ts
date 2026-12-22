import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mapDishes, mapRestaurants, normalizeAllergens, resolveFoodType } from './map.js';

describe('normalizeAllergens', () => {
  it('normalizes case, plurals, and synonyms', () => {
    expect(normalizeAllergens(['Peanuts', 'GROUNDNUT', 'Milk', 'Eggs'])).toEqual([
      'peanut',
      'dairy',
      'egg',
    ]);
  });

  it('preserves unknown allergens in normalized lowercase form', () => {
    expect(normalizeAllergens('Lupin, Mustard Seeds, PEANUTS')).toEqual([
      'lupin',
      'mustard seeds',
      'peanut',
    ]);
  });
});

describe('resolveFoodType', () => {
  it('treats unclear or missing food type as unsafe', () => {
    expect(resolveFoodType({ veg: 'maybe', jain: 'unknown' })).toEqual({
      veg: false,
      containsEgg: true,
      jain: false,
    });

    expect(resolveFoodType({})).toEqual({
      veg: false,
      containsEgg: true,
      jain: false,
    });
  });

  it('handles explicit jain, veg, and eggetarian values', () => {
    expect(resolveFoodType({ diet: 'jain' })).toEqual({
      veg: true,
      containsEgg: false,
      jain: true,
    });

    expect(resolveFoodType({ veg: true, contains_egg: false })).toEqual({
      veg: true,
      containsEgg: false,
      jain: false,
    });

    expect(resolveFoodType({ diet: 'eggetarian' })).toEqual({
      veg: false,
      containsEgg: true,
      jain: false,
    });
  });
});

describe('mapRestaurants and mapDishes', () => {
  it('maps valid restaurants and rejects invalid rows with reasons', () => {
    const res = mapRestaurants([
      {
        id: 'rest-1',
        name: 'Spice Garden',
        city: 'Pune',
        cuisine: 'North Indian',
        rating: 4.5,
        lat: 18.52,
        lng: 73.85,
        opening_hours: { open: '10:00', close: '23:00' },
      },
      {
        id: 'rest-bad',
        name: '',
        city: 'Pune',
        cuisine: 'South Indian',
        rating: 6,
        lat: 18.52,
        lng: 73.85,
      },
    ]);

    expect(res.valid).toHaveLength(1);
    expect(res.valid[0]?.id).toBe('rest-1');
    expect(res.rejected).toHaveLength(1);
    expect(res.rejected[0]?.id).toBe('rest-bad');
    expect(res.rejected[0]?.reason).toContain('name');
  });

  it('maps valid dishes including unknown allergens and rejects invalid prices', () => {
    const res = mapDishes([
      {
        id: 'dish-1',
        restaurant_id: 'rest-1',
        name: 'Paneer Tikka',
        price: 250,
        veg: true,
        contains_egg: false,
        spice_level: 3,
        allergens: ['Dairy', 'Celery'],
        prep_min: 20,
      },
      {
        id: 'dish-bad',
        restaurant_id: 'rest-1',
        name: 'Bad Dish',
        price: -10,
      },
    ]);

    expect(res.valid).toHaveLength(1);
    expect(res.valid[0]?.allergens).toEqual(['dairy', 'celery']);
    expect(res.valid[0]?.spice).toBe(3);
    expect(res.rejected).toHaveLength(1);
    expect(res.rejected[0]?.id).toBe('dish-bad');
  });

  it('maps all 120 real restaurants and 3,000 real dishes from data/ with 0 rejections', () => {
    const restPath = resolve(__dirname, '../../../data/restaurants.json');
    const dishPath = resolve(__dirname, '../../../data/dishes.json');
    if (!existsSync(restPath) || !existsSync(dishPath)) return;

    const rawRestaurants = JSON.parse(readFileSync(restPath, 'utf8')) as unknown[];
    const rawDishes = JSON.parse(readFileSync(dishPath, 'utf8')) as unknown[];

    const mappedRest = mapRestaurants(rawRestaurants);
    const mappedDish = mapDishes(rawDishes);

    expect(mappedRest.rejected).toEqual([]);
    expect(mappedRest.valid).toHaveLength(120);
    expect(mappedDish.rejected).toEqual([]);
    expect(mappedDish.valid).toHaveLength(3000);
  });
});
