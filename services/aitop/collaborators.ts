import { browser } from 'wxt/browser';
import { loadSettings } from './source';
import type { AitopSession } from '@/types/aitop';

const SESSION_KEY = 'aitop_session';
const AITOP_ORIGIN = 'https://aitop.anta.com';
const AITOP_TAB_PATTERN = `${AITOP_ORIGIN}/*`;
const SEARCH_URL = `${AITOP_ORIGIN}/api/team/parse/api/search`;

export interface CollaboratorLoadRow {
  name: string;
  department: string;
  /** Daily planned hours keyed by YYYY-MM-DD */
  dailyHours: Record<string, number>;
  /** Count of active items touching each YYYY-MM-DD */
  dailyTaskCounts: Record<string, number>;
  /** Sample item titles per date for hover tooltip */
  dailyTitles: Record<string, string[]>;
}

interface FetchResult {
  ok: boolean;
  status: number;
  json?: unknown;
  error?: string;
}

async function aitopSend(url: string, method: 'GET' | 'POST', body?: string): Promise<FetchResult> {
  const tabs = await browser.tabs.query({ url: AITOP_TAB_PATTERN });
  const tab = tabs.find((t) => t.id != null);
  if (tab?.id != null) {
    try {
      const res = await browser.tabs.sendMessage(tab.id, { type: 'AITOP_FETCH', url, method, body });
      if (res && typeof res === 'object' && 'ok' in res) return res as FetchResult;
    } catch {
      /* fallback to saved token */
    }
  }

  const raw = await browser.storage.local.get(SESSION_KEY);
  const session = raw[SESSION_KEY] as AitopSession | undefined;
  if (!session?.token) return { ok: false, status: 0, error: '未检测到 AITOP 登录态' };

  try {
    const res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Parse-Application-Id': 'ANTA',
        'X-Parse-Session-Token': session.token,
        'X-PROXIMA-IN-SETTINGS': 'false',
        lang: 'zh-CN',
      },
      body: method === 'GET' ? undefined : body,
    });
    const text = await res.text();
    try {
      return { ok: res.ok, status: res.status, json: JSON.parse(text) };
    } catch {
      return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    }
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : String(err) };
  }
}

function cleanName(raw: string): string {
  return raw.replace(/\([^)]*\)$/, '').trim();
}

function toIsoDate(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') {
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return null;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  if (typeof val === 'string') {
    const m = val.match(/(\d{4}-\d{2}-\d{2})/);
    if (m?.[1]) return m[1];
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return null;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  return null;
}

function extractOwners(values: Record<string, unknown>, rawAssignee: unknown): string[] {
  const names = new Set<string>();
  const add = (field: unknown) => {
    if (!field) return;
    if (Array.isArray(field)) {
      for (const f of field) add(f);
      return;
    }
    if (typeof field === 'object') {
      const o = field as { nickname?: string; label?: string; name?: string; username?: string };
      const label = o.nickname || o.label || o.name || o.username;
      if (label) {
        const c = cleanName(label);
        if (c) names.add(c);
      }
    } else if (typeof field === 'string' && field.trim()) {
      const c = cleanName(field);
      if (c) names.add(c);
    }
  };
  add(values.Head_of_development);
  add(values.headOfAffairs);
  add(values.repairUser);
  if (names.size === 0) add(rawAssignee);
  return Array.from(names);
}

function enumerateWorkdays(startStr: string, endStr: string): string[] {
  const [sy, sm, sd] = startStr.split('-').map(Number);
  const [ey, em, ed] = endStr.split('-').map(Number);
  if (!sy || !sm || !sd || !ey || !em || !ed) return [];
  const start = new Date(sy, sm - 1, sd);
  const end = new Date(ey, em - 1, ed);
  if (end < start) return [startStr];
  const out: string[] = [];
  const cur = new Date(start);
  let guard = 0;
  while (cur <= end && guard < 45) {
    const day = cur.getDay();
    if (day !== 0 && day !== 6) {
      out.push(
        `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(cur.getDate()).padStart(2, '0')}`,
      );
    }
    cur.setDate(cur.getDate() + 1);
    guard += 1;
  }
  return out.length > 0 ? out : [startStr];
}

/**
 * On-demand fetch of collaborator daily planned loads in the current workspace.
 * Called ONLY when the user explicitly toggles "+ 叠加同事" in CalendarView.
 */
export async function fetchCollaboratorLoads(): Promise<CollaboratorLoadRow[]> {
  const settings = await loadSettings();

  const searchRes = await aitopSend(
    SEARCH_URL,
    'POST',
    JSON.stringify({
      iql: `(所属空间 = '${settings.workspaceName}') order by 修改时间 desc`,
      size: 200,
      from: 0,
      extend: {},
      fields: [
        'id',
        'key',
        'name',
        'status',
        'assignee',
        'PlanStartTime',
        'PlanFinishTime',
        'Planned_completion_time',
        'PlanTime',
        'Workload_estimation',
        'AiEstimatedHours',
        'Head_of_development',
        'headOfAffairs',
        'repairUser',
      ],
      refererInfo: { workspaceKey: settings.workspaceKey },
    }),
  );

  if (!searchRes.ok || !searchRes.json) {
    const serverMsg =
      (searchRes.json as { message?: string; error?: string } | undefined)?.message ||
      (searchRes.json as { message?: string; error?: string } | undefined)?.error;
    throw new Error(serverMsg || searchRes.error || `HTTP ${searchRes.status}`);
  }

  const body = searchRes.json as {
    code?: number;
    message?: string;
    payload?: { items?: Array<Record<string, unknown>> };
  };
  if (typeof body.code === 'number' && body.code !== 0) {
    throw new Error(body.message || `接口返回错误码 ${body.code}`);
  }

  const map = new Map<string, CollaboratorLoadRow>();
  const ensure = (name: string): CollaboratorLoadRow => {
    let row = map.get(name);
    if (!row) {
      row = { name, department: '', dailyHours: {}, dailyTaskCounts: {}, dailyTitles: {} };
      map.set(name, row);
    }
    return row;
  };

  for (const raw of body.payload?.items ?? []) {
    const values = (raw.values as Record<string, unknown>) || {};
    const statusObj = raw.status as { name?: string; type?: string } | undefined;
    const statusName = statusObj?.name || '';
    const isFinished = statusObj?.type === 'Finished' || /已完成|已关闭|已解决/.test(statusName);
    if (isFinished) continue;

    const owners = extractOwners(values, values.assignee ?? raw.assignee);
    if (owners.length === 0) continue;

    const startDate = toIsoDate(values.PlanStartTime);
    const endDate = toIsoDate(values.PlanFinishTime) || toIsoDate(values.Planned_completion_time) || startDate;
    const estRaw = values.PlanTime ?? values.Workload_estimation ?? values.AiEstimatedHours;
    const est = typeof estRaw === 'number' ? estRaw : Number(estRaw) || 0;
    const title = String(raw.name || raw.key || '');

    for (const owner of owners) {
      const row = ensure(owner);
      if (startDate && endDate) {
        const wdays = enumerateWorkdays(startDate, endDate);
        const perDay = est > 0 ? Number((est / wdays.length).toFixed(1)) : 2;
        for (const d of wdays) {
          row.dailyHours[d] = Number(((row.dailyHours[d] ?? 0) + perDay).toFixed(1));
          row.dailyTaskCounts[d] = (row.dailyTaskCounts[d] ?? 0) + 1;
          const titles = row.dailyTitles[d] ?? [];
          if (titles.length < 4) titles.push(title);
          row.dailyTitles[d] = titles;
        }
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
}
