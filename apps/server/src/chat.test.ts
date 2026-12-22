import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import type { ApiTokenRecord, AuthStore, AuthUser } from './auth/store.js';
import type { ChatMessageRecord, ChatSessionRecord, ChatStore } from './chat/store.js';

function createInMemoryAuthStore(): AuthStore {
  const users = new Map<string, AuthUser>();
  const tokens: ApiTokenRecord[] = [];
  return {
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
}

function createInMemoryChatStore() {
  const sessions = new Map<string, ChatSessionRecord>();
  const messages: ChatMessageRecord[] = [];
  const store: ChatStore = {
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
    async updateSessionRestrictions(sessionId, restrictions) {
      const s = sessions.get(sessionId);
      if (s) s.sessionRestrictions = [...restrictions];
    },
  };
  return { store, sessions, messages };
}

describe('POST /api/chat', () => {
  it('returns 401 without bearer token', async () => {
    const authStore = createInMemoryAuthStore();
    const { store: chatStore } = createInMemoryChatStore();
    const app = createApp({ authStore, chatStore });

    const res = await app.request('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'hi' }),
    });
    expect(res.status).toBe(401);
  });

  it('streams text and tool events, persists history, and closes MCP client', async () => {
    const authStore = createInMemoryAuthStore();
    const { store: chatStore, messages } = createInMemoryChatStore();
    const closeSpy = vi.fn(async () => undefined);
    const seenAuthToken: string[] = [];

    const app = createApp({
      authStore,
      chatStore,
      chatOverrides: {
        createMcpClientFn: async ({ bearerToken }) => {
          seenAuthToken.push(bearerToken);
          return {
            tools: async () => ({ search_restaurants: {} }),
            close: closeSpy,
          };
        },
        streamTextFn: () => ({
          fullStream: (async function* () {
            yield { type: 'tool-call', toolName: 'search_restaurants', input: { spice_min: 3 } };
            yield {
              type: 'tool-result',
              toolName: 'search_restaurants',
              output: { restaurants: [] },
            };
            yield { type: 'text-delta', text: 'Found ' };
            yield { type: 'text-delta', text: 'spicy options!' };
          })(),
          usage: Promise.resolve({ inputTokens: 10, outputTokens: 5, totalTokens: 15 }),
        }),
      },
    });

    const signup = await app.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'chat@example.com', password: 'password123', city: 'Pune' }),
    });
    const { token } = (await signup.json()) as { token: string };

    const res = await app.request('/api/chat', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ message: 'Find spicy food' }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');

    const sseText = await res.text();
    expect(sseText).toContain('event: session');
    expect(sseText).toContain('event: tool-call');
    expect(sseText).toContain('event: tool-result');
    expect(sseText).toContain('event: text');
    expect(sseText).toContain('event: done');
    expect(sseText).toContain('"totalTokens":15');

    expect(seenAuthToken).toEqual([token]);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe('user');
    expect(messages[1]?.role).toBe('assistant');
    expect(messages[1]?.content).toBe('Found spicy options!');
    expect(messages[1]?.toolCalls).toHaveLength(2);
  });

  it('prevents user A from accessing user B chat session', async () => {
    const authStore = createInMemoryAuthStore();
    const { store: chatStore } = createInMemoryChatStore();
    const app = createApp({ authStore, chatStore });

    const signupA = await app.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'a@example.com', password: 'password123', city: 'Pune' }),
    });
    const { token: tokenA } = (await signupA.json()) as { token: string };

    const signupB = await app.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'b@example.com', password: 'password123', city: 'Pune' }),
    });
    const { user: userB } = (await signupB.json()) as { user: { id: string } };
    const sessionB = await chatStore.createSession(userB.id);

    const res = await app.request('/api/chat', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ session_id: sessionB.id, message: 'hi' }),
    });
    expect(res.status).toBe(404);
  });
});
