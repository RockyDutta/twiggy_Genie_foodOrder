import type { ChatMessageRecord } from './store.js';

const REJECT_QUALIFIER_PATTERN =
  /\b(but|except|remove|add|change|swap|replace|wait|later|maybe|no|nope|not|cancel|stop|don't|dont|instead|without|also|make|hold|less|more|only|modify|par|lekin|magar|nahi|nahin|mat|ruk|ruko|baad|shayad|dekhte|soch|sochta|sochti|hata|hatao|hatana|nikal|nikalo|badal|badlo|kam|zyada|bina|alag|sirf|aur)\b/i;

const PURE_APPROVAL_PATTERN =
  /^(yes|yep|yeah|yup|sure|ok|okay|confirm|confirmed|proceed|go ahead|place it|place order|confirm order|yes please|yes confirm|yes go ahead|do it|haan|ha|han|haan\s*ji|hanji|theek\s+hai|thik\s+hai|kar\s+do|haan\s+kar\s+do|ok\s+kar\s+do|order\s+kar\s+do|place\s+kar\s+do|confirm\s+kar\s+do|pakka\s+confirm|pakka\s+kar\s+do)[!.,\s]*$/i;

/**
 * Deterministically checks whether a user message is a clear, unqualified approval.
 * Fails closed on any negation, modification, or ambiguous wording.
 */
export function isApproval(message: string): boolean {
  const trimmed = message.trim();
  if (!trimmed) return false;
  if (REJECT_QUALIFIER_PATTERN.test(trimmed)) return false;
  return PURE_APPROVAL_PATTERN.test(trimmed);
}

function tryExtractPayload(output: unknown): Record<string, unknown> | null {
  if (!output) return null;
  if (typeof output === 'string') {
    try {
      const parsed = JSON.parse(output) as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  if (typeof output === 'object') {
    const obj = output as Record<string, unknown>;
    if (obj.structuredContent && typeof obj.structuredContent === 'object') {
      return obj.structuredContent as Record<string, unknown>;
    }
    if (obj.value !== undefined) {
      return tryExtractPayload(obj.value);
    }
    if (obj.result !== undefined) {
      return tryExtractPayload(obj.result);
    }
    if (Array.isArray(obj.content)) {
      const first = obj.content[0] as { text?: unknown } | undefined;
      if (first && typeof first.text === 'string') {
        return tryExtractPayload(first.text);
      }
    }
    return obj;
  }
  return null;
}

/**
 * Collects confirmation_ids from prior turns' preview_order and HIGH_VALUE_RECONFIRM tool results.
 * Never includes tool results from the current turn.
 */
export function collectPriorConfirmationIds(messages: readonly ChatMessageRecord[]): Set<string> {
  const ids = new Set<string>();

  for (const msg of messages) {
    if (msg.role !== 'assistant' || !Array.isArray(msg.toolCalls)) continue;

    for (const call of msg.toolCalls) {
      if (!call || typeof call !== 'object') continue;
      const entry = call as { type?: unknown; toolName?: unknown; output?: unknown };
      if (entry.type !== 'tool-result') continue;

      const payload = tryExtractPayload(entry.output);
      if (!payload) continue;

      if (entry.toolName === 'preview_order' && typeof payload.confirmation_id === 'string') {
        ids.add(payload.confirmation_id);
      }

      if (entry.toolName === 'place_order' && typeof payload.new_confirmation_id === 'string') {
        ids.add(payload.new_confirmation_id);
      }
    }
  }

  return ids;
}

export interface ApprovalGateContext {
  approved: boolean;
  priorConfirmationIds: ReadonlySet<string>;
}

/**
 * Wraps the MCP tool map so `place_order` can execute ONLY when:
 * 1. The user gave an explicit approval in the latest message (or clicked Confirm), AND
 * 2. The confirmation_id was issued in an earlier turn (blocking same-turn preview + place).
 */
export function wrapToolsWithApprovalGate(
  tools: Record<string, unknown>,
  ctx: ApprovalGateContext,
): Record<string, unknown> {
  const original = tools.place_order as
    | { execute?: (args: { confirmation_id?: string }, options?: unknown) => Promise<unknown> }
    | undefined;

  if (!original || typeof original.execute !== 'function') {
    return tools;
  }

  const wrappedPlaceOrder = {
    ...original,
    execute: async (args: { confirmation_id?: string }, options?: unknown) => {
      if (!ctx.approved) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                ok: false,
                code: 'APPROVAL_REQUIRED',
                message:
                  'Order placement requires explicit user approval in a separate message or Confirm click.',
                nextStep: 'Show the preview summary and wait for the user to confirm.',
              }),
            },
          ],
        };
      }

      const confId = args?.confirmation_id?.trim();
      if (!confId || !ctx.priorConfirmationIds.has(confId)) {
        const priorIds = Array.from(ctx.priorConfirmationIds);
        const latestPriorId = priorIds.length > 0 ? priorIds[priorIds.length - 1] : undefined;
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                ok: false,
                code: 'CONFIRMATION_FROM_PRIOR_TURN_REQUIRED',
                message:
                  'Cannot place an order using a confirmation_id that was not shown and approved from an earlier turn.',
                nextStep: latestPriorId
                  ? `The user already approved the prior preview. Do NOT call preview_order again; call place_order with confirmation_id="${latestPriorId}".`
                  : 'Show the order preview (or high-value re-confirmation) and wait for the user to approve in the next message.',
              }),
            },
          ],
        };
      }

      return original.execute!(args, options);
    },
  };

  return {
    ...tools,
    place_order: wrappedPlaceOrder,
  };
}
