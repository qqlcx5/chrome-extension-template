import { computed, getCurrentScope, onScopeDispose, ref, type Ref } from 'vue';
import dayjs from 'dayjs';
import type { ToastOptions, ToastType } from './useToast';
import type { AitopItem, BoardState, DayItem, Handoff, PlanEntry, Priority, TriageAnswers } from '@/types/aitop';
import {
  baselineWeeklyHours,
  bumpedAlerts,
  dayLoad,
  entryActiveDays,
  entryCoversDate,
  entryDailyHours,
  entryEndDate,
  entrySpanCount,
  estimateCoverage,
  fillRate,
  hoursHeatmap,
  interrupt,
  isClosed,
  isDefect,
  isRestDay,
  isSnoozed,
  itemAgeDays,
  itemLoggedOn,
  monthGrid,
  reconciliation,
  reviewStats,
  setLocalLog,
  setPlan,
  today,
  toggleRestDay,
  toggleSnooze,
  typeDistribution,
  unloggedEntries,
  weekDays,
  weekSeries,
  wipStatus,
  type DayLoad,
} from '@/services/aitop/plan';
import {
  GOAL,
  PINS_STORAGE_KEY,
  PRESET_STORAGE_KEY,
  clearanceForecast,
  compareByDecisionSpine,
  isOpen,
  loadPinnedIds,
  loadPriorityPreset,
  remainingHours,
  savePinnedIds,
  savePriorityPreset,
  subscribePriorityPolicy,
  todayProgress,
  workReasons,
  type PriorityContext,
  type PriorityPresetKey,
} from '@/services/aitop/goal';
import { computeAgingMap } from '@/services/aitop/flowMetrics';
import { isStatusBlocked } from '@/services/aitop/writable';

export interface ScheduleDraftItem {
  objectId: string;
  key: string;
  name: string;
  itemType: string;
  status: string;
  defect: boolean;
  origStart?: string;
  origEnd?: string;
  origHours?: number;
  startDate: string;
  endDate: string;
  hours: number;
  canWriteRemote: boolean;
  reviewState: 'pending' | 'confirmed' | 'writing' | 'written' | 'error';
  errorMsg?: string;
  /** 主题/前缀聚类键（供 UI 与切换税诊断使用） */
  contextKey?: string;
}

export type PlannedBoardEntry = { item: AitopItem; entry: PlanEntry };
export type BoardEntry = { item: AitopItem; entry?: PlanEntry };
export type BacklogFilter = 'all' | 'unplanned' | 'later' | 'bumped' | 'blocked' | 'snoozed';
export type BacklogKind = 'all' | 'defect' | 'task';
export type BacklogSort = 'smart' | 'rem_asc' | 'rem_desc' | 'age_desc';

export interface BacklogGroup {
  key: 'bumped' | 'defect' | 'task' | 'later';
  label: string;
  tone: 'amber' | 'rose' | 'indigo' | 'slate';
  items: BoardEntry[];
  hours: number;
  defaultCollapsed?: boolean;
}

export type RingItem = {
  label: string;
  value: number;
  max: number;
  unit?: string;
  tone: 'ok' | 'warn' | 'bad';
  hint?: string;
};

export interface DayContextSwitchInfo {
  date: string;
  /** 当日去重后的异构上下文（主题/模块前缀）列表 */
  contexts: string[];
  /** 异构上下文数量 */
  contextCount: number;
  /** 上下文切换损耗工时：同日异构上下文 >3 个时计 0.5h，否则 0 */
  taxHours: number;
  /** 是否触发切换税 */
  hasTax: boolean;
}

export type GhostMutation =
  | {
      type: 'upsert';
      objectId: string;
      date: string;
      endDate?: string;
      appetite: number;
      /** 可选：模拟尚未写入 items 的新插单 */
      virtualItem?: Pick<AitopItem, 'objectId' | 'key' | 'name' | 'itemType' | 'version' | 'status'>;
    }
  | { type: 'remove'; objectId: string };

export type GhostLoadLevel = 'ok' | 'buffer' | 'stretch' | 'over' | 'rest';

export interface GhostDayProjection {
  date: string;
  isRest: boolean;
  /** 预演前当日排期工时 */
  beforePlanned: number;
  /** 预演后当日排期工时 */
  afterPlanned: number;
  /** 工时变化量 (after - before) */
  deltaPlanned: number;
  /** 预演后当日上下文切换税（0 或 0.5h） */
  switchTaxHours: number;
  /** 预演后有效负载 = afterPlanned + switchTaxHours */
  effectiveLoad: number;
  /** 水位状态：ok(<=7h) / buffer(7~8h吃缓冲) / stretch(8~10h琥珀) / over(>10h溢出) / rest */
  level: GhostLoadLevel;
  /** 预演后当日异构上下文数量 */
  contextCount: number;
}

export interface GhostProbeResult {
  days: GhostDayProjection[];
  hasOverflow: boolean;
  hasSwitchTax: boolean;
  maxEffectiveLoad: number;
}

export interface HeijunkaScheduleOptions {
  /** 是否包含超过 14 天未动的历史旧计划单 */
  includeStale?: boolean;
  /** 滚动窗口工作日数，默认 10 天 */
  workdays?: number;
  /** 每日可排期容量（默认 7h = 8h 基准 - 1h 插单缓冲槽） */
  dailyPlannableHours?: number;
  /** 缺陷急诊轨每日保底额度（默认 2h） */
  defectTrackHours?: number;
}

const CONTEXT_SWITCH_THRESHOLD = 3;
const CONTEXT_SWITCH_TAX_HOURS = 0.5;

const round1 = (n: number): number => Math.round(n * 10) / 10;
const roundHalf = (n: number): number => Math.round(n * 2) / 2;

/**
 * 提取事项的「主题/前缀」上下文键，用于：
 * 1) Heijunka 同主题聚类（减少同日上下文切换）；
 * 2) 计算单日异构上下文数及切换税（>3 个计 0.5h）。
 */
export function extractItemContext(
  item: Pick<AitopItem, 'name' | 'key' | 'version' | 'itemType'>,
): string {
  const name = (item.name || '').trim();
  const bracketMatch = name.match(/^[【\[]([^】\]]{1,20})[】\]]/);
  if (bracketMatch?.[1]) return bracketMatch[1].trim().toLowerCase();

  if (item.version && item.version.trim()) {
    return `ver:${item.version.trim().toLowerCase()}`;
  }

  const sepMatch = name.match(/^([^\s:：\-/—]{2,16})\s*[:：\-/—]/);
  if (sepMatch?.[1]) return sepMatch[1].trim().toLowerCase();

  const keyPrefix = (item.key || '').split('-')[0]?.trim().toLowerCase();
  if (keyPrefix) return `${keyPrefix}:${item.itemType.includes('缺陷') ? 'defect' : 'task'}`;

  return item.itemType || 'general';
}

/**
 * 纯函数计算单日上下文切换税：同日异构上下文 >3 个时计 0.5h 切换损耗。
 */
export function computeContextSwitchTax(
  items: ReadonlyArray<Pick<AitopItem, 'name' | 'key' | 'version' | 'itemType'>>,
  date: string,
): DayContextSwitchInfo {
  const set = new Set<string>();
  for (const item of items) {
    set.add(extractItemContext(item));
  }
  const contexts = Array.from(set);
  const contextCount = contexts.length;
  const hasTax = contextCount > CONTEXT_SWITCH_THRESHOLD;
  return {
    date,
    contexts,
    contextCount,
    taxHours: hasTax ? CONTEXT_SWITCH_TAX_HOURS : 0,
    hasTax,
  };
}

/**
 * 纯函数计算准确的「在排剩余工时」（蒙特卡洛插单试算基数）：
 * 仅统计仍在办、未关闭、未过期、非被顶（lane !== 'resume'）、非挂起项的未来剩余排期工时。
 */
export function computeActivePlannedHours(
  state: BoardState,
  items: readonly AitopItem[],
  todayStr: string,
): number {
  const byId = new Map(items.map((i) => [i.objectId, i]));
  let total = 0;

  for (const [objectId, entry] of Object.entries(state.plan)) {
    if (entry.lane === 'resume') continue;
    if (isSnoozed(state, objectId)) continue;

    const item = byId.get(objectId);
    if (!item || !isOpen(item) || isClosed(item)) continue;

    const end = entryEndDate(entry);
    if (end < todayStr) continue;

    const activeDays = entryActiveDays(entry, state.restDays);
    const futureDays = activeDays.filter((d) => d >= todayStr);
    if (futureDays.length === 0) continue;

    const ratio = activeDays.length > 0 ? futureDays.length / activeDays.length : 1;
    let portion = Math.max(0, (entry.appetite || 0) * ratio);

    const rem = remainingHours(item);
    if (rem !== null) {
      if (rem <= 0) continue;
      portion = Math.min(portion, rem);
    }

    total += portion;
  }

  return round1(total);
}

/**
 * 单一纯函数 Heijunka 10 工作日平准排期引擎（合并原 generateScheduleDraft 与 planBySchedule）：
 * - 严格消费全站唯一单脊柱决策器（pinnedIds > EEVDF 老化 > WSPT）；
 * - 每日基准 8h = 7h 排期 + 1h 插单缓冲槽（避免 100% 满排被首个插单击穿）；
 * - 按 0.5h/1h/2h Pitch 节拍块分配，双轨（缺陷 2h + 任务 5h，空轨可借用且总计 <= 7h）；
 * - 同主题/前缀聚类：在相近窗口优先落位到已有同上下文的工作日，并尽量规避单日 >3 个异构上下文。
 */
export function buildHeijunkaSchedule(params: {
  items: readonly AitopItem[];
  todayStr: string;
  restDays: readonly string[];
  priorityCtx?: PriorityContext;
  options?: HeijunkaScheduleOptions;
}): ScheduleDraftItem[] {
  const targetDays = params.options?.workdays ?? 10;
  const dailyPlannable = Math.max(
    1,
    Math.min(GOAL.dailyHours, params.options?.dailyPlannableHours ?? GOAL.dailyPlannableHours),
  );
  const defectDailyCap = Math.min(dailyPlannable, params.options?.defectTrackHours ?? 2);
  const taskDailyCap = Math.max(0, round1(dailyPlannable - defectDailyCap));
  const includeStale = !!params.options?.includeStale;

  const windowDays: string[] = [];
  let cursor = dayjs(params.todayStr);
  let guard = 0;
  while (windowDays.length < targetDays && guard < targetDays * 4 + 10) {
    const ds = cursor.format('YYYY-MM-DD');
    const dow = cursor.day();
    if (dow !== 0 && dow !== 6 && !params.restDays.includes(ds)) {
      windowDays.push(ds);
    }
    cursor = cursor.add(1, 'day');
    guard++;
  }
  if (!windowDays.length) return [];

  const totalCap: number[] = windowDays.map(() => dailyPlannable);
  const defectCap: number[] = windowDays.map(() => defectDailyCap);
  const taskCap: number[] = windowDays.map(() => taskDailyCap);
  const dayContexts: Array<Set<string>> = windowDays.map(() => new Set<string>());

  const isStale = (item: AitopItem) => {
    if (!item.planEnd) return false;
    const d = dayjs(item.planEnd);
    return d.isValid() && d.diff(dayjs(params.todayStr), 'day') < -14;
  };

  const pinnedSet = new Set(params.priorityCtx?.pinnedIds ?? []);
  const pool = includeStale
    ? [...params.items]
    : params.items.filter((i) => pinnedSet.has(i.objectId) || !isStale(i));

  const sortedAll = [...pool].sort((a, b) => compareByDecisionSpine(a, b, params.priorityCtx));
  const openDefects = sortedAll.filter(isDefect);
  const openTasks = sortedAll.filter((i) => !isDefect(i));

  const drafts: ScheduleDraftItem[] = [];
  const scheduledIds = new Set<string>();

  function chooseStartIdx(
    minIdx: number,
    trackCap: number[],
    ctxKey: string,
    isPinned: boolean,
  ): number {
    const firstEligible = windowDays.findIndex(
      (_, i) => i >= minIdx && trackCap[i]! >= 0.5 && totalCap[i]! >= 0.5,
    );
    if (firstEligible === -1 || isPinned) return firstEligible;

    // 1. 同主题聚类：若未来 2 个工作日内已有同上下文且容量充足，优先聚拢减少切换
    const clusterLimit = Math.min(windowDays.length - 1, firstEligible + 2);
    for (let i = firstEligible; i <= clusterLimit; i++) {
      if (trackCap[i]! >= 0.5 && totalCap[i]! >= 0.5 && dayContexts[i]!.has(ctxKey)) {
        return i;
      }
    }

    // 2. 若首个可用日已达 3 个异构上下文且本项为新上下文，尽量顺延至邻近不触发切换税的工作日
    if (dayContexts[firstEligible]!.size >= CONTEXT_SWITCH_THRESHOLD) {
      for (let i = firstEligible + 1; i <= clusterLimit; i++) {
        if (
          trackCap[i]! >= 0.5 &&
          totalCap[i]! >= 0.5 &&
          (dayContexts[i]!.has(ctxKey) || dayContexts[i]!.size < CONTEXT_SWITCH_THRESHOLD)
        ) {
          return i;
        }
      }
    }

    return firstEligible;
  }

  function tryAllocate(item: AitopItem, trackCap: number[], maxPerDay: number, defaultHours: number) {
    if (scheduledIds.has(item.objectId)) return;
    const rawRem = remainingHours(item);
    if (rawRem === 0) return;

    // Pitch 节拍块量化到 0.5h 步进
    const need = Math.max(0.5, Math.min(32, roundHalf(rawRem ?? defaultHours)));
    const isPinned = pinnedSet.has(item.objectId);
    const ctxKey = extractItemContext(item);

    let minIdx = 0;
    if (!isPinned && item.planStart && item.planStart > windowDays[0]!) {
      const idx = windowDays.findIndex((d) => d >= item.planStart!);
      if (idx === -1) return;
      minIdx = idx;
    }

    const startIdx = chooseStartIdx(minIdx, trackCap, ctxKey, isPinned);
    if (startIdx === -1) return;

    let left = need;
    let endIdx = startIdx;
    let allocated = 0;

    for (let i = startIdx; i < windowDays.length && left > 0.01; i++) {
      const avail = Math.min(trackCap[i]!, totalCap[i]!, maxPerDay);
      if (avail < 0.5) {
        if (allocated > 0) break;
        continue;
      }
      const rawTake = Math.min(left, avail);
      const take = Math.max(0.5, Math.min(avail, roundHalf(rawTake)));
      trackCap[i] = round1(trackCap[i]! - take);
      totalCap[i] = round1(totalCap[i]! - take);
      dayContexts[i]!.add(ctxKey);
      left = round1(left - take);
      allocated = round1(allocated + take);
      endIdx = i;
    }

    if (allocated <= 0) return;
    scheduledIds.add(item.objectId);
    const defect = isDefect(item);
    drafts.push({
      objectId: item.objectId,
      key: item.key,
      name: item.name,
      itemType: item.itemType,
      status: item.status,
      defect,
      origStart: item.planStart,
      origEnd: item.planEnd,
      origHours: item.planHours,
      startDate: windowDays[startIdx]!,
      endDate: windowDays[endIdx]!,
      hours: allocated,
      canWriteRemote: !defect,
      reviewState: 'pending',
      contextKey: ctxKey,
    });
  }

  // Pass 0: AMAN 置顶项绝对优先落位（不限轨，仍严守每日 <= dailyPlannableHours）
  for (const item of sortedAll) {
    if (!pinnedSet.has(item.objectId)) continue;
    const defect = isDefect(item);
    tryAllocate(item, totalCap, defect ? Math.min(4, dailyPlannable) : Math.min(taskDailyCap || 5, dailyPlannable), defect ? 1.5 : 4);
  }

  // Pass 1: 缺陷急诊轨（默认 2h/天）与研发主轨（默认 5h/天）
  for (const d of openDefects) tryAllocate(d, defectCap, defectDailyCap, 1.5);
  for (const t of openTasks) tryAllocate(t, taskCap, taskDailyCap || dailyPlannable, 4);

  // Pass 2: 空轨借用（仍严守总计 <= dailyPlannableHours，绝不侵占 1h 插单缓冲槽）
  for (const item of sortedAll) {
    if (scheduledIds.has(item.objectId)) continue;
    const defect = isDefect(item);
    tryAllocate(item, totalCap, defect ? Math.min(4, dailyPlannable) : dailyPlannable, defect ? 1.5 : 4);
  }

  return drafts.sort((a, b) => a.startDate.localeCompare(b.startDate));
}

/**
 * Ghost 沙盒冲突探针预演函数（纯函数，绝不修改真实 state / items）：
 * 输入拖拽/试插变动列表，返回未来 5 日（默认）水位形变与切换税预警。
 */
export function previewGhostSchedule(params: {
  state: BoardState;
  items: readonly AitopItem[];
  mutations: readonly GhostMutation[];
  startDate: string;
  horizonDays?: number;
}): GhostProbeResult {
  const horizon = Math.max(1, Math.min(14, params.horizonDays ?? 5));
  const simPlan: Record<string, PlanEntry> = { ...params.state.plan };
  const byId = new Map<string, Pick<AitopItem, 'objectId' | 'key' | 'name' | 'itemType' | 'version' | 'status'>>(
    params.items.map((i) => [i.objectId, i]),
  );

  for (const m of params.mutations) {
    if (m.type === 'remove') {
      delete simPlan[m.objectId];
    } else {
      const prev = simPlan[m.objectId];
      const safeEnd = m.endDate && m.endDate >= m.date ? m.endDate : undefined;
      simPlan[m.objectId] = {
        date: m.date,
        endDate: safeEnd && safeEnd > m.date ? safeEnd : undefined,
        appetite: Math.max(0.5, round1(m.appetite)),
        lane: m.date <= params.startDate && (safeEnd ?? m.date) >= params.startDate ? 'doing' : 'backlog',
        bumpedCount: prev?.bumpedCount ?? 0,
        priority: prev?.priority,
        nextStep: prev?.nextStep,
        handoff: prev?.handoff,
        reason: prev?.reason,
      };
      if (m.virtualItem && !byId.has(m.objectId)) {
        byId.set(m.objectId, m.virtualItem);
      }
    }
  }

  const closedIds = new Set(params.items.filter(isClosed).map((i) => i.objectId));
  const simState: BoardState = {
    ...params.state,
    plan: simPlan,
  };

  function calcPlannedAndItems(planMap: Record<string, PlanEntry>, date: string) {
    let planned = 0;
    const dayItemsList: Array<Pick<AitopItem, 'name' | 'key' | 'version' | 'itemType'>> = [];
    for (const [id, entry] of Object.entries(planMap)) {
      if (entry.lane === 'resume') continue;
      if (closedIds.has(id)) continue;
      if (!entryCoversDate(entry, date, params.state.restDays)) continue;
      planned += entryDailyHours(entry, date, params.state.restDays);
      const item = byId.get(id);
      if (item) dayItemsList.push(item);
    }
    return { planned: round1(planned), items: dayItemsList };
  }

  const days: GhostDayProjection[] = [];
  let hasOverflow = false;
  let hasSwitchTax = false;
  let maxEffectiveLoad = 0;

  for (let i = 0; i < horizon; i++) {
    const d = dayjs(params.startDate).add(i, 'day');
    const ds = d.format('YYYY-MM-DD');
    const dow = d.day();
    const isRest = dow === 0 || dow === 6 || isRestDay(simState, ds);

    const before = calcPlannedAndItems(params.state.plan, ds);
    const after = calcPlannedAndItems(simPlan, ds);
    const switchInfo = computeContextSwitchTax(after.items, ds);
    const effectiveLoad = round1(after.planned + switchInfo.taxHours);

    let level: GhostLoadLevel = 'ok';
    if (isRest && after.planned === 0) {
      level = 'rest';
    } else if (effectiveLoad > GOAL.dailyMax) {
      level = 'over';
    } else if (effectiveLoad > GOAL.dailyHours) {
      level = 'stretch';
    } else if (effectiveLoad > GOAL.dailyPlannableHours) {
      level = 'buffer';
    }

    if (level === 'over') hasOverflow = true;
    if (switchInfo.hasTax) hasSwitchTax = true;
    if (effectiveLoad > maxEffectiveLoad) maxEffectiveLoad = effectiveLoad;

    days.push({
      date: ds,
      isRest,
      beforePlanned: before.planned,
      afterPlanned: after.planned,
      deltaPlanned: round1(after.planned - before.planned),
      switchTaxHours: switchInfo.taxHours,
      effectiveLoad,
      level,
      contextCount: switchInfo.contextCount,
    });
  }

  return {
    days,
    hasOverflow,
    hasSwitchTax,
    maxEffectiveLoad,
  };
}

export function useBoardPlan(
  state: BoardState,
  items: Ref<AitopItem[]>,
  showToast: (msg: string, type?: ToastType, opts?: ToastOptions) => void,
) {
  // === 跨午夜响应式日期：60s 定时轮询 + visibilitychange 自动刷新 ===
  const todayStrRef = ref(today());
  const tomorrowStrRef = computed(() =>
    dayjs(todayStrRef.value).add(1, 'day').format('YYYY-MM-DD'),
  );

  const anchor = ref(todayStrRef.value);
  const selected = ref(todayStrRef.value);
  const selectedItemId = ref<string | null>(null);
  const searchQuery = ref('');
  const backlogFilter = ref<BacklogFilter>('all');
  const backlogKind = ref<BacklogKind>('all');
  const backlogSort = ref<BacklogSort>('smart');

  function refreshToday(): boolean {
    const next = today();
    if (next === todayStrRef.value) return false;
    const prev = todayStrRef.value;
    todayStrRef.value = next;
    if (selected.value === prev) selected.value = next;
    if (anchor.value === prev) anchor.value = next;
    return true;
  }

  // === 单脊柱策略状态（与 PriorityMapView 实时双向同步） ===
  const pinnedIds = ref<string[]>(loadPinnedIds());
  const priorityPreset = ref<PriorityPresetKey>(loadPriorityPreset());

  function syncPriorityPolicy() {
    pinnedIds.value = loadPinnedIds();
    priorityPreset.value = loadPriorityPreset();
  }

  function setPinnedIds(ids: string[]) {
    savePinnedIds(ids);
  }

  function setPriorityPreset(preset: PriorityPresetKey) {
    savePriorityPreset(preset);
  }

  const unsubPolicy = subscribePriorityPolicy(syncPriorityPolicy);

  let midnightTimer: ReturnType<typeof setInterval> | null = null;
  const onVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      refreshToday();
    }
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key === PINS_STORAGE_KEY || e.key === PRESET_STORAGE_KEY) {
      syncPriorityPolicy();
    }
  };

  if (typeof window !== 'undefined') {
    midnightTimer = setInterval(refreshToday, 60_000);
    window.addEventListener('storage', onStorage);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      unsubPolicy();
      if (midnightTimer) clearInterval(midnightTimer);
      if (typeof window !== 'undefined') {
        window.removeEventListener('storage', onStorage);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    });
  }

  const byId = computed(() => new Map(items.value.map((i) => [i.objectId, i])));
  /** 活跃在办事项：自动排除本地已挂起（Someday）的历史僵尸单 */
  const openItems = computed(() => items.value.filter((i) => isOpen(i) && !isSnoozed(state, i.objectId)));
  const snoozedItems = computed(() => items.value.filter((i) => isOpen(i) && isSnoozed(state, i.objectId)));

  /** 内部老化雷达与单脊柱上下文，保证全站排序/排期/nextUp 口径唯一 */
  const agingMap = computed(() => computeAgingMap(items.value, todayStrRef.value));
  const priorityContext = computed<PriorityContext>(() => ({
    pinnedIds: pinnedIds.value,
    agingMap: agingMap.value,
    preset: priorityPreset.value,
    planMap: state.plan,
  }));

  const compareSpine = (a: AitopItem, b: AitopItem) =>
    compareByDecisionSpine(a, b, priorityContext.value);

  const days = computed(() => weekDays(anchor.value));
  const loads = computed(() => days.value.map((d) => dayLoad(state, items.value, d)));
  const weekLoads = computed<Record<string, DayLoad>>(() =>
    Object.fromEntries(days.value.map((d) => [d, dayLoad(state, items.value, d)])),
  );

  function needsTransition(item: AitopItem): boolean {
    return !isClosed(item) && isStatusBlocked(item);
  }

  function laneEntries(pred: (e: PlanEntry) => boolean): PlannedBoardEntry[] {
    return Object.entries(state.plan)
      .filter(([, e]) => pred(e))
      .map(([objectId, entry]) => ({ item: byId.value.get(objectId), entry }))
      .filter((x): x is PlannedBoardEntry => !!x.item && isOpen(x.item))
      .sort((a, b) => compareSpine(a.item, b.item));
  }

  const entriesByDay = computed<Record<string, PlannedBoardEntry[]>>(() =>
    Object.fromEntries(
      days.value.map((d) => [d, laneEntries((e) => e.lane !== 'resume' && entryCoversDate(e, d, state.restDays))]),
    ),
  );

  /** 当前周每日上下文切换税（同日异构上下文 >3 计 0.5h） */
  const contextSwitchTaxByDay = computed<Record<string, DayContextSwitchInfo>>(() =>
    Object.fromEntries(
      days.value.map((d) => [
        d,
        computeContextSwitchTax(
          (entriesByDay.value[d] ?? []).map((e) => e.item),
          d,
        ),
      ]),
    ),
  );

  /** 当前周（days[0]..days[6]）有交集的所有排期区间，供甘特式跨天横条渲染 */
  const weekSpanEntries = computed<PlannedBoardEntry[]>(() => {
    const start = days.value[0];
    const end = days.value[6];
    if (!start || !end) return [];
    return laneEntries((e) => e.lane !== 'resume' && e.date <= end && entryEndDate(e) >= start);
  });

  /** 当前月网格首尾范围内有交集的所有排期区间，供月视图周行跨天横条渲染 */
  const monthSpanEntries = computed<PlannedBoardEntry[]>(() => {
    const first = monthCells.value[0]?.date;
    const last = monthCells.value[monthCells.value.length - 1]?.date;
    if (!first || !last) return [];
    return laneEntries((e) => e.lane !== 'resume' && e.date <= last && entryEndDate(e) >= first);
  });

  const todayEntries = computed(() =>
    laneEntries((e) => e.lane !== 'resume' && entryCoversDate(e, todayStrRef.value, state.restDays)),
  );
  const selectedEntries = computed(() =>
    laneEntries((e) => e.lane !== 'resume' && entryCoversDate(e, selected.value, state.restDays)),
  );
  const todayContextSwitchTax = computed(() =>
    computeContextSwitchTax(
      todayEntries.value.map((e) => e.item),
      todayStrRef.value,
    ),
  );
  const selectedContextSwitchTax = computed(() =>
    computeContextSwitchTax(
      selectedEntries.value.map((e) => e.item),
      selected.value,
    ),
  );

  const selectedDefects = computed(() => selectedEntries.value.filter((e) => isDefect(e.item)));
  const selectedTasks = computed(() => selectedEntries.value.filter((e) => !isDefect(e.item)));

  const selectedUnplanned = computed(() => {
    const planned = new Set(selectedEntries.value.map((e) => e.item.objectId));
    return items.value.filter(
      (i) =>
        isOpen(i) &&
        !planned.has(i.objectId) &&
        (itemLoggedOn(i, selected.value) > 0 || (state.logs[selected.value]?.[i.objectId] ?? 0) > 0),
    );
  });

  const backlogAll = computed<BoardEntry[]>(() => {
    const out: BoardEntry[] = [];
    for (const item of openItems.value) {
      const entry = state.plan[item.objectId];
      if (entry && entry.lane !== 'resume' && entryCoversDate(entry, selected.value, state.restDays)) continue;
      out.push({ item, entry });
    }
    return out.sort((a, b) => compareSpine(a.item, b.item));
  });

  const backlogCountsByKind = computed(() => {
    let defect = 0;
    let task = 0;
    for (const e of backlogAll.value) {
      if (isDefect(e.item)) defect++;
      else task++;
    }
    return { all: backlogAll.value.length, defect, task };
  });

  const backlogScoped = computed<BoardEntry[]>(() => {
    if (backlogKind.value === 'defect') return backlogAll.value.filter((e) => isDefect(e.item));
    if (backlogKind.value === 'task') return backlogAll.value.filter((e) => !isDefect(e.item));
    return backlogAll.value;
  });

  const backlogKinds = computed(() => {
    let unplanned = 0;
    let later = 0;
    let bumped = 0;
    let blocked = 0;
    for (const e of backlogScoped.value) {
      if (!e.entry) unplanned++;
      else if (e.entry.lane === 'resume') bumped++;
      else later++;
      if (needsTransition(e.item)) blocked++;
    }
    const snoozed = snoozedItems.value.filter((i) =>
      backlogKind.value === 'defect' ? isDefect(i) : backlogKind.value === 'task' ? !isDefect(i) : true,
    ).length;
    return { unplanned, later, bumped, blocked, snoozed };
  });

  function sortEntries(list: BoardEntry[]): BoardEntry[] {
    if (backlogSort.value === 'smart') return list;
    return [...list].sort((a, b) => {
      if (backlogSort.value === 'rem_asc') {
        return (remainingHours(a.item) ?? 9999) - (remainingHours(b.item) ?? 9999);
      }
      if (backlogSort.value === 'rem_desc') {
        return (remainingHours(b.item) ?? -1) - (remainingHours(a.item) ?? -1);
      }
      return (itemAgeDays(b.item) ?? -1) - (itemAgeDays(a.item) ?? -1);
    });
  }

  const backlogFiltered = computed<BoardEntry[]>(() => {
    const q = searchQuery.value.trim().toLowerCase();
    const baseList: BoardEntry[] =
      backlogFilter.value === 'snoozed'
        ? snoozedItems.value
            .filter((i) =>
              backlogKind.value === 'defect' ? isDefect(i) : backlogKind.value === 'task' ? !isDefect(i) : true,
            )
            .map((item) => ({ item }))
        : backlogScoped.value;

    const filtered = baseList.filter((e) => {
      if (backlogFilter.value === 'unplanned' && e.entry) return false;
      if (backlogFilter.value === 'later' && (!e.entry || e.entry.lane === 'resume')) return false;
      if (backlogFilter.value === 'bumped' && e.entry?.lane !== 'resume') return false;
      if (backlogFilter.value === 'blocked' && !needsTransition(e.item)) return false;
      if (q) {
        const hay = `${e.item.key} ${e.item.name} ${e.item.itemType} ${e.item.status}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return sortEntries(filtered);
  });

  const sumRemHours = (list: BoardEntry[]) =>
    round1(list.reduce((s, e) => s + (remainingHours(e.item) ?? 0), 0));

  const backlogGroups = computed<BacklogGroup[]>(() => {
    const list = backlogFiltered.value;
    const bumpedList: BoardEntry[] = [];
    const defectList: BoardEntry[] = [];
    const taskList: BoardEntry[] = [];
    const laterList: BoardEntry[] = [];

    for (const e of list) {
      if (e.entry?.lane === 'resume') bumpedList.push(e);
      else if (e.entry) laterList.push(e);
      else if (isDefect(e.item)) defectList.push(e);
      else taskList.push(e);
    }

    const groups: BacklogGroup[] = [];
    if (bumpedList.length) {
      groups.push({ key: 'bumped', label: '被顶待恢复', tone: 'amber', items: bumpedList, hours: sumRemHours(bumpedList) });
    }
    if (defectList.length) {
      groups.push({ key: 'defect', label: '缺陷待排', tone: 'rose', items: defectList, hours: sumRemHours(defectList) });
    }
    if (taskList.length) {
      groups.push({ key: 'task', label: '任务待排', tone: 'indigo', items: taskList, hours: sumRemHours(taskList) });
    }
    if (laterList.length) {
      groups.push({
        key: 'later',
        label: '已排其他日期',
        tone: 'slate',
        items: laterList,
        hours: sumRemHours(laterList),
        defaultCollapsed: backlogFilter.value === 'all' && !searchQuery.value.trim(),
      });
    }
    return groups;
  });

  const backlogHours = computed(() =>
    round1(backlogAll.value.reduce((a, e) => a + (remainingHours(e.item) ?? 0), 0)),
  );
  const backlogNoEstimate = computed(() => backlogAll.value.filter((e) => remainingHours(e.item) === null).length);

  function backlogNote(e: BoardEntry): { text: string; warn?: boolean } | undefined {
    if (!e.entry) return undefined;
    if (e.entry.lane === 'resume') return { text: `被顶 ${e.entry.bumpedCount} 次`, warn: true };
    const end = entryEndDate(e.entry);
    if (end > e.entry.date) {
      return { text: `${dayjs(e.entry.date).format('M/D')}–${dayjs(end).format('M/D')}` };
    }
    return { text: `已排 ${dayjs(e.entry.date).format('M/D')}` };
  }

  const doneItems = computed(() =>
    items.value
      .filter((i) => {
        if (!isClosed(i)) return false;
        if (state.plan[i.objectId] || itemLoggedOn(i, selected.value) > 0) return true;
        const closedAt = i.actualEnd || i.updatedAt;
        return !!closedAt && dayjs(closedAt).isAfter(dayjs(todayStrRef.value).subtract(14, 'day'));
      })
      .sort((a, b) => (b.actualEnd ?? b.updatedAt ?? '').localeCompare(a.actualEnd ?? a.updatedAt ?? ''))
      .slice(0, 30),
  );

  const selectedEntry = computed<BoardEntry | null>(() => {
    if (!selectedItemId.value) return null;
    const item = byId.value.get(selectedItemId.value);
    if (!item) return null;
    return { item, entry: state.plan[item.objectId] };
  });

  const wip = computed(() => wipStatus(state, items.value));
  const todayLoad = computed(() => dayLoad(state, items.value, todayStrRef.value));
  const selectedLoad = computed(() => dayLoad(state, items.value, selected.value));
  const weekPlanned = computed(() => round1(loads.value.reduce((a, l) => a + l.planned, 0)));
  const baseline = computed(() => baselineWeeklyHours(items.value));
  const fill = computed(() => fillRate(items.value));
  const coverage = computed(() => estimateCoverage(items.value));
  const reconcile = computed(() => reconciliation(state, items.value));
  const restToday = computed(() => isRestDay(state, todayStrRef.value));
  const selectedRest = computed(() => isRestDay(state, selected.value));

  /** 准确的未来在排剩余工时（排除已关闭、过期、被顶、挂起项），供蒙特卡洛试算消费 */
  const activePlannedHours = computed(() =>
    computeActivePlannedHours(state, items.value, todayStrRef.value),
  );

  const clearance = computed(() => clearanceForecast(openItems.value));
  const progress = computed(() => todayProgress(todayLoad.value.planned, todayLoad.value.aitopLogged, restToday.value));
  const bumped = computed(() => bumpedAlerts(state, items.value));
  const unlogged = computed(() => unloggedEntries(state, items.value, todayStrRef.value));

  const nextUp = computed(() => {
    const plannedToday = new Set(todayEntries.value.map((e) => e.item.objectId));
    const pool = openItems.value.filter((i) => !plannedToday.has(i.objectId)).sort(compareSpine);
    // 若第 1 条是人工置顶或 EEVDF 老化项，即便未估时也尊重其绝对优先
    const top = pool[0] ?? null;
    const pinnedSet = new Set(pinnedIds.value);
    const item =
      top && (pinnedSet.has(top.objectId) || agingMap.value.get(top.objectId)?.isAging)
        ? top
        : (pool.find((i) => remainingHours(i) !== null) ?? top);
    return {
      item,
      reasons: item ? workReasons(item, priorityContext.value) : [],
      needsTransition: item ? needsTransition(item) : false,
    };
  });

  const monthCells = computed(() => monthGrid(anchor.value));
  const monthLoads = computed(() =>
    Object.fromEntries(monthCells.value.map((c) => [c.date, dayLoad(state, items.value, c.date)])),
  );
  const planCounts = computed<Record<string, number>>(() => {
    const out: Record<string, number> = {};
    const curToday = todayStrRef.value;
    for (const [objectId, e] of Object.entries(state.plan)) {
      if (e.lane === 'resume') continue;
      const item = byId.value.get(objectId);
      const closed = item ? isClosed(item) : false;
      for (const d of entryActiveDays(e, state.restDays)) {
        const hasHoursOnDay = item ? itemLoggedOn(item, d) > 0 || (state.logs[d]?.[objectId] ?? 0) > 0 : false;
        if (closed && d >= curToday && !hasHoursOnDay) continue;
        out[d] = (out[d] ?? 0) + 1;
      }
    }
    return out;
  });
  const gapByDate = computed<Record<string, number>>(() => {
    const out: Record<string, number> = {};
    for (const row of reconcile.value) {
      if (row.gap <= 0) continue;
      out[row.date] = round1((out[row.date] ?? 0) + row.gap);
    }
    return out;
  });
  const interruptByDate = computed<Record<string, number>>(() => {
    const out: Record<string, number> = {};
    for (const r of state.interrupts) out[r.date] = (out[r.date] ?? 0) + 1;
    return out;
  });
  const monthTotals = computed(() => {
    const cells = monthCells.value.filter((c) => c.inMonth);
    const sum = (pick: (date: string) => number) =>
      round1(cells.reduce((a, c) => a + pick(c.date), 0));
    return {
      planned: sum((d) => monthLoads.value[d]?.planned ?? 0),
      aitop: sum((d) => monthLoads.value[d]?.aitopLogged ?? 0),
      local: sum((d) => monthLoads.value[d]?.localLogged ?? 0),
      gap: sum((d) => gapByDate.value[d] ?? 0),
      interrupts: sum((d) => interruptByDate.value[d] ?? 0),
    };
  });

  const dayItems = computed<Record<string, DayItem[]>>(() => {
    const out: Record<string, DayItem[]> = {};
    const seen = (date: string, objectId: string) => out[date]?.some((x) => x.objectId === objectId) ?? false;
    const push = (date: string, item: AitopItem, entry?: PlanEntry) => {
      (out[date] ??= []).push({
        objectId: item.objectId,
        key: item.key,
        name: item.name || item.key,
        itemType: item.itemType,
        status: item.status,
        defect: isDefect(item),
        appetite: entry ? entryDailyHours(entry, date, state.restDays) : 0,
        logged: itemLoggedOn(item, date),
        planned: !!entry,
      });
    };
    const curToday = todayStrRef.value;
    for (const [objectId, entry] of Object.entries(state.plan)) {
      const item = byId.value.get(objectId);
      if (!item || entry.lane === 'resume') continue;
      const closed = isClosed(item);
      for (const d of entryActiveDays(entry, state.restDays)) {
        const hasHoursOnDay = itemLoggedOn(item, d) > 0 || (state.logs[d]?.[objectId] ?? 0) > 0;
        if (closed && d >= curToday && !hasHoursOnDay) continue;
        if (!seen(d, item.objectId)) push(d, item, entry);
      }
    }
    for (const item of items.value) {
      for (const r of item.manHours) {
        if (r.hours > 0 && !seen(r.workDate, item.objectId)) push(r.workDate, item);
      }
    }
    for (const [date, per] of Object.entries(state.logs)) {
      for (const [objectId, hours] of Object.entries(per)) {
        if (hours <= 0 || seen(date, objectId)) continue;
        const item = byId.value.get(objectId);
        if (item) push(date, item);
      }
    }
    return out;
  });

  const weekPoints = computed(() => weekSeries(state, items.value, anchor.value, 8));
  const review = computed(() => reviewStats(state, items.value, anchor.value));
  const heatCells = computed(() => hoursHeatmap(state, items.value, 12));
  const typeSlices = computed(() => typeDistribution(items.value, 4));
  const weekBarsMean = computed(() => {
    const vals = weekPoints.value.map((w) => w.aitop);
    return vals.length ? round1(vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
  });
  const clearanceProgress = computed(() => {
    let total = 0;
    let done = 0;
    for (const item of openItems.value) {
      const estimate = item.planHours ?? item.aiHours ?? 0;
      total += estimate;
      done += Math.min(estimate, item.doneHours ?? 0);
    }
    return { total: round1(total), done: round1(done) };
  });

  const rings = computed<RingItem[]>(() => {
    const workdays = days.value.filter((d) => ![0, 6].includes(dayjs(d).day()) && !isRestDay(state, d));
    const weekCap = round1(workdays.length * GOAL.dailyHours);
    return [
      {
        label: '今日 8h',
        value: progress.value.planned,
        max: progress.value.target,
        unit: 'h',
        tone: progress.value.tone,
        hint: `已登记 ${progress.value.logged}h`,
      },
      {
        label: '本周',
        value: weekPlanned.value,
        max: weekCap,
        unit: 'h',
        tone: weekPlanned.value > weekCap ? 'warn' : 'ok',
        hint: `${workdays.length} 个工作日 × ${GOAL.dailyHours}h`,
      },
      {
        label: '清空进度',
        value: clearanceProgress.value.done,
        max: clearanceProgress.value.total,
        unit: 'h',
        tone: clearance.value.noEstimate > 0 ? 'warn' : 'ok',
        hint: `还剩 ${clearance.value.hours}h`,
      },
      {
        label: '填报率',
        value: fill.value.filled,
        max: fill.value.total,
        unit: '天',
        tone: fill.value.total > 0 && fill.value.filled / fill.value.total < 0.6 ? 'warn' : 'ok',
        hint: '近 14 个工作日',
      },
    ];
  });

  const localHours = (objectId: string) => state.logs[selected.value]?.[objectId] ?? 0;
  const remoteHours = (item: AitopItem) => itemLoggedOn(item, selected.value);

  /** 计算默认结束日：保留已有跨度，或按剩余工时自动推算工作日跨度 */
  function defaultEndDate(startDate: string, item: AitopItem | undefined, prevSpanDays?: number): string {
    if (prevSpanDays && prevSpanDays > 1) {
      return dayjs(startDate).add(prevSpanDays - 1, 'day').format('YYYY-MM-DD');
    }
    const rest = item ? remainingHours(item) : null;
    if (rest && rest > GOAL.dailyPlannableHours) {
      // 超出单日可排期容量（7h）的任务自动拉成跨天区间（按每天 5h 有效推进估算工作日）
      let workdaysNeeded = Math.min(10, Math.ceil(rest / 5));
      let cur = dayjs(startDate);
      while (workdaysNeeded > 1) {
        cur = cur.add(1, 'day');
        const dow = cur.day();
        const ds = cur.format('YYYY-MM-DD');
        if (dow !== 0 && dow !== 6 && !state.restDays.includes(ds)) {
          workdaysNeeded--;
        }
      }
      return cur.format('YYYY-MM-DD');
    }
    return startDate;
  }

  function planTo(objectId: string, date: string, endDate?: string, opts?: { silent?: boolean }) {
    const item = byId.value.get(objectId);
    const prev = state.plan[objectId];
    const prevSpan = prev ? entrySpanCount(prev) : undefined;
    // 若目标日是周末或休息日，未显式传 endDate 时强制落成单日排期，防止 entryActiveDays 跳过该日导致添加后在当日面板不可见
    const dow = dayjs(date).day();
    const isOffDay = dow === 0 || dow === 6 || state.restDays.includes(date);
    const rest = item ? remainingHours(item) : null;
    const loggedOnDate = item ? Math.max(itemLoggedOn(item, date), state.logs[date]?.[objectId] ?? 0) : 0;
    const matchLoggedOnly = loggedOnDate > 0 && Boolean(item && (isClosed(item) || rest === null || rest <= 0));
    const finalEnd =
      endDate && endDate >= date
        ? endDate
        : isOffDay || matchLoggedOnly
          ? date
          : defaultEndDate(date, item, prevSpan);
    const defaultAppetite =
      prev?.appetite ?? (matchLoggedOnly ? round1(loggedOnDate) : round1(Math.max(0.5, Math.min(24, rest ?? 2))));
    const curToday = todayStrRef.value;
    const coversToday = date <= curToday && finalEnd >= curToday;
    // 若事项之前被本地挂起，显式排期时自动恢复活跃，避免出现「排了却看不到」
    if (state.snoozed?.includes(objectId)) {
      const idx = state.snoozed.indexOf(objectId);
      if (idx >= 0) state.snoozed.splice(idx, 1);
    }
    setPlan(state, objectId, {
      date,
      endDate: finalEnd > date ? finalEnd : undefined,
      appetite: defaultAppetite,
      lane: coversToday ? 'doing' : 'backlog',
    });
    if (item && !opts?.silent) {
      const rangeLabel = finalEnd > date ? `${date.slice(5)} ~ ${finalEnd.slice(5)}` : date === curToday ? '今天' : date;
      showToast(`已将 ${item.key} 排入 ${rangeLabel}`);
    }
  }

  function setPlanRange(objectId: string, startDate: string, endDate: string) {
    const safeEnd = endDate >= startDate ? endDate : startDate;
    const curToday = todayStrRef.value;
    const coversToday = startDate <= curToday && safeEnd >= curToday;
    setPlan(state, objectId, {
      date: startDate,
      endDate: safeEnd > startDate ? safeEnd : undefined,
      lane: coversToday ? 'doing' : 'backlog',
    });
  }

  function adjustSpan(objectId: string, deltaDays: number) {
    const prev = state.plan[objectId];
    if (!prev) return;
    const curEnd = entryEndDate(prev);
    const nextEnd = dayjs(curEnd).add(deltaDays, 'day').format('YYYY-MM-DD');
    const clampedEnd = nextEnd < prev.date ? prev.date : nextEnd;
    setPlanRange(objectId, prev.date, clampedEnd);
  }

  function shiftInterval(objectId: string, startDelta: number, endDelta: number) {
    const prev = state.plan[objectId];
    if (!prev) return;
    const nextStart = dayjs(prev.date).add(startDelta, 'day').format('YYYY-MM-DD');
    const curEnd = entryEndDate(prev);
    const nextEnd = dayjs(curEnd).add(endDelta, 'day').format('YYYY-MM-DD');
    const safeStart = startDelta !== 0 && endDelta === 0 && nextStart > curEnd ? curEnd : nextStart;
    const safeEnd = nextEnd < safeStart ? safeStart : nextEnd;
    setPlanRange(objectId, safeStart, safeEnd);
  }

  function unplan(objectId: string) {
    const prev = state.plan[objectId];
    if (!prev) return;
    const snapshot: PlanEntry = { ...prev };
    const item = byId.value.get(objectId);
    delete state.plan[objectId];
    showToast(`已将 ${item?.key ?? '事项'} 移出排期`, 'info', {
      actionLabel: '撤销',
      onAction: () => {
        state.plan[objectId] = snapshot;
        showToast(`已恢复 ${item?.key ?? '事项'} 排期`, 'success');
      },
    });
  }

  function restore(objectId: string) {
    const curToday = todayStrRef.value;
    setPlan(state, objectId, { date: curToday, lane: 'doing' });
    selected.value = curToday;
    anchor.value = curToday;
  }

  function setReason(objectId: string, reason: string) {
    setPlan(state, objectId, { reason });
  }

  function setAppetite(objectId: string, appetite: number) {
    const existing = state.plan[objectId];
    setPlan(state, objectId, {
      date: existing?.date ?? selected.value,
      lane: existing?.lane ?? (selected.value === todayStrRef.value ? 'doing' : 'backlog'),
      appetite,
    });
  }

  function logHours(objectId: string, delta: number) {
    if (selected.value > todayStrRef.value) {
      showToast('不能登记超过今天的工时', 'warning');
      return;
    }
    setLocalLog(state, selected.value, objectId, Math.max(0, localHours(objectId) + delta));
  }

  function fillToday() {
    if (restToday.value) {
      showToast('今天是休息日，不排活', 'warning');
      return;
    }
    const curToday = todayStrRef.value;
    let planned = todayLoad.value.planned;
    let added = 0;
    const plannedToday = new Set(todayEntries.value.map((e) => e.item.objectId));
    for (const item of openItems.value.filter((i) => !plannedToday.has(i.objectId)).sort(compareSpine)) {
      const room = round1(GOAL.dailyPlannableHours - planned);
      if (room < 0.5) break;
      const rest = remainingHours(item);
      if (rest === 0) continue;
      const appetite = Math.max(0.5, Math.min(room, 2, roundHalf(rest ?? 1)));
      setPlan(state, item.objectId, { date: curToday, lane: 'doing', appetite });
      planned = round1(planned + appetite);
      added++;
    }
    showToast(
      added
        ? `按智能综合优先级补了 ${added} 条，今日排到 ${planned}h（预留 ${GOAL.interruptBufferHours}h 插单缓冲）`
        : `今天已达 ${GOAL.dailyPlannableHours}h 排期上限（预留 ${GOAL.interruptBufferHours}h 缓冲），或没有可排事项`,
      added ? 'success' : 'info',
    );
  }

  /** 清空所有当前排期（保留本地工时记录与交接单备注），支持撤销恢复 */
  function clearAllPlans() {
    const entries = Object.entries(state.plan);
    const count = entries.length;
    if (!count) {
      showToast('当前没有任何排期记录', 'info');
      return;
    }
    const snapshot: Record<string, PlanEntry> = {};
    for (const [key, val] of entries) {
      snapshot[key] = { ...val };
      delete state.plan[key];
    }
    showToast(`已清空 ${count} 条排期`, 'info', {
      actionLabel: '撤销',
      onAction: () => {
        Object.assign(state.plan, snapshot);
        showToast(`已恢复 ${count} 条排期`, 'success');
      },
    });
  }

  /**
   * 无副作用生成未来 10 个工作日的 Heijunka 平准排期草稿（统一纯函数引擎）。
   */
  function generateScheduleDraft(options?: HeijunkaScheduleOptions): ScheduleDraftItem[] {
    return buildHeijunkaSchedule({
      items: openItems.value,
      todayStr: todayStrRef.value,
      restDays: state.restDays,
      priorityCtx: priorityContext.value,
      options,
    });
  }

  function applyDraftItem(draft: Pick<ScheduleDraftItem, 'objectId' | 'startDate' | 'endDate' | 'hours'>) {
    const start = draft.startDate;
    const end = draft.endDate >= start ? draft.endDate : start;
    const existing = state.plan[draft.objectId];
    const curToday = todayStrRef.value;
    setPlan(state, draft.objectId, {
      date: start,
      endDate: end > start ? end : undefined,
      appetite: Math.max(0.5, Number(draft.hours) || 1),
      lane: start <= curToday && end >= curToday ? 'doing' : 'backlog',
      ...(existing
        ? {
            handoff: existing.handoff,
            nextStep: existing.nextStep,
            reason: existing.reason,
            bumpedCount: existing.bumpedCount,
          }
        : {}),
    });
  }

  /**
   * 一键应用 10 工作日 Heijunka 平准排期（直接复用 generateScheduleDraft 单一纯函数引擎）。
   */
  function planBySchedule(options?: HeijunkaScheduleOptions) {
    const drafts = generateScheduleDraft(options);
    if (!drafts.length) {
      showToast('未来 2 周内没有可排期的在办事项', 'info');
      return;
    }

    const savedHandoffs = new Map<string, Pick<PlanEntry, 'handoff' | 'nextStep' | 'reason' | 'bumpedCount'>>();
    for (const [id, entry] of Object.entries(state.plan)) {
      if (entry.handoff || entry.nextStep || entry.reason) {
        savedHandoffs.set(id, {
          handoff: entry.handoff,
          nextStep: entry.nextStep,
          reason: entry.reason,
          bumpedCount: entry.bumpedCount,
        });
      }
      delete state.plan[id];
    }

    const curToday = todayStrRef.value;
    let defectPlanned = 0;
    let taskPlanned = 0;
    for (const d of drafts) {
      const saved = savedHandoffs.get(d.objectId);
      setPlan(state, d.objectId, {
        date: d.startDate,
        endDate: d.endDate > d.startDate ? d.endDate : undefined,
        appetite: d.hours,
        lane: d.startDate <= curToday && d.endDate >= curToday ? 'doing' : 'backlog',
        ...(saved ?? {}),
      });
      if (d.defect) defectPlanned++;
      else taskPlanned++;
    }

    const total = defectPlanned + taskPlanned;
    showToast(
      `已完成 2 周均衡排期：共 ${total} 条（缺陷 ${defectPlanned} / 任务 ${taskPlanned}），每天 ≤ ${GOAL.dailyPlannableHours}h + ${GOAL.interruptBufferHours}h 插单缓冲`,
      'success',
    );
  }

  /** 绑定当前 state/items 的 Ghost 沙盒冲突探针快捷入口 */
  function previewGhost(
    mutations: readonly GhostMutation[],
    startDate: string = todayStrRef.value,
    horizonDays = 5,
  ): GhostProbeResult {
    return previewGhostSchedule({
      state,
      items: items.value,
      mutations,
      startDate,
      horizonDays,
    });
  }

  function toggleRest(date = selected.value) {
    const was = isRestDay(state, date);
    toggleRestDay(state, date);
    showToast(was ? `${date} 已恢复为工作日` : `${date} 已标记为休息日`);
  }

  function toggleItemSnooze(objectId: string) {
    const nowSnoozed = toggleSnooze(state, objectId);
    const item = byId.value.get(objectId);
    showToast(
      nowSnoozed
        ? `已挂起 ${item?.key ?? ''}（移出活跃池与自动排期，可在「已挂起」恢复）`
        : `已恢复 ${item?.key ?? ''} 到活跃待排期`,
      'info',
    );
  }

  const isItemSnoozed = (objectId: string) => isSnoozed(state, objectId);

  function batchPlanTo(objectIds: readonly string[], date: string) {
    if (!objectIds.length) return;
    let count = 0;
    for (const id of objectIds) {
      if (!byId.value.has(id)) continue;
      planTo(id, date, undefined, { silent: true });
      count++;
    }
    const label = date === todayStrRef.value ? '今天' : date === tomorrowStrRef.value ? '明天' : date;
    showToast(`已将 ${count} 条事项排入 ${label}`);
  }

  function batchUnplan(objectIds: readonly string[]) {
    if (!objectIds.length) return;
    const snapshot: Array<[string, PlanEntry]> = [];
    for (const id of objectIds) {
      const prev = state.plan[id];
      if (!prev) continue;
      snapshot.push([id, { ...prev }]);
      delete state.plan[id];
    }
    if (snapshot.length > 0) {
      showToast(`已将 ${snapshot.length} 条事项移出排期`, 'info', {
        actionLabel: '撤销',
        onAction: () => {
          for (const [id, entry] of snapshot) {
            state.plan[id] = entry;
          }
          showToast(`已恢复 ${snapshot.length} 条排期`, 'success');
        },
      });
    } else {
      showToast('选中项里暂无已排期事项', 'info');
    }
  }

  function batchSnooze(objectIds: readonly string[], snooze: boolean) {
    if (!objectIds.length) return;
    let changed = 0;
    for (const id of objectIds) {
      const currently = isSnoozed(state, id);
      if (currently !== snooze) {
        toggleSnooze(state, id);
        changed++;
      }
    }
    if (changed > 0) {
      showToast(snooze ? `已批量挂起 ${changed} 条事项` : `已批量恢复 ${changed} 条事项到活跃列表`, 'info');
    } else {
      showToast(snooze ? '选中项均已处于挂起状态' : '选中项均已处于活跃状态', 'info');
    }
  }

  function batchLogHours(objectIds: readonly string[], delta: number, date = selected.value) {
    if (!objectIds.length) return;
    let count = 0;
    for (const id of objectIds) {
      if (!byId.value.has(id)) continue;
      const cur = state.logs[date]?.[id] ?? 0;
      const next = Math.max(0, Math.round((cur + delta) * 10) / 10);
      setLocalLog(state, date, id, next);
      count++;
    }
    showToast(`已为 ${count} 条事项登记 ${delta >= 0 ? `+${delta}` : delta}h（${date}）`);
  }

  function nextWorkday(fromDate: string): string {
    let cursor = dayjs(fromDate).add(1, 'day');
    for (let i = 0; i < 14; i++) {
      const ds = cursor.format('YYYY-MM-DD');
      const dow = cursor.day();
      if (dow !== 0 && dow !== 6 && !isRestDay(state, ds)) return ds;
      cursor = cursor.add(1, 'day');
    }
    return dayjs(fromDate).add(1, 'day').format('YYYY-MM-DD');
  }

  function postponeUndoneToTomorrow(date = selected.value) {
    const entries = entriesByDay.value[date] ?? [];
    const targetDate = nextWorkday(date);
    const undone = entries.filter((e) => !isClosed(e.item));
    if (!undone.length) {
      showToast('当前日期没有未完成的排期事项', 'info');
      return;
    }
    for (const e of undone) {
      planTo(e.item.objectId, targetDate, undefined, { silent: true });
    }
    const label = targetDate === tomorrowStrRef.value ? '明天' : targetDate;
    showToast(`已将 ${undone.length} 条未完成事项顺延到下一工作日（${label}）`);
  }

  function applyInterrupt(
    incomingId: string,
    payload: {
      priority: Priority;
      bumpedObjectId: string;
      nextStep: string;
      appetite: number;
      triage: TriageAnswers;
      score: number;
      handoff?: Handoff;
    },
  ) {
    interrupt(
      state,
      { objectId: incomingId, date: todayStrRef.value, appetite: payload.appetite, priority: payload.priority },
      payload.bumpedObjectId,
      payload.nextStep,
      { triage: payload.triage, score: payload.score, handoff: payload.handoff },
    );
    showToast('已插单：被顶事项已移入「被顶」分组并保存交接动作');
  }

  function saveHandoff(objectId: string, handoff: Handoff) {
    setPlan(state, objectId, { handoff });
    const item = byId.value.get(objectId);
    showToast(`已保存 ${item?.key ?? ''} 的交接单`);
  }

  function shiftPeriod(n: number, unit: 'week' | 'month' = 'week') {
    anchor.value = dayjs(anchor.value).add(n, unit).format('YYYY-MM-DD');
  }

  function goToday() {
    refreshToday();
    anchor.value = todayStrRef.value;
    selected.value = todayStrRef.value;
  }

  function selectDate(date: string, syncMonth = false) {
    selected.value = date;
    if (syncMonth && dayjs(date).month() !== dayjs(anchor.value).month()) {
      anchor.value = date;
    } else if (!days.value.includes(date)) {
      anchor.value = date;
    }
  }

  return {
    /** 响应式 getter：保持 plan.todayStr 为 string 兼容 App.vue，且在 computed/template 中自动追踪跨午夜更新 */
    get todayStr(): string {
      return todayStrRef.value;
    },
    get tomorrowStr(): string {
      return tomorrowStrRef.value;
    },
    todayStrRef,
    tomorrowStrRef,
    refreshToday,
    pinnedIds,
    priorityPreset,
    setPinnedIds,
    setPriorityPreset,
    agingMap,
    priorityContext,
    anchor,
    selected,
    selectedItemId,
    selectedEntry,
    searchQuery,
    backlogFilter,
    backlogKind,
    backlogSort,
    byId,
    openItems,
    snoozedItems,
    days,
    loads,
    weekLoads,
    entriesByDay,
    contextSwitchTaxByDay,
    todayContextSwitchTax,
    selectedContextSwitchTax,
    weekSpanEntries,
    monthSpanEntries,
    todayEntries,
    selectedEntries,
    selectedDefects,
    selectedTasks,
    selectedUnplanned,
    backlogAll,
    backlogScoped,
    backlogCountsByKind,
    backlogFiltered,
    backlogGroups,
    backlogKinds,
    backlogHours,
    backlogNoEstimate,
    backlogNote,
    doneItems,
    wip,
    todayLoad,
    selectedLoad,
    weekPlanned,
    activePlannedHours,
    baseline,
    fill,
    coverage,
    reconcile,
    restToday,
    selectedRest,
    clearance,
    progress,
    nextUp,
    bumped,
    unlogged,
    monthCells,
    monthLoads,
    planCounts,
    gapByDate,
    interruptByDate,
    monthTotals,
    dayItems,
    weekPoints,
    review,
    heatCells,
    typeSlices,
    weekBarsMean,
    rings,
    needsTransition,
    localHours,
    remoteHours,
    planTo,
    nextWorkday,
    batchPlanTo,
    batchUnplan,
    batchSnooze,
    batchLogHours,
    postponeUndoneToTomorrow,
    setPlanRange,
    adjustSpan,
    shiftInterval,
    unplan,
    restore,
    setReason,
    setAppetite,
    logHours,
    fillToday,
    planBySchedule,
    generateScheduleDraft,
    applyDraftItem,
    previewGhost,
    clearAllPlans,
    toggleRest,
    toggleItemSnooze,
    isItemSnoozed,
    applyInterrupt,
    saveHandoff,
    shiftPeriod,
    goToday,
    selectDate,
  };
}
