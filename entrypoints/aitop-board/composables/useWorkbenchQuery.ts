import { computed, reactive, watch } from 'vue';
import type { AitopItem } from '@/types/aitop';
import { isDefect, itemAgeDays } from '@/services/aitop/plan';
import { remainingHours } from '@/services/aitop/goal';
import { roundHours, sumManHours } from '@/services/aitop/hours';
import type { BoardEntry } from './useBoardPlan';

export type WorkbenchPreset =
  | 'today'
  | 'backlog'
  | 'all'
  | 'blocked'
  | 'ready-close'
  | 'bumped'
  | 'snoozed';

export type WorkbenchLayout = 'split' | 'table';
export type WorkbenchSort = 'smart' | 'rem_asc' | 'rem_desc' | 'age_desc';
export type WorkbenchGroupBy = 'auto' | 'status' | 'version' | 'kind' | 'none';

export interface WorkbenchFacets {
  kinds: ('defect' | 'task')[];
  statuses: string[];
  versions: string[];
  severities: string[];
  onlyBlocked: boolean;
  onlyReadyToClose: boolean;
}

export interface WorkbenchQueryState {
  preset: WorkbenchPreset;
  layout: WorkbenchLayout;
  text: string;
  facets: WorkbenchFacets;
  sort: WorkbenchSort;
  groupBy: WorkbenchGroupBy;
}

export interface SavedViewDef {
  id: WorkbenchPreset;
  label: string;
  shortLabel: string;
  icon: string;
  description: string;
  warn?: boolean;
}

export const SAVED_VIEWS: readonly SavedViewDef[] = [
  { id: 'today', label: '当日执行', shortLabel: '当日', icon: 'i-lucide-play', description: '当前选中日期的已排期事项' },
  { id: 'backlog', label: '待排期', shortLabel: '待排期', icon: 'i-lucide-inbox', description: '未排期、后续排期或已抢占的在办事项' },
  { id: 'all', label: '全部在办', shortLabel: '全部', icon: 'i-lucide-layers', description: '当日与待排期的全部在办事项' },
  { id: 'blocked', label: '待流转', shortLabel: '待流转', icon: 'i-lucide-git-branch', description: '当前状态暂不可登记工时，需先流转状态', warn: true },
  { id: 'ready-close', label: '待关闭', shortLabel: '待关闭', icon: 'i-lucide-check-circle-2', description: '已登记工时，可核查并流转关闭' },
  { id: 'bumped', label: '已抢占', shortLabel: '已抢占', icon: 'i-lucide-arrow-up-down', description: '因插单暂缓、待重新排期的事项', warn: true },
  { id: 'snoozed', label: '已挂起', shortLabel: '已挂起', icon: 'i-lucide-moon-star', description: '暂缓处理、移出活跃列表的事项' },
];

export interface ParsedSearchQuery {
  freeTerms: string[];
  kinds: ('defect' | 'task')[];
  statuses: string[];
  versions: string[];
  severities: string[];
  onlyBlocked: boolean;
  onlyReadyToClose: boolean;
}

const LAYOUT_STORAGE_KEY = 'aitop-board:workbench-layout';

function loadSavedLayout(): WorkbenchLayout {
  try {
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (raw === 'split' || raw === 'table') return raw;
  } catch {}
  return 'split';
}

function saveLayout(layout: WorkbenchLayout) {
  try {
    localStorage.setItem(LAYOUT_STORAGE_KEY, layout);
  } catch {}
}

/**
 * 解析轻量前缀查询语法：
 * - `is:defect` / `is:bug` / `k:bug` / `is:task`
 * - `s:处理中` / `status:待处理`
 * - `v:1.2` / `version:1.2`
 * - `sev:严重` / `severity:致命`
 * - `is:blocked` / `is:ready`
 */
export function parseSearchQuery(raw: string): ParsedSearchQuery {
  const result: ParsedSearchQuery = {
    freeTerms: [],
    kinds: [],
    statuses: [],
    versions: [],
    severities: [],
    onlyBlocked: false,
    onlyReadyToClose: false,
  };

  const trimmed = raw.trim();
  if (!trimmed) return result;

  const tokens = trimmed.split(/\s+/);
  for (const token of tokens) {
    const idx = token.indexOf(':');
    if (idx > 0 && idx < token.length - 1) {
      const prefix = token.slice(0, idx).toLowerCase();
      const val = token.slice(idx + 1).trim();
      const lowerVal = val.toLowerCase();

      if (prefix === 'is' || prefix === 'k' || prefix === 'kind' || prefix === 'type') {
        if (lowerVal === 'bug' || lowerVal === 'defect' || val === '缺陷') {
          if (!result.kinds.includes('defect')) result.kinds.push('defect');
          continue;
        }
        if (lowerVal === 'task' || val === '任务') {
          if (!result.kinds.includes('task')) result.kinds.push('task');
          continue;
        }
        if (lowerVal === 'blocked' || val === '待流转' || val === '待扭转') {
          result.onlyBlocked = true;
          continue;
        }
        if (lowerVal === 'ready' || lowerVal === 'logged' || val === '待关闭' || val === '待收尾') {
          result.onlyReadyToClose = true;
          continue;
        }
      }

      if (prefix === 's' || prefix === 'status' || prefix === '状态') {
        if (val) result.statuses.push(lowerVal);
        continue;
      }

      if (prefix === 'v' || prefix === 'ver' || prefix === 'version' || prefix === '版本') {
        if (val) result.versions.push(lowerVal);
        continue;
      }

      if (prefix === 'sev' || prefix === 'severity' || prefix === '严重度') {
        if (val) result.severities.push(lowerVal);
        continue;
      }
    }

    result.freeTerms.push(token.toLowerCase());
  }

  return result;
}

export interface FacetOption {
  value: string;
  label: string;
  count: number;
}

export interface UnifiedGroup {
  key: string;
  label: string;
  tone: 'amber' | 'rose' | 'indigo' | 'slate' | 'emerald';
  isTodayGroup: boolean;
  items: BoardEntry[];
  hours: number;
}

export interface UseWorkbenchQueryDeps {
  selectedDefects: () => BoardEntry[];
  selectedTasks: () => BoardEntry[];
  backlogAllEntries: () => BoardEntry[];
  snoozedEntries: () => BoardEntry[];
  needsTransition: (item: AitopItem) => boolean;
  localHours: (objectId: string) => number;
  targetDateLabel: () => string;
  backlogNote?: (e: BoardEntry) => { text: string; warn?: boolean } | undefined;
}

function totalLoggedOf(item: AitopItem, localHours: number): number {
  return roundHours(Math.max(sumManHours(item.manHours), item.doneHours ?? 0, localHours));
}

function dedupeEntries(entries: BoardEntry[]): BoardEntry[] {
  const seen = new Set<string>();
  const out: BoardEntry[] = [];
  for (const e of entries) {
    if (seen.has(e.item.objectId)) continue;
    seen.add(e.item.objectId);
    out.push(e);
  }
  return out;
}

/** 加权文本匹配分数，越高越靠前，-1 表示不匹配 */
export function scoreEntryByTerms(item: AitopItem, terms: string[]): number {
  if (!terms.length) return 0;
  const key = (item.key || '').toLowerCase();
  const name = (item.name || '').toLowerCase();
  const status = (item.status || '').toLowerCase();
  const version = (item.version || '').toLowerCase();
  const defectType = (item.defectType || '').toLowerCase();
  const severity = (item.severity || '').toLowerCase();

  let score = 0;
  for (const term of terms) {
    let hit = 0;
    if (key === term) hit = 100;
    else if (key.includes(term)) hit = 50;
    else if (name.includes(term)) hit = 30;
    else if (version.includes(term)) hit = 18;
    else if (status.includes(term)) hit = 14;
    else if (defectType.includes(term)) hit = 12;
    else if (severity.includes(term)) hit = 10;

    if (hit === 0) return -1;
    score += hit;
  }
  return score;
}

export function useWorkbenchQuery(deps: UseWorkbenchQueryDeps) {
  const state = reactive<WorkbenchQueryState>({
    preset: 'today',
    layout: loadSavedLayout(),
    text: '',
    facets: {
      kinds: [],
      statuses: [],
      versions: [],
      severities: [],
      onlyBlocked: false,
      onlyReadyToClose: false,
    },
    sort: 'smart',
    groupBy: 'auto',
  });

  watch(
    () => state.layout,
    (val) => saveLayout(val),
  );

  const todayAllEntries = computed<BoardEntry[]>(() =>
    dedupeEntries([...deps.selectedDefects(), ...deps.selectedTasks()]),
  );

  const allOpenEntries = computed<BoardEntry[]>(() =>
    dedupeEntries([...todayAllEntries.value, ...deps.backlogAllEntries()]),
  );

  const presetPools = computed<Record<WorkbenchPreset, BoardEntry[]>>(() => {
    const today = todayAllEntries.value;
    const backlog = deps.backlogAllEntries();
    const all = allOpenEntries.value;
    const snoozed = deps.snoozedEntries();

    return {
      today,
      backlog,
      all,
      blocked: all.filter((e) => deps.needsTransition(e.item)),
      'ready-close': all.filter((e) => totalLoggedOf(e.item, deps.localHours(e.item.objectId)) > 0),
      bumped: backlog.filter((e) => e.entry?.lane === 'resume'),
      snoozed,
    };
  });

  const presetCounts = computed<Record<WorkbenchPreset, number>>(() => ({
    today: presetPools.value.today.length,
    backlog: presetPools.value.backlog.length,
    all: presetPools.value.all.length,
    blocked: presetPools.value.blocked.length,
    'ready-close': presetPools.value['ready-close'].length,
    bumped: presetPools.value.bumped.length,
    snoozed: presetPools.value.snoozed.length,
  }));

  const currentPool = computed<BoardEntry[]>(() => presetPools.value[state.preset]);

  const parsedText = computed(() => parseSearchQuery(state.text));

  /** 基于当前 preset pool 动态计算分面数量 */
  const facetOptions = computed(() => {
    const pool = currentPool.value;
    const statusMap = new Map<string, number>();
    const versionMap = new Map<string, number>();
    const sevMap = new Map<string, number>();
    let defectCount = 0;
    let taskCount = 0;
    let blockedCount = 0;
    let readyCount = 0;

    for (const e of pool) {
      const item = e.item;
      if (isDefect(item)) defectCount++;
      else taskCount++;
      if (deps.needsTransition(item)) blockedCount++;
      if (totalLoggedOf(item, deps.localHours(item.objectId)) > 0) readyCount++;
      if (item.status) statusMap.set(item.status, (statusMap.get(item.status) ?? 0) + 1);
      if (item.version) versionMap.set(item.version, (versionMap.get(item.version) ?? 0) + 1);
      if (item.severity) sevMap.set(item.severity, (sevMap.get(item.severity) ?? 0) + 1);
    }

    const toSorted = (map: Map<string, number>): FacetOption[] =>
      [...map.entries()]
        .map(([value, count]) => ({ value, label: value, count }))
        .sort((a, b) => b.count - a.count);

    return {
      defectCount,
      taskCount,
      blockedCount,
      readyCount,
      statuses: toSorted(statusMap),
      versions: toSorted(versionMap),
      severities: toSorted(sevMap),
    };
  });

  const filteredEntries = computed<BoardEntry[]>(() => {
    const pool = currentPool.value;
    const parsed = parsedText.value;
    const f = state.facets;

    const kinds = f.kinds.length || parsed.kinds.length
      ? new Set([...f.kinds, ...parsed.kinds])
      : null;
    const statuses = f.statuses.length ? new Set(f.statuses) : null;
    const versions = f.versions.length ? new Set(f.versions) : null;
    const severities = f.severities.length ? new Set(f.severities) : null;
    const onlyBlocked = f.onlyBlocked || parsed.onlyBlocked;
    const onlyReady = f.onlyReadyToClose || parsed.onlyReadyToClose;

    const scored: Array<{ entry: BoardEntry; score: number }> = [];
    for (const e of pool) {
      const item = e.item;
      if (kinds) {
        const k = isDefect(item) ? 'defect' : 'task';
        if (!kinds.has(k)) continue;
      }
      if (statuses && !statuses.has(item.status)) continue;
      if (versions && (!item.version || !versions.has(item.version))) continue;
      if (severities && (!item.severity || !severities.has(item.severity))) continue;
      if (parsed.statuses.length) {
        const st = (item.status || '').toLowerCase();
        if (!parsed.statuses.some((p) => st.includes(p))) continue;
      }
      if (parsed.versions.length) {
        const ver = (item.version || '').toLowerCase();
        if (!parsed.versions.some((p) => ver.includes(p))) continue;
      }
      if (parsed.severities.length) {
        const sev = (item.severity || '').toLowerCase();
        if (!parsed.severities.some((p) => sev.includes(p))) continue;
      }
      if (onlyBlocked && !deps.needsTransition(item)) continue;
      if (onlyReady && totalLoggedOf(item, deps.localHours(item.objectId)) <= 0) continue;

      const score = scoreEntryByTerms(item, parsed.freeTerms);
      if (score < 0) continue;
      scored.push({ entry: e, score });
    }

    const sortMode = state.sort;
    scored.sort((a, b) => {
      if (parsed.freeTerms.length && b.score !== a.score) return b.score - a.score;
      const ia = a.entry.item;
      const ib = b.entry.item;
      if (sortMode === 'rem_asc') {
        const ra = remainingHours(ia) ?? 999;
        const rb = remainingHours(ib) ?? 999;
        return ra - rb;
      }
      if (sortMode === 'rem_desc') {
        const ra = remainingHours(ia) ?? -1;
        const rb = remainingHours(ib) ?? -1;
        return rb - ra;
      }
      if (sortMode === 'age_desc') {
        return (itemAgeDays(ib) ?? -1) - (itemAgeDays(ia) ?? -1);
      }
      return 0;
    });

    return scored.map((x) => x.entry);
  });

  function calcGroupHours(items: BoardEntry[], isToday: boolean): number {
    const sum = items.reduce((s, e) => {
      if (isToday && e.entry) return s + (e.entry.appetite || 0);
      return s + (remainingHours(e.item) ?? 0);
    }, 0);
    return Math.round(sum * 10) / 10;
  }

  const todayIdSet = computed(() => new Set(todayAllEntries.value.map((e) => e.item.objectId)));

  const groupedEntries = computed<UnifiedGroup[]>(() => {
    const list = filteredEntries.value;
    if (!list.length) return [];

    const mode = state.groupBy;
    if (mode === 'none') {
      const allToday = state.preset === 'today';
      return [
        {
          key: 'flat-all',
          label: allToday ? `${deps.targetDateLabel()}执行` : '筛选结果',
          tone: allToday ? 'indigo' : 'slate',
          isTodayGroup: allToday,
          items: list,
          hours: calcGroupHours(list, allToday),
        },
      ];
    }

    if (mode === 'kind') {
      const defects = list.filter((e) => isDefect(e.item));
      const tasks = list.filter((e) => !isDefect(e.item));
      const out: UnifiedGroup[] = [];
      if (defects.length) {
        out.push({
          key: 'kind-defect',
          label: '缺陷修复',
          tone: 'rose',
          isTodayGroup: state.preset === 'today',
          items: defects,
          hours: calcGroupHours(defects, state.preset === 'today'),
        });
      }
      if (tasks.length) {
        out.push({
          key: 'kind-task',
          label: '研发任务',
          tone: 'indigo',
          isTodayGroup: state.preset === 'today',
          items: tasks,
          hours: calcGroupHours(tasks, state.preset === 'today'),
        });
      }
      return out;
    }

    if (mode === 'status') {
      const buckets = new Map<string, BoardEntry[]>();
      for (const e of list) {
        const key = e.item.status || '未知状态';
        const arr = buckets.get(key) ?? [];
        arr.push(e);
        buckets.set(key, arr);
      }
      return [...buckets.entries()].map(([status, items]) => ({
        key: `status-${status}`,
        label: status,
        tone: items.some((i) => deps.needsTransition(i.item)) ? 'amber' : 'indigo',
        isTodayGroup: state.preset === 'today',
        items,
        hours: calcGroupHours(items, state.preset === 'today'),
      }));
    }

    if (mode === 'version') {
      const buckets = new Map<string, BoardEntry[]>();
      for (const e of list) {
        const key = e.item.version || '未分版本';
        const arr = buckets.get(key) ?? [];
        arr.push(e);
        buckets.set(key, arr);
      }
      return [...buckets.entries()].map(([ver, items]) => ({
        key: `version-${ver}`,
        label: ver,
        tone: ver === '未分版本' ? 'slate' : 'indigo',
        isTodayGroup: state.preset === 'today',
        items,
        hours: calcGroupHours(items, state.preset === 'today'),
      }));
    }

    // auto: 按 preset 语义智能分组
    const out: UnifiedGroup[] = [];
    if (state.preset === 'today' || state.preset === 'all') {
      const todayDefects = list.filter((e) => todayIdSet.value.has(e.item.objectId) && isDefect(e.item));
      const todayTasks = list.filter((e) => todayIdSet.value.has(e.item.objectId) && !isDefect(e.item));
      if (todayDefects.length) {
        out.push({
          key: 'today-defects',
          label: `${deps.targetDateLabel()}缺陷修复`,
          tone: 'rose',
          isTodayGroup: true,
          items: todayDefects,
          hours: calcGroupHours(todayDefects, true),
        });
      }
      if (todayTasks.length) {
        out.push({
          key: 'today-tasks',
          label: `${deps.targetDateLabel()}研发任务`,
          tone: 'indigo',
          isTodayGroup: true,
          items: todayTasks,
          hours: calcGroupHours(todayTasks, true),
        });
      }
      if (state.preset === 'today') return out;
    }

    const nonToday = state.preset === 'all'
      ? list.filter((e) => !todayIdSet.value.has(e.item.objectId))
      : list;

    if (!nonToday.length) return out;

    const bumped = nonToday.filter((e) => e.entry?.lane === 'resume');
    const blocked = nonToday.filter((e) => e.entry?.lane !== 'resume' && deps.needsTransition(e.item));
    const defects = nonToday.filter((e) => e.entry?.lane !== 'resume' && !deps.needsTransition(e.item) && isDefect(e.item));
    const tasks = nonToday.filter((e) => e.entry?.lane !== 'resume' && !deps.needsTransition(e.item) && !isDefect(e.item));

    if (bumped.length) {
      out.push({
        key: 'auto-bumped',
        label: '已抢占 · 待回排',
        tone: 'amber',
        isTodayGroup: false,
        items: bumped,
        hours: calcGroupHours(bumped, false),
      });
    }
    if (blocked.length && state.preset !== 'blocked') {
      out.push({
        key: 'auto-blocked',
        label: '待流转状态',
        tone: 'amber',
        isTodayGroup: false,
        items: blocked,
        hours: calcGroupHours(blocked, false),
      });
    }
    if (state.preset === 'blocked') {
      out.push({
        key: 'auto-all-blocked',
        label: '待流转事项',
        tone: 'amber',
        isTodayGroup: false,
        items: nonToday,
        hours: calcGroupHours(nonToday, false),
      });
      return out;
    }
    if (defects.length) {
      out.push({
        key: 'auto-defects',
        label: state.preset === 'snoozed' ? '已挂起 · 缺陷' : '待排缺陷',
        tone: 'rose',
        isTodayGroup: false,
        items: defects,
        hours: calcGroupHours(defects, false),
      });
    }
    if (tasks.length) {
      out.push({
        key: 'auto-tasks',
        label: state.preset === 'snoozed' ? '已挂起 · 任务' : '待排任务',
        tone: state.preset === 'ready-close' ? 'emerald' : 'slate',
        isTodayGroup: false,
        items: tasks,
        hours: calcGroupHours(tasks, false),
      });
    }
    return out;
  });

  const activeFilterCount = computed(() => {
    const f = state.facets;
    return (
      f.kinds.length +
      f.statuses.length +
      f.versions.length +
      f.severities.length +
      (f.onlyBlocked ? 1 : 0) +
      (f.onlyReadyToClose ? 1 : 0)
    );
  });

  const hasActiveFilters = computed(() => activeFilterCount.value > 0 || state.text.trim().length > 0);

  const visibleOrderedIds = computed(() =>
    groupedEntries.value.flatMap((g) => g.items.slice(0, 100).map((e) => e.item.objectId)),
  );

  function applyPreset(preset: WorkbenchPreset) {
    state.preset = preset;
  }

  function setLayout(layout: WorkbenchLayout) {
    state.layout = layout;
  }

  function toggleArrayFacet<K extends 'kinds' | 'statuses' | 'versions' | 'severities'>(
    key: K,
    value: WorkbenchFacets[K][number],
  ) {
    const arr = state.facets[key] as string[];
    const idx = arr.indexOf(value as string);
    if (idx === -1) arr.push(value as string);
    else arr.splice(idx, 1);
  }

  function resetFilters() {
    state.text = '';
    state.facets.kinds = [];
    state.facets.statuses = [];
    state.facets.versions = [];
    state.facets.severities = [];
    state.facets.onlyBlocked = false;
    state.facets.onlyReadyToClose = false;
  }

  return {
    state,
    presetCounts,
    facetOptions,
    filteredEntries,
    groupedEntries,
    visibleOrderedIds,
    activeFilterCount,
    hasActiveFilters,
    applyPreset,
    setLayout,
    toggleArrayFacet,
    resetFilters,
  };
}
