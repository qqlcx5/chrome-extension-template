import dayjs from 'dayjs';
import { buildRuleContext, evaluateAdvice } from '@/services/qoderRules';
import type {
  DayOffsetKey,
  QoderAiCodeDailyTrend,
  QoderAiCodeOverview,
  QoderAiCodeRankingResponse,
  QoderAttribution,
  QoderAttributionItem,
  QoderBigModelCredits,
  QoderBurndownPoint,
  QoderCodeRoiAnalytics,
  QoderDailyPoint,
  QoderDailyTrendResponse,
  QoderDashboardData,
  QoderDaySnapshot,
  QoderFinOpsGovernance,
  QoderHeatmapResponse,
  QoderHourlyPoint,
  QoderJoinedOrg,
  QoderKpiStats,
  QoderModelStat,
  QoderOrgSharedUsages,
  QoderSessionStat,
  QoderSourceStat,
  QoderUsageHistoriesResponse,
  QoderUsageHistoryItem,
  QoderUser,
  QoderUserPlan,
  TimeRangeKey,
} from '@/types/qoder';

const BASE_URL = 'https://qoder.com';

export class QoderAuthError extends Error {
  constructor(message = '未登录 Qoder 账号或登录已过期') {
    super(message);
    this.name = 'QoderAuthError';
  }
}

async function fetchQoderJson<T>(path: string): Promise<T> {
  const url = path.startsWith('http') ? path : `${BASE_URL}${path}`;
  const res = await fetch(url, {
    method: 'GET',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
    },
  });

  if (res.status === 401 || res.status === 403) {
    throw new QoderAuthError('请先在浏览器中登录 Qoder 账号');
  }

  if (!res.ok) {
    throw new Error(`Qoder API 请求失败 (${res.status}): ${path}`);
  }

  const text = await res.text();
  if (!text) {
    throw new Error(`Qoder API 返回空响应: ${path}`);
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    // 如果被重定向到登录 HTML 页面
    if (text.includes('<!DOCTYPE') || text.includes('<html')) {
      throw new QoderAuthError('登录态失效，请重新登录 Qoder');
    }
    throw new Error(`Qoder API 响应解析失败: ${path}`);
  }
}

export function getRangeBounds(range: TimeRangeKey, dayStartHour = 0): { startTime: number; endTime: number; days: number } {
  const now = dayjs().subtract(dayStartHour, 'hour');
  const endOfToday = now.endOf('day').add(dayStartHour, 'hour').valueOf();

  if (range === 'yesterday') {
    const start = now.subtract(1, 'day').startOf('day').add(dayStartHour, 'hour');
    const end = start.add(1, 'day').subtract(1, 'ms');
    return { startTime: start.valueOf(), endTime: end.valueOf(), days: 1 };
  }

  if (range === 'day-before') {
    const start = now.subtract(2, 'day').startOf('day').add(dayStartHour, 'hour');
    const end = start.add(1, 'day').subtract(1, 'ms');
    return { startTime: start.valueOf(), endTime: end.valueOf(), days: 1 };
  }

  if (range === 'week') {
    const dow = now.day(); // 0=周日
    const monday = dow === 0 ? now.subtract(6, 'day').startOf('day') : now.subtract(dow - 1, 'day').startOf('day');
    const days = now.diff(monday, 'day') + 1;
    return { startTime: monday.add(dayStartHour, 'hour').valueOf(), endTime: endOfToday, days };
  }

  if (range === 'last-week') {
    const dow = now.day();
    const thisMonday = dow === 0 ? now.subtract(6, 'day').startOf('day') : now.subtract(dow - 1, 'day').startOf('day');
    const lastMonday = thisMonday.subtract(7, 'day').add(dayStartHour, 'hour');
    const lastSunday = thisMonday.add(dayStartHour, 'hour').subtract(1, 'ms');
    return { startTime: lastMonday.valueOf(), endTime: lastSunday.valueOf(), days: 7 };
  }

  if (range === 'month') {
    const start = now.startOf('month').add(dayStartHour, 'hour');
    const days = now.diff(now.startOf('month'), 'day') + 1;
    return { startTime: start.valueOf(), endTime: endOfToday, days };
  }

  if (range === 'last-month') {
    const start = now.subtract(1, 'month').startOf('month');
    const end = now.startOf('month').add(dayStartHour, 'hour').subtract(1, 'ms');
    const days = end.diff(start, 'day') + 1;
    return { startTime: start.add(dayStartHour, 'hour').valueOf(), endTime: end.valueOf(), days };
  }

  const dayMap: Record<'7d' | '30d' | '60d' | '90d', number> = {
    '7d': 7,
    '30d': 30,
    '60d': 60,
    '90d': 90,
  };
  const days = dayMap[range];
  const startTime = now.subtract(days - 1, 'day').startOf('day').add(dayStartHour, 'hour').valueOf();
  return { startTime, endTime: endOfToday, days };
}

export function countWorkdaysBetween(startMs: number, endMs: number): { workdays: number; calendarDays: number } {
  let cursor = dayjs(startMs).startOf('day').add(1, 'day'); // 从明天开始计算余下天数
  const end = dayjs(endMs).startOf('day');
  if (cursor.isAfter(end)) {
    return { workdays: 0, calendarDays: 0 };
  }

  let workdays = 0;
  let calendarDays = 0;
  while (!cursor.isAfter(end)) {
    calendarDays++;
    const day = cursor.day();
    if (day !== 0 && day !== 6) {
      workdays++;
    }
    cursor = cursor.add(1, 'day');
  }
  return { workdays, calendarDays };
}

async function fetchHistoriesByWindow(
  rangeStartMs: number,
  rangeEndMs: number,
  dayStartHour = 0,
  maxPages = 25,
): Promise<QoderUsageHistoryItem[]> {
  const logicalNow = dayjs().subtract(dayStartHour, 'hour');
  const startOf3Days = logicalNow.subtract(2, 'day').startOf('day').add(dayStartHour, 'hour').valueOf();
  const endOfDay = dayjs().endOf('day').valueOf();
  const fetchStart = Math.min(rangeStartMs, startOf3Days);
  const fetchEnd = Math.max(rangeEndMs, endOfDay);

  const allItems: QoderUsageHistoryItem[] = [];
  let page = 1;

  while (page <= maxPages) {
    const res = await fetchQoderJson<QoderUsageHistoriesResponse>(
      `/api/v1/me/usages/big_model_credits/histories?page=${page}&page_size=100&start_time=${fetchStart}&end_time=${fetchEnd}&order_by=begin_at&order=-1`,
    );
    const items = res.data || [];
    allItems.push(...items);

    const lastPage = res.page_result?.last_page || 1;
    if (page >= lastPage || items.length < 100) {
      break;
    }
    page++;
  }

  return allItems;
}

function computeMedian(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const midVal = sorted[mid] ?? 0;
  const prevVal = sorted[mid - 1] ?? midVal;
  return sorted.length % 2 !== 0 ? midVal : (prevVal + midVal) / 2;
}

/** 稳健离散度：1.4826 × MAD（小样本下退化为半极差），并用 baseline 比例兜底避免除零 */
function computeRobustSigma(samples: number[], baseline: number): number {
  const med = computeMedian(samples);
  const mad = computeMedian(samples.map((v) => Math.abs(v - med)));
  return Math.max(baseline * 0.3, 1.4826 * mad);
}

/** 低于该绝对消耗量一律不告警，避免基线极小时把零星调用判成异常 */
const MIN_ALERT_CREDITS_15M = 2;
const MIN_ALERT_CREDITS_1H = 5;

export type QoderBurnSeverity = 'none' | 'slow' | 'fast';

/**
 * SPC 双窗口判级：短/长窗口 z 值同时越限才算异常（等价 Google SRE 多窗口燃烧率）。
 * 长窗口定级、短窗口负责快速恢复，避免单窗口抖动误报。
 */
export function evaluateBurnSeverity(
  recent15m: number,
  recent1h: number,
  z15m: number,
  z1h: number,
  sigmaThreshold = 3,
): QoderBurnSeverity {
  if (recent15m < MIN_ALERT_CREDITS_15M || recent1h < MIN_ALERT_CREDITS_1H) return 'none';
  if (z15m >= sigmaThreshold && z1h >= sigmaThreshold) return 'fast';
  if (z15m >= sigmaThreshold - 1 && z1h >= sigmaThreshold - 1) return 'slow';
  return 'none';
}

/** NILM 式分解：按指定维度聚合消耗，输出占比与单次均价 */
function buildAttributionItems(
  histories: QoderUsageHistoryItem[],
  pick: (h: QoderUsageHistoryItem) => string,
  totalCredits: number,
  limit = 8,
): QoderAttributionItem[] {
  const map = new Map<string, { credits: number; calls: number; tokens: number }>();
  for (const h of histories) {
    const key = pick(h) || 'unknown';
    const cur = map.get(key) ?? { credits: 0, calls: 0, tokens: 0 };
    cur.credits += Number(h.credits) || 0;
    cur.calls += 1;
    cur.tokens += Number(h.total_tokens) || 0;
    map.set(key, cur);
  }

  return [...map.entries()]
    .map(([key, v]) => ({
      key,
      label: key,
      credits: v.credits,
      calls: v.calls,
      tokens: v.tokens,
      percentage: totalCredits > 0 ? (v.credits / totalCredits) * 100 : 0,
      avgCreditsPerCall: v.calls > 0 ? v.credits / v.calls : 0,
    }))
    .sort((a, b) => b.credits - a.credits)
    .slice(0, limit);
}

function buildTodayBreakdowns(histories: QoderUsageHistoryItem[]): {
  todayCredits: number;
  todayCalls: number;
  todayTokens: number;
  todayModelStats: QoderModelStat[];
  todaySourceStats: QoderSourceStat[];
  todayTopSessions: QoderSessionStat[];
  todayHourly: QoderHourlyPoint[];
} {
  let todayCredits = 0;
  let todayTokens = 0;
  const modelMap = new Map<string, { credits: number; calls: number; tokens: number; durationSec: number }>();
  const sourceMap = new Map<string, { credits: number; calls: number; tokens: number }>();
  const sessionMap = new Map<
    string,
    {
      credits: number;
      calls: number;
      tokens: number;
      models: Set<string>;
      sources: Set<string>;
      firstAt: number;
      lastAt: number;
    }
  >();
  const hourBuckets = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: `${String(hour).padStart(2, '0')}:00`,
    credits: 0,
    calls: 0,
  }));

  for (const item of histories) {
    const credits = Number(item.credits) || 0;
    const tokens = Number(item.total_tokens) || 0;
    const ts = item.begin_at || item.time || Date.now();
    todayCredits += credits;
    todayTokens += tokens;

    const modelName = item.model_category || 'Unknown';
    const durSec = Math.max(1, ((item.finish_at || ts) - ts) / 1000);
    const mEntry = modelMap.get(modelName) || { credits: 0, calls: 0, tokens: 0, durationSec: 0 };
    mEntry.credits += credits;
    mEntry.calls += 1;
    mEntry.tokens += tokens;
    mEntry.durationSec += durSec;
    modelMap.set(modelName, mEntry);

    const sourceName = item.source || 'Other';
    const sEntry = sourceMap.get(sourceName) || { credits: 0, calls: 0, tokens: 0 };
    sEntry.credits += credits;
    sEntry.calls += 1;
    sEntry.tokens += tokens;
    sourceMap.set(sourceName, sEntry);

    const sid = item.session_id || item.business_id || 'unknown';
    const ses = sessionMap.get(sid) || {
      credits: 0,
      calls: 0,
      tokens: 0,
      models: new Set<string>(),
      sources: new Set<string>(),
      firstAt: ts,
      lastAt: ts,
    };
    ses.credits += credits;
    ses.calls += 1;
    ses.tokens += tokens;
    ses.models.add(modelName);
    ses.sources.add(sourceName);
    ses.firstAt = Math.min(ses.firstAt, ts);
    ses.lastAt = Math.max(ses.lastAt, item.finish_at || ts);
    sessionMap.set(sid, ses);

    const h = dayjs(ts).hour();
    const bucket = hourBuckets[h];
    if (bucket) {
      bucket.credits += credits;
      bucket.calls += 1;
    }
  }

  const todayModelStats: QoderModelStat[] = Array.from(modelMap.entries())
    .map(([model, v]) => ({
      model,
      credits: v.credits,
      calls: v.calls,
      tokens: v.tokens,
      percentage: todayCredits > 0 ? (v.credits / todayCredits) * 100 : 0,
      avgCredits: v.calls > 0 ? v.credits / v.calls : 0,
      tokensPerCredit: v.credits > 0 ? Math.round(v.tokens / v.credits) : 0,
      tokensPerSecond: v.durationSec > 0 ? Math.round(v.tokens / v.durationSec) : 0,
      avgDurationSec: v.calls > 0 ? Math.round(v.durationSec / v.calls) : 0,
    }))
    .sort((a, b) => b.credits - a.credits);

  const todaySourceStats: QoderSourceStat[] = Array.from(sourceMap.entries())
    .map(([source, v]) => ({
      source,
      credits: v.credits,
      calls: v.calls,
      tokens: v.tokens,
      percentage: todayCredits > 0 ? (v.credits / todayCredits) * 100 : 0,
    }))
    .sort((a, b) => b.credits - a.credits);

  const todayTopSessions: QoderSessionStat[] = Array.from(sessionMap.entries())
    .map(([sessionId, v]) => ({
      sessionId,
      shortId: sessionId.slice(0, 8),
      credits: v.credits,
      calls: v.calls,
      tokens: v.tokens,
      percentage: todayCredits > 0 ? (v.credits / todayCredits) * 100 : 0,
      models: Array.from(v.models),
      sources: Array.from(v.sources),
      firstAt: v.firstAt,
      lastAt: v.lastAt,
    }))
    .sort((a, b) => b.credits - a.credits)
    .slice(0, 20);

  let cumulative = 0;
  const todayHourly: QoderHourlyPoint[] = hourBuckets.map((b) => {
    cumulative += b.credits;
    return {
      ...b,
      cumulativeCredits: cumulative,
    };
  });

  return {
    todayCredits,
    todayCalls: histories.length,
    todayTokens,
    todayModelStats,
    todaySourceStats,
    todayTopSessions,
    todayHourly,
  };
}

function buildDaySnapshot(
  key: DayOffsetKey,
  date: string,
  label: string,
  histories: QoderUsageHistoryItem[],
  elapsedMsToday: number,
  dayStartHour = 0,
): QoderDaySnapshot {
  const dayStartMs = dayjs(date).startOf('day').add(dayStartHour, 'hour').valueOf();
  let sameTimeCredits = 0;
  for (const item of histories) {
    const ts = item.begin_at || item.time || 0;
    if (ts - dayStartMs <= elapsedMsToday) {
      sameTimeCredits += Number(item.credits) || 0;
    }
  }
  // 异常检测（借鉴 agy-powertools：高耗单次 & 短间隔连发标红）
  // histories 默认按 begin_at 倒序排列
  const annotatedHistories: QoderUsageHistoryItem[] = histories.map((item, idx) => {
    const credits = Number(item.credits) || 0;
    const prevOlder = histories[idx + 1];
    const ts = item.begin_at || item.time || 0;
    const prevTs = prevOlder ? prevOlder.begin_at || prevOlder.time || 0 : 0;
    const gapSec = prevOlder ? Math.abs(ts - prevTs) / 1000 : 999;

    let anomalyReason: string | undefined;
    if (credits >= 25) {
      anomalyReason = `单次高耗 (${credits.toFixed(1)} cr)`;
    } else if (prevOlder && gapSec <= 15 && credits >= 5 && (prevOlder.credits || 0) >= 5) {
      anomalyReason = `短间隔高频 (${Math.round(gapSec)}s 连发)`;
    }

    if (anomalyReason) {
      return { ...item, isAnomaly: true, anomalyReason };
    }
    return item;
  });

  const b = buildTodayBreakdowns(annotatedHistories);
  return {
    key,
    date,
    label,
    credits: b.todayCredits,
    sameTimeCredits,
    calls: b.todayCalls,
    tokens: b.todayTokens,
    histories: annotatedHistories,
    modelStats: b.todayModelStats,
    sourceStats: b.todaySourceStats,
    topSessions: b.todayTopSessions,
    hourly: b.todayHourly,
  };
}

export async function fetchQoderDashboard(
  range: TimeRangeKey = '7d',
  options: { includeHeatmap?: boolean; dayStartHour?: number } = {},
): Promise<QoderDashboardData> {
  // 1. 先获取当前登录用户信息
  const user = await fetchQoderJson<QoderUser>('/api/v1/me');
  if (!user?.id) {
    throw new QoderAuthError('未获取到 Qoder 用户信息，请先登录');
  }

  const dayStartHour = Math.max(0, Math.min(6, options.dayStartHour ?? 0));
  const { startTime, endTime } = getRangeBounds(range, dayStartHour);

  // 2. 并行拉取核心接口（含 ai-code 代码产出与 ROI 度量接口）
  const startDayStr = dayjs(startTime).format('YYYY-MM-DD');
  const endDayStr = dayjs(endTime).format('YYYY-MM-DD');
  const [
    personalCreditsRes,
    orgJoinedRes,
    orgSharedRes,
    userPlanRes,
    dailyTrendRes,
    todayHistories,
    heatmapRes,
    aiOverviewRes,
    aiDailyRes,
    aiRankingRes,
  ] = await Promise.allSettled([
    fetchQoderJson<QoderBigModelCredits>('/api/v2/me/usages/big_model_credits'),
    fetchQoderJson<QoderJoinedOrg>('/api/v2/me/joinedOrganization'),
    fetchQoderJson<QoderOrgSharedUsages>('/api/v1/me/organization-shared-usages/big_model_credits'),
    fetchQoderJson<QoderUserPlan>('/api/v1/me/userplan'),
    fetchQoderJson<QoderDailyTrendResponse>(
      `/api/v1/me/cost-center/credits/daily-trend?userId=${encodeURIComponent(user.id)}&startTime=${startTime}&endTime=${endTime}&groupBy=all`,
    ),
    fetchHistoriesByWindow(
      startTime,
      endTime,
      dayStartHour,
      range === '30d' || range === 'month' || range === 'last-month' || range === '60d' || range === '90d' ? 40 : 25,
    ),
    options.includeHeatmap !== false
      ? fetchQoderJson<QoderHeatmapResponse>(
          `/api/v1/me/ai-conversations/credits-heatmap?userId=${encodeURIComponent(user.id)}&days=371`,
        )
      : Promise.resolve(undefined),
    fetchQoderJson<QoderAiCodeOverview>(
      `/api/v1/me/ai-code/stats/overview?start_date=${startTime}&end_date=${endTime}`,
    ),
    fetchQoderJson<QoderAiCodeDailyTrend>(
      `/api/v2/me/ai-code/stats/daily-trend?startDay=${startDayStr}&endDay=${endDayStr}&repo_name=&primary_branch_only=false`,
    ),
    fetchQoderJson<QoderAiCodeRankingResponse>(
      `/api/v1/me/ai-code/stats/ranking?start_date=${startTime}&end_date=${endTime}&group_by=repo&sort_by=aiLinesChanged&order=descend&page=1&page_size=8`,
    ),
  ]);

  const personalCredits = personalCreditsRes.status === 'fulfilled' ? personalCreditsRes.value : undefined;
  const orgJoined = orgJoinedRes.status === 'fulfilled' ? orgJoinedRes.value : undefined;
  const orgShared = orgSharedRes.status === 'fulfilled' ? orgSharedRes.value : undefined;
  const plan = userPlanRes.status === 'fulfilled' ? userPlanRes.value : undefined;
  const dailyTrend = dailyTrendRes.status === 'fulfilled' ? dailyTrendRes.value : undefined;
  const recentHistories = todayHistories.status === 'fulfilled' ? todayHistories.value : [];
  const heatmap = heatmapRes.status === 'fulfilled' ? heatmapRes.value : undefined;
  const aiOverview = aiOverviewRes.status === 'fulfilled' ? aiOverviewRes.value : undefined;
  const aiDaily = aiDailyRes.status === 'fulfilled' ? aiDailyRes.value : undefined;
  const aiRanking = aiRankingRes.status === 'fulfilled' ? aiRankingRes.value : undefined;

  // 3. 按 今天 / 昨天 / 前天 分桶聚合（支持自定义 dayStartHour 日界线与同刻对齐）
  const logicalNow = dayjs().subtract(dayStartHour, 'hour');
  const todayStr = logicalNow.format('YYYY-MM-DD');
  const yesterdayStr = logicalNow.subtract(1, 'day').format('YYYY-MM-DD');
  const dayBeforeStr = logicalNow.subtract(2, 'day').format('YYYY-MM-DD');
  const logicalTodayStartMs = logicalNow.startOf('day').add(dayStartHour, 'hour').valueOf();
  const elapsedMsToday = Math.max(0, Date.now() - logicalTodayStartMs);

  const bucketToday: QoderUsageHistoryItem[] = [];
  const bucketYesterday: QoderUsageHistoryItem[] = [];
  const bucketDayBefore: QoderUsageHistoryItem[] = [];

  for (const item of recentHistories) {
    const dStr = dayjs(item.begin_at || item.time).subtract(dayStartHour, 'hour').format('YYYY-MM-DD');
    if (dStr === todayStr) bucketToday.push(item);
    else if (dStr === yesterdayStr) bucketYesterday.push(item);
    else if (dStr === dayBeforeStr) bucketDayBefore.push(item);
  }

  const daySnapshots: Record<DayOffsetKey, QoderDaySnapshot> = {
    today: buildDaySnapshot('today', todayStr, '今天', bucketToday, elapsedMsToday, dayStartHour),
    yesterday: buildDaySnapshot('yesterday', yesterdayStr, '昨天', bucketYesterday, elapsedMsToday, dayStartHour),
    'day-before': buildDaySnapshot('day-before', dayBeforeStr, '前天', bucketDayBefore, elapsedMsToday, dayStartHour),
  };

  const todaySnap = daySnapshots.today;
  const todayCredits = todaySnap.credits;
  const todayCalls = todaySnap.calls;
  const todayTokens = todaySnap.tokens;
  const todayModelStats = todaySnap.modelStats;
  const todaySourceStats = todaySnap.sourceStats;
  const todayTopSessions = todaySnap.topSessions;
  const todayHourly = todaySnap.hourly;
  const histories = todaySnap.histories;

  // 4. 解析个人额度 vs 企业共享额度
  const personalTotal = personalCredits?.total_quota?.quota_summary;
  const sharedTotal = orgShared?.shared_quota?.quota_summary;
  const isOrgShared = Boolean(
    orgJoined?.joined && sharedTotal && (sharedTotal.limit_value > 0 || (personalTotal?.limit_value ?? 0) === 0),
  );

  const activeQuota = isOrgShared ? sharedTotal : personalTotal;
  const usedCredits = activeQuota?.used_value ?? 0;
  const limitCredits = activeQuota?.limit_value ?? 0;
  const remainingCredits = activeQuota?.remaining_value ?? Math.max(0, limitCredits - usedCredits);
  const usagePercentage =
    activeQuota?.usage_percentage ?? (limitCredits > 0 ? Math.round((usedCredits / limitCredits) * 100) : 0);

  // 5. 合并每日趋势 + 近三日实时消耗
  const rawTrend = dailyTrend?.trend ?? [];
  const snapByDate = new Map<string, QoderDaySnapshot>([
    [todayStr, daySnapshots.today],
    [yesterdayStr, daySnapshots.yesterday],
    [dayBeforeStr, daySnapshots['day-before']],
  ]);
  const dailySeries: QoderDailyPoint[] = rawTrend.map((item) => {
    const isToday = item.date === todayStr;
    const snap = snapByDate.get(item.date);
    const credits = snap ? Math.max(item.credits || 0, snap.credits) : item.credits || 0;
    const messageCount = snap ? Math.max(item.messageCount || 0, snap.calls) : item.messageCount || 0;
    return {
      date: item.date,
      shortDate: dayjs(item.date).format('MM-DD'),
      credits,
      messageCount,
      referenceCost: item.referenceCost || 0,
      isToday,
    };
  });

  // 如果包含今天且趋势里没有今天，补上今天（仅当查询区间覆盖到今天时）
  if (endTime >= dayjs().startOf('day').valueOf() && dailySeries.length > 0 && !dailySeries.some((d) => d.date === todayStr)) {
    dailySeries.push({
      date: todayStr,
      shortDate: dayjs(todayStr).format('MM-DD'),
      credits: todayCredits,
      messageCount: todayCalls,
      referenceCost: 0,
      isToday: true,
    });
  }

  // 6. 计算统计指标 (日均、日中位数、余下日均)
  const nonZeroValues = dailySeries.map((d) => d.credits).filter((v) => v > 0);
  const rangeTotalCredits = dailySeries.reduce((sum, d) => sum + d.credits, 0);
  const dailyAvg = nonZeroValues.length > 0 ? rangeTotalCredits / nonZeroValues.length : 0;
  const dailyMedian = computeMedian(nonZeroValues);

  let peakCredits = 0;
  let peakDate = '';
  for (const d of dailySeries) {
    if (d.credits > peakCredits) {
      peakCredits = d.credits;
      peakDate = d.date;
    }
  }

  const nextResetAt =
    personalCredits?.nextResetAt || plan?.next_refresh_date || dayjs().endOf('month').valueOf();
  const cycleStartAt = plan?.start_date || dayjs().startOf('month').valueOf();
  const totalCycleMs = Math.max(1, nextResetAt - cycleStartAt);
  const cycleElapsedPercentage = Math.min(
    100,
    Math.max(0, Math.round(((Date.now() - cycleStartAt) / totalCycleMs) * 100)),
  );

  const orgPool =
    orgShared?.organization_pool && orgShared.organization_pool.limit_value > 0
      ? orgShared.organization_pool
      : undefined;
  const isPoolConstrained = Boolean(orgPool && orgPool.remaining_value < remainingCredits);
  const effectiveRemainingCredits = orgPool
    ? Math.min(remainingCredits, orgPool.remaining_value)
    : remainingCredits;

  const { workdays: remainingWorkdays, calendarDays: remainingCalendarDays } = countWorkdaysBetween(
    Date.now(),
    nextResetAt,
  );
  const effectiveDivisor = remainingWorkdays > 0 ? remainingWorkdays : Math.max(1, remainingCalendarDays);
  const remainingDailyAvg = effectiveRemainingCredits / effectiveDivisor;

  // 7. 计算近 7 天活跃工作日日均、Burn Rate 燃烧率与耗尽预测
  const last7Active = dailySeries
    .slice(-7)
    .filter((d) => {
      const dow = dayjs(d.date).day();
      const isWorkday = dow !== 0 && dow !== 6;
      return d.credits > 0 && (isWorkday || d.isToday);
    });
  const workdayAvg7d =
    last7Active.length > 0
      ? last7Active.reduce((s, d) => s + d.credits, 0) / last7Active.length
      : dailyAvg;
  const burnRate = remainingDailyAvg > 0 ? workdayAvg7d / remainingDailyAvg : 0;

  let projectedExhaustDate: string | undefined;
  let simRem = effectiveRemainingCredits;
  if (workdayAvg7d > 0 && effectiveRemainingCredits > 0) {
    let cursor = dayjs().startOf('day').add(1, 'day');
    const resetEnd = dayjs(nextResetAt).startOf('day');
    while (!cursor.isAfter(resetEnd)) {
      const dow = cursor.day();
      if (dow !== 0 && dow !== 6) {
        simRem -= workdayAvg7d;
        if (simRem <= 0 && !projectedExhaustDate) {
          projectedExhaustDate = cursor.format('MM-DD');
          break;
        }
      }
      cursor = cursor.add(1, 'day');
    }
  }
  const projectedSurplus = effectiveRemainingCredits - workdayAvg7d * effectiveDivisor;

  // 8. 构建配速燃尽曲线（从周期开始或月初到重置日）
  const cycleStart = plan?.start_date
    ? dayjs(plan.start_date).startOf('day')
    : dayjs().startOf('month');
  const cycleEnd = dayjs(nextResetAt).startOf('day');
  const dailyMap = new Map(dailySeries.map((d) => [d.date, d.credits]));
  const todayDay = dayjs().startOf('day');

  // 计算周期内总工作日用于理想配速线
  const cycleDays: dayjs.Dayjs[] = [];
  let c = cycleStart;
  while (!c.isAfter(cycleEnd) && cycleDays.length < 62) {
    cycleDays.push(c);
    c = c.add(1, 'day');
  }
  const totalCycleWorkdays = Math.max(
    1,
    cycleDays.filter((d) => d.day() !== 0 && d.day() !== 6).length,
  );
  const idealStepPerWorkday = limitCredits / totalCycleWorkdays;

  // 从今天倒推历史剩余额度
  const actualRemainingMap = new Map<string, number>();
  actualRemainingMap.set(todayStr, remainingCredits);
  let backRem = remainingCredits;
  let backCursor = todayDay;
  while (backCursor.isAfter(cycleStart)) {
    const curStr = backCursor.format('YYYY-MM-DD');
    const spentOnCur = dailyMap.get(curStr) ?? 0;
    backRem += spentOnCur;
    backCursor = backCursor.subtract(1, 'day');
    actualRemainingMap.set(backCursor.format('YYYY-MM-DD'), Math.min(limitCredits, backRem));
  }

  let idealRem = limitCredits;
  let projRem = remainingCredits;
  const burndownSeries: QoderBurndownPoint[] = cycleDays.map((d) => {
    const dateStr = d.format('YYYY-MM-DD');
    const isWorkday = d.day() !== 0 && d.day() !== 6;
    const isToday = dateStr === todayStr;
    if (isWorkday) {
      idealRem = Math.max(0, idealRem - idealStepPerWorkday);
    }

    let actualRemaining: number | undefined;
    let projectedRemaining: number | undefined;

    if (!d.isAfter(todayDay)) {
      actualRemaining = actualRemainingMap.get(dateStr);
      if (isToday) {
        projectedRemaining = actualRemaining;
      }
    } else {
      if (isWorkday) {
        projRem = Math.max(0, projRem - workdayAvg7d);
      }
      projectedRemaining = projRem;
    }

    return {
      date: dateStr,
      shortDate: d.format('MM-DD'),
      idealRemaining: Math.round(idealRem),
      actualRemaining: actualRemaining !== undefined ? Math.round(actualRemaining) : undefined,
      projectedRemaining: projectedRemaining !== undefined ? Math.round(projectedRemaining) : undefined,
      isToday,
      isWorkday,
    };
  });

  // 9. 构建 FinOps 跨领域智能治理指标（重置倒计时、速率倍率、好/坏脉冲上下文效率诊断、单位经济性）
  const nowMs = Date.now();
  const resetMsLeft = Math.max(0, nextResetAt - nowMs);
  const totalResetHours = Math.floor(resetMsLeft / (1000 * 60 * 60));
  const resetDays = Math.floor(totalResetHours / 24);
  const resetRemHours = totalResetHours % 24;
  const resetMins = Math.floor((resetMsLeft % (1000 * 60 * 60)) / (1000 * 60));
  const resetCountdownText =
    resetMsLeft <= 0
      ? '即将重置'
      : resetDays > 0
        ? `${resetDays}天 ${resetRemHours}小时`
        : `${resetRemHours}小时 ${resetMins}分`;

  const dynamicDailyCalendarCredits = effectiveRemainingCredits / Math.max(1, remainingCalendarDays);
  const dynamicDailyWorkdayCredits = effectiveRemainingCredits / effectiveDivisor;
  const todayPaceRatio = remainingDailyAvg > 0 ? todayCredits / remainingDailyAvg : 0;

  const DAY_MS = 24 * 60 * 60 * 1000;
  const oneHourAgoMs = nowMs - 60 * 60 * 1000;
  const fifteenMinAgoMs = nowMs - 15 * 60 * 1000;
  const windowCredits = (items: QoderUsageHistoryItem[], startMs: number, endMs: number) =>
    items
      .filter((h) => {
        const ts = h.begin_at || h.time;
        return ts >= startMs && ts < endMs;
      })
      .reduce((sum, h) => sum + (h.credits || 0), 0);

  const recent1hCredits = windowCredits(todaySnap.histories, oneHourAgoMs, nowMs);
  const recent15mCredits = windowCredits(todaySnap.histories, fifteenMinAgoMs, nowMs);

  // 季节性基线：取近两日「同一钟点窗口」的消耗中位数，避免把「本来就在加班」误判成异常
  const samples1h: number[] = [];
  const samples15m: number[] = [];
  for (let d = 1; d <= 2; d++) {
    const shift = d * DAY_MS;
    samples1h.push(windowCredits(recentHistories, oneHourAgoMs - shift, nowMs - shift));
    samples15m.push(windowCredits(recentHistories, fifteenMinAgoMs - shift, nowMs - shift));
  }

  const globalBaseline1h = Math.max(1, (workdayAvg7d || dailyAvg || 10) / 10);
  const seasonal1h = computeMedian(samples1h);
  const baselineSource: QoderFinOpsGovernance['baselineSource'] = seasonal1h > 0 ? 'seasonal' : 'global';
  const baselineSampleDays = samples1h.filter((v) => v > 0).length;
  const baseline1hCredits = baselineSource === 'seasonal' ? seasonal1h : globalBaseline1h;
  const seasonal15m = computeMedian(samples15m);
  const baseline15mCredits =
    baselineSource === 'seasonal' && seasonal15m > 0 ? seasonal15m : Math.max(0.25, baseline1hCredits / 4);

  const velocityMultiplier = recent1hCredits / baseline1hCredits;
  const velocity15mMultiplier = recent15mCredits / baseline15mCredits;
  const sigma1h = computeRobustSigma(samples1h, baseline1hCredits);
  const sigma15m = computeRobustSigma(samples15m, baseline15mCredits);
  const z1h = (recent1hCredits - baseline1hCredits) / sigma1h;
  const z15m = (recent15mCredits - baseline15mCredits) / sigma15m;
  const sreBurnSeverity = evaluateBurnSeverity(recent15mCredits, recent1hCredits, z15m, z1h, 3);

  const avgTokensPerCall = todayCalls > 0 ? todayTokens / todayCalls : 0;
  const avgCreditsPerCall = todayCalls > 0 ? todayCredits / todayCalls : 0;
  const tokensPerCredit = todayCredits > 0 ? todayTokens / todayCredits : 0;

  const bloatedSessions = todayTopSessions
    .filter((s) => s.calls >= 6 && s.tokens / Math.max(1, s.calls) >= 110_000)
    .map((s) => ({
      sessionId: s.sessionId,
      shortId: s.shortId,
      calls: s.calls,
      credits: s.credits,
      avgTokensPerCall: Math.round(s.tokens / Math.max(1, s.calls)),
    }))
    .slice(0, 4);

  const flashPct = todayModelStats
    .filter((m) => m.model.toLowerCase().includes('flash') || m.model.toLowerCase().includes('lite'))
    .reduce((s, m) => s + m.percentage, 0);

  let spikeVerdict: QoderFinOpsGovernance['spikeVerdict'] = 'healthy';
  let spikeTitle = '消耗结构健康';
  let spikeReason = '单次上下文长度与模型配比处于合理区间，无明显无效空转。';
  let actionHint = '保持当前会话拆分与模型切换习惯即可。';

  if (todayCalls === 0) {
    spikeVerdict = 'idle';
    spikeTitle = '今日暂未产生调用';
    spikeReason = '当前逻辑日内尚无算力消耗记录。';
    actionHint = '开始编码后将自动评估单位效率与上下文健康度。';
  } else if (bloatedSessions.length > 0 || avgTokensPerCall >= 140_000) {
    spikeVerdict = 'context-bloat';
    spikeTitle = '疑似长上下文空转（坏脉冲）';
    spikeReason = `今日单次调用均值 ${(avgTokensPerCall / 10000).toFixed(1)} 万 Token${
      bloatedSessions.length > 0 ? `，发现 ${bloatedSessions.length} 个重型会话反复携带超长历史` : ''
    }，大量积分消耗在重复输入上下文。`;
    actionHint = '建议对已完成阶段性目标的任务开启新会话，或精简附加文件引用以立省 40%+ 积分。';
  } else if (velocityMultiplier >= 2.2 || todayPaceRatio >= 1.4) {
    spikeVerdict = 'high-output';
    spikeTitle = '高强度推进中（良性脉冲）';
    spikeReason = `近 1 小时速率达基线 ${velocityMultiplier.toFixed(1)}x，单次均值 ${(avgTokensPerCall / 10000).toFixed(1)} 万 Token，轻量模型占比 ${flashPct}%，属于高吞吐有效产出。`;
    actionHint = '若持续高强度开发，可关注右侧燃尽预测或将常规问答切至轻量模型。';
  }

  const unitEconomics = [...todayModelStats]
    .map((m) => ({
      model: m.model,
      credits: m.credits,
      calls: m.calls,
      tokens: m.tokens,
      avgCreditsPerCall: m.avgCredits,
      tokensPerCredit: m.tokensPerCredit,
      costPer1MTokensUsd: m.tokens > 0 ? (m.credits / m.tokens) * 1_000_000 * 0.0132 : 0,
      tokensPerSecond: m.tokensPerSecond,
    }))
    .sort((a, b) => b.tokensPerCredit - a.tokensPerCredit);

  const acwr = dailyAvg > 0 ? workdayAvg7d / dailyAvg : 1;
  const acwrZone: QoderFinOpsGovernance['acwrZone'] =
    acwr > 1.35 ? 'overload' : acwr < 0.75 ? 'underload' : 'sweet-spot';

  const paceScore = Math.max(
    0,
    (burnRate <= 1.0 ? 40 : burnRate <= 1.3 ? 32 : burnRate <= 1.6 ? 20 : 8) - (isPoolConstrained ? 8 : 0),
  );
  const contextScore =
    spikeVerdict === 'healthy'
      ? 30
      : spikeVerdict === 'idle'
        ? 28
        : spikeVerdict === 'high-output'
          ? 25
          : 12;

  let roiScore = 0;
  let roiAvailable = false;
  let roiDetail = '暂无 AI 代码产出数据';

  const finops: QoderFinOpsGovernance = {
    resetMsLeft,
    resetCountdownText,
    dynamicDailyCalendarCredits,
    dynamicDailyWorkdayCredits,
    todayPaceRatio,
    recent1hCredits,
    baseline1hCredits,
    velocityMultiplier,
    recent15mCredits,
    baseline15mCredits,
    velocity15mMultiplier,
    baselineSource,
    baselineSampleDays,
    sigma1h,
    sigma15m,
    z1h,
    z15m,
    sreBurnSeverity,
    avgTokensPerCall,
    avgCreditsPerCall,
    tokensPerCredit,
    spikeVerdict,
    spikeTitle,
    spikeReason,
    actionHint,
    bloatedSessions,
    unitEconomics,
    acwr,
    acwrZone,
    healthScore: 0,
    healthLabel: '',
    healthBreakdown: [],
    weakestHealthKey: 'pace',
    advice: { ruleId: 'pending', level: 'hold', title: '', detail: '', reasons: [] },
  };

  // 10. 构建「AI 代码产出与 ROI 漏斗」联合分析（算力成本 × 建议/采纳/提交代码）
  let analytics: QoderCodeRoiAnalytics | undefined;
  if (aiOverview || aiDaily) {
    const outcomes = aiDaily?.agentEdit?.byOutcome ?? [];
    const suggestedSum = outcomes.reduce((s, o) => s + (o.suggestedLinesChanged || o.suggestedLinesAdded || 0), 0);
    const acceptedSum = outcomes.reduce((s, o) => s + (o.acceptedLinesChanged || o.acceptedLinesAdded || 0), 0);

    const acceptedLines = acceptedSum > 0 ? acceptedSum : aiOverview?.acceptedLinesEdit ?? 0;
    const suggestedLines = suggestedSum > 0 ? suggestedSum : acceptedLines;
    const committedAiLines = aiOverview?.aiLinesCommitted ?? aiDaily?.total ?? 0;
    const totalCommittedLines = aiOverview?.totalLinesCommitted ?? aiOverview?.totalLinesChanged ?? 0;
    const aiShareRate = aiOverview?.aiShareRate ?? (totalCommittedLines > 0 ? (committedAiLines / totalCommittedLines) * 100 : 0);

    const acceptanceRate = suggestedLines > 0 ? Math.min(100, (acceptedLines / suggestedLines) * 100) : 0;
    const commitConversionRate = acceptedLines > 0 ? (committedAiLines / acceptedLines) * 100 : 0;
    const uncommittedAcceptedLines = Math.max(0, acceptedLines - committedAiLines);
    const uncommittedRate = acceptedLines > 0 ? Math.max(0, 100 - commitConversionRate) : 0;

    const rangeCny = rangeTotalCredits * 0.0132 * 7.25;
    const creditsPer100CommittedLines = committedAiLines > 0 ? (rangeTotalCredits / committedAiLines) * 100 : 0;
    const cnyPer100CommittedLines = committedAiLines > 0 ? (rangeCny / committedAiLines) * 100 : 0;
    const committedLinesPerCny = rangeCny > 0 ? committedAiLines / rangeCny : 0;

    const shareByDate = new Map((aiDaily?.aiShare ?? []).map((x) => [x.date, x]));
    const outcomeByDate = new Map(outcomes.map((x) => [x.date, x]));
    const creditsByDate = new Map(dailySeries.map((x) => [x.date, x.credits]));
    const allDates = Array.from(
      new Set([
        ...dailySeries.map((d) => d.date),
        ...(aiDaily?.aiShare ?? []).map((d) => d.date),
      ]),
    ).sort();

    const dailyRoi = allDates.map((date) => {
      const cr = creditsByDate.get(date) ?? 0;
      const sh = shareByDate.get(date);
      const out = outcomeByDate.get(date);
      const committed = sh?.aiLinesModified ?? 0;
      return {
        date,
        shortDate: dayjs(date).format('MM-DD'),
        credits: cr,
        suggestedLines: out?.suggestedLinesChanged ?? 0,
        acceptedLines: out?.acceptedLinesChanged ?? 0,
        committedAiLines: committed,
        aiShareRate: sh?.aiShareRate ?? 0,
        isLowYieldDay: cr >= Math.max(80, dailyAvg * 1.1) && committed < 30,
      };
    });

    const langMap = new Map<string, number>();
    for (const dayItem of aiDaily?.agentEdit?.byLanguage ?? []) {
      for (const [lang, cnt] of Object.entries(dayItem.series || {})) {
        if (cnt > 0) {
          langMap.set(lang, (langMap.get(lang) || 0) + cnt);
        }
      }
    }
    const langTotal = Array.from(langMap.values()).reduce((s, v) => s + v, 0);
    const languageStats = Array.from(langMap.entries())
      .map(([language, lines]) => ({
        language,
        lines,
        percentage: langTotal > 0 ? (lines / langTotal) * 100 : 0,
      }))
      .sort((a, b) => b.lines - a.lines)
      .slice(0, 8);

    analytics = {
      suggestedLines,
      acceptedLines,
      committedAiLines,
      totalCommittedLines,
      aiShareRate,
      acceptanceRate,
      commitConversionRate,
      uncommittedRate,
      uncommittedAcceptedLines,
      creditsPer100CommittedLines,
      cnyPer100CommittedLines,
      committedLinesPerCny,
      sessionCount: aiOverview?.sessionCount ?? 0,
      dailyRoi,
      languageStats,
      repoRankings: aiRanking?.items ?? [],
    };

    roiAvailable = acceptedLines > 0 || committedAiLines > 0;
    roiScore = roiAvailable
      ? Math.round(Math.min(30, (acceptanceRate / 100) * 15 + Math.min(1, commitConversionRate / 35) * 15))
      : 0;
    roiDetail = roiAvailable
      ? `采纳率 ${acceptanceRate.toFixed(1)}% · 提交转化 ${commitConversionRate.toFixed(1)}%`
      : '暂无 AI 代码产出数据';
  }

  // 11. 健康分按可用分量归一化，并标出短板（OEE 思路：任一维崩掉必须显形，不能被平均掉）
  finops.healthBreakdown = [
    {
      key: 'pace',
      label: '配额节奏',
      score: paceScore,
      max: 40,
      available: true,
      detail: `燃烧率 ${burnRate.toFixed(2)}x${isPoolConstrained ? ' · 共享池受限 -8' : ''}`,
    },
    {
      key: 'context',
      label: '上下文效率',
      score: contextScore,
      max: 30,
      available: true,
      detail: spikeTitle,
    },
    {
      key: 'roi',
      label: '代码落袋 ROI',
      score: roiScore,
      max: 30,
      available: roiAvailable,
      detail: roiDetail,
    },
  ];

  const availableParts = finops.healthBreakdown.filter((p) => p.available);
  const totalScore = availableParts.reduce((s, p) => s + p.score, 0);
  const totalMax = availableParts.reduce((s, p) => s + p.max, 0);
  finops.healthScore = totalMax > 0 ? Math.round((totalScore / totalMax) * 100) : 0;
  finops.healthLabel =
    finops.healthScore >= 85
      ? '极佳甜区'
      : finops.healthScore >= 70
        ? '稳健可控'
        : finops.healthScore >= 50
          ? '需留意节奏'
          : '建议降速省流';
  finops.weakestHealthKey = availableParts.reduce((worst, p) =>
    p.score / p.max < worst.score / worst.max ? p : worst,
  ).key;

  // 12. NILM 式消耗归因：把近三日总消耗拆到 kind / operation / source / session
  const attributionTotalCredits = recentHistories.reduce((s, h) => s + (Number(h.credits) || 0), 0);
  const attribution: QoderAttribution = {
    windowLabel: '近 3 日',
    totalCredits: attributionTotalCredits,
    totalCalls: recentHistories.length,
    byKind: buildAttributionItems(recentHistories, (h) => h.kind, attributionTotalCredits),
    byOperation: buildAttributionItems(recentHistories, (h) => h.operation, attributionTotalCredits),
    bySource: buildAttributionItems(recentHistories, (h) => h.source, attributionTotalCredits),
    bySession: buildAttributionItems(recentHistories, (h) => h.session_id, attributionTotalCredits),
  };

  const kpi: QoderKpiStats = {
    todayCredits,
    todayCalls,
    todayTokens,
    remainingCredits,
    effectiveRemainingCredits,
    isPoolConstrained,
    cycleElapsedPercentage,
    usedCredits,
    limitCredits,
    usagePercentage,
    remainingWorkdays,
    remainingCalendarDays,
    remainingDailyAvg,
    dailyMedian,
    dailyAvg,
    rangeTotalCredits,
    peakCredits,
    peakDate,
    isOrgShared,
    orgName: orgJoined?.detail?.name,
    orgPool: orgShared?.organization_pool,
    nextResetAt,
    workdayAvg7d,
    burnRate,
    projectedExhaustDate,
    projectedSurplus,
    anomalyCountToday: todaySnap.histories.filter((h) => h.isAnomaly).length,
  };

  finops.advice = evaluateAdvice(buildRuleContext({ kpi, finops, analytics }, sreBurnSeverity));

  const rangeHistories = recentHistories
    .filter((h) => {
      const ts = h.begin_at || h.time || 0;
      return ts >= startTime && ts <= endTime;
    })
    .map((h) => ({
      ...h,
      isAnomaly: h.isAnomaly || (Number(h.credits) || 0) >= 25,
      anomalyReason: h.anomalyReason || ((Number(h.credits) || 0) >= 25 ? `单次高消耗 (${Number(h.credits).toFixed(1)} cr)` : undefined),
    }));

  return {
    fetchedAt: Date.now(),
    range,
    user,
    plan,
    kpi,
    dailySeries,
    burndownSeries,
    daySnapshots,
    rangeHistories,
    todayHistories: histories,
    todayModelStats,
    todaySourceStats,
    todayTopSessions,
    todayHourly,
    heatmap,
    finops,
    analytics,
    attribution,
  };
}
