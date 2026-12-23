'use client';

import { useState } from 'react';

export interface ToolTraceItem {
  id: string;
  toolName: string;
  status: 'running' | 'done' | 'error';
  input?: unknown;
  output?: unknown;
}

const TOOL_LABELS: Record<string, string> = {
  search_restaurants: 'Searching restaurants',
  get_menu: 'Loading menu',
  add_to_cart: 'Updating cart',
  view_cart: 'Checking cart',
  preview_order: 'Previewing order',
  place_order: 'Placing order',
  track_order: 'Tracking order',
  cancel_order: 'Cancelling order',
};

function statusBadge(status: ToolTraceItem['status']): { label: string; className: string } {
  switch (status) {
    case 'running':
      return {
        label: 'Running…',
        className: 'bg-amber-100 text-amber-800',
      };
    case 'error':
      return {
        label: 'Blocked / Error',
        className: 'bg-red-100 text-red-700',
      };
    default:
      return {
        label: 'Done',
        className: 'bg-emerald-100 text-emerald-700',
      };
  }
}

export function ToolTrace({ items }: { items: ToolTraceItem[] }) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  if (items.length === 0) return null;

  return (
    <div className="mb-2 space-y-1.5">
      {items.map((item) => {
        const badge = statusBadge(item.status);
        const label = TOOL_LABELS[item.toolName] ?? item.toolName;
        const isOpen = expandedId === item.id;

        return (
          <div
            key={item.id}
            className="overflow-hidden rounded-lg border border-stone-200 bg-stone-50 text-xs"
          >
            <button
              type="button"
              onClick={() => setExpandedId(isOpen ? null : item.id)}
              className="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-stone-100"
            >
              <span className="font-medium text-stone-700">
                {label}{' '}
                <span className="font-mono text-[11px] text-stone-400">({item.toolName})</span>
              </span>
              <span className="flex items-center gap-2">
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${badge.className}`}>
                  {badge.label}
                </span>
                <span className="text-stone-400">{isOpen ? '▲' : '▼'}</span>
              </span>
            </button>

            {isOpen && (
              <div className="space-y-2 border-t border-stone-200 bg-white p-2.5 font-mono text-[11px] text-stone-700">
                {item.input !== undefined && (
                  <div>
                    <div className="mb-1 font-sans text-[10px] font-semibold uppercase tracking-wide text-stone-400">
                      Input
                    </div>
                    <pre className="max-h-36 overflow-auto rounded bg-stone-50 p-2">
                      {JSON.stringify(item.input, null, 2)}
                    </pre>
                  </div>
                )}
                {item.output !== undefined && (
                  <div>
                    <div className="mb-1 font-sans text-[10px] font-semibold uppercase tracking-wide text-stone-400">
                      Output
                    </div>
                    <pre className="max-h-48 overflow-auto rounded bg-stone-50 p-2">
                      {typeof item.output === 'string'
                        ? item.output
                        : JSON.stringify(item.output, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
