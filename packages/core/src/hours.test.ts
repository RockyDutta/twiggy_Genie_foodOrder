import { describe, expect, it } from 'vitest';
import { isOpen } from './hours.js';

// Helper to construct a Date from IST wall-clock components (IST = UTC+05:30)
function istDate(year: number, month: number, day: number, hour: number, minute: number): Date {
  const utcMs = Date.UTC(year, month - 1, day, hour, minute) - 330 * 60 * 1000;
  return new Date(utcMs);
}

describe('isOpen', () => {
  const standardHours = { open: '09:00', close: '22:00' };

  it('handles exact boundary minutes in IST', () => {
    expect(isOpen(standardHours, istDate(2026, 12, 22, 8, 59))).toBe(false);
    expect(isOpen(standardHours, istDate(2026, 12, 22, 9, 0))).toBe(true);
    expect(isOpen(standardHours, istDate(2026, 12, 22, 21, 59))).toBe(true);
    expect(isOpen(standardHours, istDate(2026, 12, 22, 22, 0))).toBe(false);
  });

  it('handles overnight hours across midnight', () => {
    const overnight = { open: '18:00', close: '02:00' };

    expect(isOpen(overnight, istDate(2026, 12, 22, 17, 59))).toBe(false);
    expect(isOpen(overnight, istDate(2026, 12, 22, 18, 0))).toBe(true);
    expect(isOpen(overnight, istDate(2026, 12, 22, 23, 59))).toBe(true);
    expect(isOpen(overnight, istDate(2026, 12, 23, 0, 0))).toBe(true);
    expect(isOpen(overnight, istDate(2026, 12, 23, 1, 59))).toBe(true);
    expect(isOpen(overnight, istDate(2026, 12, 23, 2, 0))).toBe(false);
  });

  it('handles per-day overnight schedules using yesterday day key', () => {
    // 2026-12-22 is Tuesday (tue), 2026-12-23 is Wednesday (wed)
    const perDay = {
      tue: { open: '20:00', close: '02:00' },
      wed: null,
    };

    expect(isOpen(perDay, istDate(2026, 12, 23, 1, 30))).toBe(true);
    expect(isOpen(perDay, istDate(2026, 12, 23, 2, 0))).toBe(false);
  });

  it('returns false when openingHours are missing, invalid, or is_open is false', () => {
    expect(isOpen(null, istDate(2026, 12, 22, 12, 0))).toBe(false);
    expect(isOpen({}, istDate(2026, 12, 22, 12, 0))).toBe(false);
    expect(isOpen({ open: '09:00', close: '22:00', is_open: false }, istDate(2026, 12, 22, 12, 0))).toBe(false);
  });
});
