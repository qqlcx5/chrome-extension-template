import type { AitopItem, AitopManHour } from '@/types/aitop';

/** 统一规整工时到 1 位小数，避免浮点误差 */
export function roundHours(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.max(0, n) * 10) / 10;
}

/** 汇总远端按日工时明细 */
export function sumManHours(records?: AitopManHour[]): number {
  if (!records?.length) return 0;
  return roundHours(records.reduce((s, r) => s + (Number(r.hours) || 0), 0));
}

/** 某一天对 UI 生效的工时（本地有非零记录则优先取本地草稿，否则取远端） */
export function effectiveDayHours(
  item: Pick<AitopItem, 'objectId' | 'manHours'>,
  logs: Record<string, Record<string, number>> | undefined,
  date: string,
): number {
  const local = logs?.[date]?.[item.objectId] ?? 0;
  if (local > 0) return roundHours(local);
  const remote = (item.manHours ?? []).find((r) => r.workDate === date)?.hours ?? 0;
  return roundHours(remote);
}

/** 单条事项跨所有日期的合并总工时（本地覆盖远端同日值，绝不漏算也不重复累加） */
export function effectiveTotalHours(
  item: Pick<AitopItem, 'objectId' | 'manHours' | 'doneHours'>,
  logs: Record<string, Record<string, number>> | undefined,
): number {
  const dates = new Set<string>();
  const remoteMap = new Map<string, number>();

  for (const r of item.manHours ?? []) {
    if (r.workDate && r.hours > 0) {
      dates.add(r.workDate);
      remoteMap.set(r.workDate, Number(r.hours) || 0);
    }
  }
  for (const [date, bucket] of Object.entries(logs ?? {})) {
    if ((bucket?.[item.objectId] ?? 0) > 0) dates.add(date);
  }

  let total = 0;
  for (const date of dates) {
    const local = logs?.[date]?.[item.objectId] ?? 0;
    const remote = remoteMap.get(date) ?? 0;
    total += local > 0 ? local : remote;
  }

  if (total > 0) return roundHours(total);
  return item.doneHours != null && item.doneHours > 0 ? roundHours(item.doneHours) : 0;
}
