import type { AitopItem, PlanEntry } from '@/types/aitop';
import type { AgingInfo, AgingSeverity } from './flowMetrics';

/**
 * 每天基准 8h = 7h 排期 + 1h 插单缓冲槽（Heijunka 缓冲，避免 100% 满排被首个插单击穿）；
 * 最多 10h：8–10h 算吃弹性，超 10h 只警告不拦。
 */
export const GOAL = {
  dailyHours: 8,
  dailyPlannableHours: 7,
  interruptBufferHours: 1,
  dailyMax: 10,
} as const;

/** 已处理 / 已完成 / 已关闭：这些事的 status.type 仍是 InProgress，只能靠名字认 */
const DONE_STATUS = /已处理|已完成|已关闭|已取消|已解决|已拒绝|已验证|不予修复|已发布|已上线|已验收|已终止|已废弃|已归档|已驳回|已转出/;

const PENDING_STATUS = /待处理|未开始/;

const SEVERITY_WEIGHT: Record<string, number> = { 致命: 0, 严重: 1, 一般: 2, 轻微: 3 };
const SEVERITY_VALUE: Record<string, number> = { 致命: 100, 严重: 76, 一般: 48, 轻微: 26 };

export const PINS_STORAGE_KEY = 'aitop-board-priority-pins-v1';
export const PRESET_STORAGE_KEY = 'aitop-board-priority-preset-v1';

export type PriorityPresetKey = 'flow' | 'defect' | 'quick_clear';

export interface PriorityPresetMeta {
  key: PriorityPresetKey;
  label: string;
  desc: string;
  /** 缺陷相对任务的价值乘数 */
  defectMultiplier: number;
  /** WSPT 剩余工时分母指数：越大越偏向快速清尾 */
  effortExponent: number;
  /** 待处理（需先扭转状态）加分 */
  pendingBonus: number;
  /** 被插单顶出待恢复加分 */
  bumpedBonus: number;
}

export const PRIORITY_PRESETS: Record<PriorityPresetKey, PriorityPresetMeta> = {
  flow: {
    key: 'flow',
    label: '均衡心流',
    desc: '兼顾严重度、EEVDF 抗饿死与短耗时收尾，适合日常稳态推进',
    defectMultiplier: 1.15,
    effortExponent: 0.75,
    pendingBonus: 12,
    bumpedBonus: 22,
  },
  defect: {
    key: 'defect',
    label: '缺陷优先',
    desc: '显著拉高缺陷与高危单权重，适合线上救火或回归清零日',
    defectMultiplier: 1.65,
    effortExponent: 0.65,
    pendingBonus: 10,
    bumpedBonus: 20,
  },
  quick_clear: {
    key: 'quick_clear',
    label: '快速清尾',
    desc: '强化标准 WSPT（价值 ÷ 剩余工时），优先收割短工时快收尾项降 WIP',
    defectMultiplier: 1.05,
    effortExponent: 1.0,
    pendingBonus: 14,
    bumpedBonus: 18,
  },
};

export interface PriorityContext {
  /** 第 1 层：AMAN 人工置顶顺序（绝对优先） */
  pinnedIds?: readonly string[];
  /** 第 2 层：EEVDF 老化雷达（超过 P85 持续滞回阈值的事项自动获得优先调度资格） */
  agingMap?: ReadonlyMap<string, Pick<AgingInfo, 'isAging' | 'agingDays' | 'p85Threshold' | 'severity'>>;
  /** 3 套有观点的预设之一（均衡心流 / 缺陷优先 / 快速清尾） */
  preset?: PriorityPresetKey;
  /** 本地排期映射（用于识别被顶待恢复 lane === 'resume' 与 bumpedCount） */
  planMap?: Readonly<Record<string, Pick<PlanEntry, 'lane' | 'bumpedCount' | 'date'>>>;
}

export interface PriorityEvaluation {
  /** 调度层级：0 = AMAN 置顶，1 = EEVDF 老化优先，2 = WSPT 常规队列 */
  tier: 0 | 1 | 2;
  pinned: boolean;
  pinIndex: number;
  eevdfEligible: boolean;
  agingSeverity: AgingSeverity;
  agingDays: number;
  /** 价值/严重度/状态综合分子（严守 PRD §2.1 无截止日期叙事，不含 planEnd 衰减分） */
  valueWeight: number;
  /** 严重度价值分项 */
  severityPart: number;
  /** EEVDF 老化分项（用于可视化拆解展示） */
  agingPart: number;
  /** 状态/推进度/被顶分项 */
  statePart: number;
  /** 有效剩余工时分母（小时） */
  effectiveHours: number;
  /** WSPT 分值：valueWeight / effectiveHours^effortExponent */
  wspt: number;
  /** 归一化紧迫度 [10..98]，用于象限与阶梯图坐标映射 */
  urgency: number;
}

const policyListeners = new Set<() => void>();
let memoryPinnedIds: string[] = [];
let memoryPreset: PriorityPresetKey = 'flow';

function notifyPolicyListeners(): void {
  for (const listener of policyListeners) {
    try {
      listener();
    } catch {
      /* ignore */
    }
  }
}

export function subscribePriorityPolicy(listener: () => void): () => void {
  policyListeners.add(listener);
  return () => {
    policyListeners.delete(listener);
  };
}

export function loadPinnedIds(): string[] {
  if (typeof localStorage === 'undefined') return [...memoryPinnedIds];
  try {
    const raw = localStorage.getItem(PINS_STORAGE_KEY);
    if (raw === null) return [...memoryPinnedIds];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      memoryPinnedIds = parsed.filter((x): x is string => typeof x === 'string');
      return [...memoryPinnedIds];
    }
    return [...memoryPinnedIds];
  } catch {
    return [...memoryPinnedIds];
  }
}

export function savePinnedIds(ids: readonly string[]): void {
  const unique = Array.from(new Set(ids.filter((x) => typeof x === 'string' && x.length > 0)));
  memoryPinnedIds = unique;
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(PINS_STORAGE_KEY, JSON.stringify(unique));
    } catch {
      /* ignore */
    }
  }
  notifyPolicyListeners();
}

export function loadPriorityPreset(): PriorityPresetKey {
  if (typeof localStorage === 'undefined') return memoryPreset;
  try {
    const raw = localStorage.getItem(PRESET_STORAGE_KEY);
    if (raw === 'flow' || raw === 'defect' || raw === 'quick_clear') {
      memoryPreset = raw;
      return raw;
    }
  } catch {
    /* ignore */
  }
  return memoryPreset;
}

export function savePriorityPreset(preset: PriorityPresetKey): void {
  memoryPreset = preset;
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(PRESET_STORAGE_KEY, preset);
    } catch {
      /* ignore */
    }
  }
  notifyPolicyListeners();
}

/** 在办：还得继续干的。搜索接口的 status 带 type，但「已处理」也是 InProgress，所以名字也要看 */
export function isOpen(item: AitopItem): boolean {
  if (item.statusType === 'Finished') return false;
  if (DONE_STATUS.test(item.status)) return false;
  if (item.statusType) return item.statusType === 'Start' || item.statusType === 'InProgress';
  return true;
}

/** 0 = 还没开工（要先扭状态才能登工时），1 = 已经在做 */
export function workStage(item: AitopItem): 0 | 1 {
  if (item.statusType === 'Start') return 0;
  return PENDING_STATUS.test(item.status) ? 0 : 1;
}

export function severityWeight(item: AitopItem): number {
  return SEVERITY_WEIGHT[item.severity ?? ''] ?? 2;
}

/** 还要干多久；没估时返回 null */
export function remainingHours(item: AitopItem): number | null {
  const estimate = item.planHours ?? item.aiHours ?? 0;
  if (estimate <= 0) return null;
  return Math.max(0, Math.round((estimate - (item.doneHours ?? 0)) * 10) / 10);
}

/**
 * 单脊柱优先级评估（全站唯一决策口径）：
 * - 第 1 层：`pinnedIds` AMAN 人工置顶顺序绝对优先
 * - 第 2 层：EEVDF 老化资格（超 P85 持续滞回阈值）自动提权防饿死
 * - 第 3 层：WSPT（价值/严重度/状态权重 ÷ 剩余工时^指数）
 * 严格遵循 PRD §2.1「无截止日期叙事」：不使用 planEnd 到期衰减分。
 */
export function evaluatePriority(item: AitopItem, ctx?: PriorityContext): PriorityEvaluation {
  const preset = PRIORITY_PRESETS[ctx?.preset ?? 'flow'];
  const pinIndex = ctx?.pinnedIds ? ctx.pinnedIds.indexOf(item.objectId) : -1;
  const pinned = pinIndex >= 0;

  const aging = ctx?.agingMap?.get(item.objectId);
  const eevdfEligible = !!aging?.isAging;
  const agingSeverity: AgingSeverity = aging?.severity ?? 'none';
  const agingDays = aging?.agingDays ?? 0;

  const defect = item.itemType.includes('缺陷');
  const rawSev = SEVERITY_VALUE[item.severity ?? ''] ?? (defect ? 54 : 40);
  const severityPart = Math.round(rawSev * (defect ? preset.defectMultiplier : 1));

  const entry = ctx?.planMap?.[item.objectId];
  let statePart = 0;
  if (entry?.lane === 'resume') {
    statePart += preset.bumpedBonus + Math.min(16, (entry.bumpedCount || 1) * 5);
  } else if (workStage(item) === 0) {
    statePart += preset.pendingBonus;
  }
  if (item.planHours && item.planHours > 0 && item.doneHours && item.doneHours > 0) {
    statePart += Math.min(12, Math.round((item.doneHours / item.planHours) * 12));
  }

  const agingPart =
    agingSeverity === 'decide_now'
      ? 36
      : agingSeverity === 'today_close'
        ? 24
        : agingSeverity === 'mild'
          ? 10
          : 0;

  const valueWeight = Math.max(10, severityPart + statePart);

  const rem = remainingHours(item);
  const effectiveHours = rem !== null && rem > 0 ? Math.max(0.5, rem) : 4;
  const wspt = Number((valueWeight / Math.pow(effectiveHours, preset.effortExponent)).toFixed(2));

  const tier: 0 | 1 | 2 = pinned ? 0 : eevdfEligible ? 1 : 2;

  // 归一化紧迫度 [12..98]，用于四象限矩阵与阶梯条展示
  const rawUrgency = Math.round(
    Math.min(55, severityPart * 0.42) +
      Math.min(28, agingPart * 0.78) +
      Math.min(20, statePart * 0.55),
  );
  const urgency = Math.max(12, Math.min(98, pinned ? Math.max(85, rawUrgency) : rawUrgency));

  return {
    tier,
    pinned,
    pinIndex,
    eevdfEligible,
    agingSeverity,
    agingDays,
    valueWeight,
    severityPart,
    agingPart,
    statePart,
    effectiveHours,
    wspt,
    urgency,
  };
}

/**
 * 全站唯一排序比较器：
 * 1. pinnedIds 人工置顶顺序绝对优先
 * 2. EEVDF 老化资格（超 P85 持续滞回阈值）优先于常规项（同为老化项时 decide_now > today_close，再按 WSPT）
 * 3. WSPT（价值/严重度权重 ÷ 剩余工时）降序，其次高价值、短剩余工时、稳定 objectId
 */
export function compareByDecisionSpine(a: AitopItem, b: AitopItem, ctx?: PriorityContext): number {
  const ea = evaluatePriority(a, ctx);
  const eb = evaluatePriority(b, ctx);

  // Layer 1: AMAN pinnedIds absolute precedence
  if (ea.pinned !== eb.pinned) return ea.pinned ? -1 : 1;
  if (ea.pinned && eb.pinned) return ea.pinIndex - eb.pinIndex;

  // Layer 2: EEVDF Anti-Starvation eligibility
  if (ea.eevdfEligible !== eb.eevdfEligible) return ea.eevdfEligible ? -1 : 1;
  if (ea.eevdfEligible && eb.eevdfEligible) {
    const aCritical = ea.agingSeverity === 'decide_now' ? 0 : 1;
    const bCritical = eb.agingSeverity === 'decide_now' ? 0 : 1;
    if (aCritical !== bCritical) return aCritical - bCritical;
    if (ea.wspt !== eb.wspt) return eb.wspt - ea.wspt;
    if (ea.agingDays !== eb.agingDays) return eb.agingDays - ea.agingDays;
  }

  // Layer 3: WSPT (Weighted Shortest Processing Time)
  if (ea.wspt !== eb.wspt) return eb.wspt - ea.wspt;
  if (ea.valueWeight !== eb.valueWeight) return eb.valueWeight - ea.valueWeight;
  if (ea.effectiveHours !== eb.effectiveHours) return ea.effectiveHours - eb.effectiveHours;

  return a.objectId.localeCompare(b.objectId);
}

/** 使用单脊柱引擎对事项数组返回排序副本 */
export function sortByDecisionSpine(items: readonly AitopItem[], ctx?: PriorityContext): AitopItem[] {
  return [...items].sort((a, b) => compareByDecisionSpine(a, b, ctx));
}

/** 先做谁：兼容旧调用签名，底层统一走单脊柱 EEVDF + WSPT 引擎 */
export function compareForWork(a: AitopItem, b: AitopItem, ctx?: PriorityContext): number {
  return compareByDecisionSpine(a, b, ctx);
}

export interface Clearance {
  count: number;
  /** 剩余估时合计 */
  hours: number;
  /** 没估时、算不进工时合计的条数 */
  noEstimate: number;
  /** 其中还没开工、需要先扭转状态的条数 */
  pendingCount: number;
  /** 按每天有效排期工时算，还要多少个工作日 */
  workdays: number;
}

export function clearanceForecast(items: AitopItem[], dailyHours = GOAL.dailyHours): Clearance {
  let hours = 0;
  let noEstimate = 0;
  let pendingCount = 0;
  for (const item of items) {
    if (workStage(item) === 0) pendingCount++;
    const rest = remainingHours(item);
    if (rest === null) {
      noEstimate++;
      continue;
    }
    hours += rest;
  }
  hours = Math.round(hours * 10) / 10;
  return {
    count: items.length,
    hours,
    noEstimate,
    pendingCount,
    workdays: hours > 0 ? Math.ceil(hours / dailyHours) : 0,
  };
}

export type ProgressTone = 'ok' | 'warn' | 'bad';

export interface TodayProgress {
  planned: number;
  logged: number;
  target: number;
  max: number;
  /** 还差多少才排满 */
  short: number;
  under: boolean;
  /** 8–10h：在吃弹性 */
  stretch: boolean;
  /** 超 10h 软上限 */
  over: boolean;
  tone: ProgressTone;
}

/** 排期看 planned，8h 是目标、10h 是软上限；只警告不拦 */
export function todayProgress(planned: number, logged: number, rest = false): TodayProgress {
  const target = rest ? 0 : GOAL.dailyHours;
  const max = rest ? 0 : GOAL.dailyMax;
  const short = Math.max(0, Math.round((target - planned) * 10) / 10);
  const over = max > 0 && planned > max;
  const stretch = !over && target > 0 && planned > target;
  return {
    planned,
    logged,
    target,
    max,
    short,
    under: target > 0 && planned < target,
    stretch,
    over,
    tone: over ? 'bad' : stretch || (target > 0 && planned < target) ? 'warn' : 'ok',
  };
}

/** 排序理由：给「下一条该做谁」和卡片上的标签用 */
export function workReasons(item: AitopItem, ctx?: PriorityContext): string[] {
  const reasons: string[] = [];
  const ev = evaluatePriority(item, ctx);
  if (ev.pinned) reasons.push(`人工置顶 #${ev.pinIndex + 1}`);
  if (ev.eevdfEligible) {
    reasons.push(
      ev.agingSeverity === 'decide_now'
        ? `EEVDF 老化告警（已 ${ev.agingDays}d，需此刻决策）`
        : `EEVDF 老化优先（已 ${ev.agingDays}d 超 P85）`,
    );
  }
  const entry = ctx?.planMap?.[item.objectId];
  if (entry?.lane === 'resume') {
    reasons.push(`被顶待恢复（${entry.bumpedCount || 1} 次）`);
  } else if (workStage(item) === 0) {
    reasons.push('待处理，先扭转状态');
  }
  const severity = item.severity;
  if (severity === '致命' || severity === '严重') reasons.push(severity);
  const rest = remainingHours(item);
  if (rest !== null && rest <= 2) reasons.push(`剩 ${rest}h 就能收尾`);
  return reasons.slice(0, 4);
}
