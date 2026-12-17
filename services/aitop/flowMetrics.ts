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

export interface AgingInfo {
  agingDays: number;
  p85Threshold: number;
  isAging: boolean;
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

/**
 * #4 Work Item Aging Radar (Little's Law / Kanban Flow Physics):
 * Computes historical P85 cycle time separately for defects & tasks,
 * and flags active in-progress items exceeding P85 aging days.
 */
export function computeAgingMap(
  items: AitopItem[],
  todayStr: string = dayjs().format('YYYY-MM-DD'),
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

    const firstLogDate = item.manHours.length
      ? [...item.manHours].sort((a, b) => a.workDate.localeCompare(b.workDate))[0]?.workDate
      : undefined;
    const startAnchor = item.actualStart || firstLogDate || item.updatedAt || item.createdAt;
    if (!startAnchor) continue;

    const agingDays = Math.max(0, today.diff(dayjs(startAnchor), 'day'));
    const p85Threshold = isDefect(item) ? defectP85 : taskP85;
    result.set(item.objectId, {
      agingDays,
      p85Threshold,
      isAging: agingDays > p85Threshold,
    });
  }

  return result;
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
