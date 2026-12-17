import { browser } from 'wxt/browser';
import type { BoardState } from '@/types/aitop';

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
}

export interface WebDavBackupPayload {
  version: 1;
  exportedAt: string;
  boardState: BoardState;
  pinnedIds: string[];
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
export const PINS_STORAGE_KEY = 'aitop-board-priority-pins-v1';

export async function loadWebDavConfig(): Promise<WebDavConfig> {
  try {
    const res = await browser.storage.local.get(STORAGE_KEY);
    const saved = res[STORAGE_KEY] as Partial<WebDavConfig> | undefined;
    if (saved && typeof saved === 'object') {
      return { ...DEFAULT_WEBDAV_CONFIG, ...saved };
    }
  } catch {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return { ...DEFAULT_WEBDAV_CONFIG, ...(JSON.parse(raw) as Partial<WebDavConfig>) };
    } catch {
      /* ignore */
    }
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
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
  } catch {
    /* ignore */
  }
}

export function loadLocalPinnedIds(): string[] {
  try {
    const raw = localStorage.getItem(PINS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function saveLocalPinnedIds(ids: string[]): void {
  try {
    localStorage.setItem(PINS_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    /* ignore */
  }
}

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

export async function uploadBackupToWebDav(
  cfg: WebDavConfig,
  boardState: BoardState,
  interactive = true,
): Promise<{ ok: boolean; at?: string; sizeBytes?: number; error?: string }> {
  const urls = buildTargetUrls(cfg);
  if (!urls) return { ok: false, error: 'WebDAV 地址无效' };

  const perm = await ensureWebDavPermission(cfg, interactive);
  if (!perm.ok) return { ok: false, error: perm.error };

  const exportedAt = new Date().toISOString();
  const payload: WebDavBackupPayload = {
    version: 1,
    exportedAt,
    boardState: JSON.parse(JSON.stringify(boardState)) as BoardState,
    pinnedIds: loadLocalPinnedIds(),
  };
  const body = JSON.stringify(payload, null, 2);

  try {
    await ensureRemoteDirectory(cfg, urls.dirUrl);
    const res = await fetch(urls.fileUrl, {
      method: 'PUT',
      headers: authHeaders(cfg, { 'Content-Type': 'application/json; charset=utf-8' }),
      body,
    });
    if (res.ok || res.status === 201 || res.status === 204) {
      return { ok: true, at: exportedAt, sizeBytes: new Blob([body]).size };
    }
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: `认证失败 (HTTP ${res.status})` };
    }
    return { ok: false, error: `上传失败 (HTTP ${res.status})` };
  } catch (err) {
    return { ok: false, error: `上传异常：${err instanceof Error ? err.message : String(err)}` };
  }
}

export async function downloadBackupFromWebDav(
  cfg: WebDavConfig,
  interactive = true,
): Promise<{ ok: boolean; payload?: WebDavBackupPayload; error?: string }> {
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
    const data = (await res.json()) as Partial<WebDavBackupPayload>;
    if (!data || typeof data !== 'object' || !data.boardState || typeof data.boardState !== 'object') {
      return { ok: false, error: '云端文件格式不符合备份结构' };
    }
    return {
      ok: true,
      payload: {
        version: 1,
        exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : new Date().toISOString(),
        boardState: {
          plan: data.boardState.plan ?? {},
          logs: data.boardState.logs ?? {},
          interrupts: Array.isArray(data.boardState.interrupts) ? data.boardState.interrupts : [],
          restDays: Array.isArray(data.boardState.restDays) ? data.boardState.restDays : [],
          snoozed: Array.isArray(data.boardState.snoozed) ? data.boardState.snoozed : [],
        },
        pinnedIds: Array.isArray(data.pinnedIds) ? data.pinnedIds : [],
      },
    };
  } catch (err) {
    return { ok: false, error: `拉取异常：${err instanceof Error ? err.message : String(err)}` };
  }
}

/** 将云端备份合并到本地状态（不丢本地未同步项） */
export function mergeBoardStates(local: BoardState, remote: BoardState): BoardState {
  const plan = { ...remote.plan, ...local.plan };

  const logs: Record<string, Record<string, number>> = {};
  const allDates = new Set([...Object.keys(remote.logs), ...Object.keys(local.logs)]);
  for (const d of allDates) {
    const rDay = remote.logs[d] ?? {};
    const lDay = local.logs[d] ?? {};
    const mergedDay: Record<string, number> = { ...rDay };
    for (const [id, h] of Object.entries(lDay)) {
      mergedDay[id] = Math.max(mergedDay[id] ?? 0, h);
    }
    logs[d] = mergedDay;
  }

  const interruptKeys = new Set<string>();
  const interrupts = [...local.interrupts, ...remote.interrupts].filter((rec) => {
    const key = `${rec.at}-${rec.incomingId}-${rec.bumpedId}`;
    if (interruptKeys.has(key)) return false;
    interruptKeys.add(key);
    return true;
  });

  const restDays = [...new Set([...local.restDays, ...remote.restDays])].sort();
  const snoozed = [...new Set([...(local.snoozed ?? []), ...(remote.snoozed ?? [])])];

  return { plan, logs, interrupts, restDays, snoozed };
}
