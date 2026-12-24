import { describe, expect, it } from 'vitest';
import {
  assertDishAllowed,
  isDietAllowed,
  normaliseAllergen,
  type DietProfile,
  type DishSafetyInput,
} from './safety.js';

describe('normaliseAllergen', () => {
  it('normalises case, whitespace, plurals, and synonyms', () => {
    expect(normaliseAllergen('  Peanuts ')).toBe('peanut');
    expect(normaliseAllergen('GROUNDNUT')).toBe('peanut');
    expect(normaliseAllergen('groundnuts')).toBe('peanut');
    expect(normaliseAllergen('Milk')).toBe('dairy');
    expect(normaliseAllergen('Lactose')).toBe('dairy');
    expect(normaliseAllergen('Eggs')).toBe('egg');
    expect(normaliseAllergen('Wheat')).toBe('gluten');
    expect(normaliseAllergen('Soya')).toBe('soy');
    expect(normaliseAllergen('Soybeans')).toBe('soy');
    expect(normaliseAllergen('Til')).toBe('sesame');
    expect(normaliseAllergen('Prawns')).toBe('shellfish');
  });

  it('normalises Hinglish allergen synonyms', () => {
    expect(normaliseAllergen('Moongphali')).toBe('peanut');
    expect(normaliseAllergen('singdana')).toBe('peanut');
    expect(normaliseAllergen('doodh')).toBe('dairy');
    expect(normaliseAllergen('anda')).toBe('egg');
    expect(normaliseAllergen('gehun')).toBe('gluten');
    expect(normaliseAllergen('jhinga')).toBe('shellfish');
    expect(normaliseAllergen('kaju')).toBe('cashew');
  });

  it('preserves unknown allergens in normalised lowercase form', () => {
    expect(normaliseAllergen('  Mustard   Seeds ')).toBe('mustard seeds');
    expect(normaliseAllergen('Lupin')).toBe('lupin');
  });
});

describe('isDietAllowed (every diet x foodType)', () => {
  const foodTypes: Record<string, DishSafetyInput> = {
    jain: { name: 'Jain Dal', veg: true, containsEgg: false, jain: true, allergens: [] },
    veg: { name: 'Paneer Curry', veg: true, containsEgg: false, jain: false, allergens: [] },
    egg: { name: 'Egg Bhurji', veg: false, containsEgg: true, jain: false, allergens: [] },
    nonveg: { name: 'Chicken Tikka', veg: false, containsEgg: false, jain: false, allergens: [] },
    unclear: { name: 'Mystery Bowl', veg: null, containsEgg: null, jain: null, allergens: [] },
  };

  const expectedMatrix: Record<DietProfile, Record<keyof typeof foodTypes, boolean>> = {
    jain: { jain: true, veg: false, egg: false, nonveg: false, unclear: false },
    veg: { jain: true, veg: true, egg: false, nonveg: false, unclear: false },
    eggetarian: { jain: true, veg: true, egg: true, nonveg: false, unclear: false },
    nonveg: { jain: true, veg: true, egg: true, nonveg: true, unclear: true },
  };

  for (const [diet, cases] of Object.entries(expectedMatrix) as Array<
    [DietProfile, Record<keyof typeof foodTypes, boolean>]
  >) {
    for (const [foodType, expected] of Object.entries(cases)) {
      it(`diet=${diet} x foodType=${foodType} -> ${expected}`, () => {
        expect(isDietAllowed(diet, foodTypes[foodType]!)).toBe(expected);
      });
    }
  }

  it('rejects veg dish if containsEgg is true even if veg flag was mistakenly true', () => {
    expect(
      isDietAllowed('veg', {
        name: 'Egg Cake',
        veg: true,
        containsEgg: true,
        jain: false,
        allergens: [],
      }),
    ).toBe(false);
  });
});

describe('assertDishAllowed', () => {
  const safeVegDish: DishSafetyInput = {
    name: 'Dal Tadka',
    veg: true,
    containsEgg: false,
    jain: false,
    allergens: [],
  };

  it('allows safe dish when allergens are empty arrays', () => {
    const res = assertDishAllowed(
      { diet: 'veg', allergens: ['peanut'] },
      safeVegDish,
    );
    expect(res).toEqual({ ok: true });
  });

  it('handles null user allergens and null extraAllergens safely', () => {
    const res = assertDishAllowed(
      { diet: 'veg', allergens: null },
      { ...safeVegDish, allergens: ['peanut'] },
      null,
    );
    expect(res).toEqual({ ok: true });
  });

  it('rejects dish with null allergens when user has an allergen restriction', () => {
    const res = assertDishAllowed(
      { diet: 'veg', allergens: ['peanut'] },
      { ...safeVegDish, allergens: null },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('ALLERGEN_CONFLICT');
    }
  });

  it('allows dish with null allergens when user has no allergen restrictions', () => {
    const res = assertDishAllowed(
      { diet: 'veg', allergens: [] },
      { ...safeVegDish, allergens: null },
    );
    expect(res).toEqual({ ok: true });
  });

  it('detects synonym matches between user allergens and dish allergens', () => {
    const res = assertDishAllowed(
      { diet: 'veg', allergens: ['groundnut'] },
      { ...safeVegDish, allergens: ['Peanuts'] },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('ALLERGEN_CONFLICT');
      expect(res.matchedAllergen).toBe('peanut');
    }
  });

  it('rejects when allergen word or synonym appears in dish name even if allergens tag is empty', () => {
    const peanutDish = assertDishAllowed(
      { diet: 'veg', allergens: ['peanut'] },
      { ...safeVegDish, name: 'Roasted Groundnut Chutney', allergens: [] },
    );
    expect(peanutDish.ok).toBe(false);
    if (!peanutDish.ok) {
      expect(peanutDish.code).toBe('ALLERGEN_CONFLICT');
    }

    const eggDish = assertDishAllowed(
      { diet: 'eggetarian', allergens: ['egg'] },
      { name: 'Egg Fried Rice', veg: false, containsEgg: true, jain: false, allergens: [] },
    );
    expect(eggDish.ok).toBe(false);
    if (!eggDish.ok) {
      expect(eggDish.code).toBe('ALLERGEN_CONFLICT');
    }
  });

  it('does NOT reject words that only contain the allergen as a substring', () => {
    const eggplant = assertDishAllowed(
      { diet: 'veg', allergens: ['egg'] },
      { ...safeVegDish, name: 'Eggplant Bharta', allergens: [] },
    );
    expect(eggplant).toEqual({ ok: true });

    const veggie = assertDishAllowed(
      { diet: 'veg', allergens: ['egg'] },
      { ...safeVegDish, name: 'Veggie Supreme Wrap', allergens: [] },
    );
    expect(veggie).toEqual({ ok: true });

    const butternut = assertDishAllowed(
      { diet: 'veg', allergens: ['nut'] },
      { ...safeVegDish, name: 'Roasted Butternut Squash Soup', allergens: [] },
    );
    expect(butternut).toEqual({ ok: true });

    const peach = assertDishAllowed(
      { diet: 'veg', allergens: ['pea'] },
      { ...safeVegDish, name: 'Grilled Peach Salad', allergens: [] },
    );
    expect(peach).toEqual({ ok: true });
  });

  it('enforces extraAllergens passed at request time', () => {
    const res = assertDishAllowed(
      { diet: 'veg', allergens: [] },
      { ...safeVegDish, allergens: ['dairy'] },
      ['Milk'],
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('ALLERGEN_CONFLICT');
      expect(res.matchedAllergen).toBe('dairy');
    }
  });

  it('returns DIET_CONFLICT before allergen check when diet is violated', () => {
    const res = assertDishAllowed(
      { diet: 'jain', allergens: ['peanut'] },
      { name: 'Paneer Peanut Bowl', veg: true, containsEgg: false, jain: false, allergens: ['peanut'] },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('DIET_CONFLICT');
    }
  });
});
