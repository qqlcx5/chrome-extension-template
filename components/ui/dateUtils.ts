import { CalendarDate, parseDate, type DateValue } from '@internationalized/date';
import dayjs from 'dayjs';

export interface DateShortcut {
  label: string;
  value: () => string;
}

export interface DateRangeShortcut {
  label: string;
  value: () => [string, string];
}

export const WEEKDAY_LABELS_MON = ['一', '二', '三', '四', '五', '六', '日'];

/** 安全解析 'YYYY-MM-DD' 字符串为不可变 CalendarDate（零时区偏移） */
export function parseDateStr(str?: string | null): CalendarDate | undefined {
  if (!str) return undefined;
  const trimmed = str.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return undefined;
  try {
    return parseDate(trimmed);
  } catch {
    return undefined;
  }
}

/** 将 CalendarDate / DateValue 格式化为 'YYYY-MM-DD' */
export function formatDateVal(val?: DateValue | null): string {
  if (!val) return '';
  const y = String(val.year).padStart(4, '0');
  const m = String(val.month).padStart(2, '0');
  const d = String(val.day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayStr(): string {
  return dayjs().format('YYYY-MM-DD');
}

export function getDefaultDateShortcuts(): DateShortcut[] {
  return [
    { label: '今天', value: () => dayjs().format('YYYY-MM-DD') },
    { label: '明天', value: () => dayjs().add(1, 'day').format('YYYY-MM-DD') },
    {
      label: '下周一',
      value: () => {
        const d = dayjs();
        const offset = (8 - d.day()) % 7 || 7;
        return d.add(offset, 'day').format('YYYY-MM-DD');
      },
    },
    { label: '7 天后', value: () => dayjs().add(7, 'day').format('YYYY-MM-DD') },
  ];
}

export function getDefaultRangeShortcuts(): DateRangeShortcut[] {
  return [
    {
      label: '今天',
      value: () => {
        const t = dayjs().format('YYYY-MM-DD');
        return [t, t];
      },
    },
    {
      label: '本周',
      value: () => {
        const d = dayjs();
        const diffToMon = (d.day() + 6) % 7;
        const start = d.subtract(diffToMon, 'day');
        return [start.format('YYYY-MM-DD'), start.add(6, 'day').format('YYYY-MM-DD')];
      },
    },
    {
      label: '下周',
      value: () => {
        const d = dayjs();
        const offset = (8 - d.day()) % 7 || 7;
        const start = d.add(offset, 'day');
        return [start.format('YYYY-MM-DD'), start.add(6, 'day').format('YYYY-MM-DD')];
      },
    },
    {
      label: '近 7 天',
      value: () => [
        dayjs().subtract(6, 'day').format('YYYY-MM-DD'),
        dayjs().format('YYYY-MM-DD'),
      ],
    },
    {
      label: '本月',
      value: () => [
        dayjs().startOf('month').format('YYYY-MM-DD'),
        dayjs().endOf('month').format('YYYY-MM-DD'),
      ],
    },
  ];
}
