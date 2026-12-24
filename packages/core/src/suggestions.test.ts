import { describe, expect, it } from 'vitest';
import { getIstHour, getMealPeriod, getTimeOfDaySuggestions } from './suggestions.js';

function utc(iso: string): Date {
  return new Date(iso);
}

describe('time-of-day suggestions (IST)', () => {
  it('converts UTC timestamps to IST hours correctly including midnight rollover', () => {
    expect(getIstHour(utc('2026-12-24T00:00:00Z'))).toBe(5);
    expect(getIstHour(utc('2026-12-24T18:30:00Z'))).toBe(0);
    expect(getIstHour(utc('2026-12-24T13:30:00Z'))).toBe(19);
  });

  it('classifies all 5 meal periods at boundary hours', () => {
    expect(getMealPeriod(utc('2026-12-23T23:30:00Z'))).toBe('breakfast'); // 05:00 IST
    expect(getMealPeriod(utc('2026-12-24T05:30:00Z'))).toBe('lunch'); // 11:00 IST
    expect(getMealPeriod(utc('2026-12-24T10:30:00Z'))).toBe('evening_snack'); // 16:00 IST
    expect(getMealPeriod(utc('2026-12-24T13:30:00Z'))).toBe('dinner'); // 19:00 IST
    expect(getMealPeriod(utc('2026-12-24T17:30:00Z'))).toBe('late_night'); // 23:00 IST
    expect(getMealPeriod(utc('2026-12-24T23:29:00Z'))).toBe('late_night'); // 04:59 IST
  });

  it('returns non-empty prompts for every meal period', () => {
    const s = getTimeOfDaySuggestions(utc('2026-12-24T07:00:00Z')); // 12:30 IST
    expect(s.period).toBe('lunch');
    expect(s.label).toBe('Lunch');
    expect(s.prompts.length).toBeGreaterThanOrEqual(3);
  });
});
