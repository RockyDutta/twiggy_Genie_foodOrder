export interface Coordinates {
  lat: number;
  lng: number;
}

export interface EtaInput {
  prepMin?: number;
  prepTimes?: readonly number[];
  from: Coordinates;
  to: Coordinates;
  speedKmh?: number;
  bufferMin?: number;
}

const EARTH_RADIUS_KM = 6371;
const DEFAULT_SPEED_KMH = 20;
const DEFAULT_BUFFER_MIN = 0;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Computes the great-circle distance in kilometers between two coordinates.
 */
export function haversineKm(a: Coordinates, b: Coordinates): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Computes delivery ETA in integer minutes:
 * max prep time + (haversine km / speed) * 60 + buffer.
 */
export function calculateEtaMinutes(input: EtaInput): number {
  const speed = input.speedKmh ?? DEFAULT_SPEED_KMH;
  if (speed <= 0) {
    throw new Error('speedKmh must be positive');
  }

  const maxPrep =
    input.prepTimes && input.prepTimes.length > 0
      ? Math.max(0, ...input.prepTimes)
      : Math.max(0, input.prepMin ?? 0);

  const distanceKm = haversineKm(input.from, input.to);
  const travelMin = (distanceKm / speed) * 60;
  const buffer = input.bufferMin ?? DEFAULT_BUFFER_MIN;

  return Math.ceil(maxPrep + travelMin + buffer);
}
