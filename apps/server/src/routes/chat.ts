import { deriveUsualOrders, type UsualOrder } from '@twiggy/core';
import { google } from '@ai-sdk/google';
import { createMCPClient } from '@ai-sdk/mcp';
import { stepCountIs, streamText, type ModelMessage } from 'ai';
import { Hono, type MiddlewareHandler } from 'hono';
import { z } from 'zod';
import {
  collectPriorConfirmationIds,
  isApproval,
  wrapToolsWithApprovalGate,
} from '../chat/approval.js';
import { buildGenieSystemPrompt } from '../chat/prompt.js';
import type { ChatStore } from '../chat/store.js';
import type { CommerceStore } from '../commerce/store.js';
import { jsonError } from '../middleware/error.js';
import type { AppVariables } from '../middleware/requireAuth.js';

const chatBodySchema = z.object({
  session_id: z.string().min(1).optional(),
  message: z.string().trim().min(1, 'message is required'),
  confirm_action: z.boolean().optional(),
});

export interface ChatStreamResult {
  fullStream: AsyncIterable<{
    type: string;
    text?: string;
    textDelta?: string;
    toolName?: string;
    input?: unknown;
    output?: unknown;
    error?: unknown;
  }>;
  usage: Promise<{
    inputTokens?: number | undefined;
    outputTokens?: number | undefined;
    totalTokens?: number | undefined;
  }>;
}

export interface McpClientLike {
  tools(): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}

export interface ChatRouterOptions {
  chatStore: ChatStore;
  commerceStore?: CommerceStore;
  requireAuth: MiddlewareHandler<{ Variables: AppVariables }>;
  mcpUrl: string;
  geminiModel?: string;
  maxSteps?: number;
  createMcpClientFn?: (params: { url: string; bearerToken: string }) => Promise<McpClientLike>;
  streamTextFn?: (params: {
    modelName: string;
    system: string;
    messages: ModelMessage[];
    tools: Record<string, unknown>;
    maxSteps: number;
  }) => ChatStreamResult;
}

function formatSse(event: string, data: unknown): Uint8Array {
  return new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/**
 * Creates the streaming POST /api/chat endpoint backed by AI SDK 7 and @ai-sdk/mcp.
 */
export function createChatRouter(options: ChatRouterOptions): Hono<{ Variables: AppVariables }> {
  const router = new Hono<{ Variables: AppVariables }>();
  const modelName = options.geminiModel ?? process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite';
  const maxSteps = options.maxSteps ?? 10;

  const makeMcpClient =
    options.createMcpClientFn ??
    (async ({ url, bearerToken }) => {
      const client = await createMCPClient({
        transport: {
          type: 'http',
          url,
          headers: { Authorization: `Bearer ${bearerToken}` },
        },
      });
      return {
        tools: async () => (await client.tools()) as Record<string, unknown>,
        close: () => client.close(),
      };
    });

  const runStreamText =
    options.streamTextFn ??
    ((params) => {
      if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY && process.env.GEMINI_API_KEY) {
        process.env.GOOGLE_GENERATIVE_AI_API_KEY = process.env.GEMINI_API_KEY;
      }
      return streamText({
        model: google(params.modelName),
        system: params.system,
        messages: params.messages,
        tools: params.tools as Parameters<typeof streamText>[0]['tools'],
        stopWhen: stepCountIs(params.maxSteps),
      }) as unknown as ChatStreamResult;
    });

  router.post('/api/chat', options.requireAuth, async (c) => {
    const rawBody = await c.req.json().catch(() => null);
    const parsed = chatBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
      );
    }

    const user = c.get('user');
    const authHeader = c.req.header('authorization') ?? '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    // Session ownership check
    let session = parsed.data.session_id
      ? await options.chatStore.getSessionForUser(parsed.data.session_id, user.id)
      : await options.chatStore.createSession(user.id);

    if (!session) {
      return jsonError(c, 404, 'SESSION_NOT_FOUND', 'Chat session was not found for this user.');
    }

    // Capture confirmation IDs from EARLIER turns before appending this turn's user message
    const priorHistoryRows = await options.chatStore.listMessages(session.id);
    const priorConfirmationIds = collectPriorConfirmationIds(priorHistoryRows);
    const approved = parsed.data.confirm_action === true || isApproval(parsed.data.message);

    await options.chatStore.appendMessage({
      sessionId: session.id,
      role: 'user',
      content: parsed.data.message,
    });

    const historyRows = await options.chatStore.listMessages(session.id);
    const messages: ModelMessage[] = historyRows
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: m.content,
      }));

    // Load derived usual orders (preference memory) — still re-checked by MCP tools before placing
    let usualOrders: UsualOrder[] = [];
    if (options.commerceStore?.listOrdersWithItemsByUser) {
      const pastOrders = await options.commerceStore
        .listOrdersWithItemsByUser(user.id)
        .catch(() => []);
      usualOrders = deriveUsualOrders(pastOrders);
    }

    const startedAt = Date.now();
    const sessionId = session.id;

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let mcpClient: McpClientLike | null = null;
        let assistantText = '';
        const recordedTools: unknown[] = [];

        controller.enqueue(formatSse('session', { session_id: sessionId }));

        try {
          mcpClient = await makeMcpClient({ url: options.mcpUrl, bearerToken });
          const rawTools = await mcpClient.tools();
          const tools = wrapToolsWithApprovalGate(rawTools, {
            approved,
            priorConfirmationIds,
          });

          const result = runStreamText({
            modelName,
            system: buildGenieSystemPrompt(
              user,
              session.sessionRestrictions,
              {
                approved,
                priorConfirmationIds: Array.from(priorConfirmationIds),
              },
              usualOrders,
            ),
            messages,
            tools,
            maxSteps,
          });

          for await (const part of result.fullStream) {
            if (part.type === 'text-delta') {
              const delta = part.text ?? part.textDelta ?? '';
              if (delta) {
                assistantText += delta;
                controller.enqueue(formatSse('text', { delta }));
              }
            } else if (part.type === 'tool-call') {
              const entry = { type: 'tool-call', toolName: part.toolName, input: part.input };
              recordedTools.push(entry);
              controller.enqueue(formatSse('tool-call', { toolName: part.toolName, input: part.input }));
            } else if (part.type === 'tool-result') {
              const entry = { type: 'tool-result', toolName: part.toolName, output: part.output };
              recordedTools.push(entry);
              controller.enqueue(
                formatSse('tool-result', { toolName: part.toolName, output: part.output }),
              );
            } else if (part.type === 'error') {
              controller.enqueue(
                formatSse('error', { message: String(part.error ?? 'Stream error') }),
              );
            }
          }

          const usage: {
            inputTokens?: number | undefined;
            outputTokens?: number | undefined;
            totalTokens?: number | undefined;
          } = await result.usage.catch(() => ({}));
          const latencyMs = Date.now() - startedAt;

          console.log(
            `[chat] session=${sessionId} user=${user.id} model=${modelName} tokens=${usage.totalTokens ?? 0} (in=${usage.inputTokens ?? 0}, out=${usage.outputTokens ?? 0}) latencyMs=${latencyMs}`,
          );

          controller.enqueue(
            formatSse('done', {
              session_id: sessionId,
              usage: {
                inputTokens: usage.inputTokens ?? 0,
                outputTokens: usage.outputTokens ?? 0,
                totalTokens: usage.totalTokens ?? 0,
              },
              latencyMs,
            }),
          );
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Unexpected chat error';
          controller.enqueue(formatSse('error', { message }));
        } finally {
          if (mcpClient) {
            await mcpClient.close().catch(() => undefined);
          }
          await options.chatStore
            .appendMessage({
              sessionId,
              role: 'assistant',
              content: assistantText,
              toolCalls: recordedTools.length > 0 ? recordedTools : null,
            })
            .catch(() => undefined);
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    });
  });

  return router;
}
