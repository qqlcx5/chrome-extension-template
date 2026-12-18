import assert from 'node:assert/strict';
import type { BoardState, HlcTimestamp, PlanEntry } from '@/types/aitop';

// ---------------------------------------------------------------------------
// Test environment shims (localStorage + browser.storage.local + fetch)
// Must be initialized BEFORE importing services/aitop/webdav.ts (which imports wxt/browser)
// ---------------------------------------------------------------------------

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    this.map.set(key, String(value));
  }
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
        for (const [k, v] of Object.entries(items)) {
          extensionStorageData.set(k, v);
        }
      },
      async remove(keys: string | string[]) {
        const list = Array.isArray(keys) ? keys : [keys];
        for (const k of list) extensionStorageData.delete(k);
      },
    },
  },
  permissions: {
    async contains() {
      return true;
    },
    async request() {
      return true;
    },
  },
};

(globalThis as Record<string, unknown>).chrome = mockBrowser;
(globalThis as Record<string, unknown>).browser = mockBrowser;

const webdav = await import('../webdav.ts');

const {
  DEFAULT_WEBDAV_CONFIG,
  MAX_CLOCK_SKEW_MS,
  TOMBSTONE_TTL_MS,
  captureSyncMeta,
  clearEtagCache,
  compactSyncMeta,
  compareHlc,
  createHlc,
  downloadBackupFromWebDav,
  loadWebDavConfig,
  mergeBackupPayloads,
  mergeBoardStates,
  mergeSyncMeta,
  receiveHlc,
  saveLocalPinnedIds,
  saveWebDavConfig,
  tickHlc,
  uploadBackupToWebDav,
} = webdav;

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

function resetStores() {
  memLocalStorage.clear();
  extensionStorageData.clear();
  clearEtagCache();
}

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  resetStores();
  await fn();
  passed++;
  console.log(`✓ ${name}`);
}

console.log('=== [WebDAV Sync Ledger Tests] 开始运行 HLC / LWW / Tombstone / ETag CAS / 凭据安全测试 ===\n');

// 1. 跨端删除不复活（plan / restDays / snoozed / pinnedIds / cockedIds）
await test('跨端删除不复活：plan / restDays / snoozed / pinnedIds / cockedIds 墓碑压制旧端数据', () => {
  const t1 = 1_700_000_000_000;
  const t2 = t1 + 5_000;

  const baseState = makeState({
    plan: {
      A: makePlan({ date: '2026-05-10', appetite: 4 }),
      B: makePlan({ date: '2026-05-11', appetite: 2 }),
    },
    restDays: ['2026-05-01', '2026-05-02'],
    snoozed: ['S1', 'S2'],
    cockedIds: ['C1', 'C2'],
  });
  const basePins = ['P1', 'P2'];

  // 两端从同一基线出发
  const metaB = captureSyncMeta(baseState, null, {
    pinnedIds: basePins,
    cockedIds: ['C1', 'C2'],
    nodeId: 'node-B',
    nowMs: t1,
  });
  const payloadB = {
    version: 2 as const,
    exportedAt: new Date(t1).toISOString(),
    boardState: { ...baseState, _sync: metaB },
    pinnedIds: basePins,
    cockedIds: ['C1', 'C2'],
    syncMeta: metaB,
  };

  // Device A 在 t2 删除了 plan.A、restDays['2026-05-01']、snoozed['S1']、pinnedIds['P1']、cockedIds['C1']
  const stateA = makeState({
    plan: { B: makePlan({ date: '2026-05-11', appetite: 2 }) },
    restDays: ['2026-05-02'],
    snoozed: ['S2'],
    cockedIds: ['C2'],
  });
  const metaA = captureSyncMeta(stateA, metaB, {
    pinnedIds: ['P2'],
    cockedIds: ['C2'],
    nodeId: 'node-A',
    nowMs: t2,
  });
  const payloadA = {
    version: 2 as const,
    exportedAt: new Date(t2).toISOString(),
    boardState: { ...stateA, _sync: metaA },
    pinnedIds: ['P2'],
    cockedIds: ['C2'],
    syncMeta: metaA,
  };

  // B 合并 A，以及 A 合并 B，均不得复活已删除条目
  const mergedBA = mergeBackupPayloads(payloadB, payloadA, { nowMs: t2 + 1000 });
  const mergedAB = mergeBackupPayloads(payloadA, payloadB, { nowMs: t2 + 1000 });

  for (const m of [mergedBA, mergedAB]) {
    assert.equal(m.boardState.plan.A, undefined, 'plan.A 不应复活');
    assert.ok(m.boardState.plan.B, 'plan.B 应保留');
    assert.deepEqual(m.boardState.restDays, ['2026-05-02'], '已删 restDay 不应复活');
    assert.deepEqual(m.boardState.snoozed, ['S2'], '已删 snoozed 不应复活');
    assert.deepEqual(m.pinnedIds, ['P2'], '已删 pinnedId 不应复活');
    assert.deepEqual(m.cockedIds, ['C2'], '已删 cockedId 不应复活');
  }
});

// 2. 下调工时不反弹 & 清除工时不复活
await test('下调 localLogs 工时不反弹（废除 Math.max），清除工时不复活', () => {
  const t1 = 1_700_000_000_000;
  const t2 = t1 + 3_000;
  const t3 = t2 + 3_000;

  const s1 = makeState({ logs: { '2026-05-10': { item1: 4, item2: 3 } } });
  const m1 = captureSyncMeta(s1, null, { nodeId: 'node-B', nowMs: t1 });
  const stateB: BoardState = { ...s1, _sync: m1 };

  // Device A 把 item1 从 4h 下调为 1.5h，并清除 item2
  const s2 = makeState({ logs: { '2026-05-10': { item1: 1.5 } } });
  const m2 = captureSyncMeta(s2, m1, { nodeId: 'node-A', nowMs: t2 });
  const stateA: BoardState = { ...s2, _sync: m2 };

  const merged = mergeBoardStates(stateB, stateA, { nowMs: t3 });
  assert.equal(merged.logs['2026-05-10']?.item1, 1.5, '下调工时应收敛为 1.5h，不能反弹回 4h');
  assert.equal(merged.logs['2026-05-10']?.item2, undefined, '清除的工时条目不应复活');
});

// 3. HLC 并发冲突确定性收敛（字段级 LWW + 全序 tie-break + 交换律 + 时钟偏移保护）
await test('HLC 并发冲突确定性收敛：字段级合并、同 ts 节点 tie-break、交换律与时钟偏移保护', () => {
  const t1 = 1_700_000_000_000;
  const t2 = t1 + 2_000;

  const base = makeState({
    plan: { X: makePlan({ date: '2026-05-10', appetite: 4, reason: 'init' }) },
  });
  const mBase = captureSyncMeta(base, null, { nodeId: 'node-init', nowMs: t1 });

  // 并发修改同一 PlanEntry 的不同字段，且在完全相同的物理时间戳 t2 发生冲突修改
  const stateA = makeState({
    plan: { X: makePlan({ date: '2026-05-10', appetite: 6, reason: 'init', nextStep: 'from-A' }) },
  });
  const mA = captureSyncMeta(stateA, mBase, { nodeId: 'node-A', nowMs: t2 });

  const stateB = makeState({
    plan: { X: makePlan({ date: '2026-05-10', appetite: 4, reason: 'urgent-B', priority: 'P0' }) },
  });
  const mB = captureSyncMeta(stateB, mBase, { nodeId: 'node-B', nowMs: t2 });

  const ab = mergeBoardStates({ ...stateA, _sync: mA }, { ...stateB, _sync: mB }, { nowMs: t2 + 100 });
  const ba = mergeBoardStates({ ...stateB, _sync: mB }, { ...stateA, _sync: mA }, { nowMs: t2 + 100 });

  // 字段级合并：两边各自修改的不同字段均保留
  assert.ok(ab.plan.X, '合并后 plan.X 应存在');
  assert.equal(ab.plan.X.appetite, 6, '保留 node-A 修改的 appetite');
  assert.equal(ab.plan.X.nextStep, 'from-A', '保留 node-A 修改的 nextStep');
  assert.equal(ab.plan.X.reason, 'urgent-B', '保留 node-B 修改的 reason');
  assert.equal(ab.plan.X.priority, 'P0', '保留 node-B 修改的 priority');

  // 交换律验证：merge(A, B) 与 merge(B, A) 物化结果完全一致
  assert.deepEqual(ab.plan, ba.plan);
  assert.deepEqual(ab.logs, ba.logs);
  assert.deepEqual(ab.restDays, ba.restDays);
  assert.deepEqual(ab.snoozed, ba.snoozed);

  // 同 ts 同 cnt 通过 node 字典序确定性比较
  const h1: HlcTimestamp = { ts: t2, cnt: 0, node: 'node-A' };
  const h2: HlcTimestamp = { ts: t2, cnt: 0, node: 'node-B' };
  assert.ok(compareHlc(h1, h2) < 0);
  assert.ok(compareHlc(h2, h1) > 0);

  // 最大时钟偏移保护：远端超前 10 年的时间戳会被钳制在 now + MAX_CLOCK_SKEW_MS
  const now = 1_700_000_000_000;
  const localClock = createHlc('node-local', now);
  const poisonedRemote: HlcTimestamp = { ts: now + 10 * 365 * 24 * 3600 * 1000, cnt: 99, node: 'node-rogue' };
  const received = receiveHlc(localClock, poisonedRemote, now);
  assert.ok(received.ts <= now + MAX_CLOCK_SKEW_MS, '远端恶意超前时钟必须被 MAX_CLOCK_SKEW_MS 钳制');

  const ticked = tickHlc({ ts: now + 999_999_999, cnt: 5, node: 'node-local' }, now);
  assert.ok(ticked.ts <= now + MAX_CLOCK_SKEW_MS, '本地 tick 也必须受 MAX_CLOCK_SKEW_MS 保护');
});

// 4. 30 天墓碑自动压实
await test('30 天墓碑自动压实：超过 30 天墓碑被物理清理，未满 30 天墓碑与活跃条目保留', () => {
  const day = 24 * 60 * 60 * 1000;
  const now = 1_750_000_000_000;
  const oldTs = now - 31 * day;
  const recentTs = now - 5 * day;

  const meta = {
    schemaVersion: 2 as const,
    clock: { ts: now, cnt: 0, node: 'node-A' },
    plan: {
      oldDel: { _deleted: true, _hlc: { ts: oldTs, cnt: 0, node: 'node-A' } },
      recentDel: { _deleted: true, _hlc: { ts: recentTs, cnt: 0, node: 'node-A' } },
      active: {
        _deleted: false,
        _hlc: { ts: oldTs, cnt: 0, node: 'node-A' },
        fields: {
          date: { value: '2026-05-10', hlc: { ts: oldTs, cnt: 0, node: 'node-A' } },
          appetite: { value: 2, hlc: { ts: oldTs, cnt: 0, node: 'node-A' } },
          lane: { value: 'doing', hlc: { ts: oldTs, cnt: 0, node: 'node-A' } },
          bumpedCount: { value: 0, hlc: { ts: oldTs, cnt: 0, node: 'node-A' } },
        },
      },
    },
    localLogs: {
      '2026-04-01::old': { value: 0, _deleted: true, _hlc: { ts: oldTs, cnt: 0, node: 'node-A' } },
      '2026-05-01::recent': { value: 0, _deleted: true, _hlc: { ts: recentTs, cnt: 0, node: 'node-A' } },
    },
    restDays: {
      '2026-04-01': { _deleted: true, _hlc: { ts: oldTs, cnt: 0, node: 'node-A' } },
      '2026-05-01': { _deleted: true, _hlc: { ts: recentTs, cnt: 0, node: 'node-A' } },
    },
    snoozed: {
      oldS: { _deleted: true, _hlc: { ts: oldTs, cnt: 0, node: 'node-A' } },
      recentS: { _deleted: true, _hlc: { ts: recentTs, cnt: 0, node: 'node-A' } },
    },
    pinnedIds: {
      oldP: { _deleted: true, _hlc: { ts: oldTs, cnt: 0, node: 'node-A' } },
      recentP: { _deleted: true, _hlc: { ts: recentTs, cnt: 0, node: 'node-A' } },
    },
    cockedIds: {
      oldC: { _deleted: true, _hlc: { ts: oldTs, cnt: 0, node: 'node-A' } },
      recentC: { _deleted: true, _hlc: { ts: recentTs, cnt: 0, node: 'node-A' } },
    },
  };

  const compacted = compactSyncMeta(meta, now, TOMBSTONE_TTL_MS);

  assert.equal(compacted.plan.oldDel, undefined);
  assert.ok(compacted.plan.recentDel?._deleted);
  assert.ok(compacted.plan.active && !compacted.plan.active._deleted);

  assert.equal(compacted.localLogs['2026-04-01::old'], undefined);
  assert.ok(compacted.localLogs['2026-05-01::recent']?._deleted);

  assert.equal(compacted.restDays['2026-04-01'], undefined);
  assert.ok(compacted.restDays['2026-05-01']?._deleted);

  assert.equal(compacted.snoozed.oldS, undefined);
  assert.ok(compacted.snoozed.recentS?._deleted);

  assert.equal(compacted.pinnedIds.oldP, undefined);
  assert.ok(compacted.pinnedIds.recentP?._deleted);

  assert.equal(compacted.cockedIds.oldC, undefined);
  assert.ok(compacted.cockedIds.recentC?._deleted);

  // mergeSyncMeta 也会自动触发压实
  const merged = mergeSyncMeta(meta, meta, { nowMs: now });
  assert.equal(merged.plan.oldDel, undefined);
});

// 5. ETag 乐观锁（If-Match + 412 自动 Pull → Merge → Retry Push + 无 ETag 安全降级）
await test('HTTP ETag CAS：携带 If-Match，遇 412 自动 Pull→HLC 合并→重试 Push，并支持无 ETag 降级', async () => {
  const cfg = {
    ...DEFAULT_WEBDAV_CONFIG,
    enabled: true,
    url: 'https://dav.example.com/aitop/',
    username: 'u',
    password: 'p',
    filename: 'backup.json',
  };

  const t1 = 1_700_000_000_000;
  const t2 = t1 + 5_000;

  const remoteState = makeState({
    plan: { R1: makePlan({ date: '2026-05-12', appetite: 3 }) },
    restDays: ['2026-05-20'],
  });
  const remoteMeta = captureSyncMeta(remoteState, null, {
    pinnedIds: ['PIN-R'],
    cockedIds: ['COCK-R'],
    nodeId: 'remote-node',
    nowMs: t2,
  });
  const remotePayload = {
    version: 2 as const,
    exportedAt: new Date(t2).toISOString(),
    boardState: { ...remoteState, _sync: remoteMeta },
    pinnedIds: ['PIN-R'],
    cockedIds: ['COCK-R'],
    syncMeta: remoteMeta,
  };

  const localState = makeState({
    plan: { L1: makePlan({ date: '2026-05-10', appetite: 2 }) },
    restDays: ['2026-05-15'],
  });
  saveLocalPinnedIds(['PIN-L']);

  const seenIfMatch: Array<string | null> = [];
  let putCount = 0;
  let uploadedBody = '';

  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (method === 'PROPFIND') {
        return new Response('', { status: 207 });
      }
      if (method === 'GET') {
        return new Response(JSON.stringify(remotePayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json', ETag: '"etag-v2"' },
        });
      }
      if (method === 'PUT') {
        putCount++;
        seenIfMatch.push(headers['If-Match'] ?? null);
        if (putCount === 1) {
          // 第一次 PUT 携带旧 etag-v1，服务端返回 412 冲突
          return new Response('Precondition Failed', { status: 412 });
        }
        uploadedBody = String(init?.body ?? '');
        return new Response(null, { status: 204, headers: { ETag: '"etag-v3"' } });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    const uploadRes = await uploadBackupToWebDav(cfg, localState, false, {
      etag: '"etag-v1"',
      nowMs: t2 + 1000,
    });

    assert.equal(uploadRes.ok, true, `预期重试后上传成功，实际错误: ${uploadRes.error}`);
    assert.equal(putCount, 2, '应经历 1 次 412 + 1 次重试 PUT');
    assert.deepEqual(seenIfMatch, ['"etag-v1"', '"etag-v2"'], '重试时必须携带 Pull 到的最新 ETag');
    assert.equal(uploadRes.etag, '"etag-v3"');
    assert.equal(uploadRes.retried, 1);

    const parsedUploaded = JSON.parse(uploadedBody);
    assert.ok(parsedUploaded.boardState.plan.L1, '合并结果应保留本地 L1');
    assert.ok(parsedUploaded.boardState.plan.R1, '合并结果应合入远端 R1');
    assert.deepEqual(parsedUploaded.pinnedIds.sort(), ['PIN-L', 'PIN-R']);

    // 验证连续 412 超过 maxRetries(3) 时失败退出
    putCount = 0;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'PROPFIND') return new Response('', { status: 207 });
      if (method === 'GET') {
        return new Response(JSON.stringify(remotePayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json', ETag: '"etag-loop"' },
        });
      }
      if (method === 'PUT') {
        putCount++;
        return new Response('Precondition Failed', { status: 412 });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    const failRes = await uploadBackupToWebDav(cfg, localState, false, { etag: '"etag-0"', maxRetries: 3 });
    assert.equal(failRes.ok, false);
    assert.equal(putCount, 4, '初次尝试 + 3 次重试 = 共 4 次 PUT');

    // 验证服务端不返回 ETag 时安全降级（不发送 If-Match 且正常成功）
    clearEtagCache();
    let degradedIfMatch: string | undefined;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (method === 'PROPFIND') return new Response('', { status: 207 });
      if (method === 'GET') {
        return new Response(JSON.stringify(remotePayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (method === 'PUT') {
        degradedIfMatch = headers['If-Match'];
        return new Response('', { status: 201 });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    const dlNoEtag = await downloadBackupFromWebDav(cfg, false);
    assert.equal(dlNoEtag.ok, true);
    assert.equal(dlNoEtag.etag, undefined);

    const upNoEtag = await uploadBackupToWebDav(cfg, localState, false);
    assert.equal(upNoEtag.ok, true);
    assert.equal(degradedIfMatch, undefined, '无 ETag 时不应发送 If-Match');
  } finally {
    globalThis.fetch = origFetch;
  }
});

// 6. 旧格式（v1 无元数据备份）平滑兼容
await test('旧格式兼容：无 _sync 的 v1 备份与 v2 账本合并时平滑迁移且保留墓碑语义', () => {
  const t1 = 1_700_000_000_000;
  const t2 = t1 + 5_000;

  // 旧版 v1 备份（无 _sync / 无 syncMeta / 无 cockedIds）
  const legacyRemote = makeState({
    plan: {
      A: makePlan({ date: '2026-05-10', appetite: 4 }),
      LegacyOnly: makePlan({ date: '2026-05-14', appetite: 2 }),
    },
    logs: { '2026-05-10': { A: 4 } },
    restDays: ['2026-05-01'],
    snoozed: ['S-OLD'],
  });

  // 本地 v2：曾同步过 A 并随后删除了 A、下调了 A 工时
  const localInitial = makeState({
    plan: { A: makePlan({ date: '2026-05-10', appetite: 4 }) },
    logs: { '2026-05-10': { A: 4 } },
  });
  const m1 = captureSyncMeta(localInitial, null, { nodeId: 'node-v2', nowMs: t1 });
  const localAfter = makeState({
    plan: {},
    logs: { '2026-05-10': { A: 2 } },
  });
  const m2 = captureSyncMeta(localAfter, m1, { nodeId: 'node-v2', nowMs: t2 });

  const merged = mergeBoardStates({ ...localAfter, _sync: m2 }, legacyRemote, { nowMs: t2 + 1000 });
  assert.equal(merged.plan.A, undefined, 'v2 墓碑应压制旧版 v1 备份中的 A');
  assert.ok(merged.plan.LegacyOnly, '旧版独有的 LegacyOnly 应平滑迁入');
  assert.equal(merged.logs['2026-05-10']?.A, 2, 'v2 下调后的工时应优先于旧版 v1');
  assert.deepEqual(merged.restDays, ['2026-05-01']);
  assert.deepEqual(merged.snoozed, ['S-OLD']);
  assert.equal(merged._sync?.schemaVersion, 2);
});

// 7. 凭据安全止血：仅存 browser.storage.local，迁移并清除 localStorage 明文密码
await test('凭据安全止血：saveWebDavConfig 不写 localStorage，loadWebDavConfig 自动迁移并清除旧明文副本', async () => {
  const legacySecret = {
    ...DEFAULT_WEBDAV_CONFIG,
    enabled: true,
    url: 'https://dav.example.com/u/',
    username: 'alice',
    password: 'super-secret-password',
  };
  memLocalStorage.setItem('aitop_webdav_config', JSON.stringify(legacySecret));

  // 读取时自动迁移到 browser.storage.local 并清除 localStorage
  const loaded = await loadWebDavConfig();
  assert.equal(loaded.password, 'super-secret-password');
  assert.equal(memLocalStorage.getItem('aitop_webdav_config'), null, '旧 localStorage 明文密码必须被清除');
  const inExt = extensionStorageData.get('aitop_webdav_config') as { password?: string } | undefined;
  assert.equal(inExt?.password, 'super-secret-password', '凭据应迁移至 browser.storage.local');

  // 再次保存时仅写 browser.storage.local，不写 localStorage
  await saveWebDavConfig({ ...loaded, password: 'new-secret-password' });
  assert.equal(memLocalStorage.getItem('aitop_webdav_config'), null, 'saveWebDavConfig 不得写入 localStorage');
  const updatedExt = extensionStorageData.get('aitop_webdav_config') as { password?: string } | undefined;
  assert.equal(updatedExt?.password, 'new-secret-password');
});

console.log(`\n🎉 WebDAV 同步账本与安全单测全部通过（${passed} 项）！`);
