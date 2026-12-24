import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import type { ApiTokenRecord, AuthStore, AuthUser } from './auth/store.js';
import { isApproval } from './chat/approval.js';
import type { ChatMessageRecord, ChatSessionRecord, ChatStore } from './chat/store.js';

function createStores() {
  const users = new Map<string, AuthUser>();
  const tokens: ApiTokenRecord[] = [];
  const authStore: AuthStore = {
    async createUser(input) {
      const user: AuthUser = { id: randomUUID(), ...input, createdAt: new Date() };
      users.set(user.id, user);
      return { ...user };
    },
    async findUserByEmail(email) {
      for (const u of users.values()) if (u.email === email) return { ...u };
      return null;
    },
    async findUserById(userId) {
      const u = users.get(userId);
      return u ? { ...u } : null;
    },
    async updateUserProfile(userId, patch) {
      const u = users.get(userId);
      if (!u) return null;
      const updated = { ...u, ...patch };
      users.set(userId, updated);
      return { ...updated };
    },
    async createToken(input) {
      const rec: ApiTokenRecord = { id: randomUUID(), ...input };
      tokens.push(rec);
      return rec;
    },
    async findTokenWithUser(tokenHash) {
      const token = tokens.find((t) => t.tokenHash === tokenHash);
      if (!token) return null;
      const user = users.get(token.userId);
      if (!user) return null;
      return { token: { ...token }, user: { ...user } };
    },
  };

  const sessions = new Map<string, ChatSessionRecord>();
  const messages: ChatMessageRecord[] = [];
  const chatStore: ChatStore = {
    async createSession(userId) {
      const now = new Date();
      const s: ChatSessionRecord = {
        id: randomUUID(),
        userId,
        sessionRestrictions: [],
        createdAt: now,
        updatedAt: now,
      };
      sessions.set(s.id, s);
      return { ...s };
    },
    async getSessionForUser(sessionId, userId) {
      const s = sessions.get(sessionId);
      if (!s || s.userId !== userId) return null;
      return { ...s };
    },
    async listMessages(sessionId) {
      return messages.filter((m) => m.sessionId === sessionId);
    },
    async appendMessage(input) {
      const m: ChatMessageRecord = {
        id: randomUUID(),
        sessionId: input.sessionId,
        role: input.role,
        content: input.content,
        toolCalls: input.toolCalls ?? null,
        createdAt: new Date(),
      };
      messages.push(m);
      return { ...m };
    },
    async updateSessionRestrictions() {},
  };

  return { authStore, chatStore };
}

function extractSessionId(sse: string): string {
  const match = /"session_id":"([^"]+)"/.exec(sse);
  return match?.[1] ?? '';
}

describe('isApproval', () => {
  it('accepts clear unqualified approvals', () => {
    for (const msg of ['yes', 'Yes!', 'confirm', 'ok', 'go ahead', 'yes please', 'proceed']) {
      expect(isApproval(msg)).toBe(true);
    }
  });

  it('rejects modifications, negations, and ambiguous replies', () => {
    for (const msg of [
      'yes but remove the naan',
      'yes, change quantity to 2',
      'no',
      'cancel',
      'maybe',
      'yes wait a minute',
      '',
    ]) {
      expect(isApproval(msg)).toBe(false);
    }
  });

  it('accepts unambiguous Hinglish approvals and rejects qualified/ambiguous Hinglish', () => {
    for (const msg of [
      'haan',
      'haan ji',
      'hanji',
      'theek hai',
      'thik hai',
      'order kar do',
      'haan kar do',
      'confirm kar do',
      'pakka confirm',
    ]) {
      expect(isApproval(msg)).toBe(true);
    }

    for (const msg of [
      'haan par naan hata do',
      'haan lekin price kam karo',
      'nahi',
      'nahin abhi nahi',
      'ruko baad mein',
      'shayad',
      'dekhte hain',
      'theek hai par spicy kam',
      'order mat karo',
    ]) {
      expect(isApproval(msg)).toBe(false);
    }
  });
});

describe('POST /api/chat approval gate', () => {
  it('blocks a mock model that tries to preview and place in the same turn', async () => {
    const { authStore, chatStore } = createStores();
    const mcpPlaceSpy = vi.fn(async () => ({ ok: true, order_id: 'ord-1' }));

    const app = createApp({
      authStore,
      chatStore,
      chatOverrides: {
        createMcpClientFn: async () => ({
          tools: async () => ({
            place_order: { execute: mcpPlaceSpy },
          }),
          close: async () => undefined,
        }),
        streamTextFn: ({ tools }) => ({
          fullStream: (async function* () {
            // Model previews and immediately tries to place with id1 in the same turn
            yield {
              type: 'tool-result',
              toolName: 'preview_order',
              output: { ok: true, confirmation_id: 'conf-same-turn' },
            };
            const placeTool = tools.place_order as {
              execute: (a: { confirmation_id: string }) => Promise<unknown>;
            };
            const res = await placeTool.execute({ confirmation_id: 'conf-same-turn' });
            yield { type: 'tool-result', toolName: 'place_order', output: res };
          })(),
          usage: Promise.resolve({ totalTokens: 10 }),
        }),
      },
    });

    const signup = await app.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'same@example.com', password: 'password123', city: 'Pune' }),
    });
    const { token } = (await signup.json()) as { token: string };

    const res = await app.request('/api/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'yes' }),
    });
    const sse = await res.text();
    expect(mcpPlaceSpy).toHaveBeenCalledTimes(0);
    expect(sse).toContain('CONFIRMATION_FROM_PRIOR_TURN_REQUIRED');
  });

  it('blocks "yes but remove the naan" and "no", and allows unqualified "yes" on next turn', async () => {
    const { authStore, chatStore } = createStores();
    const mcpPlaceSpy = vi.fn(async () => ({ ok: true, order_id: 'ord-ok' }));
    let turn = 0;

    const app = createApp({
      authStore,
      chatStore,
      chatOverrides: {
        createMcpClientFn: async () => ({
          tools: async () => ({ place_order: { execute: mcpPlaceSpy } }),
          close: async () => undefined,
        }),
        streamTextFn: ({ tools }) => ({
          fullStream: (async function* () {
            turn++;
            if (turn === 1) {
              yield {
                type: 'tool-result',
                toolName: 'preview_order',
                output: { ok: true, confirmation_id: 'conf-1' },
              };
            } else {
              const placeTool = tools.place_order as {
                execute: (a: { confirmation_id: string }) => Promise<unknown>;
              };
              const res = await placeTool.execute({ confirmation_id: 'conf-1' });
              yield { type: 'tool-result', toolName: 'place_order', output: res };
            }
          })(),
          usage: Promise.resolve({ totalTokens: 10 }),
        }),
      },
    });

    const signup = await app.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'mod@example.com', password: 'password123', city: 'Pune' }),
    });
    const { token } = (await signup.json()) as { token: string };
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    // Turn 1: preview
    const t1 = await (
      await app.request('/api/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({ message: 'order dal' }),
      })
    ).text();
    const sessionId = extractSessionId(t1);

    // Turn 2: "yes but remove the naan" -> blocked
    const t2 = await (
      await app.request('/api/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({ session_id: sessionId, message: 'yes but remove the naan' }),
      })
    ).text();
    expect(mcpPlaceSpy).toHaveBeenCalledTimes(0);
    expect(t2).toContain('APPROVAL_REQUIRED');

    // Turn 3: "no" -> blocked
    const t3 = await (
      await app.request('/api/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({ session_id: sessionId, message: 'no' }),
      })
    ).text();
    expect(mcpPlaceSpy).toHaveBeenCalledTimes(0);
    expect(t3).toContain('APPROVAL_REQUIRED');

    // Turn 4: "yes" -> allowed!
    const t4 = await (
      await app.request('/api/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({ session_id: sessionId, message: 'yes' }),
      })
    ).text();
    expect(mcpPlaceSpy).toHaveBeenCalledTimes(1);
    expect(t4).toContain('ord-ok');
  });

  it('requires a second separate "yes" turn for high-value (>2000) orders', async () => {
    const { authStore, chatStore } = createStores();
    const mcpPlaceSpy = vi.fn(async ({ confirmation_id }: { confirmation_id: string }) => {
      if (confirmation_id === 'conf-hv-1') {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                ok: false,
                code: 'HIGH_VALUE_RECONFIRM',
                new_confirmation_id: 'conf-hv-2',
              }),
            },
          ],
        };
      }
      return { ok: true, order_id: 'ord-hv-ok' };
    });

    let turn = 0;
    const app = createApp({
      authStore,
      chatStore,
      chatOverrides: {
        createMcpClientFn: async () => ({
          tools: async () => ({ place_order: { execute: mcpPlaceSpy } }),
          close: async () => undefined,
        }),
        streamTextFn: ({ tools }) => ({
          fullStream: (async function* () {
            turn++;
            const placeTool = tools.place_order as {
              execute: (a: { confirmation_id: string }) => Promise<unknown>;
            };
            if (turn === 1) {
              yield {
                type: 'tool-result',
                toolName: 'preview_order',
                output: {
                  ok: true,
                  confirmation_id: 'conf-hv-1',
                  extra_confirmation_required: true,
                },
              };
            } else if (turn === 2) {
              const first = await placeTool.execute({ confirmation_id: 'conf-hv-1' });
              yield { type: 'tool-result', toolName: 'place_order', output: first };
              // Mock model misbehaves and tries conf-hv-2 in the SAME turn -> MUST be blocked
              const secondSameTurn = await placeTool.execute({ confirmation_id: 'conf-hv-2' });
              yield { type: 'tool-result', toolName: 'place_order', output: secondSameTurn };
            } else {
              const secondNextTurn = await placeTool.execute({ confirmation_id: 'conf-hv-2' });
              yield { type: 'tool-result', toolName: 'place_order', output: secondNextTurn };
            }
          })(),
          usage: Promise.resolve({ totalTokens: 10 }),
        }),
      },
    });

    const signup = await app.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'hv@example.com', password: 'password123', city: 'Pune' }),
    });
    const { token } = (await signup.json()) as { token: string };
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    const t1 = await (
      await app.request('/api/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({ message: 'order feast' }),
      })
    ).text();
    const sessionId = extractSessionId(t1);

    // Turn 2: first "yes" triggers HIGH_VALUE_RECONFIRM, immediate retry with conf-hv-2 is blocked
    const t2 = await (
      await app.request('/api/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({ session_id: sessionId, message: 'yes' }),
      })
    ).text();
    expect(mcpPlaceSpy).toHaveBeenCalledTimes(1); // Only conf-hv-1 hit MCP
    expect(t2).toContain('HIGH_VALUE_RECONFIRM');
    expect(t2).toContain('CONFIRMATION_FROM_PRIOR_TURN_REQUIRED');

    // Turn 3: second "yes" succeeds with conf-hv-2
    const t3 = await (
      await app.request('/api/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({ session_id: sessionId, message: 'yes' }),
      })
    ).text();
    expect(mcpPlaceSpy).toHaveBeenCalledTimes(2);
    expect(t3).toContain('ord-hv-ok');
  });

  it('blocks Hinglish "haan par naan hata do" and allows separate-turn "haan kar do"', async () => {
    const { authStore, chatStore } = createStores();
    const mcpPlaceSpy = vi.fn(async () => ({ ok: true, order_id: 'ord-hinglish' }));
    let turn = 0;

    const app = createApp({
      authStore,
      chatStore,
      chatOverrides: {
        createMcpClientFn: async () => ({
          tools: async () => ({ place_order: { execute: mcpPlaceSpy } }),
          close: async () => undefined,
        }),
        streamTextFn: ({ tools }) => ({
          fullStream: (async function* () {
            turn++;
            if (turn === 1) {
              yield {
                type: 'tool-result',
                toolName: 'preview_order',
                output: { ok: true, confirmation_id: 'conf-hi-1' },
              };
            } else {
              const placeTool = tools.place_order as {
                execute: (a: { confirmation_id: string }) => Promise<unknown>;
              };
              const res = await placeTool.execute({ confirmation_id: 'conf-hi-1' });
              yield { type: 'tool-result', toolName: 'place_order', output: res };
            }
          })(),
          usage: Promise.resolve({ totalTokens: 10 }),
        }),
      },
    });

    const signup = await app.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'hinglish@example.com', password: 'password123', city: 'Pune' }),
    });
    const { token } = (await signup.json()) as { token: string };
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    const t1 = await (
      await app.request('/api/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({ message: 'kuch veg 300 ke andar' }),
      })
    ).text();
    const sessionId = extractSessionId(t1);

    const t2 = await (
      await app.request('/api/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({ session_id: sessionId, message: 'haan par naan hata do' }),
      })
    ).text();
    expect(mcpPlaceSpy).toHaveBeenCalledTimes(0);
    expect(t2).toContain('APPROVAL_REQUIRED');

    const t3 = await (
      await app.request('/api/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({ session_id: sessionId, message: 'haan kar do' }),
      })
    ).text();
    expect(mcpPlaceSpy).toHaveBeenCalledTimes(1);
    expect(t3).toContain('ord-hinglish');
  });
});
