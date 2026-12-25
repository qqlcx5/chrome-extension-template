import dayjs from 'dayjs';
import type { AitopItem } from '@/types/aitop';
import { isClosed, itemLoggedOn, type ReconcileRow } from './plan';

export const MAX_DAILY_HOURS = 12;

interface TypeRule {
  typeKeys: string[];
  status: string;
  roleFields: string[];
}

/** 与 AITOP 页面登记工时的规则一致：类型 + 状态 + 角色字段三者都对上才能登 */
const TYPE_RULES: TypeRule[] = [
  { typeKeys: ['quexian'], status: '处理中', roleFields: ['repairUser'] },
  { typeKeys: ['rewu'], status: '进行中', roleFields: ['Head_of_development'] },
  {
    typeKeys: ['Daily_affairs', 'researchExplorationDailyAaffairs', 'serviceSupportDailyAaffairs'],
    status: '进行中',
    roleFields: ['headOfAffairs'],
  },
  {
    typeKeys: ['Review_type_transaction'],
    status: '进行中',
    roleFields: ['headOfAffairs', 'Countersigning_officer'],
  },
  { typeKeys: ['Feature', 'Product_demand'], status: '进行中', roleFields: ['productManagers'] },
];

export interface WriteCheck {
  ok: boolean;
  reason?: string;
}

/** 对账表的一行：缺口 + 能不能写回 */
export interface ReconcileItem extends ReconcileRow {
  check: WriteCheck;
  writing: boolean;
}

const fail = (reason: string): WriteCheck => ({ ok: false, reason });

/** 这个类型要写回工时必须处于哪个状态；类型本身不支持登记时返回 undefined */
export function requiredStatus(item: AitopItem): string | undefined {
  return TYPE_RULES.find((r) => item.itemTypeKey && r.typeKeys.includes(item.itemTypeKey))?.status;
}

/** 只差状态就能写回：这时给一条「扭转状态」的入口（已完结/已处理的单子绝不诱导重开） */
export function isStatusBlocked(item: AitopItem): boolean {
  if (isClosed(item)) return false;
  const need = requiredStatus(item);
  return !!need && item.status !== need;
}

/** 接口不校验，规则全在这里拦：写出去就是正式工时 */
export function checkWritable(item: AitopItem, jobNum: string, workDate: string, hours: number): WriteCheck {
  if (!item.itemTypeId) return fail('没取到事项类型 ID，无法登记');
  if (!workDate || dayjs(workDate).isAfter(dayjs(), 'day')) return fail('不能登记未来日期');
  if (!Number.isFinite(hours) || hours <= 0 || hours > MAX_DAILY_HOURS) {
    return fail(`工时需在 0–${MAX_DAILY_HOURS}h 之间`);
  }
  if (Math.abs(Math.round(hours * 10) - hours * 10) > 1e-6) return fail('工时最多一位小数');

  const rule = TYPE_RULES.find((r) => item.itemTypeKey && r.typeKeys.includes(item.itemTypeKey));
  if (!rule) return fail(`「${item.itemType}」不支持登记工时`);
  if (isClosed(item)) return fail(`事项已完结（${item.status}），无需再重开登记工时`);
  if (item.status !== rule.status) return fail(`状态需为「${rule.status}」，当前是「${item.status}」`);

  const me = jobNum.trim().toLowerCase();
  const inRole = rule.roleFields.some((f) =>
    (item.roleUsers?.[f] ?? []).some((u) => u.toLowerCase() === me),
  );
  if (!inRole) return fail('你不在这个事项的登记人里');

  return { ok: true };
}

/** 同一个人一天跨事项合计不超过 12h */
export function checkDailyTotal(
  items: AitopItem[],
  workDate: string,
  objectId: string,
  hours: number,
): WriteCheck {
  const others = items.reduce(
    (sum, it) => (it.objectId === objectId ? sum : sum + itemLoggedOn(it, workDate)),
    0,
  );
  const total = Math.round((others + hours) * 10) / 10;
  if (total > MAX_DAILY_HOURS) {
    return fail(`当天其他事项已登 ${others}h，加上这次 ${total}h 超过 ${MAX_DAILY_HOURS}h 上限`);
  }
  return { ok: true };
}
