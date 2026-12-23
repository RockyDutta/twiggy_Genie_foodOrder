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

export interface CartViewItem {
  dishId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  prepMin: number;
  allergens: string[];
}

export interface CartView {
  cartId: string;
  restaurant: {
    id: string;
    name: string;
    open: boolean;
  } | null;
  items: CartViewItem[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  etaMinutes: number;
  excludedAllergens: string[];
}

export async function getCart(): Promise<CartView> {
  const res = await apiRequest<{ cart: CartView }>('/api/cart');
  return res.cart;
}

export interface ChatSseEvent {
  event: 'session' | 'text' | 'tool-call' | 'tool-result' | 'done' | 'error';
  data: Record<string, unknown>;
}

/**
 * Reads POST /api/chat SSE stream via fetch so Authorization header can be attached.
 */
export async function streamChat(params: {
  sessionId?: string;
  message: string;
  confirmAction?: boolean;
  onEvent: (ev: ChatSseEvent) => void;
  signal?: AbortSignal;
}): Promise<void> {
  const token = getStoredToken();
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`${API_BASE_URL}/api/chat`, {
    method: 'POST',
    headers,
    signal: params.signal,
    body: JSON.stringify({
      ...(params.sessionId ? { session_id: params.sessionId } : {}),
      message: params.message,
      ...(params.confirmAction ? { confirm_action: true } : {}),
    }),
  });

  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as
      | { error?: { code?: string; message?: string; nextStep?: string } }
      | null;
    const err = data?.error;
    throw new ApiError(
      res.status,
      err?.code ?? 'CHAT_FAILED',
      err?.message ?? `Chat request failed (${res.status})`,
      err?.nextStep,
    );
  }

  if (!res.body) {
    throw new ApiError(500, 'EMPTY_STREAM', 'Server returned an empty chat stream.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIndex = buffer.indexOf('\n\n');
    while (sepIndex !== -1) {
      const frame = buffer.slice(0, sepIndex);
      buffer = buffer.slice(sepIndex + 2);
      sepIndex = buffer.indexOf('\n\n');

      let eventName = 'text';
      const dataLines: string[] = [];
      for (const line of frame.split(/\r?\n/)) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }

      if (dataLines.length === 0) continue;
      try {
        const parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
        params.onEvent({
          event: eventName as ChatSseEvent['event'],
          data: parsed,
        });
      } catch {
        // Ignore malformed frame
      }
    }
  }
}

export interface OrderTrackingEvent {
  status: string;
  note: string | null;
  createdAt: string;
}

export interface OrderTrackingData {
  id: string;
  status: string;
  total: number;
  etaMinutes: number;
  nextTransitionAt: string | null;
  timeline: OrderTrackingEvent[];
}

const FINAL_ORDER_STATUSES = new Set(['DELIVERED', 'CANCELLED']);

/**
 * Streams live order status via fetch + Authorization header (not EventSource).
 * Automatically reconnects on unexpected disconnects and stops at DELIVERED / CANCELLED.
 */
export async function streamOrderStatus(params: {
  orderId: string;
  onStatus: (order: OrderTrackingData) => void;
  onConnectionState?: (state: 'live' | 'reconnecting' | 'done' | 'error') => void;
  signal?: AbortSignal;
  maxReconnects?: number;
}): Promise<void> {
  const maxReconnects = params.maxReconnects ?? 5;
  let attempts = 0;
  let reachedFinal = false;

  while (!reachedFinal && !params.signal?.aborted) {
    try {
      const token = getStoredToken();
      const headers = new Headers();
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }

      const res = await fetch(
        `${API_BASE_URL}/api/orders/${encodeURIComponent(params.orderId)}/stream`,
        {
          method: 'GET',
          headers,
          signal: params.signal,
        },
      );

      if (!res.ok || !res.body) {
        throw new Error(`Order stream failed (${res.status})`);
      }

      attempts = 0;
      params.onConnectionState?.('live');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!reachedFinal && !params.signal?.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let sepIndex = buffer.indexOf('\n\n');
        while (sepIndex !== -1) {
          const frame = buffer.slice(0, sepIndex);
          buffer = buffer.slice(sepIndex + 2);
          sepIndex = buffer.indexOf('\n\n');

          let eventName = 'status';
          const dataLines: string[] = [];
          for (const line of frame.split(/\r?\n/)) {
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
          }
          if (dataLines.length === 0) continue;

          try {
            const parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
            if (eventName === 'status') {
              const order = parsed as unknown as OrderTrackingData;
              params.onStatus(order);
              if (FINAL_ORDER_STATUSES.has(order.status)) {
                reachedFinal = true;
                params.onConnectionState?.('done');
              }
            } else if (eventName === 'done') {
              reachedFinal = true;
              params.onConnectionState?.('done');
            }
          } catch {
            // Ignore malformed frame
          }
        }
      }

      if (reachedFinal || params.signal?.aborted) {
        return;
      }
    } catch {
      if (params.signal?.aborted || reachedFinal) return;
    }

    attempts += 1;
    if (attempts > maxReconnects) {
      params.onConnectionState?.('error');
      return;
    }

    params.onConnectionState?.('reconnecting');
    const delayMs = Math.min(4000, 500 * 2 ** (attempts - 1));
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, delayMs);
      params.signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    });
  }
}
