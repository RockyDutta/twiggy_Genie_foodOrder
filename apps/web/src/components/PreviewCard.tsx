'use client';

export interface OrderPreviewData {
  confirmation_id: string;
  extra_confirmation_required: boolean;
  isSecondStep?: boolean;
  summary: {
    restaurant: { id: string; name: string };
    items: Array<{ dishId: string; name: string; quantity: number; lineTotal: number }>;
    subtotal: number;
    deliveryFee: number;
    total: number;
    etaMinutes: number;
    allergensChecked: string[];
  };
}

interface PreviewCardProps {
  preview: OrderPreviewData;
  disabled: boolean;
  confirmed: boolean;
  onConfirm: () => void;
}

export function PreviewCard({ preview, disabled, confirmed, onConfirm }: PreviewCardProps) {
  const { summary } = preview;
  const needsHighValueAck = preview.extra_confirmation_required || preview.isSecondStep;

  return (
    <div className="mt-3 rounded-xl border border-brand-200 bg-brand-50 p-4 text-sm">
      <div className="flex items-center justify-between gap-2">
        <div className="font-bold text-stone-900">Order Preview · {summary.restaurant.name}</div>
        <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-stone-600">
          ETA {summary.etaMinutes} min
        </span>
      </div>

      <ul className="mt-3 space-y-1 text-stone-700">
        {summary.items.map((item) => (
          <li key={item.dishId} className="flex justify-between">
            <span>
              {item.quantity}× {item.name}
            </span>
            <span className="font-medium">₹{item.lineTotal}</span>
          </li>
        ))}
      </ul>

      <div className="mt-3 flex justify-between border-t border-brand-200 pt-2 font-bold text-stone-900">
        <span>Total payable (incl. ₹{summary.deliveryFee} fee)</span>
        <span>₹{summary.total}</span>
      </div>

      <div className="mt-2 text-xs text-stone-600">
        Allergens checked:{' '}
        {summary.allergensChecked.length > 0 ? summary.allergensChecked.join(', ') : 'None'}
      </div>

      {needsHighValueAck && (
        <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {preview.isSecondStep
            ? 'High-value order (> ₹2,000): please click Confirm again to place this order.'
            : 'High-value order (> ₹2,000): a second confirmation will be required before placement.'}
        </div>
      )}

      <button
        type="button"
        disabled={disabled || confirmed}
        onClick={onConfirm}
        className="mt-3 w-full rounded-lg bg-brand-500 py-2 text-sm font-semibold text-white hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {confirmed
          ? 'Confirmed'
          : preview.isSecondStep
            ? 'Confirm High-Value Order'
            : 'Confirm Order'}
      </button>
    </div>
  );
}
