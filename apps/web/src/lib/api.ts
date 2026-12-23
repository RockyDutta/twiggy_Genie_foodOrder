export const CITIES = [
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Hyderabad',
  'Pune',
  'Chennai',
] as const;

export const DIET_OPTIONS = [
  { value: 'jain', label: 'Jain', desc: 'Veg, Jain-friendly, no egg' },
  { value: 'veg', label: 'Vegetarian', desc: 'Veg, no egg' },
  { value: 'eggetarian', label: 'Eggetarian', desc: 'Veg + egg, no meat/fish' },
  { value: 'nonveg', label: 'Non-Veg', desc: 'Everything allowed' },
] as const;

export type DietProfile = (typeof DIET_OPTIONS)[number]['value'];

export const COMMON_ALLERGENS = [
  'peanut',
  'tree_nut',
  'dairy',
  'egg',
  'gluten',
  'soy',
  'shellfish',
] as const;

export interface UserProfile {
  id: string;
  email: string;
  diet: DietProfile;
  allergens: string[];
  defaultBudget: number | null;
  city: string;
  address: string | null;
  lat: number;
  lng: number;
  createdAt: string;
}

export interface AuthResponse {
  token: string;
  expiresAt: string;
  user: UserProfile;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly nextStep?: string;

  constructor(status: number, code: string, message: string, nextStep?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.nextStep = nextStep;
  }
}

const TOKEN_STORAGE_KEY = 'twiggy_bearer_token';

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001'
).replace(/\/$/, '');

export function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token: string): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
}

export function clearStoredToken(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(TOKEN_STORAGE_KEY);
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
  });

  const data = (await res.json().catch(() => null)) as
    | { error?: { code?: string; message?: string; nextStep?: string } }
    | null;

  if (!res.ok) {
    const err = data?.error;
    throw new ApiError(
      res.status,
      err?.code ?? 'REQUEST_FAILED',
      err?.message ?? `Request failed (${res.status})`,
      err?.nextStep,
    );
  }

  return data as T;
}

export async function signup(input: {
  email: string;
  password: string;
  city: string;
  diet: DietProfile;
  allergens: string[];
  defaultBudget: number | null;
  address: string | null;
}): Promise<AuthResponse> {
  const res = await apiRequest<AuthResponse>('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  setStoredToken(res.token);
  return res;
}

export async function login(input: {
  email: string;
  password: string;
}): Promise<AuthResponse> {
  const res = await apiRequest<AuthResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  setStoredToken(res.token);
  return res;
}

export async function getProfile(): Promise<UserProfile> {
  const res = await apiRequest<{ user: UserProfile }>('/api/profile');
  return res.user;
}

export async function updateProfile(patch: {
  diet?: DietProfile;
  allergens?: string[];
  defaultBudget?: number | null;
  city?: string;
  address?: string | null;
}): Promise<UserProfile> {
  const res = await apiRequest<{ user: UserProfile }>('/api/profile', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  return res.user;
}
