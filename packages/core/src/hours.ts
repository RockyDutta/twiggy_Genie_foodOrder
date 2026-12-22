const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const FULL_DAY_KEYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;

export interface TimeWindow {
  open: string;
  close: string;
}

function parseTimeToMinutes(value: string, allow24 = false): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (minutes < 0 || minutes > 59) return null;
  if (allow24 && hours === 24 && minutes === 0) return 1440;
  if (hours < 0 || hours > 23) return null;
  return hours * 60 + minutes;
}

function parseWindow(raw: unknown): { openMin: number; closeMin: number } | null {
  if (typeof raw === 'string') {
    const parts = raw.split('-');
    if (parts.length !== 2) return null;
    const openMin = parseTimeToMinutes(parts[0] ?? '', false);
    const closeMin = parseTimeToMinutes(parts[1] ?? '', true);
    if (openMin === null || closeMin === null) return null;
    return { openMin, closeMin };
  }

  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.open === 'string' && typeof obj.close === 'string') {
      const openMin = parseTimeToMinutes(obj.open, false);
      const closeMin = parseTimeToMinutes(obj.close, true);
      if (openMin === null || closeMin === null) return null;
      return { openMin, closeMin };
    }
  }

  return null;
}

function getScheduleForDay(
  openingHours: Record<string, unknown>,
  dayIndex: number,
): { openMin: number; closeMin: number } | null {
  // Flat daily format: { open: "09:00", close: "22:00" }
  if ('open' in openingHours && 'close' in openingHours) {
    return parseWindow(openingHours);
  }

  const container =
    openingHours.days && typeof openingHours.days === 'object' && !Array.isArray(openingHours.days)
      ? (openingHours.days as Record<string, unknown>)
      : openingHours;

  const shortKey = DAY_KEYS[dayIndex]!;
  const fullKey = FULL_DAY_KEYS[dayIndex]!;

  for (const [k, v] of Object.entries(container)) {
    const lower = k.trim().toLowerCase();
    if (lower === shortKey || lower === fullKey) {
      return parseWindow(v);
    }
  }

  return null;
}

/**
 * Evaluates whether a restaurant is open at `now` in India Standard Time (IST, UTC+05:30).
 * Supports standard [open, close) intervals and overnight intervals where close < open.
 */
export function isOpen(
  openingHours: Record<string, unknown> | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!openingHours || typeof openingHours !== 'object') {
    return false;
  }

  if (openingHours.is_open === false) {
    return false;
  }

  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const todayIndex = ist.getUTCDay();
  const yesterdayIndex = (todayIndex + 6) % 7;
  const nowMin = ist.getUTCHours() * 60 + ist.getUTCMinutes();

  const todayWindow = getScheduleForDay(openingHours, todayIndex);
  if (todayWindow) {
    const { openMin, closeMin } = todayWindow;
    if (openMin === 0 && closeMin === 1440) {
      return true;
    }
    if (closeMin > openMin) {
      if (nowMin >= openMin && nowMin < closeMin) {
        return true;
      }
    } else if (closeMin < openMin) {
      // Overnight: open from openMin until 23:59 today
      if (nowMin >= openMin) {
        return true;
      }
    }
  }

  // Check if yesterday's overnight window spills into today's early morning
  const yesterdayWindow = getScheduleForDay(openingHours, yesterdayIndex);
  if (yesterdayWindow && yesterdayWindow.closeMin < yesterdayWindow.openMin) {
    if (nowMin < yesterdayWindow.closeMin) {
      return true;
    }
  }

  return false;
}
