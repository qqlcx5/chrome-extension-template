import dayjs from 'dayjs';
import type { AitopItem, AitopRole } from '@/types/aitop';

type Row = Record<string, any>;

const isObj = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);

const day = (v: unknown): string | undefined => {
  if (typeof v === 'number' && v > 0) return dayjs(v).format('YYYY-MM-DD');
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  return undefined;
};

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

const firstLabel = (v: unknown): string | undefined => {
  if (Array.isArray(v)) {
    const x = v[0];
    if (x == null) return undefined;
    return typeof x === 'object' ? (x.label ?? x.name ?? x.value) : String(x);
  }
  return typeof v === 'string' ? v : undefined;
};

const nameOf = (v: unknown): string | undefined => {
  if (typeof v === 'string') return v;
  if (isObj(v)) return v.name ?? v.label ?? v.key;
  return undefined;
};

/** 登记工时权限用到的角色字段 */
const ROLE_FIELDS = [
  'repairUser',
  'Head_of_development',
  'headOfAffairs',
  'Countersigning_officer',
  'productManagers',
];

const usernames = (v: unknown): string[] => {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => (isObj(x) ? (x.username ?? x.name ?? x.value) : x))
    .filter((x): x is string => typeof x === 'string' && !!x);
};

/** 搜索接口的一行：基础字段在行上，自定义字段在 values 里；工时明细要另取 */
export function normalizeItem(row: Row, role: AitopRole): AitopItem {
  const v: Row = isObj(row.values) ? row.values : {};
  return {
    objectId: String(row.objectId ?? row.id ?? ''),
    key: String(row.key ?? ''),
    name: String(row.name ?? row.key ?? ''),
    itemType: nameOf(row.itemType) ?? '未知',
    status: nameOf(row.status) ?? '未知',
    statusId: isObj(row.status) ? (row.status.objectId as string | undefined) : undefined,
    statusType: isObj(row.status) ? (row.status.type as string | undefined) : undefined,
    createdAt: typeof row.createdAt === 'string' ? row.createdAt : undefined,
    updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : undefined,
    role,
    planHours: num(v.PlanTime),
    doneHours: num(v.Completion_time),
    aiHours: num(v.AiEstimatedHours),
    workloadDays: num(v.Workload_estimation),
    planStart: day(v.PlanStartTime),
    planEnd: day(v.Planned_completion_time ?? v.PlanFinishTime),
    actualStart: day(v.Actual_start_time),
    actualEnd: day(v.Actual_completion_time ?? v.Actual_end_time),
    severity: firstLabel(v.Orderofeverity),
    defectType: firstLabel(v.Defect_type),
    version: firstLabel(v.CustomVersion),
    itemTypeId: isObj(row.itemType) ? (row.itemType.objectId as string | undefined) : undefined,
    itemTypeKey: isObj(row.itemType) ? (row.itemType.key as string | undefined) : undefined,
    roleUsers: Object.fromEntries(
      ROLE_FIELDS.map((f) => [f, usernames(v[f])] as const).filter(([, list]) => list.length > 0),
    ),
    manHours: [],
    syncedAt: new Date().toISOString(),
  };
}
