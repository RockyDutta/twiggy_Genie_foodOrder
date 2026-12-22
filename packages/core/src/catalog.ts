import { calculateEtaMinutes } from './eta.js';
import { isOpen } from './hours.js';
import { assertDishAllowed, type DietProfile } from './safety.js';

export interface CatalogUser {
  city: string;
  lat: number;
  lng: number;
  diet: DietProfile;
  allergens?: readonly string[] | null;
}

export interface CatalogRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  lat: number;
  lng: number;
  openingHours: Record<string, unknown>;
  description?: string;
}

export interface CatalogDish {
  id: string;
  restaurantId: string;
  name: string;
  description?: string;
  price: number;
  veg: boolean | null;
  containsEgg: boolean | null;
  jain: boolean | null;
  spice: number;
  allergens: readonly string[] | null;
  prepMin: number;
  rating: number;
}

export interface SearchFilters {
  query?: string;
  cuisine?: string;
  veg?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_min?: number;
  spice_min?: number;
  exclude_allergens?: readonly string[];
  limit?: number;
}

export interface SafeDishSummary {
  id: string;
  restaurantId: string;
  name: string;
  price: number;
  veg: boolean;
  containsEgg: boolean;
  jain: boolean;
  spice: number;
  allergens: string[];
  prepMin: number;
  rating: number;
}

export interface SearchRestaurantResult {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  open: boolean;
  etaMinutes: number;
  dishes: SafeDishSummary[];
}

export interface GetMenuResult {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    rating: number;
    open: boolean;
    etaMinutes: number;
  };
  dishes: SafeDishSummary[];
  hiddenCount: number;
}

function toSafeDishSummary(dish: CatalogDish): SafeDishSummary {
  return {
    id: dish.id,
    restaurantId: dish.restaurantId,
    name: dish.name,
    price: dish.price,
    veg: Boolean(dish.veg),
    containsEgg: Boolean(dish.containsEgg),
    jain: Boolean(dish.jain),
    spice: dish.spice,
    allergens: dish.allergens ? [...dish.allergens] : [],
    prepMin: dish.prepMin,
    rating: dish.rating,
  };
}

function normaliseCity(city: string): string {
  return city.trim().toLowerCase();
}

/**
 * Pure catalog search scoped to the user's city and guarded by diet/allergen rules.
 * Never returns untrusted restaurant descriptions.
 */
export function searchRestaurants(params: {
  user: CatalogUser;
  restaurants: readonly CatalogRestaurant[];
  dishes: readonly CatalogDish[];
  filters?: SearchFilters;
  now?: Date;
}): { restaurants: SearchRestaurantResult[] } {
  const { user, restaurants, dishes, filters = {}, now = new Date() } = params;
  const userCity = normaliseCity(user.city);
  const query = filters.query?.trim().toLowerCase();
  const cuisineFilter = filters.cuisine?.trim().toLowerCase();
  const limit = Math.min(Math.max(filters.limit ?? 20, 1), 50);

  const dishesByRestaurant = new Map<string, CatalogDish[]>();
  for (const dish of dishes) {
    const list = dishesByRestaurant.get(dish.restaurantId) ?? [];
    list.push(dish);
    dishesByRestaurant.set(dish.restaurantId, list);
  }

  const results: SearchRestaurantResult[] = [];

  for (const restaurant of restaurants) {
    // Hard city scoping
    if (normaliseCity(restaurant.city) !== userCity) {
      continue;
    }

    if (filters.min_rating !== undefined && restaurant.rating < filters.min_rating) {
      continue;
    }

    if (cuisineFilter && !restaurant.cuisine.toLowerCase().includes(cuisineFilter)) {
      continue;
    }

    const restaurantDishes = dishesByRestaurant.get(restaurant.id) ?? [];
    const restaurantMatchesQuery =
      !query ||
      restaurant.name.toLowerCase().includes(query) ||
      restaurant.cuisine.toLowerCase().includes(query);

    const matchingSafeDishes: SafeDishSummary[] = [];

    for (const dish of restaurantDishes) {
      const safety = assertDishAllowed(user, dish, filters.exclude_allergens);
      if (!safety.ok) continue;

      if (filters.veg === true && (dish.veg !== true || dish.containsEgg === true)) {
        continue;
      }
      if (filters.max_price !== undefined && dish.price > filters.max_price) {
        continue;
      }
      if (filters.spice_min !== undefined && dish.spice < filters.spice_min) {
        continue;
      }
      if (query && !restaurantMatchesQuery && !dish.name.toLowerCase().includes(query)) {
        continue;
      }

      const dishEta = calculateEtaMinutes({
        prepMin: dish.prepMin,
        from: { lat: restaurant.lat, lng: restaurant.lng },
        to: { lat: user.lat, lng: user.lng },
      });
      if (filters.max_eta_min !== undefined && dishEta > filters.max_eta_min) {
        continue;
      }

      matchingSafeDishes.push(toSafeDishSummary(dish));
    }

    if (matchingSafeDishes.length === 0) {
      continue;
    }

    const minEta = Math.min(
      ...matchingSafeDishes.map((d) =>
        calculateEtaMinutes({
          prepMin: d.prepMin,
          from: { lat: restaurant.lat, lng: restaurant.lng },
          to: { lat: user.lat, lng: user.lng },
        }),
      ),
    );

    results.push({
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      rating: restaurant.rating,
      open: isOpen(restaurant.openingHours, now),
      etaMinutes: minEta,
      dishes: matchingSafeDishes,
    });

    if (results.length >= limit) {
      break;
    }
  }

  return { restaurants: results };
}

/**
 * Returns safe dishes for a single restaurant plus the count of dishes hidden by safety guards.
 * Never returns untrusted restaurant descriptions.
 */
export function getMenu(params: {
  user: CatalogUser;
  restaurant: CatalogRestaurant;
  dishes: readonly CatalogDish[];
  excludeAllergens?: readonly string[];
  now?: Date;
}): GetMenuResult {
  const { user, restaurant, dishes, excludeAllergens, now = new Date() } = params;

  const safeDishes: SafeDishSummary[] = [];
  let hiddenCount = 0;

  for (const dish of dishes) {
    if (dish.restaurantId !== restaurant.id) continue;
    const safety = assertDishAllowed(user, dish, excludeAllergens);
    if (safety.ok) {
      safeDishes.push(toSafeDishSummary(dish));
    } else {
      hiddenCount++;
    }
  }

  const minPrep = safeDishes.length > 0 ? Math.min(...safeDishes.map((d) => d.prepMin)) : 15;
  const etaMinutes = calculateEtaMinutes({
    prepMin: minPrep,
    from: { lat: restaurant.lat, lng: restaurant.lng },
    to: { lat: user.lat, lng: user.lng },
  });

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      rating: restaurant.rating,
      open: isOpen(restaurant.openingHours, now),
      etaMinutes,
    },
    dishes: safeDishes,
    hiddenCount,
  };
}
