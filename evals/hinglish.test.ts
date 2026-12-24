import { normaliseAllergen } from '@twiggy/core';
import { describe, expect, it } from 'vitest';
import { HINGLISH_EVAL_CASES } from './hinglish.js';

describe('evals/hinglish', () => {
  it('defines Hinglish eval cases across diet, allergen, budget, eta, approval, and reject', () => {
    const categories = new Set(HINGLISH_EVAL_CASES.map((c) => c.category));
    expect(categories).toEqual(
      new Set(['diet', 'allergen', 'budget', 'eta', 'approval', 'reject']),
    );
    expect(HINGLISH_EVAL_CASES.length).toBeGreaterThanOrEqual(8);
  });

  it('normalises Hinglish allergen cues referenced in eval cases', () => {
    expect(normaliseAllergen('moongphali')).toBe('peanut');
    expect(normaliseAllergen('doodh')).toBe('dairy');
    expect(normaliseAllergen('anda')).toBe('egg');
  });
});
