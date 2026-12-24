import { browser } from 'wxt/browser';
import type { AitopBlock, AitopItem, AitopManHour, AitopSession, AitopWorkflow } from '@/types/aitop';
import { normalizeItem } from './items';

const SESSION_KEY = 'aitop_session';
const SETTINGS_KEY = 'aitop_board_settings';
const CACHE_KEY = 'aitop_board_cache';
const PROXY_BASE = 'http://127.0.0.1:8787';
const AITOP_ORIGIN = 'https://aitop.anta.com';

/** 拼接 AITOP 原事项详情页 URL，供一键跳回原单查看完整上下文 */
export function itemDetailPageUrl(workspaceKey: string, item: Pick<AitopItem, 'key'>): string {
  const ws = workspaceKey.trim() || 'application-148';
  return `${AITOP_ORIGIN}/_team/ANTA/item/${encodeURIComponent(item.key)}?workspace=${encodeURIComponent(ws)}&hiddenHeader=true&from=one&frameless=true`;
}
const SEARCH_URL = `${AITOP_ORIGIN}/api/team/parse/api/search`;
const manHoursUrl = (objectId: string) => `${AITOP_ORIGIN}/api/team/parse/api/man-hours/items/${objectId}`;
const MAN_HOURS_RECORD_URL = `${AITOP_ORIGIN}/api/team/parse/api/man-hours/record`;
const itemUrl = (objectId: string) => `${AITOP_ORIGIN}/api/team/parse/api/v2/items/${objectId}`;
const itemDetailUrl = (objectId: string) => `${AITOP_ORIGIN}/api/team/parse/api/items/${objectId}`;
const itemCommentsUrl = (objectId: string) => `${AITOP_ORIGIN}/api/team/parse/api/items/${objectId}/comments`;
const itemWorkflowUrl = (objectId: string) => `${AITOP_ORIGIN}/api/team/parse/api/workflows/item/${objectId}`;
const CHECK_TRANSITION_URL = `${AITOP_ORIGIN}/api/team/parse/api/workflows/checkTransition`;
/** 状态流转走 Parse 云函数，不是 REST 封装接口 */
const TRANSITION_FN_URL = `${AITOP_ORIGIN}/api/team/parse/functions/transition`;
const AITOP_TAB_PATTERN = `${AITOP_ORIGIN}/*`;
const PAGE_SIZE = 200;
const MAX_PAGES = 10;
const HOURS_CONCURRENCY = 8;

/** 看板自身请求的字段，接口必然接受 */
const BASE_FIELDS = [
  'id', 'key', 'name', 'itemType', 'status', 'createdAt', 'updatedAt', 'assignee', 'priority', 'workspace',
];

/** 追加排期与估时字段：搜索接口接受任意字段并放进 values，不存在的字段会被忽略 */
const ITEM_FIELDS = [
  ...BASE_FIELDS,
  'PlanTime',
  'Completion_time',
  'AiEstimatedHours',
  'Workload_estimation',
  'PlanStartTime',
  'PlanFinishTime',
  'Planned_completion_time',
  'Actual_start_time',
  'Actual_end_time',
  'Orderofeverity',
  'Defect_type',
  'CustomVersion',
  'repairUser',
  'Head_of_development',
  'headOfAffairs',
  'Countersigning_officer',
  'productManagers',
];

export interface BoardSettings {
  jobNum: string;
  workspaceKey: string;
  workspaceName: string;
}

const DEFAULT_SETTINGS: BoardSettings = {
  jobNum: 'W2025051497',
  workspaceKey: 'application-148',
  workspaceName: '质量管理系统迭代项目',
};

export async function loadSettings(): Promise<BoardSettings> {
  const raw = await browser.storage.local.get([SETTINGS_KEY, SESSION_KEY]);
  const saved = raw[SETTINGS_KEY] as Partial<BoardSettings> | undefined;
  const session = raw[SESSION_KEY] as AitopSession | undefined;
  const inferredJobNum = !saved?.jobNum && session?.username ? session.username : undefined;
  return {
    ...DEFAULT_SETTINGS,
    ...(inferredJobNum ? { jobNum: inferredJobNum } : {}),
    ...saved,
  };
}

export async function saveSettings(next: BoardSettings): Promise<void> {
  await browser.storage.local.set({ [SETTINGS_KEY]: next });
}

export function buildBlocks(s: BoardSettings): AitopBlock[] {
  const scope = `(所属空间 = '${s.workspaceName}')`;
  const mine = (field: string) => `('${field}' in ["${s.jobNum}"])`;
  return [
    // 缺陷只认修复人；任务/事务认开发负责人与事务负责人，不看「负责人」
    { id: 'repair', label: '我修的缺陷', role: 'repair', iql: `${mine('修复人')} and ${scope}` },
    {
      id: 'owner',
      label: '我负责的事项',
      role: 'owner',
      iql: `(${mine('开发负责人')} or ${mine('事务负责人')}) and ${scope}`,
    },
  ];
}

async function loadSession(): Promise<AitopSession | null> {
  const raw = await browser.storage.local.get(SESSION_KEY);
  return (raw[SESSION_KEY] as AitopSession | undefined) ?? null;
}

interface FetchResult {
  ok: boolean;
  status: number;
  json?: unknown;
  error?: string;
}

/**
 * 优先让已登录的 AITOP 标签页同源代发；没有标签页时用扩展里存的登录态直连。
 * 两条路都只用当前用户的 session token，不依赖任何本地服务。
 */
async function send(url: string, method: 'GET' | 'POST' | 'PUT', body?: string): Promise<FetchResult> {
  const tabs = await browser.tabs.query({ url: AITOP_TAB_PATTERN });
  const tab = tabs.find((t) => t.id != null);
  if (tab?.id != null) {
    try {
      const res = await browser.tabs.sendMessage(tab.id, { type: 'AITOP_FETCH', url, method, body });
      if (res && typeof res === 'object' && 'ok' in res) return res as FetchResult;
    } catch {
      /* 内容脚本未就绪，退回直连 */
    }
  }

  const session = await loadSession();
  if (!session?.token) return { ok: false, status: 0, error: '没有 AITOP 登录态' };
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
      body,
    });
    const text = await res.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return {
        ok: false,
        status: res.status,
        error: res.status === 401
          ? 'AITOP 登录态已过期（HTTP 401），请打开或刷新任意 AITOP 页面后重试'
          : `响应不是 JSON（HTTP ${res.status}，登录态可能已过期）`,
      };
    }
    if (res.status === 401) {
      return { ok: false, status: 401, json, error: 'AITOP 登录态已过期（HTTP 401），请打开或刷新任意 AITOP 页面后重试' };
    }
    return { ok: res.ok, status: res.status, json };
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : String(err) };
  }
}

interface SearchResult {
  ok: boolean;
  rows: Record<string, any>[];
  count?: number;
  error?: string;
}

async function search(settings: BoardSettings, iql: string, from: number): Promise<SearchResult> {
  const res = await send(
    SEARCH_URL,
    'POST',
    JSON.stringify({
      iql,
      size: PAGE_SIZE,
      from,
      extend: {},
      fields: ITEM_FIELDS,
      refererInfo: { workspaceKey: settings.workspaceKey },
    }),
  );
  if (!res.ok || res.json == null) return { ok: false, rows: [], error: res.error ?? `HTTP ${res.status}` };
  const body = res.json as { code?: number; message?: string; payload?: { count?: number; items?: Record<string, any>[] } };
  if (typeof body.code === 'number' && body.code !== 0) {
    return { ok: false, rows: [], error: body.message ?? `接口返回 code ${body.code}` };
  }
  return { ok: true, rows: body.payload?.items ?? [], count: body.payload?.count };
}

export interface ItemsResult {
  source: 'page' | 'proxy' | 'none';
  items: AitopItem[];
  error?: string;
}

export async function fetchItemsViaPage(settings: BoardSettings, blocks: AitopBlock[]): Promise<ItemsResult> {
  const byId = new Map<string, AitopItem>();
  let firstError = '';

  for (const block of blocks) {
    let from = 0;
    let total = Number.POSITIVE_INFINITY;
    while (from < total && from < MAX_PAGES * PAGE_SIZE) {
      const res = await search(settings, block.iql, from);
      if (!res.ok) {
        if (!firstError) firstError = `${block.label}：${res.error}`;
        break;
      }
      for (const row of res.rows) {
        const item = normalizeItem(row, block.role);
        if (!item.objectId) continue;
        const prev = byId.get(item.objectId);
        byId.set(item.objectId, prev ? { ...item, role: 'both' } : item);
      }
      total = res.count ?? res.rows.length;
      if (res.rows.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
  }

  if (byId.size === 0) return { source: 'none', items: [], error: firstError || '接口未返回事项' };
  return { source: 'page', items: [...byId.values()] };
}

export async function fetchItemsViaProxy(): Promise<ItemsResult> {
  try {
    const res = await fetch(`${PROXY_BASE}/api/board`);
    if (!res.ok) return { source: 'none', items: [], error: `代理 HTTP ${res.status}` };
    const json = (await res.json()) as { items?: AitopItem[] };
    return { source: 'proxy', items: json.items ?? [] };
  } catch (err) {
    return { source: 'none', items: [], error: err instanceof Error ? err.message : String(err) };
  }
}

/** 工时登记明细：逐事项取，接口本身不限流，控制并发即可 */
export async function fetchManHours(
  objectIds: string[],
): Promise<{ ok: boolean; manHours: Record<string, AitopManHour[]> }> {
  const queue = [...new Set(objectIds.filter(Boolean))];
  const manHours: Record<string, AitopManHour[]> = {};
  let ok = true;

  const worker = async () => {
    while (queue.length) {
      const objectId = queue.shift()!;
      const res = await send(manHoursUrl(objectId), 'GET');
      if (!res.ok) {
        ok = false;
        continue;
      }
      const records = (res.json as { records?: unknown[] })?.records ?? [];
      manHours[objectId] = records
        .map((r): AitopManHour | null => {
          if (!r || typeof r !== 'object') return null;
          const rec = r as { workDate?: unknown; hours?: unknown };
          if (typeof rec.workDate !== 'string') return null;
          return { workDate: rec.workDate.slice(0, 10), hours: Number(rec.hours) || 0 };
        })
        .filter((r): r is AitopManHour => r !== null);
    }
  };

  await Promise.all(Array.from({ length: HOURS_CONCURRENCY }, worker));
  return { ok, manHours };
}

/** 核心路径：登录态直连；取不到再退到本地 Node 代理（仅在它被单独启动时） */
export async function fetchItems(): Promise<ItemsResult> {
  const settings = await loadSettings();
  const viaPage = await fetchItemsViaPage(settings, buildBlocks(settings));
  if (viaPage.items.length > 0) return viaPage;
  const viaProxy = await fetchItemsViaProxy();
  if (viaProxy.items.length > 0) return viaProxy;
  return { source: 'none', items: [], error: viaPage.error ?? viaProxy.error };
}

/** 看板快照：弹窗和全屏页共用，新鲜期内直接用，不再重新抓一遍 */
export interface BoardCache {
  at: number;
  source: ItemsResult['source'];
  items: AitopItem[];
}

/** 快照超过 12 小时或跨天时在顶栏温和提示“快照较旧”，但不擅自打断用户自动重抓 */
export const CACHE_TTL_MS = 12 * 60 * 60 * 1000;

const LOCAL_CACHE_KEY = 'aitop_board_cache_sync_v1';

/** 同步读取本地快照，确保打开弹窗/全屏页 0ms 首帧即有数据，不闪空 */
export function loadCacheSync(): BoardCache | null {
  try {
    const raw = localStorage.getItem(LOCAL_CACHE_KEY);
    if (!raw) return null;
    const cache = JSON.parse(raw) as BoardCache;
    if (!cache || !Array.isArray(cache.items) || typeof cache.at !== 'number') return null;
    return cache;
  } catch {
    return null;
  }
}

export async function loadCache(): Promise<BoardCache | null> {
  const local = loadCacheSync();
  try {
    const raw = await browser.storage.local.get(CACHE_KEY);
    const ext = raw[CACHE_KEY] as BoardCache | undefined;
    const validExt = ext && Array.isArray(ext.items) && typeof ext.at === 'number' ? ext : null;
    if (validExt && (!local || validExt.at >= local.at)) return validExt;
  } catch {
    /* 退回 localStorage 快照 */
  }
  return local;
}

/** 转为纯 JSON 再写库，彻底规避 Vue 3 Reactive Proxy 在 browser.storage.local 中的 DataCloneError */
export async function saveCache(cache: BoardCache): Promise<void> {
  const plain: BoardCache = JSON.parse(JSON.stringify(cache));
  try {
    localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(plain));
  } catch {
    /* localStorage 空间满时忽略，仍写 browser.storage.local */
  }
  try {
    await browser.storage.local.set({ [CACHE_KEY]: plain });
  } catch {
    /* 避免写缓存失败中断主流程 */
  }
}

export interface SaveManHoursInput {
  objectId: string;
  itemTypeId: string;
  workDate: string;
  /** null 表示清掉这一天的记录 */
  hours: number | null;
}

/** 登记工时：接口本身不校验日期与权限，规则由 writable.ts 在调用前拦 */
export async function saveManHours(input: SaveManHoursInput): Promise<{ ok: boolean; error?: string }> {
  const settings = await loadSettings();
  const normalizedHours =
    input.hours === null ? null : Math.round(input.hours * 10) / 10;
  const res = await send(
    MAN_HOURS_RECORD_URL,
    'PUT',
    JSON.stringify({
      itemId: input.objectId,
      itemTypeId: input.itemTypeId,
      workDate: input.workDate,
      hours: normalizedHours,
      workspaceKey: settings.workspaceKey,
    }),
  );
  if (!res.ok) {
    const body = res.json as { error?: string; message?: string } | undefined;
    return { ok: false, error: body?.error ?? body?.message ?? res.error ?? `HTTP ${res.status}` };
  }
  return { ok: true };
}

const errorOf = (res: FetchResult): string => {
  const body = res.json as { error?: string; message?: string } | undefined;
  return body?.error ?? body?.message ?? res.error ?? `HTTP ${res.status}`;
};

/** 事项所属工作流：nodes 是状态，transitions 是允许的流转 */
export async function fetchItemWorkflow(
  objectId: string,
): Promise<{ ok: boolean; workflow?: AitopWorkflow; error?: string }> {
  const res = await send(itemWorkflowUrl(objectId), 'GET');
  if (!res.ok || !res.json || typeof res.json !== 'object') return { ok: false, error: errorOf(res) };
  const workflow = res.json as AitopWorkflow;
  if (!workflow.objectId || !Array.isArray(workflow.transitions)) {
    return { ok: false, error: '工作流结构不对（登录态可能已过期）' };
  }
  return { ok: true, workflow };
}

export interface TransitionCheckInput {
  itemId: string;
  workflowId: string;
  transitionId: string;
}

/** 平台批量校验这些流转现在能不能点：返回 `{ itemId$workflowId$transitionId: { result, message } }` */
export async function checkTransitions(
  list: TransitionCheckInput[],
): Promise<{ ok: boolean; results?: Record<string, { result?: boolean; message?: string }>; error?: string }> {
  if (!list.length) return { ok: true, results: {} };
  const res = await send(CHECK_TRANSITION_URL, 'POST', JSON.stringify({ itemWorkflowTransitionList: list }));
  if (!res.ok || !res.json || typeof res.json !== 'object') return { ok: false, error: errorOf(res) };
  return { ok: true, results: res.json as Record<string, { result?: boolean; message?: string }> };
}

export interface RunTransitionInput {
  itemId: string;
  workflowId: string;
  /** 当前状态 objectId */
  currentState: string;
  /** 流转名，例如「进入处理」 */
  transition: string;
}

/** 执行状态流转：与 AITOP 页面同一个 Parse 云函数，成功后返回事项的新状态 */
export async function runItemTransition(
  input: RunTransitionInput,
): Promise<{ ok: boolean; status?: { objectId?: string; name?: string; type?: string }; error?: string }> {
  const res = await send(TRANSITION_FN_URL, 'POST', JSON.stringify(input));
  if (!res.ok) return { ok: false, error: errorOf(res) };
  const result = (res.json as { result?: { status?: { objectId?: string; name?: string; type?: string } } } | undefined)
    ?.result;
  return { ok: true, status: result?.status };
}

export interface UpdateItemFieldsInput {
  objectId: string;
  /** schema key → 值，日期字段是毫秒时间戳，下拉枚举是字符串数组 */
  values: Record<string, number | string | string[]>;
}

/** 部分更新事项业务字段：与 AITOP 页面保存同一条 PUT，body 含 parseContext（来自 application-148-2051 实抓） */
export async function updateItemFields(input: UpdateItemFieldsInput): Promise<{ ok: boolean; error?: string }> {
  const res = await send(
    itemUrl(input.objectId),
    'PUT',
    JSON.stringify({
      parseContext: { skipValidateOptionsFields: ['Affiliated_project'] },
      values: { __screen_type: 'view', ...input.values },
    }),
  );
  if (!res.ok) return { ok: false, error: errorOf(res) };
  const body = res.json as { code?: number; error?: string; message?: string } | undefined;
  if (typeof body?.code === 'number' && body.code !== 0) {
    return { ok: false, error: body.error ?? body.message ?? `接口返回 code ${body.code}` };
  }
  return { ok: true };
}

/** 读回事项的某个业务字段：网关对不存在的路由会回 200 + HTML，写完必须回读确认真的落库 */
export async function fetchItemValue(
  objectId: string,
  key: string,
): Promise<{ ok: boolean; value?: unknown; error?: string }> {
  const res = await send(itemDetailUrl(objectId), 'GET');
  if (!res.ok || !res.json || typeof res.json !== 'object') return { ok: false, error: errorOf(res) };
  const body = res.json as { item?: { values?: Record<string, unknown> } };
  return { ok: true, value: body.item?.values?.[key] };
}

export interface AitopAttachment {
  uid: string;
  name: string;
  url: string;
  ext: string;
  isImage: boolean;
}

export interface AitopItemDetail {
  descriptionHtml: string;
  attachments: AitopAttachment[];
  createdBy?: string;
  assignee?: string;
  taskType?: string;
  owner?: string;
  sprint?: string;
  version?: string;
  fixVersion?: string;
  environment?: string;
  testPhase?: string;
  belongSystem?: string;
  defectSource?: string;
  discoveryMode?: string;
  probability?: string;
  tags?: string[];
  solution?: string;
  reopenNumber?: number;
  verifier?: string;
  repairUser?: string;
}

export interface AitopComment {
  objectId: string;
  author: string;
  createdAt: string;
  contentHtml: string;
}

function normalizeUrl(raw: string): string {
  const s = raw.trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith('/')) return `https://aitop.anta.com${s}`;
  return s;
}

function firstStr(val: unknown): string | undefined {
  if (typeof val === 'string' && val.trim()) return val.trim();
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    const obj = val as { label?: string; nickname?: string; username?: string; name?: string };
    return obj.nickname || obj.label || obj.name || obj.username;
  }
  if (Array.isArray(val) && val.length) {
    const first = val[0];
    if (typeof first === 'string' && first.trim()) return first.trim();
    if (first && typeof first === 'object') {
      const obj = first as { label?: string; nickname?: string; username?: string; name?: string };
      return obj.label || obj.nickname || obj.name || obj.username;
    }
  }
  return undefined;
}

function strList(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .map((v) => {
      if (typeof v === 'string') return v.trim();
      if (v && typeof v === 'object') {
        const obj = v as { label?: string; name?: string; value?: string };
        return (obj.label || obj.name || obj.value || '').trim();
      }
      return '';
    })
    .filter(Boolean);
}

const IMAGE_EXT_RE = /^(png|jpe?g|gif|webp|bmp|svg|avif)$/i;

function extractAttachments(values: Record<string, unknown>): AitopAttachment[] {
  const seen = new Set<string>();
  const out: AitopAttachment[] = [];
  const candidateKeys = ['Upload_attachment', 'Annex', 'attachment', 'attachments', 'files'];

  const pushEntry = (entry: unknown, idx: number) => {
    if (!entry || typeof entry !== 'object') return;
    const obj = entry as {
      uid?: string;
      url?: string;
      href?: string;
      name?: string;
      linkProps?: { download?: string };
    };
    const rawUrl = obj.url || obj.href || '';
    const url = normalizeUrl(rawUrl);
    if (!url || seen.has(url)) return;
    seen.add(url);
    const name = (obj.name || obj.linkProps?.download || url.split('/').pop() || `附件-${idx + 1}`).trim();
    const extMatch = name.match(/\.([a-zA-Z0-9]{1,8})$/) ?? url.match(/\.([a-zA-Z0-9]{1,8})(?:\?|$)/);
    const ext = extMatch?.[1]?.toLowerCase() ?? '';
    out.push({
      uid: String(obj.uid || `${idx}-${url}`),
      name,
      url,
      ext,
      isImage: IMAGE_EXT_RE.test(ext),
    });
  };

  for (const key of candidateKeys) {
    const arr = values[key];
    if (Array.isArray(arr)) {
      arr.forEach((item, idx) => pushEntry(item, idx));
    }
  }
  return out;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function slateToHtml(nodes: unknown): string {
  if (!Array.isArray(nodes)) return '';
  return nodes
    .map((n) => {
      if (!n || typeof n !== 'object') return '';
      const obj = n as { type?: string; text?: string; url?: string; src?: string; children?: unknown[] };
      if (obj.type === 'img' || obj.type === 'image') {
        const imgUrl = normalizeUrl(String(obj.url || obj.src || ''));
        return imgUrl ? `<p><img src="${escapeHtml(imgUrl)}" alt="描述图片" /></p>` : '';
      }
      if (typeof obj.text === 'string') return escapeHtml(obj.text);
      if (Array.isArray(obj.children)) {
        const inner = slateToHtml(obj.children);
        if (!inner) return '';
        if (obj.type === 'p') return `<p>${inner}</p>`;
        if (obj.type === 'li' || obj.type === 'lic') return `<p>• ${inner}</p>`;
        return inner;
      }
      return '';
    })
    .filter(Boolean)
    .join('');
}

function slateToText(nodes: unknown): string {
  if (!Array.isArray(nodes)) return '';
  return nodes
    .map((n) => {
      if (!n || typeof n !== 'object') return '';
      const obj = n as { text?: string; children?: unknown[] };
      if (typeof obj.text === 'string') return obj.text;
      if (Array.isArray(obj.children)) return slateToText(obj.children);
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

/** 拉取事项完整详情（富文本描述 + 附件 + 环境/系统/测试阶段/解决方案/人员等扩展字段） */
export async function fetchItemDetail(
  objectId: string,
): Promise<{ ok: boolean; detail?: AitopItemDetail; error?: string }> {
  const res = await send(itemDetailUrl(objectId), 'GET');
  if (!res.ok || !res.json || typeof res.json !== 'object') return { ok: false, error: errorOf(res) };
  const body = res.json as { item?: { createdBy?: unknown; values?: Record<string, any> } };
  const values = body.item?.values;
  if (!values) return { ok: false, error: '未取到事项详情字段' };

  const htmlMap = (values.__editor__html ?? {}) as Record<string, unknown>;
  const rawHtml =
    (typeof htmlMap.Defect_description === 'string' && htmlMap.Defect_description) ||
    (typeof htmlMap.Task_description === 'string' && htmlMap.Task_description) ||
    (typeof htmlMap.Transaction_description === 'string' && htmlMap.Transaction_description) ||
    (typeof htmlMap.desc === 'string' && htmlMap.desc) ||
    (typeof htmlMap.description === 'string' && htmlMap.description) ||
    '';

  const extractRichHtml = (v: unknown): string => {
    if (typeof v === 'string' && v.trim()) {
      return `<p>${escapeHtml(v.trim()).replace(/\n/g, '<br/>')}</p>`;
    }
    if (Array.isArray(v)) return slateToHtml(v).trim();
    return '';
  };

  const descriptionHtml =
    rawHtml ||
    extractRichHtml(values.Defect_description) ||
    extractRichHtml(values.Task_description) ||
    extractRichHtml(values.Transaction_description) ||
    extractRichHtml(values.desc) ||
    extractRichHtml(values.description) ||
    '';

  const attachments = extractAttachments(values);
  const tags = strList(values.Tag);

  return {
    ok: true,
    detail: {
      descriptionHtml,
      attachments,
      createdBy: firstStr(body.item?.createdBy),
      assignee: firstStr(values.assignee),
      taskType: firstStr(values.Task_type) || firstStr(values.Transaction_type),
      owner: firstStr(values.Head_of_development) || firstStr(values.headOfAffairs) || firstStr(values.assignee),
      sprint: firstStr(values.sprint),
      version: firstStr(values.CustomVersion) || firstStr(values.version),
      fixVersion: firstStr(values.xiufubanben),
      environment: firstStr(values.environment),
      testPhase: firstStr(values.Test_phase),
      belongSystem: firstStr(values.belongSystem),
      defectSource: firstStr(values.Defect_source),
      discoveryMode: firstStr(values.Discovery_mode),
      probability: firstStr(values.Probability_of_occurrence),
      tags: tags.length ? tags : undefined,
      solution: firstStr(values.solution),
      reopenNumber: typeof values.ReopenNumber === 'number' ? values.ReopenNumber : undefined,
      verifier: firstStr(values.verifierUser),
      repairUser: firstStr(values.repairUser),
    },
  };
}

/** 拉取事项评论列表 */
export async function fetchItemComments(
  objectId: string,
): Promise<{ ok: boolean; comments: AitopComment[]; error?: string }> {
  const res = await send(itemCommentsUrl(objectId), 'GET');
  if (!res.ok || !res.json) return { ok: false, comments: [], error: errorOf(res) };
  const rawList = Array.isArray(res.json)
    ? res.json
    : Array.isArray((res.json as { results?: unknown[] }).results)
      ? (res.json as { results: unknown[] }).results
      : [];

  const comments: AitopComment[] = rawList
    .filter((c): c is Record<string, any> => !!c && typeof c === 'object')
    .map((c, idx) => {
      const user = c.createdBy as { nickname?: string; username?: string; label?: string } | undefined;
      const content =
        typeof c.content === 'string'
          ? c.content
          : Array.isArray(c.content)
            ? `<p>${slateToText(c.content).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br/>')}</p>`
            : '';
      return {
        objectId: String(c.objectId ?? idx),
        author: user?.nickname || user?.label || user?.username || '未知用户',
        createdAt: typeof c.createdAt === 'string' ? c.createdAt : '',
        contentHtml: content,
      };
    });

  return { ok: true, comments };
}
