import { describe, expect, it } from 'vitest';
import { calculateEtaMinutes, haversineKm } from './eta.js';

describe('haversineKm and calculateEtaMinutes', () => {
  it('returns prepMin when from and to are identical', () => {
    const point = { lat: 18.5204, lng: 73.8567 };
    expect(haversineKm(point, point)).toBe(0);
    expect(
      calculateEtaMinutes({
        prepMin: 15,
        from: point,
        to: point,
      }),
    ).toBe(15);
  });

  it('uses max prep time across multiple cart items', () => {
    const point = { lat: 18.5204, lng: 73.8567 };
    expect(
      calculateEtaMinutes({
        prepTimes: [10, 25, 18],
        from: point,
        to: point,
      }),
    ).toBe(25);
  });

  it('computes travel time at 20 km/h plus optional buffer', () => {
    // ~11.12 km north along meridian (0.1 deg latitude)
    const from = { lat: 18.5, lng: 73.85 };
    const to = { lat: 18.6, lng: 73.85 };
    const km = haversineKm(from, to);
    expect(km).toBeGreaterThan(11);
    expect(km).toBeLessThan(11.2);

    // At 20 km/h, ~11.12 km takes ~33.36 min -> ceil(15 + 33.36) = 49
    expect(calculateEtaMinutes({ prepMin: 15, from, to })).toBe(49);
    // With 5 min buffer -> ceil(15 + 33.36 + 5) = 54
    expect(calculateEtaMinutes({ prepMin: 15, from, to, bufferMin: 5 })).toBe(54);
  });
});
