import { browser } from 'wxt/browser';
import { createMergeableStore, type MergeableContent } from 'tinybase';
import type { BoardState, InterruptRecord, LocalLogs, PlanEntry } from '@/types/aitop';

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
  version: 1 | 2 | 3;
  exportedAt: string;
  boardState: BoardState;
  pinnedIds: string[];
  cockedIds?: string[];
  /** @deprecated 兼容旧版 v2 快照结构，新版本统一使用 tinybaseContent */
  syncMeta?: BoardState['_sync'];
  /** TinyBase MergeableStore 序列化的 CRDT 内容（含 HLC 与单元格时间戳） */
  tinybaseContent?: MergeableContent;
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
const LEGACY_CONFIG_LS_KEY = 'aitop_webdav_config';
const NODE_ID_STORAGE_KEY = 'aitop_sync_node_id_v1';
export const PINS_STORAGE_KEY = 'aitop-board-priority-pins-v1';
export const COCKED_STORAGE_KEY = 'aitop_board_cocked_v1';
const COCKED_CHANGED_EVENT = 'aitop:cocked-changed';

const etagCache = new Map<string, string>();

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
      const existing = ls.getItem(NODE_ID_STORAGE_KEY);
      if (existing) return existing;
    } catch {
      /* ignore */
    }
  }
  const id = `n-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
  if (ls) {
    try {
      ls.setItem(NODE_ID_STORAGE_KEY, id);
    } catch {
      /* ignore */
    }
  }
  return id;
}

// ---------------------------------------------------------------------------
// 基于 TinyBase MergeableStore 的轻量 CRDT 序列化与合并（替代手写 HLC/LWW/Tombstone）
// ---------------------------------------------------------------------------

function makeStore(nodeId: string, nowMs?: number) {
  // WebDAV 是异步文件同步，两次备份可能相隔数小时或数天；显式传 Infinity 关闭默认的有限时钟偏移拒收窗口
  return createMergeableStore(nodeId, nowMs !== undefined ? () => nowMs : undefined, Infinity);
}

function buildInterruptKey(rec: InterruptRecord): string {
  return `${rec.at || rec.date}|${rec.incomingId}|${rec.bumpedId}`;
}

/** 将 WebDavBackupPayload 装入 TinyBase MergeableStore */
function payloadToMergeableStore(payload: WebDavBackupPayload, nodeId: string, nowMs?: number) {
  const store = makeStore(nodeId, nowMs);
  if (payload.tinybaseContent) {
    store.setMergeableContent(payload.tinybaseContent);
    return store;
  }

  const state = payload.boardState;
  store.transaction(() => {
    for (const [id, entry] of Object.entries(state.plan ?? {})) {
      store.setCell('plan', id, 'json', JSON.stringify(entry));
    }
    for (const [date, dayBucket] of Object.entries(state.logs ?? {})) {
      for (const [id, hours] of Object.entries(dayBucket ?? {})) {
        if (typeof hours === 'number' && Number.isFinite(hours)) {
          store.setCell('logs', `${date}::${id}`, 'hours', hours);
        }
      }
    }
    for (const rec of state.interrupts ?? []) {
      store.setCell('interrupts', buildInterruptKey(rec), 'json', JSON.stringify(rec));
    }
    for (const d of state.restDays ?? []) {
      store.setCell('restDays', d, 'on', true);
    }
    for (const id of state.snoozed ?? []) {
      store.setCell('snoozed', id, 'on', true);
    }
    for (const id of payload.pinnedIds ?? []) {
      store.setCell('pinned', id, 'on', true);
    }
    for (const id of payload.cockedIds ?? state.cockedIds ?? []) {
      store.setCell('cocked', id, 'on', true);
    }
  });
  return store;
}

/** 从 TinyBase MergeableStore 还原 WebDavBackupPayload */
function mergeableStoreToPayload(
  store: ReturnType<typeof makeStore>,
  exportedAt = new Date().toISOString(),
): WebDavBackupPayload {
  const plan: Record<string, PlanEntry> = {};
  for (const [id, row] of Object.entries(store.getTable('plan'))) {
    if (typeof row.json === 'string') {
      try {
        plan[id] = JSON.parse(row.json) as PlanEntry;
      } catch {
        /* ignore malformed row */
      }
    }
  }

  const logs: LocalLogs = {};
  for (const [key, row] of Object.entries(store.getTable('logs'))) {
    const sep = key.indexOf('::');
    if (sep <= 0) continue;
    const date = key.slice(0, sep);
    const id = key.slice(sep + 2);
    const hours = Number(row.hours);
    if (Number.isFinite(hours) && hours > 0) {
      logs[date] = logs[date] ?? {};
      logs[date][id] = hours;
    }
  }

  const interrupts: InterruptRecord[] = [];
  for (const row of Object.values(store.getTable('interrupts'))) {
    if (typeof row.json === 'string') {
      try {
        interrupts.push(JSON.parse(row.json) as InterruptRecord);
      } catch {
        /* ignore */
      }
    }
  }
  interrupts.sort((a, b) => String(a.at || a.date).localeCompare(String(b.at || b.date)));

  const restDays = Object.keys(store.getTable('restDays')).sort();
  const snoozed = Object.keys(store.getTable('snoozed')).sort();
  const pinnedIds = Object.keys(store.getTable('pinned')).sort();
  const cockedIds = Object.keys(store.getTable('cocked')).sort();

  const boardState: BoardState = {
    plan,
    logs,
    interrupts,
    restDays,
    snoozed,
    ...(cockedIds.length ? { cockedIds } : {}),
  };

  return {
    version: 3,
    exportedAt,
    boardState,
    pinnedIds,
    ...(cockedIds.length ? { cockedIds } : {}),
    tinybaseContent: store.getMergeableContent(),
  };
}

/** 确定性合并两份备份（本地 + 远端） */
export function mergeBackupPayloads(
  local: WebDavBackupPayload,
  remote: WebDavBackupPayload,
  options?: { nowMs?: number; nodeId?: string },
): WebDavBackupPayload {
  const nowMs = options?.nowMs ?? Date.now();
  const nodeId = options?.nodeId ?? getOrCreateNodeId();
  const localTs = Date.parse(local.exportedAt) || nowMs;
  const remoteTs = Date.parse(remote.exportedAt) || nowMs;

  const localStore = payloadToMergeableStore(local, nodeId, localTs);
  const remoteStore = payloadToMergeableStore(remote, `${nodeId}-remote`, remoteTs);
  localStore.merge(remoteStore);

  return mergeableStoreToPayload(localStore, new Date(nowMs).toISOString());
}

/** 仅合并两个 BoardState（供测试或轻量场景使用） */
export function mergeBoardStates(local: BoardState, remote: BoardState): BoardState {
  const now = new Date().toISOString();
  const merged = mergeBackupPayloads(
    { version: 1, exportedAt: now, boardState: local, pinnedIds: [] },
    { version: 1, exportedAt: now, boardState: remote, pinnedIds: [] },
  );
  return merged.boardState;
}

// ---------------------------------------------------------------------------
// 配置与本地状态读写（密码仅存 browser.storage.local）
// ---------------------------------------------------------------------------

function scrubLegacyLocalStorageConfig(): Partial<WebDavConfig> | null {
  const ls = safeLocalStorage();
  if (!ls) return null;
  try {
    const raw = ls.getItem(LEGACY_CONFIG_LS_KEY);
    if (!raw) return null;
    ls.removeItem(LEGACY_CONFIG_LS_KEY);
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Partial<WebDavConfig>) : null;
  } catch {
    return null;
  }
}

export async function loadWebDavConfig(): Promise<WebDavConfig> {
  let saved: Partial<WebDavConfig> | undefined;
  try {
    const res = await browser.storage.local.get(STORAGE_KEY);
    const raw = res?.[STORAGE_KEY] as Partial<WebDavConfig> | undefined;
    if (raw && typeof raw === 'object') saved = raw;
  } catch {
    /* ignore */
  }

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

  return saved ? { ...DEFAULT_WEBDAV_CONFIG, ...saved } : { ...DEFAULT_WEBDAV_CONFIG };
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

export async function ensureWebDavPermission(
  cfg: WebDavConfig,
  interactive = true,
): Promise<{ ok: boolean; error?: string }> {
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
  const trimmed = (res.headers?.get?.('etag') ?? res.headers?.get?.('ETag'))?.trim();
  return trimmed || undefined;
}

async function ensureRemoteDirectory(cfg: WebDavConfig, dirUrl: string): Promise<void> {
  try {
    const check = await fetch(dirUrl, {
      method: 'PROPFIND',
      headers: authHeaders(cfg, { Depth: '0' }),
    });
    if (check.status === 404) {
      await fetch(dirUrl, { method: 'MKCOL', headers: authHeaders(cfg) });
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
      const mk = await fetch(urls.dirUrl, { method: 'MKCOL', headers: authHeaders(cfg) });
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
  const cockedIds = Array.isArray(data.cockedIds)
    ? data.cockedIds.filter((x): x is string => typeof x === 'string')
    : Array.isArray(data.boardState.cockedIds)
      ? data.boardState.cockedIds.filter((x): x is string => typeof x === 'string')
      : [];

  return {
    version: data.tinybaseContent ? 3 : data.syncMeta ? 2 : 1,
    exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : new Date().toISOString(),
    boardState: {
      plan: data.boardState.plan ?? {},
      logs: data.boardState.logs ?? {},
      interrupts: Array.isArray(data.boardState.interrupts) ? data.boardState.interrupts : [],
      restDays: Array.isArray(data.boardState.restDays) ? data.boardState.restDays : [],
      snoozed: Array.isArray(data.boardState.snoozed) ? data.boardState.snoozed : [],
      ...(cockedIds.length ? { cockedIds } : {}),
    },
    pinnedIds: Array.isArray(data.pinnedIds)
      ? data.pinnedIds.filter((x): x is string => typeof x === 'string')
      : [],
    ...(cockedIds.length ? { cockedIds } : {}),
    ...(data.tinybaseContent ? { tinybaseContent: data.tinybaseContent } : {}),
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
    if (etag) etagCache.set(urls.fileUrl, etag);
    const data = (await res.json()) as Partial<WebDavBackupPayload>;
    const payload = normalizeDownloadedPayload(data);
    if (!payload) return { ok: false, error: '云端文件格式不符合备份结构' };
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

  const initialStore = payloadToMergeableStore(
    {
      version: 3,
      exportedAt: new Date(nowMs).toISOString(),
      boardState,
      pinnedIds,
      cockedIds,
    },
    getOrCreateNodeId(),
    nowMs,
  );

  let currentPayload = mergeableStoreToPayload(initialStore, new Date(nowMs).toISOString());
  let currentEtag = options?.etag ?? cfg.lastEtag ?? etagCache.get(urls.fileUrl);

  try {
    await ensureRemoteDirectory(cfg, urls.dirUrl);

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const body = JSON.stringify(currentPayload, null, 2);
      const extraHeaders: Record<string, string> = {
        'Content-Type': 'application/json; charset=utf-8',
      };
      if (currentEtag) extraHeaders['If-Match'] = currentEtag;

      const res = await fetch(urls.fileUrl, {
        method: 'PUT',
        headers: authHeaders(cfg, extraHeaders),
        body,
      });

      if (res.ok || res.status === 201 || res.status === 204) {
        const nextEtag = readEtagHeader(res);
        if (nextEtag) etagCache.set(urls.fileUrl, nextEtag);
        else etagCache.delete(urls.fileUrl);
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
