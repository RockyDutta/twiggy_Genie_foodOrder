'use client';

import type { CartView } from '@/lib/api';

interface CartPanelProps {
  cart: CartView | null;
  loading: boolean;
  onRefresh: () => void;
}

export function CartPanel({ cart, loading, onRefresh }: CartPanelProps) {
  return (
    <aside className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm lg:sticky lg:top-6">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold text-stone-900">Your Cart</h2>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="text-xs font-medium text-brand-600 hover:underline disabled:opacity-50"
        >
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {!cart || cart.items.length === 0 ? (
        <p className="mt-4 text-sm text-stone-500">
          Your cart is empty. Ask Genie to search restaurants and add safe dishes.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          {cart.restaurant && (
            <div className="flex items-center justify-between rounded-lg bg-stone-50 px-3 py-2">
              <span className="text-sm font-semibold text-stone-800">{cart.restaurant.name}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                  cart.restaurant.open
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-red-100 text-red-700'
                }`}
              >
                {cart.restaurant.open ? 'Open' : 'Closed'}
              </span>
            </div>
          )}

          <ul className="divide-y divide-stone-100">
            {cart.items.map((item) => (
              <li key={item.dishId} className="flex items-start justify-between py-2 text-sm">
                <div>
                  <div className="font-medium text-stone-800">{item.name}</div>
                  <div className="text-xs text-stone-500">
                    Qty {item.quantity} × ₹{item.unitPrice}
                  </div>
                </div>
                <div className="font-semibold text-stone-900">₹{item.lineTotal}</div>
              </li>
            ))}
          </ul>

          <div className="space-y-1 border-t border-stone-200 pt-3 text-sm">
            <div className="flex justify-between text-stone-600">
              <span>Subtotal</span>
              <span>₹{cart.subtotal}</span>
            </div>
            <div className="flex justify-between text-stone-600">
              <span>Delivery fee</span>
              <span>₹{cart.deliveryFee}</span>
            </div>
            <div className="flex justify-between pt-1 font-bold text-stone-900">
              <span>Total</span>
              <span>₹{cart.total}</span>
            </div>
            <div className="flex justify-between text-xs text-stone-500">
              <span>Estimated ETA</span>
              <span>{cart.etaMinutes} min</span>
            </div>
          </div>

          {cart.excludedAllergens.length > 0 && (
            <div className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Excluded allergens: {cart.excludedAllergens.join(', ')}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
