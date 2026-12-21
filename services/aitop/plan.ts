import dayjs from 'dayjs';
import type {
  AitopItem,
  BoardState,
  Handoff,
  InterruptRecord,
  Lane,
  PlanEntry,
  Priority,
  TriageAnswers,
} from '@/types/aitop';
import { GOAL } from './goal';

const STATE_KEY = 'aitop-board-state-v1';

/** 只留还在用的规则：并行上限、被顶升级、补记新鲜度 */
export const RULES = {
  wipTask: 2,
  wipDefect: 1,
  baselineWeeks: 4,
  /** 本地登记超过这个天数还没写回 AITOP，就标成低置信补记 */
  reconcileFreshDays: 1,
  /** 被顶这么多次、或被顶超过这么多天还没恢复，就要升级处理 */
  bumpEscalateCount: 2,
  bumpEscalateDays: 3,
};

const DEFAULT_STATE: BoardState = {
  plan: {},
  logs: {},
  interrupts: [],
  restDays: [],
  snoozed: [],
};

export function loadState(): BoardState {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw) as Partial<BoardState>;
    return {
      plan: parsed.plan ?? {},
      logs: parsed.logs ?? {},
      interrupts: parsed.interrupts ?? [],
      restDays: parsed.restDays ?? [],
      snoozed: parsed.snoozed ?? [],
    };
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

export function saveState(state: BoardState): void {
  localStorage.setItem(STATE_KEY, JSON.stringify(state));
}

export const today = (): string => dayjs().format('YYYY-MM-DD');

/** 周一为一周起点 */
function mondayOf(d: dayjs.Dayjs): dayjs.Dayjs {
  const start = d.startOf('week').add(1, 'day');
  return start.isAfter(d) ? start.subtract(7, 'day') : start;
}

export function weekDays(anchor: string): string[] {
  const monday = mondayOf(dayjs(anchor));
  return Array.from({ length: 7 }, (_, i) => monday.add(i, 'day').format('YYYY-MM-DD'));
}

export interface MonthCell {
  date: string;
  inMonth: boolean;
}

/** 月视图网格：首尾补齐到整周，周一起始 */
export function monthGrid(anchor: string): MonthCell[] {
  const month = dayjs(anchor).startOf('month');
  const start = mondayOf(month);
  const end = mondayOf(dayjs(anchor).endOf('month')).add(6, 'day');
  const total = end.diff(start, 'day') + 1;
  return Array.from({ length: total }, (_, i) => {
    const d = start.add(i, 'day');
    return { date: d.format('YYYY-MM-DD'), inMonth: d.month() === month.month() };
  });
}

export const isDefect = (item: AitopItem): boolean => item.itemType.includes('缺陷');

export const isClosed = (item: AitopItem): boolean =>
  item.statusType === 'Finished' ||
  /已完成|已关闭|已处理|已取消|已解决|已拒绝|已验证|不予修复|已发布|已上线|已验收|已终止|已废弃|已归档|已驳回|已转出/.test(
    item.status,
  );

/** 休息日 / 请假：当天不排活 */
export const isRestDay = (state: BoardState, date: string): boolean => state.restDays.includes(date);

/** 排期结束日（向后兼容旧单日数据） */
export function entryEndDate(entry: Pick<PlanEntry, 'date' | 'endDate'>): string {
  return entry.endDate && entry.endDate >= entry.date ? entry.endDate : entry.date;
}

/** 区间内参与分摊工时的有效日期列表（多天区间自动跳过周末与休息日，若全是非工作日则保留全区间） */
export function entryActiveDays(entry: Pick<PlanEntry, 'date' | 'endDate'>, restDays: string[] = []): string[] {
  const start = dayjs(entry.date);
  const end = dayjs(entryEndDate(entry));
  const diff = Math.max(0, Math.min(60, end.diff(start, 'day')));
  if (diff === 0) return [entry.date];

  const all: string[] = [];
  const work: string[] = [];
  for (let i = 0; i <= diff; i++) {
    const d = start.add(i, 'day');
    const ds = d.format('YYYY-MM-DD');
    all.push(ds);
    const dow = d.day();
    if (dow !== 0 && dow !== 6 && !restDays.includes(ds)) {
      work.push(ds);
    }
  }
  return work.length ? work : all;
}

/** 该排期区间是否覆盖某一天 */
export function entryCoversDate(entry: Pick<PlanEntry, 'date' | 'endDate'>, date: string, restDays: string[] = []): boolean {
  const end = entryEndDate(entry);
  if (date < entry.date || date > end) return false;
  if (entry.date === end) return true;
  return entryActiveDays(entry, restDays).includes(date);
}

/** 某条区间排期分摊到指定日期的计划工时 */
export function entryDailyHours(entry: Pick<PlanEntry, 'date' | 'endDate' | 'appetite'>, date: string, restDays: string[] = []): number {
  const end = entryEndDate(entry);
  if (date < entry.date || date > end) return 0;
  if (entry.date === end) return entry.appetite;
  const active = entryActiveDays(entry, restDays);
  if (!active.includes(date)) return 0;
  return Math.round((entry.appetite / active.length) * 10) / 10;
}

/** 区间跨度自然天数 */
export function entrySpanCount(entry: Pick<PlanEntry, 'date' | 'endDate'>): number {
  const end = entryEndDate(entry);
  return Math.max(1, dayjs(end).diff(dayjs(entry.date), 'day') + 1);
}

export function toggleRestDay(state: BoardState, date: string): void {
  const i = state.restDays.indexOf(date);
  if (i >= 0) state.restDays.splice(i, 1);
  else state.restDays.push(date);
}

export const isSnoozed = (state: BoardState, objectId: string): boolean =>
  (state.snoozed ?? []).includes(objectId);

export function toggleSnooze(state: BoardState, objectId: string): boolean {
  if (!state.snoozed) state.snoozed = [];
  const i = state.snoozed.indexOf(objectId);
  if (i >= 0) {
    state.snoozed.splice(i, 1);
    return false;
  }
  state.snoozed.push(objectId);
  delete state.plan[objectId];
  return true;
}

export function aitopLoggedOn(items: AitopItem[], date: string): number {
  let sum = 0;
  for (const item of items) {
    for (const r of item.manHours) if (r.workDate === date) sum += r.hours;
  }
  return sum;
}

export function itemLoggedOn(item: AitopItem, date: string): number {
  return item.manHours.filter((r) => r.workDate === date).reduce((a, r) => a + r.hours, 0);
}

export function localLoggedOn(state: BoardState, date: string): number {
  return Object.values(state.logs[date] ?? {}).reduce((a, b) => a + b, 0);
}

export interface DayLoad {
  date: string;
  planned: number;
  localLogged: number;
  aitopLogged: number;
  /** 当天的 8h 目标 */
  plannable: number;
  /** 8h 之上还能吃多少弹性（到 10h 为止） */
  buffer: number;
  /** 超 10h 软上限 */
  over: boolean;
  /** 8–10h：在吃弹性 */
  stretch: boolean;
}

export function dayLoad(state: BoardState, items: AitopItem[], date: string): DayLoad {
  // 已收尾的不再占今天的排期额度；过去的日期按当时的计划算，复盘才不失真
  const closed = date >= today() ? new Set(items.filter(isClosed).map((i) => i.objectId)) : null;
  // 被顶到「待恢复」的条目已让出当天，不计入；跨天区间按有效工作日均摊
  const planned =
    Math.round(
      Object.entries(state.plan)
        .filter(([objectId, p]) => p.lane !== 'resume' && !closed?.has(objectId))
        .reduce((a, [, p]) => a + entryDailyHours(p, date, state.restDays), 0) * 10,
    ) / 10;
  const rest = isRestDay(state, date);
  const plannable = rest ? 0 : GOAL.dailyHours;
  return {
    date,
    planned,
    localLogged: localLoggedOn(state, date),
    aitopLogged: aitopLoggedOn(items, date),
    plannable,
    buffer: rest ? 0 : GOAL.dailyMax - GOAL.dailyHours,
    over: !rest && planned > GOAL.dailyMax,
    stretch: !rest && planned > GOAL.dailyHours && planned <= GOAL.dailyMax,
  };
}

/** 近 N 周实际填报工时的中位数，作为吞吐基线 */
export function baselineWeeklyHours(items: AitopItem[], weeks = RULES.baselineWeeks): number {
  const buckets = new Map<string, number>();
  const from = dayjs().subtract(weeks * 7, 'day');
  for (const item of items) {
    for (const r of item.manHours) {
      if (dayjs(r.workDate).isBefore(from)) continue;
      const key = dayjs(r.workDate).startOf('week').format('YYYY-MM-DD');
      buckets.set(key, (buckets.get(key) ?? 0) + r.hours);
    }
  }
  const values = [...buckets.values()].sort((a, b) => a - b);
  if (values.length === 0) return 0;
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
}

/** 近 N 个工作日里，有工时记录的天数占比 —— 数据质量，不是绩效 */
export function fillRate(items: AitopItem[], days = 14): { filled: number; total: number } {
  let filled = 0;
  let total = 0;
  for (let i = 1; i <= days; i++) {
    const d = dayjs().subtract(i, 'day');
    if (d.day() === 0 || d.day() === 6) continue;
    total++;
    if (aitopLoggedOn(items, d.format('YYYY-MM-DD')) > 0) filled++;
  }
  return { filled, total };
}

export function estimateCoverage(items: AitopItem[]): { withEstimate: number; total: number } {
  const total = items.length;
  const withEstimate = items.filter((i) => (i.planHours ?? 0) > 0 || (i.aiHours ?? 0) > 0).length;
  return { withEstimate, total };
}

export interface WipStatus {
  tasks: number;
  defects: number;
  overTask: boolean;
  overDefect: boolean;
}

export function wipStatus(state: BoardState, items: AitopItem[], date = today()): WipStatus {
  const byId = new Map(items.map((i) => [i.objectId, i]));
  let tasks = 0;
  let defects = 0;
  for (const [objectId, entry] of Object.entries(state.plan)) {
    if (entry.lane === 'resume' || !entryCoversDate(entry, date, state.restDays)) continue;
    const item = byId.get(objectId);
    if (!item || isClosed(item)) continue;
    if (isDefect(item)) defects++;
    else tasks++;
  }
  return {
    tasks,
    defects,
    overTask: tasks > RULES.wipTask,
    overDefect: defects > RULES.wipDefect,
  };
}

export interface PendingLog {
  date: string;
  objectId: string;
  key: string;
  name: string;
  local: number;
  remote: number;
  gap: number;
}

/** 本地记了但 AITOP 还没登记的缺口 —— 这就是「今天还没登的活」 */
export function pendingLogs(state: BoardState, items: AitopItem[]): PendingLog[] {
  const byId = new Map(items.map((i) => [i.objectId, i]));
  const out: PendingLog[] = [];
  for (const [date, perItem] of Object.entries(state.logs)) {
    for (const [objectId, local] of Object.entries(perItem)) {
      const item = byId.get(objectId);
      if (!item || local <= 0) continue;
      const remote = itemLoggedOn(item, date);
      const gap = Math.round((local - remote) * 10) / 10;
      if (gap <= 0) continue;
      out.push({ date, objectId, key: item.key, name: item.name, local, remote, gap });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export function setPlan(state: BoardState, objectId: string, patch: Partial<PlanEntry>): void {
  const prev = state.plan[objectId];
  state.plan[objectId] = {
    date: today(),
    appetite: 1,
    lane: 'backlog',
    bumpedCount: 0,
    ...prev,
    ...patch,
  };
}

export function setLocalLog(state: BoardState, date: string, objectId: string, hours: number): void {
  const bucket = (state.logs[date] ??= {});
  if (hours <= 0) delete bucket[objectId];
  else bucket[objectId] = Math.round(hours * 10) / 10;
}

/** 插单：必须顶掉一条，被顶的进「待恢复」并留下 next-step 与交接单 */
export function interrupt(
  state: BoardState,
  incoming: { objectId: string; date: string; appetite: number; priority: Priority },
  bumpedObjectId: string,
  nextStep: string,
  extra: { triage?: TriageAnswers; score?: number; handoff?: Handoff } = {},
): void {
  const bumped = state.plan[bumpedObjectId];
  if (bumped) {
    state.plan[bumpedObjectId] = {
      ...bumped,
      lane: 'resume' as Lane,
      nextStep,
      handoff: extra.handoff ?? bumped.handoff,
      bumpedCount: bumped.bumpedCount + 1,
      bumpedAt: new Date().toISOString(),
    };
  }
  state.plan[incoming.objectId] = {
    date: incoming.date,
    appetite: incoming.appetite,
    lane: 'doing',
    priority: incoming.priority,
    bumpedCount: state.plan[incoming.objectId]?.bumpedCount ?? 0,
  };
  const record: InterruptRecord = {
    date: incoming.date,
    at: new Date().toISOString(),
    incomingId: incoming.objectId,
    bumpedId: bumpedObjectId,
    appetite: incoming.appetite,
    priority: incoming.priority,
    triage: extra.triage ?? {
      production: false,
      blocksOthers: false,
      hardDeadline: false,
      onlyMe: false,
      deferrable: false,
    },
    score: extra.score ?? 0,
    overrode: false,
  };
  state.interrupts.push(record);
}

export function interruptsOn(state: BoardState, date: string): InterruptRecord[] {
  return state.interrupts.filter((r) => r.date === date);
}

const round1 = (v: number): number => Math.round(v * 10) / 10;

export interface WeekPoint {
  weekStart: string;
  label: string;
  planned: number;
  aitop: number;
  local: number;
  interrupts: number;
}

export function weekSeries(
  state: BoardState,
  items: AitopItem[],
  anchor: string,
  weeks = 8,
): WeekPoint[] {
  const out: WeekPoint[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const days = weekDays(dayjs(anchor).subtract(i * 7, 'day').format('YYYY-MM-DD'));
    out.push({
      weekStart: days[0]!,
      label: dayjs(days[0]).format('MM-DD'),
      planned: round1(days.reduce((s, d) => s + dayLoad(state, items, d).planned, 0)),
      aitop: round1(days.reduce((s, d) => s + aitopLoggedOn(items, d), 0)),
      local: round1(days.reduce((s, d) => s + localLoggedOn(state, d), 0)),
      interrupts: state.interrupts.filter((r) => days.includes(r.date)).length,
    });
  }
  return out;
}

export interface ReviewStats {
  /** 近 4 周 (AITOP 实际 − 计划) / 计划 的平均偏差，null 表示没有计划可比 */
  planDeviation: number | null;
  interruptsThisWeek: number;
  interruptsAvg: number;
  /** 本周排超 10h 软上限的天数 */
  overMaxDays: number;
}

/** 每周只复盘三个数：计划偏差、插单次数、超 10h 的天数 */
export function reviewStats(state: BoardState, items: AitopItem[], anchor: string): ReviewStats {
  const series = weekSeries(state, items, anchor, 4);
  const withPlan = series.filter((w) => w.planned > 0);
  const planDeviation = withPlan.length
    ? withPlan.reduce((s, w) => s + (w.aitop - w.planned) / w.planned, 0) / withPlan.length
    : null;
  const current = series[series.length - 1];
  const now = today();
  return {
    planDeviation: planDeviation === null ? null : Math.round(planDeviation * 100) / 100,
    interruptsThisWeek: current?.interrupts ?? 0,
    interruptsAvg: round1(series.reduce((s, w) => s + w.interrupts, 0) / Math.max(1, series.length)),
    overMaxDays: weekDays(anchor).filter((d) => d <= now && dayLoad(state, items, d).over).length,
  };
}

export interface ReconcileRow {
  date: string;
  objectId: string;
  key: string;
  name: string;
  local: number;
  remote: number;
  gap: number;
  /** 当天或次日写回算高置信，隔太久凭记忆补的算低置信 */
  fresh: boolean;
  ageDays: number;
}

/** 本地登记 vs AITOP 登记的对账表 */
export function reconciliation(state: BoardState, items: AitopItem[]): ReconcileRow[] {
  const byId = new Map(items.map((i) => [i.objectId, i]));
  const now = dayjs();
  const rows: ReconcileRow[] = [];
  for (const [date, perItem] of Object.entries(state.logs)) {
    for (const [objectId, local] of Object.entries(perItem)) {
      const item = byId.get(objectId);
      if (!item || local <= 0) continue;
      const remote = itemLoggedOn(item, date);
      const ageDays = Math.max(0, now.diff(dayjs(date), 'day'));
      rows.push({
        date,
        objectId,
        key: item.key,
        name: item.name,
        local,
        remote,
        gap: round1(local - remote),
        fresh: ageDays <= RULES.reconcileFreshDays,
        ageDays,
      });
    }
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date));
}

export interface HeatCell {
  date: string;
  /** AITOP 已登记 */
  hours: number;
  /** 本地登记 */
  local: number;
}

/** 近 N 周每日工时，供热力图用 */
export function hoursHeatmap(state: BoardState, items: AitopItem[], weeks = 12): HeatCell[] {
  const remote = new Map<string, number>();
  for (const item of items) {
    for (const r of item.manHours) remote.set(r.workDate, (remote.get(r.workDate) ?? 0) + r.hours);
  }
  const end = dayjs();
  const start = end.subtract(weeks * 7 - 1, 'day');
  const out: HeatCell[] = [];
  for (let d = start; !d.isAfter(end); d = d.add(1, 'day')) {
    const date = d.format('YYYY-MM-DD');
    out.push({ date, hours: round1(remote.get(date) ?? 0), local: round1(localLoggedOn(state, date)) });
  }
  return out;
}

export interface TypeSlice {
  name: string;
  hours: number;
  share: number;
}

/** 近 N 周工时按事项类型分布 —— 看时间花在哪，不做绩效排名 */
export function typeDistribution(items: AitopItem[], weeks = 4): TypeSlice[] {
  const from = dayjs().subtract(weeks * 7, 'day');
  const buckets = new Map<string, number>();
  let total = 0;
  for (const item of items) {
    let sum = 0;
    for (const r of item.manHours) if (!dayjs(r.workDate).isBefore(from)) sum += r.hours;
    if (sum <= 0) continue;
    const name = item.itemType || '未分类';
    buckets.set(name, (buckets.get(name) ?? 0) + sum);
    total += sum;
  }
  return [...buckets.entries()]
    .map(([name, hours]) => ({ name, hours: round1(hours), share: total ? hours / total : 0 }))
    .sort((a, b) => b.hours - a.hours);
}

export interface PlanAlert {
  objectId: string;
  item: AitopItem;
  entry: PlanEntry;
  days: number;
}

const hasHoursOn = (state: BoardState, item: AitopItem, date: string, objectId: string): boolean =>
  itemLoggedOn(item, date) > 0 || (state.logs[date]?.[objectId] ?? 0) > 0;

/** 被顶升级：被顶次数太多或躺太久还没恢复 */
export function bumpedAlerts(state: BoardState, items: AitopItem[], now = today()): PlanAlert[] {
  const byId = new Map(items.map((i) => [i.objectId, i]));
  const out: PlanAlert[] = [];
  for (const [objectId, entry] of Object.entries(state.plan)) {
    if (entry.lane !== 'resume') continue;
    const item = byId.get(objectId);
    if (!item || isClosed(item)) continue;
    const days = entry.bumpedAt ? Math.max(0, dayjs(now).diff(dayjs(entry.bumpedAt), 'day')) : 0;
    if (entry.bumpedCount >= RULES.bumpEscalateCount || days > RULES.bumpEscalateDays) {
      out.push({ objectId, item, entry, days });
    }
  }
  return out.sort((a, b) => b.days - a.days);
}

/** 某天已排但完全没有工时登记的条目 —— 当天记最准，隔天补记会失真 */
export function unloggedEntries(state: BoardState, items: AitopItem[], date = today()): PlanAlert[] {
  const byId = new Map(items.map((i) => [i.objectId, i]));
  const out: PlanAlert[] = [];
  for (const [objectId, entry] of Object.entries(state.plan)) {
    if (entry.date !== date || entry.lane === 'resume') continue;
    const item = byId.get(objectId);
    if (!item || isClosed(item) || hasHoursOn(state, item, date, objectId)) continue;
    out.push({ objectId, item, entry, days: 0 });
  }
  return out;
}

/** 事项已经开了多少天：未关闭的算到现在，已关闭的按完成时刻封口 */
export function itemAgeDays(item: AitopItem, now = today()): number | null {
  const startRaw = item.actualStart || item.createdAt;
  if (!startRaw) return null;
  const from = dayjs(startRaw);
  if (!from.isValid()) return null;
  const to = isClosed(item) ? dayjs(item.actualEnd || item.updatedAt || now) : dayjs(now);
  if (!to.isValid()) return null;
  return Math.max(0, to.diff(from, 'day'));
}
