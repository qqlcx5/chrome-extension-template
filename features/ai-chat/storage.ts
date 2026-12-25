import Dexie, { type Table } from 'dexie';
import { toCloneableRaw } from '@/services/db';
import { parseThreadRecord } from './schema';
import type { ChatStorageAdapter, ThreadRecord } from './types';

class AiChatDatabase extends Dexie {
  threads!: Table<ThreadRecord, string>;

  constructor(dbName: string) {
    super(dbName);
    this.version(1).stores({
      threads: 'id, updatedAt, createdAt',
    });
  }
}

const dbInstances = new Map<string, AiChatDatabase>();

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function getDb(dbName: string): AiChatDatabase {
  let instance = dbInstances.get(dbName);
  if (!instance) {
    instance = new AiChatDatabase(dbName);
    dbInstances.set(dbName, instance);
  }
  return instance;
}

/**
 * Offline-first IndexedDB storage adapter powered by Dexie.
 * Automatically dehydrates Vue reactive proxies via toCloneableRaw
 * and validates loaded records with Zod (Parse, Don't Validate).
 */
export function createDexieChatStorage(dbName = 'AiChatStudioDatabase'): ChatStorageAdapter {
  if (!hasIndexedDb()) {
    return createMemoryChatStorage();
  }

  return {
    async loadThreads(): Promise<ThreadRecord[]> {
      try {
        const rawRows = await getDb(dbName).threads.orderBy('updatedAt').reverse().toArray();
        const valid: ThreadRecord[] = [];
        for (const row of rawRows) {
          const parsed = parseThreadRecord(row);
          if (parsed) {
            valid.push(parsed);
          }
        }
        return valid;
      } catch (err) {
        console.warn('[ai-chat/storage] Failed to load threads from IndexedDB:', err);
        return [];
      }
    },

    async saveThread(thread: ThreadRecord): Promise<void> {
      try {
        const plain = toCloneableRaw(thread);
        await getDb(dbName).threads.put(plain);
      } catch (err) {
        console.warn('[ai-chat/storage] Failed to persist thread:', err);
      }
    },

    async deleteThread(threadId: string): Promise<void> {
      try {
        await getDb(dbName).threads.delete(threadId);
      } catch (err) {
        console.warn('[ai-chat/storage] Failed to delete thread:', err);
      }
    },

    async clearAll(): Promise<void> {
      try {
        await getDb(dbName).threads.clear();
      } catch (err) {
        console.warn('[ai-chat/storage] Failed to clear threads:', err);
      }
    },
  };
}

/**
 * In-memory storage adapter for unit tests or ephemeral sessions.
 */
export function createMemoryChatStorage(initial: ThreadRecord[] = []): ChatStorageAdapter {
  const store = new Map<string, ThreadRecord>();
  for (const t of initial) {
    store.set(t.id, toCloneableRaw(t));
  }

  return {
    async loadThreads(): Promise<ThreadRecord[]> {
      const valid: ThreadRecord[] = [];
      for (const raw of store.values()) {
        const parsed = parseThreadRecord(raw);
        if (parsed) valid.push(parsed);
      }
      return valid.sort((a, b) => b.updatedAt - a.updatedAt);
    },

    async saveThread(thread: ThreadRecord): Promise<void> {
      store.set(thread.id, toCloneableRaw(thread));
    },

    async deleteThread(threadId: string): Promise<void> {
      store.delete(threadId);
    },

    async clearAll(): Promise<void> {
      store.clear();
    },
  };
}
