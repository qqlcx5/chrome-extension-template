import { browser } from 'wxt/browser';
import type {
  BoardState,
  BoardSyncMeta,
  HlcTimestamp,
  InterruptRecord,
  LocalLogs,
  LwwField,
  LwwPlanRecord,
  LwwScalarRecord,
  LwwSetRecord,
  PlanEntry,
} from '@/types/aitop';

export interface WebDavConfig {
  enabled: boolean;
  url: string;
  username: string;
  password: string;
  filename: string;
  autoSync: boolean;
  lastSyncAt?: string;
  lastSyncStatus?: 'ok' | 'error';
  lastSyncMessage?: string;
  /** 最近一次同步的 HTTP ETag，用于乐观锁 If-Match CAS */
  lastEtag?: string;
}

export interface WebDavBackupPayload {
  version: 1 | 2;
  exportedAt: string;
  boardState: BoardState;
  pinnedIds: string[];
  /** Wave 2 预留：歪斜锚点列表（Cocked Strip） */
  cockedIds?: string[];
  /** HLC + 字段级 LWW-Map + Tombstone 同步账本 */
  syncMeta?: BoardSyncMeta;
}

export interface UploadWebDavOptions {
  etag?: string;
  maxRetries?: number;
  nowMs?: number;
  onMerged?: (merged: WebDavBackupPayload) => void;
}

export interface UploadWebDavResult {
  ok: boolean;
  at?: string;
  sizeBytes?: number;
  etag?: string;
  retried?: number;
  mergedPayload?: WebDavBackupPayload;
  error?: string;
}

export interface DownloadWebDavResult {
  ok: boolean;
  payload?: WebDavBackupPayload;
  etag?: string;
  error?: string;
}

export const DEFAULT_WEBDAV_CONFIG: WebDavConfig = {
  enabled: false,
  url: '',
  username: '',
  password: '',
  filename: 'aitop-board-backup.json',
  autoSync: true,
};

const STORAGE_KEY = 'aitop_webdav_config';
const NODE_ID_STORAGE_KEY = 'aitop_sync_node_id_v1';
const LEDGER_STORAGE_KEY = 'aitop_sync_ledger_v1';
export const PINS_STORAGE_KEY = 'aitop-board-priority-pins-v1';
export const COCKED_STORAGE_KEY = 'aitop_board_cocked_v1';
const COCKED_CHANGED_EVENT = 'aitop:cocked-changed';

/** HLC 允许的最大时钟偏移保护阈值（60 秒） */
export const MAX_CLOCK_SKEW_MS = 60_000;
/** 墓碑自动压实保留期（30 天） */
export const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const PLAN_ENTRY_KEYS: Array<keyof PlanEntry> = [
  'date',
  'endDate',
  'appetite',
  'lane',
  'priority',
  'nextStep',
  'handoff',
  'bumpedCount',
  'bumpedAt',
  'reason',
];

const etagCache = new Map<string, string>();
let fallbackNodeId: string | null = null;

export function clearEtagCache(): void {
  etagCache.clear();
}

export function getCachedEtag(fileUrl: string): string | undefined {
  return etagCache.get(fileUrl);
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function getOrCreateNodeId(): string {
  const ls = safeLocalStorage();
  if (ls) {
    try {
      const saved = ls.getItem(NODE_ID_STORAGE_KEY);
      if (saved && saved.trim()) return saved.trim();
      const generated = `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      ls.setItem(NODE_ID_STORAGE_KEY, generated);
      return generated;
    } catch {
      /* ignore */
    }
  }
  if (!fallbackNodeId) {
    fallbackNodeId = `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
  return fallbackNodeId;
}

// ---------------------------------------------------------------------------
// Hybrid Logical Clock (HLC) — 确定性全序比较 + 最大时钟偏移保护
// ---------------------------------------------------------------------------

export function createHlc(node = getOrCreateNodeId(), nowMs = Date.now()): HlcTimestamp {
  return { ts: Math.floor(nowMs), cnt: 0, node };
}

export function compareHlc(a: HlcTimestamp, b: HlcTimestamp): number {
  if (a.ts !== b.ts) return a.ts - b.ts;
  if (a.cnt !== b.cnt) return a.cnt - b.cnt;
  if (a.node === b.node) return 0;
  return a.node < b.node ? -1 : 1;
}

export function tickHlc(
  clock: HlcTimestamp,
  nowMs = Date.now(),
  maxSkewMs = MAX_CLOCK_SKEW_MS,
): HlcTimestamp {
  const pt = Math.floor(nowMs);
  const maxAllowedTs = pt + maxSkewMs;
  const boundedClockTs = Math.min(clock.ts, maxAllowedTs);
  if (pt > boundedClockTs) {
    return { ts: pt, cnt: 0, node: clock.node };
  }
  return { ts: boundedClockTs, cnt: clock.cnt + 1, node: clock.node };
}

export function receiveHlc(
  local: HlcTimestamp,
  remote: HlcTimestamp,
  nowMs = Date.now(),
  maxSkewMs = MAX_CLOCK_SKEW_MS,
): HlcTimestamp {
  const pt = Math.floor(nowMs);
  const maxAllowedTs = pt + maxSkewMs;
  const lTs = Math.min(local.ts, maxAllowedTs);
  const rTs = Math.min(remote.ts, maxAllowedTs);
  const nextTs = Math.max(pt, lTs, rTs);

  let nextCnt = 0;
  if (nextTs === lTs && nextTs === rTs) {
    nextCnt = Math.max(local.cnt, remote.cnt) + 1;
  } else if (nextTs === lTs) {
    nextCnt = local.cnt + 1;
  } else if (nextTs === rTs) {
    nextCnt = remote.cnt + 1;
  }
  return { ts: nextTs, cnt: nextCnt, node: local.node };
}

function cloneValue<T>(v: T): T {
  if (v === undefined || v === null || typeof v !== 'object') return v;
  return JSON.parse(JSON.stringify(v)) as T;
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === undefined || b === undefined) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function logKey(date: string, objectId: string): string {
  return `${date}::${objectId}`;
}

function parseLogKey(key: string): { date: string; objectId: string } | null {
  const idx = key.indexOf('::');
  if (idx <= 0 || idx === key.length - 2) return null;
  return { date: key.slice(0, idx), objectId: key.slice(idx + 2) };
}

function isValidHlc(v: unknown): v is HlcTimestamp {
  if (!v || typeof v !== 'object') return false;
  const rec = v as Partial<HlcTimestamp>;
  return typeof rec.ts === 'number' && Number.isFinite(rec.ts) && typeof rec.cnt === 'number' && typeof rec.node === 'string';
}

export function isBoardSyncMeta(v: unknown): v is BoardSyncMeta {
  if (!v || typeof v !== 'object') return false;
  const m = v as Partial<BoardSyncMeta>;
  return (
    m.schemaVersion === 2 &&
    isValidHlc(m.clock) &&
    !!m.plan &&
    typeof m.plan === 'object' &&
    !!m.localLogs &&
    typeof m.localLogs === 'object' &&
    !!m.restDays &&
    typeof m.restDays === 'object' &&
    !!m.snoozed &&
    typeof m.snoozed === 'object' &&
    !!m.pinnedIds &&
    typeof m.pinnedIds === 'object' &&
    !!m.cockedIds &&
    typeof m.cockedIds === 'object'
  );
}

// ---------------------------------------------------------------------------
// LWW-Map + Tombstone 账本捕获、合并、压实与物化
// ---------------------------------------------------------------------------

export function captureSyncMeta(
  state: BoardState,
  prevMeta?: BoardSyncMeta | null,
  options?: {
    pinnedIds?: string[];
    cockedIds?: string[];
    nodeId?: string;
    nowMs?: number;
    maxSkewMs?: number;
    legacyTimestamp?: number;
  },
): BoardSyncMeta {
  const nowMs = options?.nowMs ?? Date.now();
  const maxSkewMs = options?.maxSkewMs ?? MAX_CLOCK_SKEW_MS;
  const nodeId = options?.nodeId ?? prevMeta?.clock.node ?? getOrCreateNodeId();
  const pinnedIds = options?.pinnedIds ?? [];
  const cockedIds = options?.cockedIds ?? state.cockedIds ?? [];

  if (!prevMeta) {
    const baseTs = options?.legacyTimestamp ?? nowMs;
    const baseHlc: HlcTimestamp = { ts: Math.floor(baseTs), cnt: 0, node: nodeId };
    const meta: BoardSyncMeta = {
      schemaVersion: 2,
      clock: { ...baseHlc },
      plan: {},
      localLogs: {},
      restDays: {},
      snoozed: {},
      pinnedIds: {},
      cockedIds: {},
    };

    for (const [id, entry] of Object.entries(state.plan ?? {})) {
      const fields: Partial<Record<keyof PlanEntry, LwwField>> = {};
      for (const k of PLAN_ENTRY_KEYS) {
        if (entry[k] !== undefined) {
          fields[k] = { value: cloneValue(entry[k]), hlc: { ...baseHlc } };
        }
      }
      meta.plan[id] = { _deleted: false, _hlc: { ...baseHlc }, fields };
    }

    for (const [date, dayMap] of Object.entries(state.logs ?? {})) {
      for (const [id, hours] of Object.entries(dayMap ?? {})) {
        if (typeof hours === 'number' && Number.isFinite(hours) && hours > 0) {
          meta.localLogs[logKey(date, id)] = { value: hours, _deleted: false, _hlc: { ...baseHlc } };
        }
      }
    }

    for (const d of state.restDays ?? []) {
      meta.restDays[d] = { _deleted: false, _hlc: { ...baseHlc } };
    }
    for (const id of state.snoozed ?? []) {
      meta.snoozed[id] = { _deleted: false, _hlc: { ...baseHlc } };
    }
    for (const id of pinnedIds) {
      meta.pinnedIds[id] = { _deleted: false, _hlc: { ...baseHlc } };
    }
    for (const id of cockedIds) {
      meta.cockedIds[id] = { _deleted: false, _hlc: { ...baseHlc } };
    }

    return meta;
  }

  let clock: HlcTimestamp = { ...prevMeta.clock, node: nodeId };
  const nextTick = (): HlcTimestamp => {
    clock = tickHlc(clock, nowMs, maxSkewMs);
    return { ...clock };
  };

  const nextPlan: Record<string, LwwPlanRecord> = cloneValue(prevMeta.plan);
  const currentPlan = state.plan ?? {};

  // 1) plan 新增 / 更新 / 恢复
  for (const [id, entry] of Object.entries(currentPlan)) {
    const prevRec = nextPlan[id];
    if (!prevRec || prevRec._deleted) {
      const ts = nextTick();
      const fields: Partial<Record<keyof PlanEntry, LwwField>> = { ...(prevRec?.fields ?? {}) };
      for (const k of PLAN_ENTRY_KEYS) {
        if (entry[k] !== undefined) {
          fields[k] = { value: cloneValue(entry[k]), hlc: ts };
        } else if (fields[k] && fields[k]!.value !== undefined) {
          fields[k] = { value: undefined, hlc: ts };
        }
      }
      nextPlan[id] = { _deleted: false, _hlc: ts, fields };
    } else {
      const fields: Partial<Record<keyof PlanEntry, LwwField>> = { ...(prevRec.fields ?? {}) };
      let changed = false;
      let latestHlc = prevRec._hlc;
      for (const k of PLAN_ENTRY_KEYS) {
        const curVal = entry[k];
        const prevVal = fields[k]?.value;
        if (!valuesEqual(curVal, prevVal)) {
          const ts = nextTick();
          fields[k] = { value: cloneValue(curVal), hlc: ts };
          latestHlc = ts;
          changed = true;
        }
      }
      if (changed) {
        nextPlan[id] = { _deleted: false, _hlc: latestHlc, fields };
      }
    }
  }
  // 2) plan 删除 → 写墓碑
  for (const [id, prevRec] of Object.entries(nextPlan)) {
    if (!prevRec._deleted && !(id in currentPlan)) {
      nextPlan[id] = {
        ...prevRec,
        _deleted: true,
        _hlc: nextTick(),
      };
    }
  }

  // 3) localLogs 新增 / 修改（支持下调工时）/ 删除写墓碑
  const nextLogs: Record<string, LwwScalarRecord<number>> = cloneValue(prevMeta.localLogs);
  const activeLogKeys = new Set<string>();
  for (const [date, dayMap] of Object.entries(state.logs ?? {})) {
    for (const [id, hours] of Object.entries(dayMap ?? {})) {
      if (typeof hours === 'number' && Number.isFinite(hours) && hours > 0) {
        const k = logKey(date, id);
        activeLogKeys.add(k);
        const prevRec = nextLogs[k];
        if (!prevRec || prevRec._deleted || prevRec.value !== hours) {
          nextLogs[k] = { value: hours, _deleted: false, _hlc: nextTick() };
        }
      }
    }
  }
  for (const [k, prevRec] of Object.entries(nextLogs)) {
    if (!prevRec._deleted && !activeLogKeys.has(k)) {
      nextLogs[k] = { value: 0, _deleted: true, _hlc: nextTick() };
    }
  }

  // 4) 集合类型（restDays / snoozed / pinnedIds / cockedIds）
  const diffSet = (
    prevSet: Record<string, LwwSetRecord>,
    currentItems: string[],
  ): Record<string, LwwSetRecord> => {
    const nextSet: Record<string, LwwSetRecord> = cloneValue(prevSet);
    const active = new Set(currentItems);
    for (const item of active) {
      const prevRec = nextSet[item];
      if (!prevRec || prevRec._deleted) {
        nextSet[item] = { _deleted: false, _hlc: nextTick() };
      }
    }
    for (const [item, prevRec] of Object.entries(nextSet)) {
      if (!prevRec._deleted && !active.has(item)) {
        nextSet[item] = { _deleted: true, _hlc: nextTick() };
      }
    }
    return nextSet;
  };

  return {
    schemaVersion: 2,
    clock,
    plan: nextPlan,
    localLogs: nextLogs,
    restDays: diffSet(prevMeta.restDays, state.restDays ?? []),
    snoozed: diffSet(prevMeta.snoozed, state.snoozed ?? []),
    pinnedIds: diffSet(prevMeta.pinnedIds, pinnedIds),
    cockedIds: diffSet(prevMeta.cockedIds, cockedIds),
  };
}

/** 压实超过 30 天（默认 TOMBSTONE_TTL_MS）的 _deleted 墓碑记录 */
export function compactSyncMeta(
  meta: BoardSyncMeta,
  nowMs = Date.now(),
  ttlMs = TOMBSTONE_TTL_MS,
): BoardSyncMeta {
  const cutoff = nowMs - ttlMs;
  const keep = <T extends { _deleted?: boolean; _hlc: HlcTimestamp }>(
    map: Record<string, T>,
  ): Record<string, T> => {
    const out: Record<string, T> = {};
    for (const [k, rec] of Object.entries(map)) {
      if (rec._deleted && rec._hlc.ts <= cutoff) {
        continue;
      }
      out[k] = cloneValue(rec);
    }
    return out;
  };

  return {
    schemaVersion: 2,
    clock: { ...meta.clock },
    plan: keep(meta.plan),
    localLogs: keep(meta.localLogs),
    restDays: keep(meta.restDays),
    snoozed: keep(meta.snoozed),
    pinnedIds: keep(meta.pinnedIds),
    cockedIds: keep(meta.cockedIds),
  };
}

function mergePlanRecord(a: LwwPlanRecord, b: LwwPlanRecord): LwwPlanRecord {
  const fields: Partial<Record<keyof PlanEntry, LwwField>> = {};
  const keys = new Set([
    ...Object.keys(a.fields ?? {}),
    ...Object.keys(b.fields ?? {}),
  ]) as Set<keyof PlanEntry>;

  for (const k of keys) {
    const fa = a.fields?.[k];
    const fb = b.fields?.[k];
    if (fa && fb) {
      fields[k] = cloneValue(compareHlc(fa.hlc, fb.hlc) >= 0 ? fa : fb);
    } else if (fa) {
      fields[k] = cloneValue(fa);
    } else if (fb) {
      fields[k] = cloneValue(fb);
    }
  }

  const cmp = compareHlc(a._hlc, b._hlc);
  const winner = cmp > 0 ? a : cmp < 0 ? b : a._deleted ? a : b;
  return {
    _deleted: Boolean(winner._deleted),
    _hlc: { ...winner._hlc },
    fields,
  };
}

function mergeLwwMap<T extends { _hlc: HlcTimestamp; _deleted?: boolean }>(
  localMap: Record<string, T>,
  remoteMap: Record<string, T>,
): Record<string, T> {
  const merged: Record<string, T> = {};
  const keys = new Set([...Object.keys(localMap), ...Object.keys(remoteMap)]);
  for (const k of keys) {
    const a = localMap[k];
    const b = remoteMap[k];
    if (a && b) {
      const cmp = compareHlc(a._hlc, b._hlc);
      const winner = cmp > 0 ? a : cmp < 0 ? b : a._deleted ? a : b;
      merged[k] = cloneValue(winner);
    } else if (a) {
      merged[k] = cloneValue(a);
    } else if (b) {
      merged[k] = cloneValue(b);
    }
  }
  return merged;
}

/** 确定性合并两份 BoardSyncMeta（满足交换律/结合律/幂等性）并自动压实过期墓碑 */
export function mergeSyncMeta(
  local: BoardSyncMeta,
  remote: BoardSyncMeta,
  options?: { nowMs?: number; maxSkewMs?: number; ttlMs?: number },
): BoardSyncMeta {
  const nowMs = options?.nowMs ?? Date.now();
  const maxSkewMs = options?.maxSkewMs ?? MAX_CLOCK_SKEW_MS;
  const ttlMs = options?.ttlMs ?? TOMBSTONE_TTL_MS;

  const plan: Record<string, LwwPlanRecord> = {};
  const planIds = new Set([...Object.keys(local.plan), ...Object.keys(remote.plan)]);
  for (const id of planIds) {
    const a = local.plan[id];
    const b = remote.plan[id];
    if (a && b) {
      plan[id] = mergePlanRecord(a, b);
    } else if (a) {
      plan[id] = cloneValue(a);
    } else if (b) {
      plan[id] = cloneValue(b);
    }
  }

  const merged: BoardSyncMeta = {
    schemaVersion: 2,
    clock: receiveHlc(local.clock, remote.clock, nowMs, maxSkewMs),
    plan,
    localLogs: mergeLwwMap(local.localLogs, remote.localLogs),
    restDays: mergeLwwMap(local.restDays, remote.restDays),
    snoozed: mergeLwwMap(local.snoozed, remote.snoozed),
    pinnedIds: mergeLwwMap(local.pinnedIds, remote.pinnedIds),
    cockedIds: mergeLwwMap(local.cockedIds, remote.cockedIds),
  };

  return compactSyncMeta(merged, nowMs, ttlMs);
}

function mergeInterrupts(local: InterruptRecord[], remote: InterruptRecord[]): InterruptRecord[] {
  const seen = new Set<string>();
  const out: InterruptRecord[] = [];
  for (const rec of [...(local ?? []), ...(remote ?? [])]) {
    const key = `${rec.at}-${rec.incomingId}-${rec.bumpedId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cloneValue(rec));
  }
  return out.sort((a, b) => {
    if (a.at !== b.at) return a.at.localeCompare(b.at);
    if (a.incomingId !== b.incomingId) return a.incomingId.localeCompare(b.incomingId);
    return a.bumpedId.localeCompare(b.bumpedId);
  });
}

export function materializeBoardState(
  meta: BoardSyncMeta,
  interrupts: InterruptRecord[] = [],
): { boardState: BoardState; pinnedIds: string[]; cockedIds: string[] } {
  const plan: Record<string, PlanEntry> = {};
  for (const [id, rec] of Object.entries(meta.plan)) {
    if (rec._deleted || !rec.fields) continue;
    const raw: Partial<PlanEntry> = {};
    for (const k of PLAN_ENTRY_KEYS) {
      const f = rec.fields[k];
      if (f && f.value !== undefined) {
        (raw as Record<string, unknown>)[k] = cloneValue(f.value);
      }
    }
    if (typeof raw.date === 'string' && typeof raw.appetite === 'number' && typeof raw.lane === 'string') {
      plan[id] = {
        ...raw,
        date: raw.date,
        appetite: raw.appetite,
        lane: raw.lane,
        bumpedCount: typeof raw.bumpedCount === 'number' ? raw.bumpedCount : 0,
      };
    }
  }

  const logs: LocalLogs = {};
  for (const [k, rec] of Object.entries(meta.localLogs)) {
    if (rec._deleted || typeof rec.value !== 'number' || rec.value <= 0) continue;
    const parsed = parseLogKey(k);
    if (!parsed) continue;
    const dayBucket = logs[parsed.date] ?? (logs[parsed.date] = {});
    dayBucket[parsed.objectId] = rec.value;
  }

  const restDays = Object.entries(meta.restDays)
    .filter(([, rec]) => !rec._deleted)
    .map(([d]) => d)
    .sort();

  const snoozed = Object.entries(meta.snoozed)
    .filter(([, rec]) => !rec._deleted)
    .map(([id]) => id)
    .sort();

  const pinnedIds = Object.entries(meta.pinnedIds)
    .filter(([, rec]) => !rec._deleted)
    .map(([id]) => id)
    .sort();

  const cockedIds = Object.entries(meta.cockedIds)
    .filter(([, rec]) => !rec._deleted)
    .map(([id]) => id)
    .sort();

  return {
    boardState: {
      plan,
      logs,
      interrupts: mergeInterrupts(interrupts, []),
      restDays,
      snoozed,
      cockedIds,
      _sync: cloneValue(meta),
    },
    pinnedIds,
    cockedIds,
  };
}

function loadLocalSyncLedger(): BoardSyncMeta | null {
  const ls = safeLocalStorage();
  if (!ls) return null;
  try {
    const raw = ls.getItem(LEDGER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return isBoardSyncMeta(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function saveLocalSyncLedger(meta: BoardSyncMeta): void {
  const ls = safeLocalStorage();
  if (!ls) return;
  try {
    ls.setItem(LEDGER_STORAGE_KEY, JSON.stringify(meta));
  } catch {
    /* ignore */
  }
}

/**
 * 确定性合并本地与远端 BoardState：
 * - 优先使用 HLC + 字段级 LWW-Map + Tombstone（_sync）
 * - 平滑兼容旧版无 _sync 备份 JSON
 */
export function mergeBoardStates(
  local: BoardState,
  remote: BoardState,
  options?: { nowMs?: number; maxSkewMs?: number; ttlMs?: number },
): BoardState {
  const localHasMeta = isBoardSyncMeta(local._sync);
  const remoteHasMeta = isBoardSyncMeta(remote._sync);

  const localMeta = localHasMeta
    ? local._sync!
    : captureSyncMeta(local, null, {
        nodeId: remoteHasMeta ? 'legacy' : 'legacy-local',
        legacyTimestamp: remoteHasMeta ? 0 : 1,
        nowMs: options?.nowMs,
      });

  const remoteMeta = remoteHasMeta
    ? remote._sync!
    : captureSyncMeta(remote, null, {
        nodeId: localHasMeta ? 'legacy' : 'legacy-remote',
        legacyTimestamp: 0,
        nowMs: options?.nowMs,
      });

  const mergedMeta = mergeSyncMeta(localMeta, remoteMeta, options);
  const { boardState } = materializeBoardState(
    mergedMeta,
    mergeInterrupts(local.interrupts ?? [], remote.interrupts ?? []),
  );
  return boardState;
}

export function mergeBackupPayloads(
  local: WebDavBackupPayload,
  remote: WebDavBackupPayload,
  options?: { nowMs?: number; maxSkewMs?: number; ttlMs?: number },
): WebDavBackupPayload {
  const nowMs = options?.nowMs ?? Date.now();
  const localRawMeta = isBoardSyncMeta(local.syncMeta)
    ? local.syncMeta
    : isBoardSyncMeta(local.boardState._sync)
      ? local.boardState._sync
      : null;
  const remoteRawMeta = isBoardSyncMeta(remote.syncMeta)
    ? remote.syncMeta
    : isBoardSyncMeta(remote.boardState._sync)
      ? remote.boardState._sync
      : null;

  const localMeta =
    localRawMeta ??
    captureSyncMeta(local.boardState, null, {
      pinnedIds: local.pinnedIds ?? [],
      cockedIds: local.cockedIds ?? local.boardState.cockedIds ?? [],
      nodeId: remoteRawMeta ? 'legacy' : 'legacy-local',
      legacyTimestamp: remoteRawMeta ? 0 : 1,
      nowMs,
    });

  const remoteMeta =
    remoteRawMeta ??
    captureSyncMeta(remote.boardState, null, {
      pinnedIds: remote.pinnedIds ?? [],
      cockedIds: remote.cockedIds ?? remote.boardState.cockedIds ?? [],
      nodeId: localRawMeta ? 'legacy' : 'legacy-remote',
      legacyTimestamp: 0,
      nowMs,
    });

  const mergedMeta = mergeSyncMeta(localMeta, remoteMeta, options);
  const { boardState, pinnedIds, cockedIds } = materializeBoardState(
    mergedMeta,
    mergeInterrupts(local.boardState.interrupts ?? [], remote.boardState.interrupts ?? []),
  );

  return {
    version: 2,
    exportedAt: new Date(nowMs).toISOString(),
    boardState,
    pinnedIds,
    cockedIds,
    syncMeta: mergedMeta,
  };
}

// ---------------------------------------------------------------------------
// 凭据安全存储（仅 browser.storage.local，自动迁移并清除旧 localStorage 明文副本）
// ---------------------------------------------------------------------------

function scrubLegacyLocalStorageConfig(): Partial<WebDavConfig> | null {
  const ls = safeLocalStorage();
  if (!ls) return null;
  try {
    const raw = ls.getItem(STORAGE_KEY);
    if (!raw) return null;
    ls.removeItem(STORAGE_KEY);
    const parsed = JSON.parse(raw) as Partial<WebDavConfig>;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    try {
      ls.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
    return null;
  }
}

export async function loadWebDavConfig(): Promise<WebDavConfig> {
  let saved: Partial<WebDavConfig> | undefined;
  try {
    const res = await browser.storage.local.get(STORAGE_KEY);
    const raw = res?.[STORAGE_KEY] as Partial<WebDavConfig> | undefined;
    if (raw && typeof raw === 'object') {
      saved = raw;
    }
  } catch {
    /* ignore */
  }

  // 无论 browser.storage.local 是否已有记录，均清除旧版 localStorage 明文副本
  const legacy = scrubLegacyLocalStorageConfig();
  if (!saved && legacy) {
    const migrated: WebDavConfig = { ...DEFAULT_WEBDAV_CONFIG, ...legacy };
    try {
      await browser.storage.local.set({ [STORAGE_KEY]: migrated });
    } catch {
      /* ignore */
    }
    return migrated;
  }

  if (saved) {
    return { ...DEFAULT_WEBDAV_CONFIG, ...saved };
  }
  return { ...DEFAULT_WEBDAV_CONFIG };
}

export async function saveWebDavConfig(cfg: WebDavConfig): Promise<void> {
  const clean: WebDavConfig = {
    ...DEFAULT_WEBDAV_CONFIG,
    ...cfg,
    url: cfg.url.trim(),
    username: cfg.username.trim(),
    filename: (cfg.filename || 'aitop-board-backup.json').trim(),
  };
  try {
    await browser.storage.local.set({ [STORAGE_KEY]: clean });
  } catch {
    /* ignore */
  }
  // 严禁在 localStorage 保留明文 WebDAV 密码
  scrubLegacyLocalStorageConfig();
}

export function loadLocalPinnedIds(): string[] {
  const ls = safeLocalStorage();
  if (!ls) return [];
  try {
    const raw = ls.getItem(PINS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function saveLocalPinnedIds(ids: string[]): void {
  const ls = safeLocalStorage();
  if (!ls) return;
  try {
    ls.setItem(PINS_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    /* ignore */
  }
}

export function loadLocalCockedIds(): string[] {
  const ls = safeLocalStorage();
  if (!ls) return [];
  try {
    const raw = ls.getItem(COCKED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return Array.from(new Set(parsed.filter((x): x is string => typeof x === 'string' && x.length > 0)));
    }
    if (parsed && typeof parsed === 'object') {
      const ids = (parsed as { ids?: unknown }).ids;
      if (Array.isArray(ids)) {
        return Array.from(new Set(ids.filter((x): x is string => typeof x === 'string' && x.length > 0)));
      }
    }
    return [];
  } catch {
    return [];
  }
}

export function saveLocalCockedIds(ids: string[]): void {
  const ls = safeLocalStorage();
  if (!ls) return;
  try {
    const unique = Array.from(new Set(ids.filter((x): x is string => typeof x === 'string' && x.length > 0)));
    let existingNotes: Record<string, unknown> = {};
    const raw = ls.getItem(COCKED_STORAGE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as { notes?: unknown };
        if (parsed && typeof parsed === 'object' && parsed.notes && typeof parsed.notes === 'object') {
          existingNotes = parsed.notes as Record<string, unknown>;
        }
      } catch {
        /* ignore malformed prior value */
      }
    }
    const now = Date.now();
    const notes: Record<string, unknown> = {};
    for (const id of unique) {
      notes[id] = existingNotes[id] ?? { nextAction: '', updatedAt: now };
    }
    const payload = { ids: unique, notes };
    ls.setItem(COCKED_STORAGE_KEY, JSON.stringify(payload));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(COCKED_CHANGED_EVENT, { detail: payload }));
    }
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// WebDAV HTTP 通信 + ETag 乐观锁 (CAS)
// ---------------------------------------------------------------------------

function encodeBasicAuth(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return `Basic ${btoa(binary)}`;
}

function buildTargetUrls(cfg: WebDavConfig): { dirUrl: string; fileUrl: string; originPattern: string } | null {
  const raw = cfg.url.trim();
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  const filename = (cfg.filename || 'aitop-board-backup.json').trim().replace(/^\/+/, '');
  const dirUrl = raw.endsWith('/') ? raw : `${raw}/`;
  const fileUrl = `${dirUrl}${filename}`;
  const originPattern = `${parsed.origin}/*`;
  return { dirUrl, fileUrl, originPattern };
}

/** 在扩展环境下按需向浏览器申请对应 WebDAV 域名的访问权限，避免跨域拦截 */
export async function ensureWebDavPermission(cfg: WebDavConfig, interactive = true): Promise<{ ok: boolean; error?: string }> {
  const urls = buildTargetUrls(cfg);
  if (!urls) return { ok: false, error: '请填写合法的 WebDAV URL（需以 http:// 或 https:// 开头）' };

  try {
    if (!browser.permissions?.contains) return { ok: true };
    const granted = await browser.permissions.contains({ origins: [urls.originPattern] });
    if (granted) return { ok: true };
    if (!interactive) {
      return { ok: false, error: `尚未授权访问 ${urls.originPattern}，请在设置中点击「测试连接」完成授权` };
    }
    const ok = await browser.permissions.request({ origins: [urls.originPattern] });
    return ok ? { ok: true } : { ok: false, error: `浏览器拒绝了 ${urls.originPattern} 访问权限` };
  } catch {
    return { ok: true };
  }
}

function authHeaders(cfg: WebDavConfig, extra?: Record<string, string>): Record<string, string> {
  const h: Record<string, string> = { ...(extra ?? {}) };
  if (cfg.username || cfg.password) {
    h.Authorization = encodeBasicAuth(cfg.username, cfg.password);
  }
  return h;
}

function readEtagHeader(res: Response): string | undefined {
  const raw = res.headers?.get?.('etag') ?? res.headers?.get?.('ETag');
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
}

async function ensureRemoteDirectory(cfg: WebDavConfig, dirUrl: string): Promise<void> {
  try {
    const check = await fetch(dirUrl, {
      method: 'PROPFIND',
      headers: authHeaders(cfg, { Depth: '0' }),
    });
    if (check.status === 404) {
      await fetch(dirUrl, {
        method: 'MKCOL',
        headers: authHeaders(cfg),
      });
    }
  } catch {
    /* 部分精简 WebDAV 不支持 PROPFIND/MKCOL，交由后续 PUT 处理 */
  }
}

export async function testWebDavConnection(
  cfg: WebDavConfig,
): Promise<{ ok: boolean; message: string }> {
  const urls = buildTargetUrls(cfg);
  if (!urls) return { ok: false, message: 'WebDAV 地址格式无效' };

  const perm = await ensureWebDavPermission(cfg, true);
  if (!perm.ok) return { ok: false, message: perm.error ?? '缺少域名权限' };

  try {
    const res = await fetch(urls.dirUrl, {
      method: 'PROPFIND',
      headers: authHeaders(cfg, { Depth: '0' }),
    });
    if (res.ok || res.status === 207) {
      return { ok: true, message: '连接成功，目录可正常读写' };
    }
    if (res.status === 404) {
      const mk = await fetch(urls.dirUrl, {
        method: 'MKCOL',
        headers: authHeaders(cfg),
      });
      if (mk.ok || mk.status === 201 || mk.status === 405) {
        return { ok: true, message: '连接成功，已自动创建远程备份目录' };
      }
      return { ok: false, message: `目录不存在且自动创建失败 (HTTP ${mk.status})` };
    }
    if (res.status === 401 || res.status === 403) {
      return { ok: false, message: `认证失败 (HTTP ${res.status})，请检查用户名与应用密码` };
    }
    return { ok: false, message: `服务器返回异常状态 HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, message: `网络请求失败：${err instanceof Error ? err.message : String(err)}` };
  }
}

function normalizeDownloadedPayload(data: Partial<WebDavBackupPayload>): WebDavBackupPayload | null {
  if (!data || typeof data !== 'object' || !data.boardState || typeof data.boardState !== 'object') {
    return null;
  }
  const syncMeta = isBoardSyncMeta(data.syncMeta)
    ? data.syncMeta
    : isBoardSyncMeta(data.boardState._sync)
      ? data.boardState._sync
      : undefined;

  const cockedIds = Array.isArray(data.cockedIds)
    ? data.cockedIds.filter((x): x is string => typeof x === 'string')
    : Array.isArray(data.boardState.cockedIds)
      ? data.boardState.cockedIds.filter((x): x is string => typeof x === 'string')
      : [];

  return {
    version: syncMeta ? 2 : 1,
    exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : new Date().toISOString(),
    boardState: {
      plan: data.boardState.plan ?? {},
      logs: data.boardState.logs ?? {},
      interrupts: Array.isArray(data.boardState.interrupts) ? data.boardState.interrupts : [],
      restDays: Array.isArray(data.boardState.restDays) ? data.boardState.restDays : [],
      snoozed: Array.isArray(data.boardState.snoozed) ? data.boardState.snoozed : [],
      ...(cockedIds.length ? { cockedIds } : {}),
      ...(syncMeta ? { _sync: syncMeta } : {}),
    },
    pinnedIds: Array.isArray(data.pinnedIds)
      ? data.pinnedIds.filter((x): x is string => typeof x === 'string')
      : [],
    ...(cockedIds.length ? { cockedIds } : {}),
    ...(syncMeta ? { syncMeta } : {}),
  };
}

export async function downloadBackupFromWebDav(
  cfg: WebDavConfig,
  interactive = true,
): Promise<DownloadWebDavResult> {
  const urls = buildTargetUrls(cfg);
  if (!urls) return { ok: false, error: 'WebDAV 地址无效' };

  const perm = await ensureWebDavPermission(cfg, interactive);
  if (!perm.ok) return { ok: false, error: perm.error };

  try {
    const res = await fetch(urls.fileUrl, {
      method: 'GET',
      cache: 'no-store',
      headers: authHeaders(cfg),
    });
    if (res.status === 404) {
      return { ok: false, error: `云端尚未找到备份文件 ${cfg.filename}` };
    }
    if (!res.ok) {
      return { ok: false, error: `拉取失败 (HTTP ${res.status})` };
    }
    const etag = readEtagHeader(res);
    if (etag) {
      etagCache.set(urls.fileUrl, etag);
    }
    const data = (await res.json()) as Partial<WebDavBackupPayload>;
    const payload = normalizeDownloadedPayload(data);
    if (!payload) {
      return { ok: false, error: '云端文件格式不符合备份结构' };
    }
    return { ok: true, payload, etag };
  } catch (err) {
    return { ok: false, error: `拉取异常：${err instanceof Error ? err.message : String(err)}` };
  }
}

export async function uploadBackupToWebDav(
  cfg: WebDavConfig,
  boardState: BoardState,
  interactive = true,
  options?: UploadWebDavOptions,
): Promise<UploadWebDavResult> {
  const urls = buildTargetUrls(cfg);
  if (!urls) return { ok: false, error: 'WebDAV 地址无效' };

  const perm = await ensureWebDavPermission(cfg, interactive);
  if (!perm.ok) return { ok: false, error: perm.error };

  const nowMs = options?.nowMs ?? Date.now();
  const maxRetries = options?.maxRetries ?? 3;
  const pinnedIds = loadLocalPinnedIds();
  const cockedIds = boardState.cockedIds ?? loadLocalCockedIds();

  const prevLedger = isBoardSyncMeta(boardState._sync) ? boardState._sync : loadLocalSyncLedger();
  const capturedMeta = compactSyncMeta(
    captureSyncMeta(boardState, prevLedger, { pinnedIds, cockedIds, nowMs }),
    nowMs,
  );

  let currentPayload: WebDavBackupPayload = {
    version: 2,
    exportedAt: new Date(nowMs).toISOString(),
    boardState: {
      ...(cloneValue(boardState) as BoardState),
      cockedIds,
      _sync: capturedMeta,
    },
    pinnedIds,
    cockedIds,
    syncMeta: capturedMeta,
  };

  let currentEtag = options?.etag ?? cfg.lastEtag ?? etagCache.get(urls.fileUrl);

  try {
    await ensureRemoteDirectory(cfg, urls.dirUrl);

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const body = JSON.stringify(currentPayload, null, 2);
      const extraHeaders: Record<string, string> = {
        'Content-Type': 'application/json; charset=utf-8',
      };
      if (currentEtag) {
        extraHeaders['If-Match'] = currentEtag;
      }

      const res = await fetch(urls.fileUrl, {
        method: 'PUT',
        headers: authHeaders(cfg, extraHeaders),
        body,
      });

      if (res.ok || res.status === 201 || res.status === 204) {
        const nextEtag = readEtagHeader(res);
        if (nextEtag) {
          etagCache.set(urls.fileUrl, nextEtag);
        } else {
          // 服务端不返回 ETag 时安全降级，清除旧缓存避免误发过期的 If-Match
          etagCache.delete(urls.fileUrl);
        }
        if (currentPayload.syncMeta) {
          saveLocalSyncLedger(currentPayload.syncMeta);
        }
        return {
          ok: true,
          at: currentPayload.exportedAt,
          sizeBytes: new Blob([body]).size,
          etag: nextEtag,
          ...(attempt > 0 ? { retried: attempt, mergedPayload: currentPayload } : {}),
        };
      }

      if (res.status === 412) {
        if (attempt >= maxRetries) {
          return { ok: false, error: `云端并发冲突，重试 ${maxRetries} 次后仍失败 (HTTP 412)` };
        }
        // Pull → 确定性 HLC 合并 → 重试 Push
        const pull = await downloadBackupFromWebDav(cfg, false);
        if (!pull.ok || !pull.payload) {
          return { ok: false, error: `并发冲突后拉取远端失败：${pull.error ?? '未知错误'}` };
        }
        currentPayload = mergeBackupPayloads(currentPayload, pull.payload, { nowMs: Date.now() });
        currentEtag = pull.etag;
        options?.onMerged?.(currentPayload);
        continue;
      }

      if (res.status === 401 || res.status === 403) {
        return { ok: false, error: `认证失败 (HTTP ${res.status})` };
      }
      return { ok: false, error: `上传失败 (HTTP ${res.status})` };
    }

    return { ok: false, error: '上传失败：超过最大重试次数' };
  } catch (err) {
    return { ok: false, error: `上传异常：${err instanceof Error ? err.message : String(err)}` };
  }
}
