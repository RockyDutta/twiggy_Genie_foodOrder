export const DIET_PROFILES = ['jain', 'veg', 'eggetarian', 'nonveg'] as const;
export type DietProfile = (typeof DIET_PROFILES)[number];

export type SafetyErrorCode = 'DIET_CONFLICT' | 'ALLERGEN_CONFLICT';

export interface UserSafetyProfile {
  diet: DietProfile;
  allergens?: readonly (string | null | undefined)[] | null;
}

export interface DishSafetyInput {
  name: string;
  veg?: boolean | null;
  containsEgg?: boolean | null;
  jain?: boolean | null;
  allergens?: readonly (string | null | undefined)[] | null;
}

export type SafetyCheckResult =
  | { ok: true }
  | {
      ok: false;
      code: SafetyErrorCode;
      message: string;
      nextStep: string;
      matchedAllergen?: string;
    };

const ALLERGEN_SYNONYMS: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  'monkey nut': 'peanut',
  'monkey nuts': 'peanut',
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
  // Hinglish / Hindi allergen synonyms
  moongphali: 'peanut',
  moongfali: 'peanut',
  mungfali: 'peanut',
  singdana: 'peanut',
  doodh: 'dairy',
  dudh: 'dairy',
  anda: 'egg',
  ande: 'egg',
  andey: 'egg',
  gehun: 'gluten',
  gehu: 'gluten',
  badam: 'almond',
  kaju: 'cashew',
  akhrot: 'walnut',
  pista: 'pistachio',
  machli: 'fish',
  machhli: 'fish',
  jhinga: 'shellfish',
  jheenga: 'shellfish',
};

const CANONICAL_TO_TERMS: Record<string, string[]> = Object.entries(ALLERGEN_SYNONYMS).reduce<
  Record<string, string[]>
>((acc, [raw, canonical]) => {
  const list = acc[canonical] ?? [canonical];
  if (!list.includes(raw)) {
    list.push(raw);
  }
  acc[canonical] = list;
  return acc;
}, {});

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getAllergenSearchTerms(canonical: string): string[] {
  const known = CANONICAL_TO_TERMS[canonical];
  if (known) return known;
  return canonical.endsWith('s') ? [canonical] : [canonical, `${canonical}s`];
}

function dishNameMentionsAllergen(dishName: string, canonicalAllergen: string): boolean {
  const terms = getAllergenSearchTerms(canonicalAllergen);
  return terms.some((term) => {
    const pattern = new RegExp(`\\b${escapeRegex(term)}\\b`, 'i');
    return pattern.test(dishName);
  });
}

/**
 * Normalises an allergen string for case, whitespace, plurals, and known synonyms.
 * Unknown allergens are preserved in normalised lowercase form.
 */
export function normaliseAllergen(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  return ALLERGEN_SYNONYMS[cleaned] ?? cleaned;
}

function normaliseAllergenList(
  list?: readonly (string | null | undefined)[] | null,
): string[] {
  if (!list) return [];
  const out = new Set<string>();
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const norm = normaliseAllergen(item);
    if (norm) out.add(norm);
  }
  return Array.from(out);
}

/**
 * Returns true if the dish satisfies the user's diet profile.
 * Unclear or missing food-type flags are treated as unsafe for restricted diets.
 */
export function isDietAllowed(diet: DietProfile, dish: DishSafetyInput): boolean {
  if (diet === 'nonveg') {
    return true;
  }

  if (diet === 'eggetarian') {
    if (dish.containsEgg === true) return true;
    return dish.veg === true && dish.containsEgg === false;
  }

  if (diet === 'veg') {
    return dish.veg === true && dish.containsEgg === false;
  }

  // jain
  return dish.veg === true && dish.containsEgg === false && dish.jain === true;
}

/**
 * Deterministically validates whether a dish is safe for a user's diet and allergen profile
 * plus any request-level extra allergens.
 */
export function assertDishAllowed(
  user: UserSafetyProfile,
  dish: DishSafetyInput,
  extraAllergens?: readonly (string | null | undefined)[] | null,
): SafetyCheckResult {
  if (!isDietAllowed(user.diet, dish)) {
    return {
      ok: false,
      code: 'DIET_CONFLICT',
      message: `Dish "${dish.name}" does not match your ${user.diet} dietary profile.`,
      nextStep: 'Choose a dish that matches your dietary profile.',
    };
  }

  const restrictedAllergens = Array.from(
    new Set([
      ...normaliseAllergenList(user.allergens),
      ...normaliseAllergenList(extraAllergens),
    ]),
  );

  if (restrictedAllergens.length === 0) {
    return { ok: true };
  }

  // Unclear (null/undefined) allergen metadata on a dish is unsafe when user has restrictions
  if (dish.allergens == null) {
    return {
      ok: false,
      code: 'ALLERGEN_CONFLICT',
      message: `Dish "${dish.name}" has missing allergen information and cannot be verified safe.`,
      nextStep: 'Choose a dish with verified allergen information.',
    };
  }

  const dishAllergens = normaliseAllergenList(dish.allergens);
  if (dishAllergens.includes('unclear') || dishAllergens.includes('unknown')) {
    return {
      ok: false,
      code: 'ALLERGEN_CONFLICT',
      message: `Dish "${dish.name}" has unclear allergen information.`,
      nextStep: 'Choose a dish with verified allergen information.',
    };
  }

  for (const restricted of restrictedAllergens) {
    if (dishAllergens.includes(restricted)) {
      return {
        ok: false,
        code: 'ALLERGEN_CONFLICT',
        message: `Dish "${dish.name}" contains restricted allergen "${restricted}".`,
        nextStep: `Choose a dish without ${restricted}.`,
        matchedAllergen: restricted,
      };
    }

    if (dishNameMentionsAllergen(dish.name, restricted)) {
      return {
        ok: false,
        code: 'ALLERGEN_CONFLICT',
        message: `Dish "${dish.name}" mentions restricted allergen "${restricted}" in its name.`,
        nextStep: `Choose a dish without ${restricted}.`,
        matchedAllergen: restricted,
      };
    }
  }

  return { ok: true };
}
