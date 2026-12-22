import { z } from 'zod';

export interface MappedRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  lat: number;
  lng: number;
  openingHours: Record<string, unknown>;
  description: string;
}

export interface MappedDish {
  id: string;
  restaurantId: string;
  name: string;
  description: string;
  price: number;
  veg: boolean;
  containsEgg: boolean;
  jain: boolean;
  spice: number;
  allergens: string[];
  prepMin: number;
  rating: number;
}

export interface RejectedRow {
  index: number;
  id: string | undefined;
  reason: string;
}

export interface MapResult<T> {
  valid: T[];
  rejected: RejectedRow[];
}

const ALLERGEN_SYNONYMS: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  treenut: 'tree_nut',
  treenuts: 'tree_nut',
  almond: 'almond',
  almonds: 'almond',
  cashew: 'cashew',
  cashews: 'cashew',
  walnut: 'walnut',
  walnuts: 'walnut',
  pistachio: 'pistachio',
  pistachios: 'pistachio',
  dairy: 'dairy',
  milk: 'dairy',
  lactose: 'dairy',
  egg: 'egg',
  eggs: 'egg',
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  soybeans: 'soy',
  wheat: 'gluten',
  gluten: 'gluten',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  fish: 'fish',
  sesame: 'sesame',
  til: 'sesame',
  mustard: 'mustard',
};

/**
 * Normalizes a single allergen string (case, whitespace, plurals, and common synonyms).
 * Unknown allergens are preserved in normalized lowercase form rather than dropped.
 */
export function normalizeAllergen(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  if (ALLERGEN_SYNONYMS[cleaned]) {
    return ALLERGEN_SYNONYMS[cleaned];
  }
  return cleaned;
}

/**
 * Parses and deduplicates allergen lists from arrays or delimited strings.
 */
export function normalizeAllergens(raw: unknown): string[] {
  if (raw == null || raw === '' || raw === 'none' || raw === 'null') {
    return [];
  }

  let items: string[];
  if (Array.isArray(raw)) {
    items = raw.map((v) => String(v));
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        items = Array.isArray(parsed) ? parsed.map((v) => String(v)) : [trimmed];
      } catch {
        items = trimmed.split(/[,;|]/);
      }
    } else {
      items = trimmed.split(/[,;|]/);
    }
  } else {
    items = [String(raw)];
  }

  const set = new Set<string>();
  for (const item of items) {
    const normalized = normalizeAllergen(item);
    if (normalized && normalized !== 'none' && normalized !== 'na' && normalized !== 'n/a') {
      set.add(normalized);
    }
  }
  return Array.from(set);
}

function parseStrictBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (value === 1) return true;
    if (value === 0) return false;
    return undefined;
  }
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (v === 'true' || v === '1' || v === 'yes') return true;
    if (v === 'false' || v === '0' || v === 'no') return false;
  }
  return undefined;
}

/**
 * Resolves veg, containsEgg, and jain flags from raw fields.
 * Unclear or missing food-type data is treated as unsafe (non-veg + contains egg + non-jain).
 */
export function resolveFoodType(raw: Record<string, unknown>): {
  veg: boolean;
  containsEgg: boolean;
  jain: boolean;
} {
  const rawDiet =
    typeof raw.diet === 'string'
      ? raw.diet.trim().toLowerCase()
      : typeof raw.veg_type === 'string'
        ? raw.veg_type.trim().toLowerCase()
        : typeof raw.food_type === 'string'
          ? raw.food_type.trim().toLowerCase()
          : undefined;

  let veg = parseStrictBoolean(raw.veg ?? raw.is_veg ?? raw.isVeg);
  let containsEgg = parseStrictBoolean(
    raw.contains_egg ?? raw.containsEgg ?? raw.has_egg ?? raw.egg,
  );
  let jain = parseStrictBoolean(
    raw.jain ?? raw.jain_friendly ?? raw.is_jain ?? raw.isJain,
  );

  if (rawDiet) {
    if (rawDiet === 'jain') {
      veg ??= true;
      containsEgg ??= false;
      jain ??= true;
    } else if (rawDiet === 'veg' || rawDiet === 'vegetarian') {
      veg ??= true;
      containsEgg ??= false;
      jain ??= false;
    } else if (rawDiet === 'egg' || rawDiet === 'eggetarian') {
      veg ??= false;
      containsEgg ??= true;
      jain ??= false;
    } else if (rawDiet === 'nonveg' || rawDiet === 'non-veg' || rawDiet === 'non_veg') {
      veg ??= false;
      containsEgg ??= false;
      jain ??= false;
    }
  }

  // Unclear data is treated as unsafe
  const safeVeg = veg ?? false;
  const safeContainsEgg = containsEgg ?? !safeVeg;
  const safeJain = jain ?? false;

  return {
    veg: safeVeg && !safeContainsEgg,
    containsEgg: safeContainsEgg,
    jain: safeVeg && !safeContainsEgg && safeJain,
  };
}

function parseOpeningHours(raw: unknown, isOpenFlag?: unknown): Record<string, unknown> {
  let result: Record<string, unknown> = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    result = { ...(raw as Record<string, unknown>) };
  } else if (typeof raw === 'string' && raw.trim()) {
    const trimmed = raw.trim();
    const rangeMatch = /^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/.exec(trimmed);
    if (rangeMatch) {
      result = { open: rangeMatch[1]!, close: rangeMatch[2]! };
    } else {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          result = parsed as Record<string, unknown>;
        } else {
          result = { raw: trimmed };
        }
      } catch {
        result = { raw: trimmed };
      }
    }
  }
  if (typeof isOpenFlag === 'boolean') {
    result.is_open = isOpenFlag;
  }
  return result;
}

const rawRestaurantSchema = z.object({
  id: z.union([z.string(), z.number()]).transform((v) => String(v).trim()),
  name: z.string().trim().min(1, 'name is required'),
  city: z.string().trim().min(1, 'city is required'),
  cuisine: z.string().trim().min(1, 'cuisine is required'),
  rating: z.coerce.number().min(0).max(5),
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  openingHours: z.unknown().optional(),
  opening_hours: z.unknown().optional(),
  open_hours: z.unknown().optional(),
  is_open: z.unknown().optional(),
  description: z.string().optional().default(''),
});

const rawDishSchema = z.object({
  id: z.union([z.string(), z.number()]).transform((v) => String(v).trim()),
  restaurantId: z.union([z.string(), z.number()]).optional(),
  restaurant_id: z.union([z.string(), z.number()]).optional(),
  name: z.string().trim().min(1, 'name is required'),
  description: z.string().optional().default(''),
  price: z.coerce.number().int().min(0),
  spice: z.coerce.number().int().min(0).optional(),
  spice_level: z.coerce.number().int().min(0).optional(),
  prepMin: z.coerce.number().int().min(0).optional(),
  prep_min: z.coerce.number().int().min(0).optional(),
  prep_minutes: z.coerce.number().int().min(0).optional(),
  rating: z.coerce.number().min(0).max(5).optional().default(0),
  allergens: z.unknown().optional(),
});

function formatZodError(err: z.ZodError): string {
  return err.issues.map((i) => `${i.path.join('.') || 'row'}: ${i.message}`).join('; ');
}

/**
 * Validates and maps raw restaurant records into database-ready rows.
 */
export function mapRestaurants(rows: unknown[]): MapResult<MappedRestaurant> {
  const valid: MappedRestaurant[] = [];
  const rejected: RejectedRow[] = [];

  rows.forEach((row, index) => {
    const parsed = rawRestaurantSchema.safeParse(row);
    if (!parsed.success) {
      const id =
        row && typeof row === 'object' && 'id' in row ? String((row as { id: unknown }).id) : undefined;
      rejected.push({ index, id, reason: formatZodError(parsed.error) });
      return;
    }

    const d = parsed.data;
    if (!d.id) {
      rejected.push({ index, id: undefined, reason: 'id is empty' });
      return;
    }

    valid.push({
      id: d.id,
      name: d.name,
      city: d.city,
      cuisine: d.cuisine,
      rating: d.rating,
      lat: d.lat,
      lng: d.lng,
      openingHours: parseOpeningHours(
        d.openingHours ?? d.opening_hours ?? d.open_hours,
        d.is_open,
      ),
      description: d.description,
    });
  });

  return { valid, rejected };
}

/**
 * Validates and maps raw dish records into database-ready rows.
 */
export function mapDishes(rows: unknown[]): MapResult<MappedDish> {
  const valid: MappedDish[] = [];
  const rejected: RejectedRow[] = [];

  rows.forEach((row, index) => {
    const parsed = rawDishSchema.safeParse(row);
    if (!parsed.success) {
      const id =
        row && typeof row === 'object' && 'id' in row ? String((row as { id: unknown }).id) : undefined;
      rejected.push({ index, id, reason: formatZodError(parsed.error) });
      return;
    }

    const d = parsed.data;
    const rawRestaurantId = d.restaurantId ?? d.restaurant_id;
    const restaurantId = rawRestaurantId != null ? String(rawRestaurantId).trim() : '';
    if (!d.id || !restaurantId) {
      rejected.push({
        index,
        id: d.id || undefined,
        reason: 'id and restaurant_id are required',
      });
      return;
    }

    const foodType = resolveFoodType(row as Record<string, unknown>);

    valid.push({
      id: d.id,
      restaurantId,
      name: d.name,
      description: d.description,
      price: d.price,
      veg: foodType.veg,
      containsEgg: foodType.containsEgg,
      jain: foodType.jain,
      spice: d.spice ?? d.spice_level ?? 0,
      allergens: normalizeAllergens(d.allergens),
      prepMin: d.prepMin ?? d.prep_min ?? d.prep_minutes ?? 15,
      rating: d.rating,
    });
  });

  return { valid, rejected };
}
