import { type ChatRole, chatMessages, chatSessions, type Database } from '@twiggy/db';
import { and, asc, eq } from 'drizzle-orm';

export interface ChatSessionRecord {
  id: string;
  userId: string;
  sessionRestrictions: string[];
  createdAt: Date;
  updatedAt: Date;
}

export interface ChatMessageRecord {
  id: string;
  sessionId: string;
  role: ChatRole;
  content: string;
  toolCalls: unknown[] | null;
  createdAt: Date;
}

export interface ChatStore {
  createSession(userId: string): Promise<ChatSessionRecord>;
  getSessionForUser(sessionId: string, userId: string): Promise<ChatSessionRecord | null>;
  listMessages(sessionId: string): Promise<ChatMessageRecord[]>;
  appendMessage(input: {
    sessionId: string;
    role: ChatRole;
    content: string;
    toolCalls?: unknown[] | null;
  }): Promise<ChatMessageRecord>;
  updateSessionRestrictions(sessionId: string, restrictions: string[]): Promise<void>;
}

/**
 * Drizzle-backed ChatStore persisting chat sessions and message history per user.
 */
export function createDrizzleChatStore(db: Database): ChatStore {
  return {
    async createSession(userId) {
      const [row] = await db
        .insert(chatSessions)
        .values({ userId, sessionRestrictions: [] })
        .returning();
      if (!row) throw new Error('Failed to create chat session');
      return row;
    },

    async getSessionForUser(sessionId, userId) {
      const [row] = await db
        .select()
        .from(chatSessions)
        .where(and(eq(chatSessions.id, sessionId), eq(chatSessions.userId, userId)))
        .limit(1);
      return row ?? null;
    },

    async listMessages(sessionId) {
      return db
        .select()
        .from(chatMessages)
        .where(eq(chatMessages.sessionId, sessionId))
        .orderBy(asc(chatMessages.createdAt));
    },

    async appendMessage(input) {
      const [row] = await db
        .insert(chatMessages)
        .values({
          sessionId: input.sessionId,
          role: input.role,
          content: input.content,
          toolCalls: input.toolCalls ?? null,
        })
        .returning();
      if (!row) throw new Error('Failed to append chat message');
      await db
        .update(chatSessions)
        .set({ updatedAt: new Date() })
        .where(eq(chatSessions.id, input.sessionId));
      return row;
    },

    async updateSessionRestrictions(sessionId, restrictions) {
      await db
        .update(chatSessions)
        .set({ sessionRestrictions: restrictions, updatedAt: new Date() })
        .where(eq(chatSessions.id, sessionId));
    },
  };
}
