const DAY_NAMES = [
  '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十',
];

const TERMS = [
  '小寒', '大寒', '立春', '雨水', '惊蛰', '春分', '清明', '谷雨',
  '立夏', '小满', '芒种', '夏至', '小暑', '大暑', '立秋', '处暑',
  '白露', '秋分', '寒露', '霜降', '立冬', '小雪', '大雪', '冬至',
];

/** 1900-2100 年节气偏移表（分钟），配合回归公式算节气日 */
const TERM_MINUTES = [
  0, 21208, 42467, 63836, 85337, 107014, 128867, 150921,
  173149, 195551, 218072, 240693, 263343, 285989, 308563, 330994,
  353350, 375494, 397447, 419210, 440795, 462224, 483532, 504758,
];

let formatter: Intl.DateTimeFormat | null = null;
try {
  formatter = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'long', day: 'numeric' });
} catch {
  formatter = null;
}

function termDay(year: number, n: number): number {
  const ms = 31556925974.7 * (year - 1900) + TERM_MINUTES[n]! * 60000 + Date.UTC(1900, 0, 6, 2, 5);
  return new Date(ms).getUTCDate();
}

function solarTerm(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  if (!y || !m || !d) return '';
  const n = (m - 1) * 2;
  if (termDay(y, n) === d) return TERMS[n]!;
  if (termDay(y, n + 1) === d) return TERMS[n + 1]!;
  return '';
}

/** 日历格子第二行：节气优先，其次农历初一显示月名，其余显示农历日 */
export function lunarLabel(date: string): string {
  const term = solarTerm(date);
  if (term) return term;
  if (!formatter) return '';
  const parts = formatter.formatToParts(new Date(`${date}T12:00:00`));
  const month = parts.find((p) => p.type === 'month')?.value ?? '';
  const day = Number(parts.find((p) => p.type === 'day')?.value ?? 0);
  if (!day) return '';
  return day === 1 ? month : (DAY_NAMES[day - 1] ?? '');
}
