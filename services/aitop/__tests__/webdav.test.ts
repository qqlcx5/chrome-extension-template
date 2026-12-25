import assert from 'node:assert/strict';
import type { BoardState, PlanEntry } from '@/types/aitop';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() { return this.map.size; }
  clear() { this.map.clear(); }
  getItem(key: string) { return this.map.has(key) ? this.map.get(key)! : null; }
  key(index: number) { return [...this.map.keys()][index] ?? null; }
  removeItem(key: string) { this.map.delete(key); }
  setItem(key: string, value: string) { this.map.set(key, String(value)); }
}

const memLocalStorage = new MemoryStorage();
const extensionStorageData = new Map<string, unknown>();

Object.defineProperty(globalThis, 'localStorage', {
  value: memLocalStorage,
  writable: true,
  configurable: true,
});

const mockBrowser = {
  runtime: { id: 'test-extension-id' },
  storage: {
    local: {
      async get(keys?: string | string[] | Record<string, unknown> | null) {
        if (typeof keys === 'string') {
          return extensionStorageData.has(keys) ? { [keys]: extensionStorageData.get(keys) } : {};
        }
        const out: Record<string, unknown> = {};
        for (const [k, v] of extensionStorageData.entries()) out[k] = v;
        return out;
      },
      async set(items: Record<string, unknown>) {
        for (const [k, v] of Object.entries(items)) extensionStorageData.set(k, v);
      },
      async remove(keys: string | string[]) {
        for (const k of Array.isArray(keys) ? keys : [keys]) extensionStorageData.delete(k);
      },
    },
  },
  permissions: {
    async contains() { return true; },
    async request() { return true; },
  },
};

(globalThis as Record<string, unknown>).chrome = mockBrowser;
(globalThis as Record<string, unknown>).browser = mockBrowser;

const {
  DEFAULT_WEBDAV_CONFIG,
  clearEtagCache,
  loadWebDavConfig,
  mergeBackupPayloads,
  mergeBoardStates,
  saveWebDavConfig,
  uploadBackupToWebDav,
} = await import('../webdav.ts');

function makePlan(overrides: Partial<PlanEntry> = {}): PlanEntry {
  return {
    date: '2026-05-10',
    appetite: 4,
    lane: 'doing',
    bumpedCount: 0,
    ...overrides,
  };
}

function makeState(overrides: Partial<BoardState> = {}): BoardState {
  return {
    plan: {},
    logs: {},
    interrupts: [],
    restDays: [],
    snoozed: [],
    ...overrides,
  };
}

function run() {
  // 1. Disjoint plan & log merge via TinyBase MergeableStore
  const merged = mergeBoardStates(
    makeState({
      plan: { a: makePlan({ date: '2026-05-10', appetite: 2 }) },
      logs: { '2026-05-10': { a: 1.2 } },
      restDays: ['2026-05-01'],
    }),
    makeState({
      plan: { b: makePlan({ date: '2026-05-11', appetite: 3 }) },
      logs: { '2026-05-11': { b: 0.8 } },
      snoozed: ['s1'],
    }),
  );
  assert.equal(merged.plan.a?.appetite, 2);
  assert.equal(merged.plan.b?.appetite, 3);
  assert.equal(merged.logs['2026-05-10']?.a, 1.2);
  assert.equal(merged.logs['2026-05-11']?.b, 0.8);
  assert.deepEqual(merged.restDays, ['2026-05-01']);
  assert.deepEqual(merged.snoozed, ['s1']);

  // 2. Payload v1 -> v3 merge preserves pins, cockedIds, and newer plan entry
  const localPayload = {
    version: 1 as const,
    exportedAt: '2026-05-10T08:00:00.000Z',
    boardState: makeState({ plan: { a: makePlan({ appetite: 2 }) } }),
    pinnedIds: ['p1'],
    cockedIds: ['c1'],
  };
  const remotePayload = {
    version: 1 as const,
    exportedAt: '2026-05-10T09:00:00.000Z',
    boardState: makeState({ plan: { a: makePlan({ appetite: 5 }) } }),
    pinnedIds: ['p2'],
    cockedIds: ['c2'],
  };
  const mergedPayload = mergeBackupPayloads(localPayload, remotePayload, {
    nowMs: Date.parse('2026-05-10T10:00:00.000Z'),
    nodeId: 'test-node',
  });
  assert.equal(mergedPayload.version, 3);
  assert.ok(mergedPayload.tinybaseContent);
  assert.equal(mergedPayload.boardState.plan.a?.appetite, 5);
  assert.deepEqual(mergedPayload.pinnedIds, ['p1', 'p2']);
  assert.deepEqual(mergedPayload.cockedIds, ['c1', 'c2']);
}

async function runAsync() {
  // 3. Config never leaks password to localStorage
  extensionStorageData.clear();
  memLocalStorage.clear();
  clearEtagCache();

  await saveWebDavConfig({
    ...DEFAULT_WEBDAV_CONFIG,
    enabled: true,
    url: 'https://dav.example.com/aitop/',
    username: 'dev',
    password: 'secret-password',
  });
  assert.equal(memLocalStorage.getItem('aitop_webdav_config'), null);
  const loaded = await loadWebDavConfig();
  assert.equal(loaded.password, 'secret-password');

  // 4. HTTP 412 CAS retry pulls remote, merges via TinyBase, and retries PUT
  const originalFetch = globalThis.fetch;
  let putCount = 0;
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (method === 'PROPFIND') return new Response('', { status: 207 });
    if (method === 'GET') {
      return new Response(JSON.stringify({
        version: 1,
        exportedAt: '2026-05-10T12:00:00.000Z',
        boardState: makeState({ plan: { remote1: makePlan({ appetite: 3 }) } }),
        pinnedIds: ['rp1'],
      }), { status: 200, headers: { ETag: '"etag-2"' } });
    }
    if (method === 'PUT') {
      putCount++;
      if (putCount === 1) return new Response(null, { status: 412 });
      return new Response(null, { status: 204, headers: { ETag: '"etag-3"' } });
    }
    return new Response('', { status: 404 });
  }) as typeof fetch;

  try {
    const res = await uploadBackupToWebDav(
      loaded,
      makeState({ plan: { local1: makePlan({ appetite: 2 }) } }),
      false,
      { etag: '"etag-1"', nowMs: Date.parse('2026-05-10T11:00:00.000Z') },
    );
    assert.equal(res.ok, true);
    assert.equal(res.retried, 1);
    assert.equal(res.etag, '"etag-3"');
    assert.equal(res.mergedPayload?.boardState.plan.local1?.appetite, 2);
    assert.equal(res.mergedPayload?.boardState.plan.remote1?.appetite, 3);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

run();
await runAsync();
console.log('webdav.test.ts passed');
