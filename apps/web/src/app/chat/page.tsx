'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { CartPanel } from '@/components/CartPanel';
import { OrderTracker } from '@/components/OrderTracker';
import { PreviewCard, type OrderPreviewData } from '@/components/PreviewCard';
import { ToolTrace, type ToolTraceItem } from '@/components/ToolTrace';
import { useVoice } from '@/hooks/useVoice';
import { ApiError, getCart, getStoredToken, streamChat, type CartView } from '@/lib/api';

interface ChatBubble {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  tools: ToolTraceItem[];
  preview?: OrderPreviewData;
  confirmed?: boolean;
  orderId?: string;
}

function getClientMealSuggestions(): { label: string; prompts: string[] } {
  const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const h = ist.getUTCHours();
  if (h >= 5 && h < 11) {
    return {
      label: 'Breakfast ideas',
      prompts: [
        'Find a light breakfast under 250',
        'Order a mild dosa arriving in 25 minutes',
      ],
    };
  }
  if (h >= 11 && h < 16) {
    return {
      label: 'Lunch ideas',
      prompts: [
        'Find a filling lunch under 350',
        'Order something spicy for lunch in 30 minutes',
      ],
    };
  }
  if (h >= 16 && h < 19) {
    return {
      label: 'Evening snack ideas',
      prompts: [
        'Show quick evening snacks under 200',
        'Find something crispy arriving in 20 minutes',
      ],
    };
  }
  if (h >= 19 && h < 23) {
    return {
      label: 'Dinner ideas',
      prompts: [
        'Find a comforting dinner under 400',
        'Order a spicy dinner arriving in 35 minutes',
      ],
    };
  }
  return {
    label: 'Late-night ideas',
    prompts: [
      'Show open late-night options under 300',
      'What restaurants are still open right now?',
    ],
  };
}

function tryParseToolOutput(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.content)) {
      const first = obj.content[0] as { text?: unknown } | undefined;
      if (first && typeof first.text === 'string') {
        return tryParseToolOutput(first.text);
      }
    }
    return obj;
  }
  return null;
}

function isToolError(output: unknown): boolean {
  if (!output || typeof output !== 'object') return false;
  const obj = output as Record<string, unknown>;
  if (obj.isError === true || obj.ok === false) return true;
  const inner = tryParseToolOutput(output);
  return inner?.ok === false;
}

export default function ChatPage() {
  const [hasToken, setHasToken] = useState(false);
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<ChatBubble[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cart, setCart] = useState<CartView | null>(null);
  const [cartLoading, setCartLoading] = useState(false);

  // Synchronous ref guard so rapid double-clicks can never fire two requests
  const sendingRef = useRef(false);
  const lastPreviewRef = useRef<OrderPreviewData | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const handleVoiceTranscript = useCallback((transcript: string) => {
    // Always place transcript into the visible input box before sending (same approval gate)
    setInput(transcript);
  }, []);

  const voice = useVoice({ onTranscript: handleVoiceTranscript, lang: 'en-IN' });

  const refreshCart = useCallback(async () => {
    if (!getStoredToken()) return;
    setCartLoading(true);
    try {
      const latest = await getCart();
      setCart(latest);
    } catch {
      // Keep previous cart view on transient refresh errors
    } finally {
      setCartLoading(false);
    }
  }, []);

  useEffect(() => {
    const token = getStoredToken();
    setHasToken(Boolean(token));
    if (token) {
      void refreshCart();
    }
  }, [refreshCart]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const sendMessage = useCallback(
    async (text: string, options?: { confirmAction?: boolean; previewBubbleId?: string }) => {
      const trimmed = text.trim();
      if (!trimmed || sendingRef.current) return;

      sendingRef.current = true;
      setSending(true);
      setError(null);

      if (options?.previewBubbleId) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === options.previewBubbleId ? { ...m, confirmed: true } : m,
          ),
        );
      }

      const userBubbleId = `u-${Date.now()}`;
      const assistantBubbleId = `a-${Date.now() + 1}`;

      setMessages((prev) => [
        ...prev,
        { id: userBubbleId, role: 'user', content: trimmed, tools: [] },
        { id: assistantBubbleId, role: 'assistant', content: '', tools: [] },
      ]);
      setInput('');

      let shouldRefreshCart = false;
      let assistantReplyText = '';

      try {
        await streamChat({
          sessionId,
          message: trimmed,
          confirmAction: options?.confirmAction,
          onEvent: (ev) => {
            if (ev.event === 'session' && typeof ev.data.session_id === 'string') {
              setSessionId(ev.data.session_id);
              return;
            }

            if (ev.event === 'text' && typeof ev.data.delta === 'string') {
              const delta = ev.data.delta;
              assistantReplyText += delta;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantBubbleId ? { ...m, content: m.content + delta } : m,
                ),
              );
              return;
            }

            if (ev.event === 'tool-call') {
              const toolName = String(ev.data.toolName ?? 'tool');
              const traceItem: ToolTraceItem = {
                id: `${assistantBubbleId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                toolName,
                status: 'running',
                input: ev.data.input,
              };
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantBubbleId
                    ? { ...m, tools: [...m.tools, traceItem] }
                    : m,
                ),
              );
              return;
            }

            if (ev.event === 'tool-result') {
              const toolName = String(ev.data.toolName ?? 'tool');
              const output = ev.data.output;
              const failed = isToolError(output);
              const parsed = tryParseToolOutput(output);

              if (
                toolName === 'add_to_cart' ||
                toolName === 'view_cart' ||
                toolName === 'place_order'
              ) {
                shouldRefreshCart = true;
                void refreshCart();
              }

              let preview: OrderPreviewData | undefined;
              let placedOrderId: string | undefined;
              if (toolName === 'preview_order' && parsed?.ok === true && parsed.summary) {
                preview = {
                  confirmation_id: String(parsed.confirmation_id ?? ''),
                  extra_confirmation_required: Boolean(parsed.extra_confirmation_required),
                  summary: parsed.summary as OrderPreviewData['summary'],
                };
                lastPreviewRef.current = preview;
              } else if (
                toolName === 'place_order' &&
                parsed?.ok === true &&
                typeof parsed.order_id === 'string'
              ) {
                placedOrderId = parsed.order_id;
              } else if (
                toolName === 'place_order' &&
                parsed?.code === 'HIGH_VALUE_RECONFIRM' &&
                typeof parsed.new_confirmation_id === 'string' &&
                lastPreviewRef.current
              ) {
                preview = {
                  ...lastPreviewRef.current,
                  confirmation_id: parsed.new_confirmation_id,
                  isSecondStep: true,
                };
                lastPreviewRef.current = preview;
              }

              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id !== assistantBubbleId) {
                    return placedOrderId && m.preview ? { ...m, confirmed: true } : m;
                  }
                  const tools = [...m.tools];
                  let updated = false;
                  for (let i = tools.length - 1; i >= 0; i--) {
                    const t = tools[i];
                    if (t && t.toolName === toolName && t.status === 'running') {
                      tools[i] = { ...t, status: failed ? 'error' : 'done', output };
                      updated = true;
                      break;
                    }
                  }
                  if (!updated) {
                    tools.push({
                      id: `${assistantBubbleId}-r-${tools.length}`,
                      toolName,
                      status: failed ? 'error' : 'done',
                      output,
                    });
                  }
                  return {
                    ...m,
                    tools,
                    ...(preview ? { preview, confirmed: Boolean(placedOrderId || m.orderId) } : {}),
                    ...(placedOrderId ? { orderId: placedOrderId, confirmed: true } : {}),
                  };
                }),
              );
              return;
            }

            if (ev.event === 'error') {
              setError(String(ev.data.message ?? 'Chat stream error'));
            }
          },
        });

        if (shouldRefreshCart) {
          await refreshCart();
        }
        if (assistantReplyText) {
          voice.speak(assistantReplyText);
        }
      } catch (err) {
        if (err instanceof ApiError) {
          setError(err.message);
        } else {
          setError('Unable to send message. Please try again.');
        }
      } finally {
        sendingRef.current = false;
        setSending(false);
      }
    },
    [refreshCart, sessionId, voice],
  );

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void sendMessage(input);
  }

  if (!hasToken) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-stone-200 bg-white p-8 text-center shadow-sm">
        <h1 className="text-xl font-bold text-stone-900">Sign in to chat with Genie</h1>
        <p className="mt-2 text-sm text-stone-600">
          Genie uses your saved diet, allergen rules, and city on every request.
        </p>
        <div className="mt-5 flex justify-center gap-3">
          <Link
            href="/login"
            className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white hover:bg-brand-600"
          >
            Log in
          </Link>
          <Link
            href="/signup"
            className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
          >
            Sign up
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <section className="flex min-h-[70vh] flex-col rounded-2xl border border-stone-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-stone-200 px-5 py-3">
          <div>
            <h1 className="text-lg font-bold text-stone-900">Genie Assistant</h1>
            <p className="text-xs text-stone-500">
              Every tool call is visible and every safety rule is enforced on the server.
            </p>
          </div>
          {voice.ttsSupported && (
            <button
              type="button"
              onClick={voice.toggleMute}
              className="rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
              aria-label={voice.muted ? 'Unmute spoken replies' : 'Mute spoken replies'}
            >
              {voice.muted ? 'Muted' : 'Voice On'}
            </button>
          )}
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {messages.length === 0 && (() => {
            const suggestions = getClientMealSuggestions();
            return (
              <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50 p-6 text-center text-sm text-stone-500">
                <p className="mb-3 font-medium text-stone-700">{suggestions.label}</p>
                <div className="flex flex-wrap justify-center gap-2">
                  {suggestions.prompts.map((promptText) => (
                    <button
                      key={promptText}
                      type="button"
                      onClick={() => setInput(promptText)}
                      className="rounded-full border border-stone-300 bg-white px-3 py-1.5 text-xs text-stone-700 transition hover:border-brand-500 hover:text-brand-600"
                    >
                      {promptText}
                    </button>
                  ))}
                </div>
              </div>
            );
          })()}

          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${
                  msg.role === 'user'
                    ? 'bg-brand-500 text-white'
                    : 'border border-stone-200 bg-white text-stone-800'
                }`}
              >
                {msg.role === 'assistant' && <ToolTrace items={msg.tools} />}
                {msg.content && <p className="whitespace-pre-wrap">{msg.content}</p>}
                {msg.role === 'assistant' && !msg.content && msg.tools.length === 0 && sending && (
                  <p className="text-stone-400">Thinking…</p>
                )}
                {msg.preview && (
                  <PreviewCard
                    preview={msg.preview}
                    disabled={sending}
                    confirmed={Boolean(msg.confirmed)}
                    onConfirm={() =>
                      void sendMessage('yes', {
                        confirmAction: true,
                        previewBubbleId: msg.id,
                      })
                    }
                  />
                )}
                {msg.orderId && <OrderTracker orderId={msg.orderId} />}
              </div>
            </div>
          ))}
          <div ref={bottomRef} />
        </div>

        {error && (
          <div
            role="alert"
            className="mx-5 mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
          >
            {error}
          </div>
        )}

        {voice.voiceError && (
          <div className="mx-5 mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {voice.voiceError}
          </div>
        )}

        {!voice.sttSupported && (
          <div className="mx-5 mb-2 text-xs text-stone-400">
            Voice input isn&apos;t supported in this browser; please type your message.
          </div>
        )}

        {voice.listening && (
          <div className="mx-5 mb-2 flex items-center gap-2 text-xs font-medium text-red-600">
            <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-red-600" />
            Listening… review the transcript below before sending.
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex gap-2 border-t border-stone-200 p-4">
          <button
            type="button"
            disabled={!voice.sttSupported || sending}
            onClick={() => (voice.listening ? voice.stopListening() : voice.startListening())}
            title={
              !voice.sttSupported
                ? 'Voice input unsupported in this browser'
                : voice.listening
                  ? 'Stop listening'
                  : 'Speak your message'
            }
            aria-label={voice.listening ? 'Stop voice input' : 'Start voice input'}
            className={`rounded-lg border px-3 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
              voice.listening
                ? 'border-red-500 bg-red-50 text-red-600'
                : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-100'
            }`}
          >
            {voice.listening ? 'Stop' : 'Mic'}
          </button>
          <input
            type="text"
            value={input}
            disabled={sending}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask Genie what you'd like to eat…"
            className="flex-1 rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500 disabled:bg-stone-100"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {sending ? 'Sending…' : 'Send'}
          </button>
        </form>
      </section>

      <CartPanel cart={cart} loading={cartLoading} onRefresh={() => void refreshCart()} />
    </div>
  );
}
