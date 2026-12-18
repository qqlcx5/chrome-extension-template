import dayjs from 'dayjs';
import type { AitopItem } from '@/types/aitop';
import { isClosed, isDefect } from './plan';

export interface CalibrationProfile {
  defectFactor: number | null;
  defectSamples: number;
  taskFactor: number | null;
  taskSamples: number;
}

export interface CalibratedEstimate {
  rawHours: number;
  calibratedHours: number;
  factor: number | null;
  sampleCount: number;
}

export type AgingSeverity = 'none' | 'mild' | 'today_close' | 'decide_now';

export type AgingRootCause =
  | 'normal'
  | 'near_threshold'
  | 'stalled_no_log'
  | 'high_severity_overdue'
  | 'long_wip';

export interface AgingInfo {
  agingDays: number;
  p85Threshold: number;
  /** 经持续超阈值滞回门限确认后的正式老化告警（避免刚过线闪烁） */
  isAging: boolean;
  /** 滞回缓冲天数：必须持续超过 P85 达到该天数才升级为正式告警 */
  hysteresisDays: number;
  /** 超过 P85 阈值的天数（未超过为 0） */
  overDays: number;
  /** 三级告警 + 正常：decide_now(需此刻决策) / today_close(今日收口处理) / mild(轻度老化) / none */
  severity: AgingSeverity;
  /** 中文分级标签（供暗舱显影与收口池直接展示） */
  severityLabel: string;
  /** 根因折叠键 */
  rootCause: AgingRootCause;
  /** 根因折叠中文说明 */
  rootCauseLabel: string;
  /** 距上次工时登记的天数（无登记记录则为 null） */
  daysSinceLastLog: number | null;
}

export interface FoldedAgingGroup {
  severity: Exclude<AgingSeverity, 'none'>;
  severityLabel: string;
  rootCause: AgingRootCause;
  rootCauseLabel: string;
  objectIds: string[];
  count: number;
  maxAgingDays: number;
}

export interface AgingOptions {
  /** 可选自定义滞回天数，默认按 P85 阈值自适应（>=2 天） */
  hysteresisDays?: number;
}

export interface InsertForecastResult {
  insertHours: number;
  existingPlannedHours: number;
  sampleWorkdays: number;
  avgDailyThroughput: number;
  p50Workdays: number;
  p85Workdays: number;
  p95Workdays: number;
  p50Date: string;
  p85Date: string;
  p95Date: string;
  replyText: string;
}

function median(values: number[]): number {
  if (values.length === 0) return 1;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

function totalLoggedOf(item: AitopItem): number {
  const fromLogs = item.manHours.reduce((s, r) => s + (r.hours > 0 ? r.hours : 0), 0);
  if (fromLogs > 0) return fromLogs;
  return item.doneHours && item.doneHours > 0 ? item.doneHours : 0;
}

/**
 * #2 Personal Estimation Calibration Factor:
 * Uses closed items from the last 120 days with both planHours and actual logged hours
 * to compute robust median inflation multipliers per work type.
 */
export function computeCalibrationProfile(
  items: AitopItem[],
  todayStr: string = dayjs().format('YYYY-MM-DD'),
): CalibrationProfile {
  const cutoff = dayjs(todayStr).subtract(120, 'day');
  const defectRatios: number[] = [];
  const taskRatios: number[] = [];

  for (const item of items) {
    if (!isClosed(item)) continue;
    if (item.updatedAt && dayjs(item.updatedAt).isBefore(cutoff)) continue;
    const plan = item.planHours ?? 0;
    const actual = totalLoggedOf(item);
    if (plan < 0.5 || actual < 0.5) continue;

    const ratio = Math.min(2.5, Math.max(0.6, actual / plan));
    if (isDefect(item)) defectRatios.push(ratio);
    else taskRatios.push(ratio);
  }

  return {
    defectFactor: defectRatios.length >= 3 ? Number(median(defectRatios).toFixed(2)) : null,
    defectSamples: defectRatios.length,
    taskFactor: taskRatios.length >= 3 ? Number(median(taskRatios).toFixed(2)) : null,
    taskSamples: taskRatios.length,
  };
}

export function suggestCalibratedHours(
  rawHours: number,
  defect: boolean,
  profile: CalibrationProfile,
): CalibratedEstimate {
  const factor = defect ? profile.defectFactor : profile.taskFactor;
  const sampleCount = defect ? profile.defectSamples : profile.taskSamples;
  if (!factor || Math.abs(factor - 1) < 0.08) {
    return { rawHours, calibratedHours: rawHours, factor, sampleCount };
  }
  const calibratedHours = Math.max(
    0.5,
    Math.min(24, Math.round(rawHours * factor * 2) / 2),
  );
  return { rawHours, calibratedHours, factor, sampleCount };
}

const AGING_SEVERITY_LABEL: Record<AgingSeverity, string> = {
  none: '流转正常',
  mild: '轻度老化',
  today_close: '今日收口处理',
  decide_now: '需此刻决策',
};

const AGING_SEVERITY_ORDER: Record<Exclude<AgingSeverity, 'none'>, number> = {
  decide_now: 0,
  today_close: 1,
  mild: 2,
};

/**
 * #4 Work Item Aging Radar (Little's Law / Kanban Flow Physics + ICU Hysteresis):
 * Computes historical P85 cycle time separately for defects & tasks,
 * applies sustained-threshold hysteresis to suppress borderline alarm flicker,
 * and attaches 3-tier severity + root-cause folding labels for dark-cockpit UI.
 */
export function computeAgingMap(
  items: AitopItem[],
  todayStr: string = dayjs().format('YYYY-MM-DD'),
  options?: AgingOptions,
): Map<string, AgingInfo> {
  const defectCycles: number[] = [];
  const taskCycles: number[] = [];

  for (const item of items) {
    if (!isClosed(item)) continue;
    const start = item.actualStart || item.manHours[0]?.workDate || item.createdAt;
    const end = item.actualEnd || item.manHours[item.manHours.length - 1]?.workDate || item.updatedAt;
    if (!start || !end) continue;
    const diff = dayjs(end).diff(dayjs(start), 'day');
    if (diff < 0 || diff > 90) continue;
    const days = Math.max(1, diff);
    if (isDefect(item)) defectCycles.push(days);
    else taskCycles.push(days);
  }

  const defectP85 = defectCycles.length >= 5 ? Math.max(2, Math.round(percentile(defectCycles, 85))) : 3;
  const taskP85 = taskCycles.length >= 5 ? Math.max(4, Math.round(percentile(taskCycles, 85))) : 7;

  const today = dayjs(todayStr);
  const result = new Map<string, AgingInfo>();

  for (const item of items) {
    if (isClosed(item)) continue;
    const inProgress =
      item.statusType === 'InProgress' || /进行中|处理中|修复中/.test(item.status);
    if (!inProgress) continue;

    const sortedLogs = item.manHours.length
      ? [...item.manHours].sort((a, b) => a.workDate.localeCompare(b.workDate))
      : [];
    const firstLogDate = sortedLogs[0]?.workDate;
    const lastLogDate = sortedLogs[sortedLogs.length - 1]?.workDate;
    const startAnchor = item.actualStart || firstLogDate || item.updatedAt || item.createdAt;
    if (!startAnchor) continue;

    const agingDays = Math.max(0, today.diff(dayjs(startAnchor), 'day'));
    const defect = isDefect(item);
    const p85Threshold = defect ? defectP85 : taskP85;
    const overDays = Math.max(0, agingDays - p85Threshold);
    const hysteresisDays = Math.max(
      1,
      options?.hysteresisDays ?? Math.max(2, Math.ceil(p85Threshold * 0.25)),
    );
    const criticalOverDays = Math.max(hysteresisDays + 1, Math.ceil(p85Threshold * 0.6));
    const daysSinceLastLog = lastLogDate ? Math.max(0, today.diff(dayjs(lastLogDate), 'day')) : null;
    const highSeverityDefect = defect && (item.severity === '致命' || item.severity === '严重');

    let severity: AgingSeverity = 'none';
    if (overDays >= criticalOverDays || (highSeverityDefect && overDays >= hysteresisDays)) {
      severity = 'decide_now';
    } else if (overDays >= hysteresisDays) {
      severity = 'today_close';
    } else if (agingDays >= p85Threshold) {
      severity = 'mild';
    }

    const isAging = severity === 'today_close' || severity === 'decide_now';

    let rootCause: AgingRootCause = 'normal';
    let rootCauseLabel = '流转正常';
    if (severity === 'mild') {
      rootCause = 'near_threshold';
      rootCauseLabel = '临近/初超 P85（滞回观察中）';
    } else if (isAging) {
      if (highSeverityDefect) {
        rootCause = 'high_severity_overdue';
        rootCauseLabel = '高危缺陷持续滞留';
      } else if (daysSinceLastLog === null || daysSinceLastLog >= 3) {
        rootCause = 'stalled_no_log';
        rootCauseLabel = '连续多日无工时推进';
      } else {
        rootCause = 'long_wip';
        rootCauseLabel = '在办周期持续超历史 P85';
      }
    }

    result.set(item.objectId, {
      agingDays,
      p85Threshold,
      isAging,
      hysteresisDays,
      overDays,
      severity,
      severityLabel: AGING_SEVERITY_LABEL[severity],
      rootCause,
      rootCauseLabel,
      daysSinceLastLog,
    });
  }

  return result;
}

/**
 * 将老化雷达结果按「严重等级 + 根因」折叠汇总，供暗舱显影与今日收口池使用。
 */
export function foldAgingByRootCause(agingMap: ReadonlyMap<string, AgingInfo>): FoldedAgingGroup[] {
  const buckets = new Map<string, FoldedAgingGroup>();

  for (const [objectId, info] of agingMap.entries()) {
    if (info.severity === 'none') continue;
    const key = `${info.severity}::${info.rootCause}`;
    const existing = buckets.get(key);
    if (existing) {
      existing.objectIds.push(objectId);
      existing.count += 1;
      existing.maxAgingDays = Math.max(existing.maxAgingDays, info.agingDays);
    } else {
      buckets.set(key, {
        severity: info.severity,
        severityLabel: info.severityLabel,
        rootCause: info.rootCause,
        rootCauseLabel: info.rootCauseLabel,
        objectIds: [objectId],
        count: 1,
        maxAgingDays: info.agingDays,
      });
    }
  }

  return Array.from(buckets.values()).sort((a, b) => {
    const sevDiff = AGING_SEVERITY_ORDER[a.severity] - AGING_SEVERITY_ORDER[b.severity];
    if (sevDiff !== 0) return sevDiff;
    return b.count - a.count || b.maxAgingDays - a.maxAgingDays;
  });
}

function advanceWorkdays(startDateStr: string, workdays: number, restDaySet: Set<string>): string {
  let cursor = dayjs(startDateStr);
  let remaining = Math.max(1, workdays);
  let guard = 0;
  while (remaining > 0 && guard < 180) {
    const ds = cursor.format('YYYY-MM-DD');
    const dow = cursor.day();
    if (dow !== 0 && dow !== 6 && !restDaySet.has(ds)) {
      remaining -= 1;
      if (remaining === 0) return ds;
    }
    cursor = cursor.add(1, 'day');
    guard += 1;
  }
  return cursor.format('YYYY-MM-DD');
}

/**
 * #5 Monte Carlo Insert-Order Probability Forecast:
 * Simulates 1,000 completions based on the user's empirical daily effective hours
 * over the past 45 days to answer "If I take this Xh task, when will it actually land?"
 */
export function runInsertForecast(params: {
  items: AitopItem[];
  existingPlannedHours: number;
  insertHours: number;
  restDays: string[];
  todayStr?: string;
  simulations?: number;
}): InsertForecastResult {
  const todayStr = params.todayStr || dayjs().format('YYYY-MM-DD');
  const cutoff = dayjs(todayStr).subtract(45, 'day').format('YYYY-MM-DD');
  const dailyTotals = new Map<string, number>();

  for (const item of params.items) {
    for (const r of item.manHours) {
      if (r.workDate >= cutoff && r.workDate <= todayStr && r.hours > 0) {
        dailyTotals.set(r.workDate, (dailyTotals.get(r.workDate) ?? 0) + r.hours);
      }
    }
  }

  const empiricalDays = Array.from(dailyTotals.values()).filter((h) => h >= 2 && h <= 14);
  const throughputPool =
    empiricalDays.length >= 5 ? empiricalDays : [5.5, 6.0, 6.5, 6.5, 7.0, 7.5, 8.0];
  const avgDailyThroughput = Number(
    (throughputPool.reduce((s, h) => s + h, 0) / throughputPool.length).toFixed(1),
  );

  const totalNeed = Math.max(0.5, params.existingPlannedHours + params.insertHours);
  const trials = params.simulations ?? 1000;
  const simulatedWorkdays: number[] = [];

  // Deterministic LCG PRNG so identical inputs produce stable, flicker-free forecasts
  let seed = Math.round(totalNeed * 100) + throughputPool.length * 997 + 1337;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  for (let t = 0; t < trials; t++) {
    let rem = totalNeed;
    let days = 0;
    while (rem > 0.01 && days < 120) {
      const idx = Math.floor(nextRand() * throughputPool.length);
      const daily = throughputPool[idx] ?? 6.5;
      rem -= daily;
      days += 1;
    }
    simulatedWorkdays.push(days);
  }

  const p50Workdays = Math.max(1, percentile(simulatedWorkdays, 50));
  const p85Workdays = Math.max(p50Workdays, percentile(simulatedWorkdays, 85));
  const p95Workdays = Math.max(p85Workdays, percentile(simulatedWorkdays, 95));

  const restSet = new Set(params.restDays);
  const p50Date = advanceWorkdays(todayStr, p50Workdays, restSet);
  const p85Date = advanceWorkdays(todayStr, p85Workdays, restSet);
  const p95Date = advanceWorkdays(todayStr, p95Workdays, restSet);

  const replyText = [
    `【排期评估参考】新增插单约 ${params.insertHours}h（当前已有在排 ${params.existingPlannedHours}h，近 45 天日均有效产出 ${avgDailyThroughput}h/天）：`,
    `- 正常节奏（50% 概率）：预计 ${p50Date}（${p50Workdays} 个工作日）完成；`,
    `- 稳妥承诺（85% 概率）：建议对外排期 ${p85Date}（${p85Workdays} 个工作日）；`,
    `- 如需提前交付，建议协调暂缓或转出当前部分在排任务。`,
  ].join('\n');

  return {
    insertHours: params.insertHours,
    existingPlannedHours: params.existingPlannedHours,
    sampleWorkdays: empiricalDays.length,
    avgDailyThroughput,
    p50Workdays,
    p85Workdays,
    p95Workdays,
    p50Date,
    p85Date,
    p95Date,
    replyText,
  };
}
