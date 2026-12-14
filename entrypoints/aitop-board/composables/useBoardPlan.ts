import { computed, ref, type Ref } from 'vue';
import dayjs from 'dayjs';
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
  itemAgeDays,
  itemLoggedOn,
  monthGrid,
  reconciliation,
  reviewStats,
  setLocalLog,
  setPlan,
  today,
  toggleRestDay,
  typeDistribution,
  unloggedEntries,
  weekDays,
  weekSeries,
  wipStatus,
  type DayLoad,
} from '@/services/aitop/plan';
import {
  GOAL,
  clearanceForecast,
  compareForWork,
  isOpen,
  remainingHours,
  todayProgress,
  workReasons,
} from '@/services/aitop/goal';
import { isStatusBlocked } from '@/services/aitop/writable';

export type PlannedBoardEntry = { item: AitopItem; entry: PlanEntry };
export type BoardEntry = { item: AitopItem; entry?: PlanEntry };
export type BacklogFilter = 'all' | 'unplanned' | 'later' | 'bumped' | 'blocked';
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

export function useBoardPlan(
  state: BoardState,
  items: Ref<AitopItem[]>,
  showToast: (msg: string, type?: 'success' | 'info' | 'warning' | 'error') => void,
) {
  const todayStr = today();
  const tomorrowStr = dayjs(todayStr).add(1, 'day').format('YYYY-MM-DD');

  const anchor = ref(todayStr);
  const selected = ref(todayStr);
  const selectedItemId = ref<string | null>(null);
  const searchQuery = ref('');
  const backlogFilter = ref<BacklogFilter>('all');
  const backlogKind = ref<BacklogKind>('all');
  const backlogSort = ref<BacklogSort>('smart');

  const byId = computed(() => new Map(items.value.map((i) => [i.objectId, i])));
  const openItems = computed(() => items.value.filter(isOpen));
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
      .sort((a, b) => compareForWork(a.item, b.item));
  }

  const entriesByDay = computed<Record<string, PlannedBoardEntry[]>>(() =>
    Object.fromEntries(
      days.value.map((d) => [d, laneEntries((e) => e.lane !== 'resume' && entryCoversDate(e, d, state.restDays))]),
    ),
  );

  /** 当前周（days[0]..days[6]）有交集的所有排期区间，供甘特式跨天横条渲染 */
  const weekSpanEntries = computed<PlannedBoardEntry[]>(() => {
    const start = days.value[0];
    const end = days.value[6];
    if (!start || !end) return [];
    return laneEntries((e) => e.lane !== 'resume' && e.date <= end && entryEndDate(e) >= start);
  });

  const todayEntries = computed(() =>
    laneEntries((e) => e.lane !== 'resume' && entryCoversDate(e, todayStr, state.restDays)),
  );
  const selectedEntries = computed(() =>
    laneEntries((e) => e.lane !== 'resume' && entryCoversDate(e, selected.value, state.restDays)),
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
    return out.sort((a, b) => compareForWork(a.item, b.item));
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
    return { unplanned, later, bumped, blocked };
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
    const filtered = backlogScoped.value.filter((e) => {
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
    Math.round(list.reduce((s, e) => s + (remainingHours(e.item) ?? 0), 0) * 10) / 10;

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
    Math.round(backlogAll.value.reduce((a, e) => a + (remainingHours(e.item) ?? 0), 0) * 10) / 10,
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
        return !!closedAt && dayjs(closedAt).isAfter(dayjs().subtract(14, 'day'));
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
  const todayLoad = computed(() => dayLoad(state, items.value, todayStr));
  const selectedLoad = computed(() => dayLoad(state, items.value, selected.value));
  const weekPlanned = computed(() => Math.round(loads.value.reduce((a, l) => a + l.planned, 0) * 10) / 10);
  const baseline = computed(() => baselineWeeklyHours(items.value));
  const fill = computed(() => fillRate(items.value));
  const coverage = computed(() => estimateCoverage(items.value));
  const reconcile = computed(() => reconciliation(state, items.value));
  const restToday = computed(() => isRestDay(state, todayStr));
  const selectedRest = computed(() => isRestDay(state, selected.value));

  const clearance = computed(() => clearanceForecast(openItems.value));
  const progress = computed(() => todayProgress(todayLoad.value.planned, todayLoad.value.aitopLogged, restToday.value));
  const bumped = computed(() => bumpedAlerts(state, items.value));
  const unlogged = computed(() => unloggedEntries(state, items.value, todayStr));

  const nextUp = computed(() => {
    const plannedToday = new Set(todayEntries.value.map((e) => e.item.objectId));
    const pool = openItems.value.filter((i) => !plannedToday.has(i.objectId)).sort(compareForWork);
    const item = pool.find((i) => remainingHours(i) !== null) ?? pool[0] ?? null;
    return {
      item,
      reasons: item ? workReasons(item) : [],
      needsTransition: item ? needsTransition(item) : false,
    };
  });

  const monthCells = computed(() => monthGrid(anchor.value));
  const monthLoads = computed(() =>
    Object.fromEntries(monthCells.value.map((c) => [c.date, dayLoad(state, items.value, c.date)])),
  );
  const planCounts = computed<Record<string, number>>(() => {
    const out: Record<string, number> = {};
    for (const e of Object.values(state.plan)) {
      if (e.lane === 'resume') continue;
      for (const d of entryActiveDays(e, state.restDays)) {
        out[d] = (out[d] ?? 0) + 1;
      }
    }
    return out;
  });
  const gapByDate = computed<Record<string, number>>(() => {
    const out: Record<string, number> = {};
    for (const row of reconcile.value) {
      if (row.gap <= 0) continue;
      out[row.date] = Math.round(((out[row.date] ?? 0) + row.gap) * 10) / 10;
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
      Math.round(cells.reduce((a, c) => a + pick(c.date), 0) * 10) / 10;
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
    for (const [objectId, entry] of Object.entries(state.plan)) {
      const item = byId.value.get(objectId);
      if (!item || entry.lane === 'resume') continue;
      for (const d of entryActiveDays(entry, state.restDays)) {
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
    return vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : 0;
  });
  const clearanceProgress = computed(() => {
    let total = 0;
    let done = 0;
    for (const item of openItems.value) {
      const estimate = item.planHours ?? item.aiHours ?? 0;
      total += estimate;
      done += Math.min(estimate, item.doneHours ?? 0);
    }
    return { total: Math.round(total * 10) / 10, done: Math.round(done * 10) / 10 };
  });

  const rings = computed<RingItem[]>(() => {
    const workdays = days.value.filter((d) => ![0, 6].includes(dayjs(d).day()) && !isRestDay(state, d));
    const weekCap = Math.round(workdays.length * GOAL.dailyHours * 10) / 10;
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
    if (rest && rest > GOAL.dailyHours) {
      // 超出 1 天工作量的任务自动拉成跨天区间（按每天 6h 有效产出估算工作日）
      let workdaysNeeded = Math.min(10, Math.ceil(rest / 6));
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

  function planTo(objectId: string, date: string, endDate?: string) {
    const item = byId.value.get(objectId);
    const prev = state.plan[objectId];
    const prevSpan = prev ? entrySpanCount(prev) : undefined;
    const finalEnd = endDate && endDate >= date ? endDate : defaultEndDate(date, item, prevSpan);
    const rest = item ? remainingHours(item) : null;
    const defaultAppetite = prev?.appetite ?? Math.round(Math.max(0.5, Math.min(24, rest ?? 2)) * 10) / 10;
    const coversToday = date <= todayStr && finalEnd >= todayStr;
    setPlan(state, objectId, {
      date,
      endDate: finalEnd > date ? finalEnd : undefined,
      appetite: defaultAppetite,
      lane: coversToday ? 'doing' : 'backlog',
    });
    if (item) {
      const rangeLabel = finalEnd > date ? `${date.slice(5)} ~ ${finalEnd.slice(5)}` : date === todayStr ? '今天' : date;
      showToast(`已将 ${item.key} 排期至 ${rangeLabel}`);
    }
  }

  function setPlanRange(objectId: string, startDate: string, endDate: string) {
    const safeEnd = endDate >= startDate ? endDate : startDate;
    const coversToday = startDate <= todayStr && safeEnd >= todayStr;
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
    delete state.plan[objectId];
  }

  function restore(objectId: string) {
    setPlan(state, objectId, { date: todayStr, lane: 'doing' });
    selected.value = todayStr;
    anchor.value = todayStr;
  }

  function setReason(objectId: string, reason: string) {
    setPlan(state, objectId, { reason });
  }

  function setAppetite(objectId: string, appetite: number) {
    const existing = state.plan[objectId];
    setPlan(state, objectId, {
      date: existing?.date ?? selected.value,
      lane: existing?.lane ?? (selected.value === todayStr ? 'doing' : 'backlog'),
      appetite,
    });
  }

  function logHours(objectId: string, delta: number) {
    setLocalLog(state, selected.value, objectId, Math.max(0, localHours(objectId) + delta));
  }

  function fillToday() {
    if (restToday.value) {
      showToast('今天是休息日，不排活', 'warning');
      return;
    }
    let planned = todayLoad.value.planned;
    let added = 0;
    const plannedToday = new Set(todayEntries.value.map((e) => e.item.objectId));
    for (const item of openItems.value.filter((i) => !plannedToday.has(i.objectId)).sort(compareForWork)) {
      const room = GOAL.dailyHours - planned;
      if (room <= 0) break;
      const rest = remainingHours(item);
      if (rest === 0) continue;
      const appetite = Math.round(Math.max(0.5, Math.min(room, 2, rest ?? 1)) * 10) / 10;
      setPlan(state, item.objectId, { date: todayStr, lane: 'doing', appetite });
      planned = Math.round((planned + appetite) * 10) / 10;
      added++;
    }
    showToast(
      added ? `按优先级补了 ${added} 条，今日排到 ${planned}h` : '今天已排满，或没有可排的事项',
      added ? 'success' : 'info',
    );
  }

  /** 按 AITOP 自带的计划开始/完成区间一键排进日历（支持跨天区间） */
  function planBySchedule() {
    let added = 0;
    let updated = 0;
    for (const item of openItems.value) {
      const rawStart = item.planStart || item.planEnd;
      const rawEnd = item.planEnd || item.planStart;
      if (!rawStart || !dayjs(rawStart).isValid()) continue;
      const parsedStart = dayjs(rawStart).format('YYYY-MM-DD');
      const parsedEnd = rawEnd && dayjs(rawEnd).isValid() ? dayjs(rawEnd).format('YYYY-MM-DD') : parsedStart;

      // 若整个计划区间已早于今天但仍在办，则顺延到今天起步（保留原跨度）；否则保留原区间
      const span = Math.max(1, dayjs(parsedEnd).diff(dayjs(parsedStart), 'day') + 1);
      const startDate = parsedEnd < todayStr ? todayStr : parsedStart;
      const endDate = parsedEnd < todayStr ? dayjs(todayStr).add(span - 1, 'day').format('YYYY-MM-DD') : parsedEnd;

      const existing = state.plan[item.objectId];
      if (existing && existing.lane !== 'resume') continue;
      const rest = remainingHours(item);
      const appetite = Math.round(Math.max(0.5, Math.min(40, rest ?? span * 2)) * 10) / 10;
      const coversToday = startDate <= todayStr && endDate >= todayStr;
      setPlan(state, item.objectId, {
        date: startDate,
        endDate: endDate > startDate ? endDate : undefined,
        lane: coversToday ? 'doing' : 'backlog',
        appetite,
      });
      if (existing) updated++;
      else added++;
    }
    const total = added + updated;
    showToast(
      total ? `已按 AITOP 计划区间排期 ${total} 条到日历` : '没有带计划日期且未排期的在办事项',
      total ? 'success' : 'info',
    );
  }

  function toggleRest(date = selected.value) {
    const was = isRestDay(state, date);
    toggleRestDay(state, date);
    showToast(was ? `${date} 已恢复为工作日` : `${date} 已标记为休息日`);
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
      { objectId: incomingId, date: todayStr, appetite: payload.appetite, priority: payload.priority },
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
    anchor.value = todayStr;
    selected.value = todayStr;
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
    todayStr,
    tomorrowStr,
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
    days,
    loads,
    weekLoads,
    entriesByDay,
    weekSpanEntries,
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
    toggleRest,
    applyInterrupt,
    saveHandoff,
    shiftPeriod,
    goToday,
    selectDate,
  };
}
