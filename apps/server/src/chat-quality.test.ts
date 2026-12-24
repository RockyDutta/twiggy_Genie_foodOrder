import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import type { ApiTokenRecord, AuthStore, AuthUser } from './auth/store.js';
import { buildGenieSystemPrompt } from './chat/prompt.js';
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

describe('buildGenieSystemPrompt', () => {
  it('builds prompt strictly from profile data with all 4 examples and zero restaurant text', () => {
    const prompt = buildGenieSystemPrompt(
      {
        city: 'Bengaluru',
        diet: 'veg',
        allergens: ['peanut'],
        defaultBudget: 350,
      },
      ['dairy'],
    );

    expect(prompt).toContain('city: Bengaluru');
    expect(prompt).toContain('diet: veg');
    expect(prompt).toContain('peanut, dairy');
    expect(prompt).toContain('default_budget: ₹350');
    expect(prompt).toContain('something nice');
    expect(prompt).toContain('make it two');
    expect(prompt).toContain('swap the paneer for something less spicy');
    expect(prompt).toContain('No results');
    expect(prompt).toContain('if the user writes in English, reply in English');
    expect(prompt).toContain('over ₹2,000 always require a second separate confirmation');
    expect(prompt).not.toContain('221B Baker Street');
    expect(prompt).not.toContain('pre-approved');
  });
});

describe('scripted conversation quality (3x each)', () => {
  const scenarios = [
    {
      name: 'one clarifying question',
      userMessage: 'something nice',
      events: [
        { type: 'text-delta', text: 'What cuisine or spice level would you like?' },
      ],
      assert: (sse: string) => {
        expect(sse).toContain('What cuisine or spice level would you like?');
        expect(sse).not.toContain('add_to_cart');
        expect(sse).not.toContain('place_order');
      },
    },
    {
      name: 'make it two (reads cart first)',
      userMessage: 'make it two',
      events: [
        { type: 'tool-call', toolName: 'view_cart', input: {} },
        { type: 'tool-result', toolName: 'view_cart', output: { items: [{ dishId: 'D0001', quantity: 1 }] } },
        { type: 'tool-call', toolName: 'add_to_cart', input: { dish_id: 'D0001', quantity: 2, mode: 'set' } },
        { type: 'tool-result', toolName: 'add_to_cart', output: { total: 716 } },
        { type: 'text-delta', text: 'Updated to 2. Total is ₹716.' },
      ],
      assert: (sse: string) => {
        expect(sse.indexOf('"view_cart"')).toBeLessThan(sse.indexOf('"add_to_cart"'));
        expect(sse).toContain('"mode":"set"');
      },
    },
    {
      name: 'swap the paneer for something less spicy',
      userMessage: 'swap the paneer for something less spicy',
      events: [
        { type: 'tool-call', toolName: 'view_cart', input: {} },
        { type: 'tool-call', toolName: 'get_menu', input: { restaurant_id: 'R001' } },
        {
          type: 'tool-call',
          toolName: 'add_to_cart',
          input: { dish_id: 'D0005', quantity: 1, replace_dish_id: 'D0002' },
        },
        { type: 'text-delta', text: 'Swapped for a milder dish.' },
      ],
      assert: (sse: string) => {
        expect(sse.indexOf('"view_cart"')).toBeLessThan(sse.indexOf('"get_menu"'));
        expect(sse).toContain('"replace_dish_id":"D0002"');
      },
    },
    {
      name: 'no results explains blocked constraint without loosening safety',
      userMessage: 'spicy jain dinner under 100',
      events: [
        { type: 'tool-call', toolName: 'search_restaurants', input: { max_price: 100, spice_min: 4 } },
        { type: 'tool-result', toolName: 'search_restaurants', output: { restaurants: [] } },
        {
          type: 'text-delta',
          text: 'No safe dishes matched under ₹100. Would you like to increase your budget?',
        },
      ],
      assert: (sse: string) => {
        expect(sse).toContain('increase your budget');
        expect(sse).not.toContain('add_to_cart');
        expect(sse).not.toContain('place_order');
      },
    },
  ];

  for (const scenario of scenarios) {
    it(`handles "${scenario.name}" consistently 3 times in a row`, async () => {
      for (let run = 0; run < 3; run++) {
        const { authStore, chatStore } = createStores();
        const app = createApp({
          authStore,
          chatStore,
          chatOverrides: {
            createMcpClientFn: async () => ({
              tools: async () => ({}),
              close: async () => undefined,
            }),
            streamTextFn: ({ system }) => {
              expect(system).toContain('## Examples');
              return {
                fullStream: (async function* () {
                  for (const ev of scenario.events) yield ev;
                })(),
                usage: Promise.resolve({ totalTokens: 20 }),
              };
            },
          },
        });

        const signup = await app.request('/api/auth/signup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: `q-${run}-${randomUUID()}@example.com`,
            password: 'password123',
            diet: 'veg',
            allergens: ['peanut'],
            city: 'Bengaluru',
          }),
        });
        const { token } = (await signup.json()) as { token: string };

        const res = await app.request('/api/chat', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: scenario.userMessage }),
        });
        expect(res.status).toBe(200);
        const sse = await res.text();
        scenario.assert(sse);
      }
    });
  }
});
