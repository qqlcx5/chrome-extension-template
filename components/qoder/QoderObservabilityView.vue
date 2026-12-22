<script lang="ts" setup>
import { computed, ref } from 'vue';
import dayjs from 'dayjs';
import { Button, Checkbox, Empty, Input, SegmentedControl, Select, Tooltip, TooltipProvider } from '@/components/ui';
import { formatAxis, formatCredits, unitName } from '@/services/qoderCurrency';
import type { DisplayCurrency, QoderDailyPoint, QoderHeatmapResponse, QoderUsageHistoryItem } from '@/types/qoder';
import QoderHeatmap from './QoderHeatmap.vue';

const props = withDefaults(
  defineProps<{
    /** 小时级调用记录（近24h / 今天 / 昨天 / 前天） */
    histories: QoderUsageHistoryItem[];
    /** 多日区间趋势数据（近7天 / 近30天 / 本周 / 本月等） */
    dailySeries?: QoderDailyPoint[];
    /** 当前是否处于多日区间（true 时主图展示多日趋势，false 时展示小时级多模型曲线） */
    isMultiDay?: boolean;
    heatmap?: QoderHeatmapResponse;
    windowLabel?: string;
    isDark?: boolean;
    currency?: DisplayCurrency;
    numberUnit?: 'en' | 'zh';
    privacyMode?: boolean;
  }>(),
  {
    dailySeries: () => [],
    isMultiDay: false,
    windowLabel: '近 24 小时',
    isDark: true,
    currency: 'credits',
    numberUnit: 'en',
    privacyMode: false,
  },
);

const PALETTE = ['#6366f1', '#22d3ee', '#10b981', '#f59e0b', '#fb7185', '#a78bfa'];

const metricMode = ref<'credits' | 'tokens' | 'calls'>('credits');
const splitBy = ref<'model' | 'source'>('model');
const hoveredName = ref<string | null>(null);
const selectedName = ref<string | null>(null);
const hoveredHourIdx = ref<number | null>(null);
const hoveredDailyIdx = ref<number | null>(null);

// 流水表筛选与排序
const searchQuery = ref('');
const modelFilter = ref('ALL');
const onlyAnomaly = ref(false);
const sortKey = ref<'time' | 'duration' | 'tokens' | 'credits'>('time');
const sortDir = ref<'desc' | 'asc'>('desc');
const expandedId = ref<string | null>(null);

const focusedName = computed(() => hoveredName.value ?? selectedName.value);

const metricOptions = computed(() => [
  { value: 'credits', label: unitName(props.currency) },
  { value: 'tokens', label: 'Tokens' },
  { value: 'calls', label: '请求' },
]);

const splitOptions = [
  { value: 'model', label: '模型' },
  { value: 'source', label: '来源' },
];

function fmt(credits: number, decimals?: number): string {
  return formatCredits(credits, props.currency, decimals);
}

function formatTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return '0';
  if (props.numberUnit === 'zh') {
    if (tokens >= 100_000_000) return `${(tokens / 100_000_000).toFixed(2)}亿`;
    if (tokens >= 10_000) return `${(tokens / 10_000).toFixed(1)}万`;
    return String(Math.round(tokens));
  }
  if (tokens >= 1_000_000_000) return `${(tokens / 1_000_000_000).toFixed(2)}B`;
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`;
  return String(Math.round(tokens));
}

function formatDuration(beginAt: number, finishAt: number): string {
  const sec = Math.max(0, (finishAt - beginAt) / 1000);
  if (sec <= 0) return '—';
  if (sec < 60) return `${sec.toFixed(1)}s`;
  return `${(sec / 60).toFixed(1)}m`;
}

// 1. 顶部 4 格核心摘要（对标图 1 & 图 2）
const summary = computed(() => {
  let credits = 0;
  let tokens = 0;
  let anomalyCount = 0;
  let totalDurSec = 0;
  let timedTokens = 0;

  for (const h of props.histories) {
    credits += Number(h.credits) || 0;
    const tok = Number(h.total_tokens) || 0;
    tokens += tok;
    if (h.isAnomaly) anomalyCount++;
    const sec = Math.max(0, ((h.finish_at || 0) - (h.begin_at || 0)) / 1000);
    if (sec > 0.2 && tok > 0) {
      totalDurSec += sec;
      timedTokens += tok;
    }
  }
  const calls = props.histories.length;
  const normalPct = calls > 0 ? ((calls - anomalyCount) / calls) * 100 : 100;
  const avgSpeed = totalDurSec > 0 ? timedTokens / totalDurSec : 0;

  if (props.isMultiDay && props.dailySeries.length > 0) {
    const rangeCredits = props.dailySeries.reduce((s, d) => s + (d.credits || 0), 0);
    const rangeCalls = props.dailySeries.reduce((s, d) => s + (d.messageCount || 0), 0);
    const activeDays = props.dailySeries.filter((d) => (d.credits || 0) > 0).length;
    return {
      credits: rangeCredits,
      tokens,
      calls: rangeCalls,
      anomalyCount,
      normalPct,
      avgSpeed,
      activeDays,
      dailyAvgCredits: activeDays > 0 ? rangeCredits / activeDays : 0,
    };
  }

  return {
    credits,
    tokens,
    calls,
    anomalyCount,
    normalPct,
    avgSpeed,
    activeDays: 0,
    dailyAvgCredits: 0,
  };
});

// 多日区间（近7天 / 近30天 / 本周 / 本月等）平滑趋势曲线数据
const dailyCurveSeries = computed(() => {
  const list = props.dailySeries;
  const w = 480;
  const hPx = 190;
  const pL = 40;
  const pR = 12;
  const pT = 14;
  const pB = 22;
  const plotW = w - pL - pR;
  const plotH = hPx - pT - pB;

  if (list.length === 0) {
    return { pts: [] as Array<{ idx: number; x: number; y: number; val: number; point: QoderDailyPoint }>, line: '', area: '', maxVal: 1, w, hPx, pL, pR, pT, plotH, plotW, denom: 1 };
  }

  const values = list.map((d) => (metricMode.value === 'calls' ? d.messageCount : d.credits));
  const maxVal = Math.max(1, ...values) * 1.12;
  const denom = Math.max(1, list.length - 1);

  const pts = list.map((point, idx) => {
    const val = values[idx] ?? 0;
    const x = list.length === 1 ? pL + plotW / 2 : pL + (idx / denom) * plotW;
    const y = pT + plotH * (1 - val / maxVal);
    return { idx, x, y, val, point };
  });

  let line = `M ${pts[0]!.x.toFixed(1)} ${pts[0]!.y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[Math.min(pts.length - 1, i + 2)]!;
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = Math.min(pT + plotH, Math.max(pT, p1.y + (p2.y - p0.y) / 6));
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = Math.min(pT + plotH, Math.max(pT, p2.y - (p3.y - p1.y) / 6));
    line += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  const baseY = pT + plotH;
  const area = `${line} L ${pts[pts.length - 1]!.x.toFixed(1)} ${baseY} L ${pts[0]!.x.toFixed(1)} ${baseY} Z`;

  return { pts, line, area, maxVal, w, hPx, pL, pR, pT, plotH, plotW, denom };
});

const hoveredDailyPoint = computed(() => {
  if (hoveredDailyIdx.value === null) return null;
  return dailyCurveSeries.value.pts[hoveredDailyIdx.value] ?? null;
});

// 2. 按模型/来源聚合（支撑曲线 + 右侧排行 + 健康时间线 + 性能速度表）
interface AggRow {
  name: string;
  color: string;
  calls: number;
  credits: number;
  tokens: number;
  anomalyCount: number;
  normalRate: number;
  avgCredits: number;
  tokensPerCredit: number;
  avgDurationSec: number;
  avgSpeed: number;
  peakSpeed: number;
  percentage: number;
  displayVal: string;
  timeline: Array<{
    status: 'ok' | 'warn' | 'err' | 'empty';
    history?: QoderUsageHistoryItem;
    tooltip?: string;
  }>;
}

const modelTableRows = computed<AggRow[]>(() => {
  const map = new Map<
    string,
    {
      calls: number;
      credits: number;
      tokens: number;
      anomalyCount: number;
      durSum: number;
      durCount: number;
      timedTokens: number;
      peakSpeed: number;
      items: QoderUsageHistoryItem[];
    }
  >();

  for (const h of props.histories) {
    const key = splitBy.value === 'source' ? h.source || 'Other' : h.model_category || 'Unknown';
    const cur = map.get(key) ?? {
      calls: 0,
      credits: 0,
      tokens: 0,
      anomalyCount: 0,
      durSum: 0,
      durCount: 0,
      timedTokens: 0,
      peakSpeed: 0,
      items: [],
    };
    const cr = Number(h.credits) || 0;
    const tok = Number(h.total_tokens) || 0;
    const sec = Math.max(0, ((h.finish_at || 0) - (h.begin_at || 0)) / 1000);
    cur.calls += 1;
    cur.credits += cr;
    cur.tokens += tok;
    if (h.isAnomaly) cur.anomalyCount += 1;
    if (sec > 0.2) {
      cur.durSum += sec;
      cur.durCount += 1;
      if (tok > 0) {
        cur.timedTokens += tok;
        const spd = tok / sec;
        if (spd > cur.peakSpeed) cur.peakSpeed = spd;
      }
    }
    cur.items.push(h);
    map.set(key, cur);
  }

  const raw = Array.from(map.entries()).map(([name, d]) => ({ name, ...d }));
  raw.sort((a, b) => {
    if (metricMode.value === 'tokens') return b.tokens - a.tokens;
    if (metricMode.value === 'calls') return b.calls - a.calls;
    return b.credits - a.credits;
  });

  const totalMetric =
    metricMode.value === 'tokens'
      ? summary.value.tokens
      : metricMode.value === 'calls'
        ? summary.value.calls
        : summary.value.credits;

  const SLOTS = 36;
  return raw.map((d, idx) => {
    const val = metricMode.value === 'tokens' ? d.tokens : metricMode.value === 'calls' ? d.calls : d.credits;
    const recent = [...d.items]
      .sort((a, b) => (a.begin_at || a.time) - (b.begin_at || b.time))
      .slice(-SLOTS);
    const timeline: AggRow['timeline'] = [];
    const pad = Math.max(0, SLOTS - recent.length);
    for (let i = 0; i < pad; i++) timeline.push({ status: 'empty' });
    for (const h of recent) {
      const status: 'ok' | 'warn' | 'err' = h.isAnomaly ? 'err' : (h.credits || 0) >= 15 ? 'warn' : 'ok';
      const ts = dayjs(h.begin_at || h.time).format('MM-DD HH:mm:ss');
      const dur = formatDuration(h.begin_at, h.finish_at);
      timeline.push({
        status,
        history: h,
        tooltip: `${ts} · ${fmt(h.credits, 2)} · ${formatTokens(h.total_tokens || 0)} tok · ${dur}${h.anomalyReason ? ` · ${h.anomalyReason}` : ''}`,
      });
    }

    return {
      name: d.name,
      color: PALETTE[idx % PALETTE.length]!,
      calls: d.calls,
      credits: d.credits,
      tokens: d.tokens,
      anomalyCount: d.anomalyCount,
      normalRate: d.calls > 0 ? ((d.calls - d.anomalyCount) / d.calls) * 100 : 100,
      avgCredits: d.calls > 0 ? d.credits / d.calls : 0,
      tokensPerCredit: d.credits > 0 ? d.tokens / d.credits : 0,
      avgDurationSec: d.durCount > 0 ? d.durSum / d.durCount : 0,
      avgSpeed: d.durSum > 0 ? d.timedTokens / d.durSum : 0,
      peakSpeed: d.peakSpeed,
      percentage: totalMetric > 0 ? (val / totalMetric) * 100 : 0,
      displayVal:
        metricMode.value === 'tokens'
          ? formatTokens(d.tokens)
          : metricMode.value === 'calls'
            ? String(d.calls)
            : fmt(d.credits),
      timeline,
    };
  });
});

// 3. 智能活跃窗口平滑曲线（Apple Health 边界锁定：自动裁剪睡眠死区，杜绝左半边大白板）
const curveSeries = computed(() => {
  const topRows = modelTableRows.value.slice(0, 5);
  const topNames = topRows.map((r) => r.name);
  const HOUR_MS = 3600_000;

  let minTs = Infinity;
  let maxTs = -Infinity;
  for (const h of props.histories) {
    const ts = h.begin_at || h.time || 0;
    if (ts > 0) {
      if (ts < minTs) minTs = ts;
      if (ts > maxTs) maxTs = ts;
    }
  }

  let startHourMs: number;
  let hourCount: number;
  if (Number.isFinite(minTs) && Number.isFinite(maxTs)) {
    const firstHr = dayjs(minTs).startOf('hour').valueOf();
    const lastHr = dayjs(maxTs).startOf('hour').valueOf();
    // 左右各留 1 小时呼吸边距，最少 6 小时、最多 24 小时
    startHourMs = firstHr - HOUR_MS;
    const endHourMs = lastHr + HOUR_MS;
    hourCount = Math.max(6, Math.min(24, Math.round((endHourMs - startHourMs) / HOUR_MS) + 1));
  } else {
    const nowHr = dayjs().startOf('hour').valueOf();
    hourCount = 12;
    startHourMs = nowHr - (hourCount - 1) * HOUR_MS;
  }

  const hours = Array.from({ length: hourCount }, (_, i) => ({
    idx: i,
    startMs: startHourMs + i * HOUR_MS,
    label: dayjs(startHourMs + i * HOUR_MS).format('HH:00'),
    fullLabel: dayjs(startHourMs + i * HOUR_MS).format('MM-DD HH:00'),
  }));

  const buckets = new Map<string, number[]>();
  topNames.forEach((n) => buckets.set(n, Array.from({ length: hourCount }, () => 0)));

  for (const h of props.histories) {
    const key = splitBy.value === 'source' ? h.source || 'Other' : h.model_category || 'Unknown';
    const arr = buckets.get(key);
    if (!arr) continue;
    const ts = h.begin_at || h.time || 0;
    const idx = Math.floor((ts - startHourMs) / HOUR_MS);
    if (idx < 0 || idx >= hourCount) continue;
    const delta =
      metricMode.value === 'tokens'
        ? Number(h.total_tokens) || 0
        : metricMode.value === 'calls'
          ? 1
          : Number(h.credits) || 0;
    arr[idx] = (arr[idx] ?? 0) + delta;
  }

  let maxVal = 1;
  topNames.forEach((n) => {
    for (const v of buckets.get(n)!) if (v > maxVal) maxVal = v;
  });

  const w = 480;
  const hPx = 190;
  const pL = 40;
  const pR = 12;
  const pT = 14;
  const pB = 22;
  const plotW = w - pL - pR;
  const plotH = hPx - pT - pB;
  const denom = Math.max(1, hourCount - 1);

  const series = topNames.map((name, sIdx) => {
    const arr = buckets.get(name)!;
    const pts = hours.map((hr, i) => {
      const val = arr[i] ?? 0;
      const x = pL + (i / denom) * plotW;
      const y = pT + plotH * (1 - val / (maxVal * 1.12));
      return { x, y, val };
    });

    let line = `M ${pts[0]!.x.toFixed(1)} ${pts[0]!.y.toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)]!;
      const p1 = pts[i]!;
      const p2 = pts[i + 1]!;
      const p3 = pts[Math.min(pts.length - 1, i + 2)]!;
      const cp1x = p1.x + (p2.x - p0.x) / 6;
      const cp1y = Math.min(pT + plotH, Math.max(pT, p1.y + (p2.y - p0.y) / 6));
      const cp2x = p2.x - (p3.x - p1.x) / 6;
      const cp2y = Math.min(pT + plotH, Math.max(pT, p2.y - (p3.y - p1.y) / 6));
      line += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
    }
    const baseY = pT + plotH;
    const area = `${line} L ${pts[pts.length - 1]!.x.toFixed(1)} ${baseY} L ${pts[0]!.x.toFixed(1)} ${baseY} Z`;

    return {
      name,
      color: PALETTE[sIdx % PALETTE.length]!,
      line,
      area,
      pts,
    };
  });

  const activeRangeText =
    Number.isFinite(minTs) && Number.isFinite(maxTs)
      ? `${dayjs(minTs).format('HH:mm')}–${dayjs(maxTs).format('HH:mm')}`
      : '';

  return { series, hours, hourCount, denom, activeRangeText, maxVal: maxVal * 1.12, w, hPx, pL, pR, pT, plotH, plotW };
});

const hoveredSlice = computed(() => {
  const idx = hoveredHourIdx.value;
  if (idx === null) return null;
  const hr = curveSeries.value.hours[idx];
  if (!hr) return null;
  const x = curveSeries.value.pL + (idx / curveSeries.value.denom) * curveSeries.value.plotW;
  const entries = curveSeries.value.series
    .map((s) => ({
      name: s.name,
      color: s.color,
      val: s.pts[idx]?.val ?? 0,
      y: s.pts[idx]?.y ?? curveSeries.value.pT + curveSeries.value.plotH,
    }))
    .sort((a, b) => b.val - a.val);
  const total = entries.reduce((sum, e) => sum + e.val, 0);
  const byName = new Map(entries.map((e) => [e.name, e.val]));
  return { idx, hr, x, entries, total, byName };
});

function formatMetricVal(val: number): string {
  if (metricMode.value === 'tokens') return formatTokens(val);
  if (metricMode.value === 'calls') return `${Math.round(val)} 次`;
  return fmt(val);
}

// 4. 流水表过滤与排序
const modelFilterOptions = computed(() => {
  const names = Array.from(new Set(props.histories.map((h) => h.model_category || 'Unknown')));
  return [
    { value: 'ALL', label: '全部模型', icon: 'i-lucide-cpu' },
    ...names.map((m) => ({ value: m, label: m, icon: 'i-lucide-sparkles' })),
  ];
});

const filteredHistories = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  const list = props.histories.filter((h) => {
    if (onlyAnomaly.value && !h.isAnomaly) return false;
    if (modelFilter.value !== 'ALL' && (h.model_category || 'Unknown') !== modelFilter.value) return false;
    if (q) {
      const hay = `${h.session_id} ${h.model_category} ${h.source} ${h.operation || ''} ${h.anomalyReason || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const dir = sortDir.value === 'desc' ? -1 : 1;
  return [...list].sort((a, b) => {
    if (sortKey.value === 'credits') return ((a.credits || 0) - (b.credits || 0)) * dir;
    if (sortKey.value === 'tokens') return ((a.total_tokens || 0) - (b.total_tokens || 0)) * dir;
    if (sortKey.value === 'duration') {
      const da = Math.max(0, (a.finish_at || 0) - (a.begin_at || 0));
      const db = Math.max(0, (b.finish_at || 0) - (b.begin_at || 0));
      return (da - db) * dir;
    }
    return ((a.begin_at || a.time || 0) - (b.begin_at || b.time || 0)) * dir;
  });
});

function toggleSort(key: 'time' | 'duration' | 'tokens' | 'credits') {
  if (sortKey.value === key) {
    sortDir.value = sortDir.value === 'desc' ? 'asc' : 'desc';
  } else {
    sortKey.value = key;
    sortDir.value = 'desc';
  }
}

function focusAndFilterModel(name: string) {
  selectedName.value = selectedName.value === name ? null : name;
  if (splitBy.value === 'model') {
    modelFilter.value = selectedName.value ?? 'ALL';
  }
}

function jumpToHistoryItem(h: QoderUsageHistoryItem) {
  searchQuery.value = h.session_id ? h.session_id.slice(0, 8) : '';
  expandedId.value = h.business_id;
  document.getElementById('obs-request-table')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

const cardClass = computed(() =>
  props.isDark
    ? 'rounded-xl border p-3 bg-[#171433]/90 border-[#292556]'
    : 'rounded-xl border p-3 bg-white border-slate-200/90',
);
</script>

<template>
  <TooltipProvider :delay-duration="220" :skip-delay-duration="450">
    <div class="space-y-3">
      <!-- 1. 顶部 4 格核心观测摘要（对标图 1 & 图 2） -->
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div :class="cardClass" class="!p-2.5">
          <div class="text-[10px] opacity-60 flex items-center justify-between">
            <span>{{ windowLabel }}请求</span>
            <span class="i-lucide-activity w-3.5 h-3.5 text-indigo-400" />
          </div>
          <div class="text-lg font-bold font-mono mt-0.5">{{ summary.calls }}</div>
          <div class="text-[10px] font-mono mt-0.5 flex items-center gap-2">
            <span class="text-emerald-500 dark:text-emerald-400">● {{ summary.normalPct.toFixed(1) }}% 正常</span>
            <span v-if="summary.anomalyCount > 0" class="text-rose-400">● {{ summary.anomalyCount }} 异常</span>
          </div>
        </div>

        <div :class="cardClass" class="!p-2.5">
          <div class="text-[10px] opacity-60 flex items-center justify-between">
            <span>累计 Token</span>
            <span class="i-lucide-layers w-3.5 h-3.5 text-cyan-400" />
          </div>
          <div class="text-lg font-bold font-mono mt-0.5">{{ formatTokens(summary.tokens) }}</div>
          <div class="text-[10px] font-mono opacity-65 mt-0.5">
            均值 {{ summary.calls > 0 ? formatTokens(summary.tokens / summary.calls) : '0' }} / 次
          </div>
        </div>

        <div :class="cardClass" class="!p-2.5">
          <div class="text-[10px] opacity-60 flex items-center justify-between">
            <span>累计消耗</span>
            <span class="i-lucide-coins w-3.5 h-3.5 text-amber-400" />
          </div>
          <div class="text-lg font-bold font-mono mt-0.5 text-amber-500">{{ fmt(summary.credits) }}</div>
          <div class="text-[10px] font-mono opacity-65 mt-0.5">
            <template v-if="isMultiDay && summary.activeDays > 0">
              活跃 {{ summary.activeDays }} 天 · 日均 {{ fmt(summary.dailyAvgCredits) }}
            </template>
            <template v-else>
              性价比 {{ summary.credits > 0 ? formatTokens(summary.tokens / summary.credits) : '—' }} tok/cr
            </template>
          </div>
        </div>

        <div :class="cardClass" class="!p-2.5">
          <div class="text-[10px] opacity-60 flex items-center justify-between">
            <span>平均输出速度</span>
            <span class="i-lucide-zap w-3.5 h-3.5 text-emerald-400" />
          </div>
          <div class="text-lg font-bold font-mono mt-0.5">
            {{ summary.avgSpeed > 0 ? `${formatTokens(summary.avgSpeed)}/s` : '—' }}
          </div>
          <div class="text-[10px] font-mono opacity-65 mt-0.5">
            {{ modelTableRows.length }} 个活跃{{ splitBy === 'source' ? '来源' : '模型' }}
          </div>
        </div>
      </div>

      <!-- 2. 24h 多模型平滑曲线 + 右侧模型占比排行（图 2 核心区） -->
      <div :class="cardClass" class="space-y-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <SegmentedControl v-model="metricMode" :options="metricOptions" class="!w-auto !h-[30px]" />
            <span v-if="hoveredSlice" class="text-[10px] font-mono px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-400">
              {{ hoveredSlice.hr.fullLabel }}
            </span>
            <span v-else-if="curveSeries.activeRangeText" class="text-[10px] font-mono opacity-55">
              活跃 {{ curveSeries.activeRangeText }}
            </span>
          </div>
          <div class="flex items-center gap-2 text-xs">
            <span class="text-[11px] opacity-60">拆分维度</span>
            <SegmentedControl v-model="splitBy" :options="splitOptions" class="!w-auto !h-[30px]" />
          </div>
        </div>

        <div v-if="modelTableRows.length === 0" class="py-8 text-center text-xs opacity-55">
          {{ windowLabel }}暂无调用记录
        </div>

        <div v-else class="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
          <!-- 左：多日趋势曲线（近7天/近30天等）或 活跃窗口小时多模型曲线（近24h/今天/昨天） -->
          <div class="md:col-span-7 relative">
            <!-- 多日区间模式 -->
            <template v-if="isMultiDay && dailyCurveSeries.pts.length > 0">
              <svg
                :viewBox="`0 0 ${dailyCurveSeries.w} ${dailyCurveSeries.hPx}`"
                class="w-full h-auto overflow-visible select-none"
                @mouseleave="hoveredDailyIdx = null"
              >
                <g v-for="r in [0, 0.5, 1]" :key="`dy-${r}`">
                  <line
                    :x1="dailyCurveSeries.pL"
                    :x2="dailyCurveSeries.w - dailyCurveSeries.pR"
                    :y1="dailyCurveSeries.pT + dailyCurveSeries.plotH * (1 - r)"
                    :y2="dailyCurveSeries.pT + dailyCurveSeries.plotH * (1 - r)"
                    :stroke="isDark ? 'rgba(148,163,184,0.14)' : 'rgba(100,116,139,0.16)'"
                    stroke-dasharray="2 3"
                  />
                  <text
                    :x="dailyCurveSeries.pL - 6"
                    :y="dailyCurveSeries.pT + dailyCurveSeries.plotH * (1 - r) + 3"
                    text-anchor="end"
                    style="font-size: 9px"
                    :fill="isDark ? '#8b8db8' : '#64748b'"
                  >
                    {{
                      metricMode === 'calls'
                        ? String(Math.round(dailyCurveSeries.maxVal * r))
                        : formatAxis(dailyCurveSeries.maxVal * r, currency)
                    }}
                  </text>
                </g>

                <path :d="dailyCurveSeries.area" fill="#6366f1" :style="{ opacity: 0.16 }" />
                <path
                  :d="dailyCurveSeries.line"
                  fill="none"
                  stroke="#6366f1"
                  stroke-width="2.2"
                  stroke-linecap="round"
                />

                <g v-if="hoveredDailyPoint" class="pointer-events-none">
                  <line
                    :x1="0"
                    :x2="0"
                    :y1="dailyCurveSeries.pT"
                    :y2="dailyCurveSeries.pT + dailyCurveSeries.plotH"
                    stroke="#a5b4fc"
                    stroke-width="1"
                    stroke-dasharray="2 2"
                    :style="{
                      transform: `translateX(${hoveredDailyPoint.x}px)`,
                      transition: 'transform 80ms var(--motion-ease-out)',
                    }"
                  />
                  <circle
                    :cx="hoveredDailyPoint.x"
                    :cy="hoveredDailyPoint.y"
                    r="3.8"
                    fill="#6366f1"
                    :stroke="isDark ? '#171433' : '#ffffff'"
                    stroke-width="1.5"
                  />
                </g>

                <rect
                  v-for="pt in dailyCurveSeries.pts"
                  :key="`dhit-${pt.idx}`"
                  :x="pt.x - dailyCurveSeries.plotW / Math.max(1, dailyCurveSeries.pts.length) / 2"
                  :y="dailyCurveSeries.pT"
                  :width="dailyCurveSeries.plotW / Math.max(1, dailyCurveSeries.pts.length)"
                  :height="dailyCurveSeries.plotH"
                  fill="transparent"
                  class="cursor-crosshair"
                  @mouseenter="hoveredDailyIdx = pt.idx"
                />

                <g v-for="pt in dailyCurveSeries.pts" :key="`dx-${pt.idx}`">
                  <text
                    v-if="pt.idx % Math.max(1, Math.ceil(dailyCurveSeries.pts.length / 7)) === 0 || pt.idx === dailyCurveSeries.pts.length - 1"
                    :x="pt.x"
                    :y="dailyCurveSeries.hPx - 5"
                    text-anchor="middle"
                    style="font-size: 9px"
                    :fill="hoveredDailyIdx === pt.idx ? '#6366f1' : isDark ? '#8b8db8' : '#64748b'"
                  >
                    {{ pt.point.shortDate }}
                  </text>
                </g>
              </svg>

              <Transition name="motion-pop">
                <div
                  v-if="hoveredDailyPoint"
                  class="absolute top-1 z-10 rounded-lg border px-2.5 py-1.5 text-[10px] shadow-md pointer-events-none min-w-[130px] backdrop-blur-md space-y-0.5 font-mono"
                  :class="[
                    isDark ? 'bg-[#14112e]/95 border-white/15 text-slate-100' : 'bg-white/95 border-slate-200 text-slate-900',
                    hoveredDailyPoint.idx >= dailyCurveSeries.pts.length / 2 ? 'left-1.5' : 'right-1.5',
                  ]"
                >
                  <div class="font-semibold">{{ hoveredDailyPoint.point.date }}</div>
                  <div class="text-amber-500">消耗 {{ fmt(hoveredDailyPoint.point.credits) }}</div>
                  <div class="opacity-75">请求 {{ hoveredDailyPoint.point.messageCount }} 次</div>
                </div>
              </Transition>
            </template>

            <!-- 小时级活跃窗口多模型模式 -->
            <template v-else>
            <svg
              :viewBox="`0 0 ${curveSeries.w} ${curveSeries.hPx}`"
              class="w-full h-auto overflow-visible select-none"
              @mouseleave="hoveredHourIdx = null"
            >
              <g v-for="r in [0, 0.5, 1]" :key="r">
                <line
                  :x1="curveSeries.pL"
                  :x2="curveSeries.w - curveSeries.pR"
                  :y1="curveSeries.pT + curveSeries.plotH * (1 - r)"
                  :y2="curveSeries.pT + curveSeries.plotH * (1 - r)"
                  :stroke="isDark ? 'rgba(148,163,184,0.14)' : 'rgba(100,116,139,0.16)'"
                  stroke-dasharray="2 3"
                />
                <text
                  :x="curveSeries.pL - 6"
                  :y="curveSeries.pT + curveSeries.plotH * (1 - r) + 3"
                  text-anchor="end"
                  style="font-size: 9px"
                  :fill="isDark ? '#8b8db8' : '#64748b'"
                >
                  {{
                    metricMode === 'tokens'
                      ? formatTokens(Math.round(curveSeries.maxVal * r))
                      : metricMode === 'calls'
                        ? String(Math.round(curveSeries.maxVal * r))
                        : formatAxis(curveSeries.maxVal * r, currency)
                  }}
                </text>
              </g>

              <!-- 用内联 style.opacity 避免 UnoCSS presetAttributify 误解析 opacity="1" -->
              <g
                v-for="s in curveSeries.series"
                :key="s.name"
                class="transition-opacity duration-[150ms]"
                :style="{ opacity: focusedName && focusedName !== s.name ? 0.14 : 1 }"
              >
                <path :d="s.area" :fill="s.color" :style="{ opacity: focusedName === s.name ? 0.24 : 0.13 }" />
                <path
                  :d="s.line"
                  fill="none"
                  :stroke="s.color"
                  :stroke-width="focusedName === s.name ? 2.5 : 1.8"
                  stroke-linecap="round"
                />
              </g>

              <g v-if="hoveredSlice" class="pointer-events-none">
                <line
                  :x1="0"
                  :x2="0"
                  :y1="curveSeries.pT"
                  :y2="curveSeries.pT + curveSeries.plotH"
                  stroke="#a5b4fc"
                  stroke-width="1"
                  stroke-dasharray="2 2"
                  :style="{
                    transform: `translateX(${hoveredSlice.x}px)`,
                    transition: 'transform 80ms var(--motion-ease-out)',
                  }"
                />
                <circle
                  v-for="e in hoveredSlice.entries.filter((x) => x.val > 0)"
                  :key="`pt-${e.name}`"
                  :cx="hoveredSlice.x"
                  :cy="e.y"
                  r="3"
                  :fill="e.color"
                  :stroke="isDark ? '#171433' : '#ffffff'"
                  stroke-width="1.5"
                />
              </g>

              <rect
                v-for="hr in curveSeries.hours"
                :key="`hit-${hr.idx}`"
                :x="curveSeries.pL + (hr.idx / curveSeries.denom) * curveSeries.plotW - curveSeries.plotW / (curveSeries.hourCount * 2)"
                :y="curveSeries.pT"
                :width="curveSeries.plotW / Math.max(1, curveSeries.hourCount)"
                :height="curveSeries.plotH"
                fill="transparent"
                class="cursor-crosshair"
                @mouseenter="hoveredHourIdx = hr.idx"
              />

              <g v-for="hr in curveSeries.hours" :key="`x-${hr.idx}`">
                <text
                  v-if="hr.idx % Math.max(1, Math.ceil(curveSeries.hourCount / 7)) === 0 || hr.idx === curveSeries.hourCount - 1"
                  :x="curveSeries.pL + (hr.idx / curveSeries.denom) * curveSeries.plotW"
                  :y="curveSeries.hPx - 5"
                  text-anchor="middle"
                  style="font-size: 9px"
                  :fill="hoveredHourIdx === hr.idx ? '#6366f1' : isDark ? '#8b8db8' : '#64748b'"
                >
                  {{ hr.label }}
                </text>
              </g>
            </svg>

            <Transition name="motion-pop">
              <div
                v-if="hoveredSlice"
                class="absolute top-1 z-10 rounded-lg border px-2.5 py-1.5 text-[10px] shadow-md pointer-events-none min-w-[140px] backdrop-blur-md space-y-0.5 font-mono"
                :class="[
                  isDark ? 'bg-[#14112e]/95 border-white/15 text-slate-100' : 'bg-white/95 border-slate-200 text-slate-900',
                  hoveredSlice.idx >= curveSeries.hourCount / 2 ? 'left-1.5' : 'right-1.5',
                ]"
              >
                <div class="font-semibold flex items-center justify-between gap-2 pb-0.5 border-b border-black/5 dark:border-white/10">
                  <span>{{ hoveredSlice.hr.fullLabel }}</span>
                  <span>{{ formatMetricVal(hoveredSlice.total) }}</span>
                </div>
                <div v-for="e in hoveredSlice.entries.filter((x) => x.val > 0)" :key="e.name" class="flex items-center justify-between gap-2">
                  <span class="inline-flex items-center gap-1 truncate">
                    <span class="w-1.5 h-1.5 rounded-full shrink-0" :style="{ background: e.color }" />
                    <span class="truncate max-w-[85px]">{{ e.name }}</span>
                  </span>
                  <span>{{ formatMetricVal(e.val) }}</span>
                </div>
                <div v-if="hoveredSlice.total <= 0" class="opacity-55">该小时无消耗</div>
              </div>
            </Transition>
            </template>
          </div>

          <!-- 右：精简模型排行条（点击独奏聚焦 + 同步过滤下方流水） -->
          <div class="md:col-span-5 space-y-2 max-h-[210px] overflow-y-auto pr-1">
            <div
              v-for="row in modelTableRows"
              :key="row.name"
              class="rounded-lg px-2 py-1.5 cursor-pointer transition-colors duration-[140ms]"
              :class="[
                selectedName === row.name
                  ? isDark
                    ? 'bg-indigo-500/15 ring-1 ring-indigo-400/40'
                    : 'bg-indigo-50 ring-1 ring-indigo-300'
                  : isDark
                    ? 'hover:bg-white/[0.04]'
                    : 'hover:bg-slate-50',
                focusedName && focusedName !== row.name ? 'opacity-55' : 'opacity-100',
              ]"
              @mouseenter="hoveredName = row.name"
              @mouseleave="hoveredName = null"
              @click="focusAndFilterModel(row.name)"
            >
              <div class="flex items-center justify-between gap-2 text-xs">
                <span class="flex items-center gap-1.5 font-medium truncate">
                  <span class="w-2 h-2 rounded-full shrink-0" :style="{ background: row.color }" />
                  <span class="truncate">{{ row.name }}</span>
                </span>
                <span class="font-mono font-semibold shrink-0">
                  {{ hoveredSlice ? formatMetricVal(hoveredSlice.byName.get(row.name) ?? 0) : row.displayVal }}
                </span>
              </div>
              <div class="w-full h-1.5 rounded-full overflow-hidden my-1" :class="isDark ? 'bg-white/[0.08]' : 'bg-slate-200'">
                <div
                  class="h-full w-full rounded-full origin-left transition-transform duration-[260ms] ease-[var(--motion-ease-out)]"
                  :style="{
                    transform: `scaleX(${
                      hoveredSlice
                        ? hoveredSlice.total > 0
                          ? Math.min(1, (hoveredSlice.byName.get(row.name) ?? 0) / hoveredSlice.total)
                          : 0
                        : Math.max(0.03, Math.min(1, row.percentage / 100))
                    })`,
                    background: row.color,
                  }"
                />
              </div>
              <div class="text-[10px] font-mono opacity-65 truncate">
                {{ formatTokens(row.tokens) }} tok · {{ fmt(row.credits) }} · {{ row.percentage.toFixed(0) }}%
                <template v-if="row.avgSpeed > 0"> · {{ formatTokens(row.avgSpeed) }}/s</template>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 3. 模型健康时间线（对标图 1 中部：每模型一行 36 格状态条 + 正常率） -->
      <div v-if="modelTableRows.length" :class="cardClass" class="space-y-2">
        <div class="flex items-center justify-between text-xs">
          <span class="font-semibold flex items-center gap-1.5">
            <span class="i-lucide-heart-pulse w-3.5 h-3.5 text-emerald-400" />
            模型健康时间线
          </span>
          <span class="text-[11px] font-mono opacity-65">
            {{ summary.normalPct.toFixed(1) }}% 正常 · 悬停查单次 / 点击跳转流水
          </span>
        </div>
        <div class="space-y-1.5">
          <div
            v-for="row in modelTableRows"
            :key="`tl-${row.name}`"
            class="grid grid-cols-[110px_1fr_44px] items-center gap-2 text-[11px]"
          >
            <span class="truncate font-medium opacity-85" :title="row.name">{{ row.name }}</span>
            <div class="grid gap-[2px]" style="grid-template-columns: repeat(36, minmax(0, 1fr))">
              <template v-for="(slot, sIdx) in row.timeline" :key="sIdx">
                <Tooltip v-if="slot.history" :content="slot.tooltip">
                  <button
                    type="button"
                    class="h-3 rounded-[2px] border-0 p-0 cursor-pointer transition-transform duration-[100ms] hover:scale-y-125"
                    :class="
                      slot.status === 'err'
                        ? 'bg-rose-500'
                        : slot.status === 'warn'
                          ? 'bg-amber-400'
                          : 'bg-emerald-500/85'
                    "
                    @click="jumpToHistoryItem(slot.history)"
                  />
                </Tooltip>
                <span
                  v-else
                  class="h-3 rounded-[2px]"
                  :class="isDark ? 'bg-white/[0.06]' : 'bg-slate-200/75'"
                />
              </template>
            </div>
            <span
              class="text-right font-mono text-[10px]"
              :class="row.normalRate < 95 ? 'text-amber-500 font-semibold' : 'opacity-70'"
            >
              {{ row.normalRate.toFixed(0) }}%
            </span>
          </div>
        </div>
      </div>

      <!-- 4. 模型性能与速度对比表（对标图 1 底部 & 图 2 模型速度表） -->
      <div v-if="modelTableRows.length" :class="cardClass" class="space-y-2">
        <div class="text-xs font-semibold flex items-center justify-between">
          <span class="flex items-center gap-1.5">
            <span class="i-lucide-gauge w-3.5 h-3.5 text-indigo-400" />
            模型性能与速度数据
          </span>
          <span class="text-[10px] opacity-60">点击行可筛选下方流水</span>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-left text-xs">
            <thead class="text-[10px] opacity-60 border-b" :class="isDark ? 'border-white/10' : 'border-slate-200'">
              <tr>
                <th class="py-1.5 pr-2 font-medium">{{ splitBy === 'source' ? '来源' : '模型' }}</th>
                <th class="py-1.5 px-2 font-medium text-right">请求</th>
                <th class="py-1.5 px-2 font-medium text-right">Token</th>
                <th class="py-1.5 px-2 font-medium text-right">{{ unitName(currency) }}</th>
                <th class="py-1.5 px-2 font-medium text-right">性价比</th>
                <th class="py-1.5 px-2 font-medium text-right">均耗时</th>
                <th class="py-1.5 px-2 font-medium text-right">均速</th>
                <th class="py-1.5 pl-2 font-medium text-right">峰值速度</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="row in modelTableRows"
                :key="`tb-${row.name}`"
                class="border-t cursor-pointer transition-colors"
                :class="isDark ? 'border-white/[0.06] hover:bg-white/[0.04]' : 'border-slate-100 hover:bg-slate-50'"
                @click="focusAndFilterModel(row.name)"
              >
                <td class="py-1.5 pr-2 font-medium whitespace-nowrap">
                  <span class="inline-flex items-center gap-1.5">
                    <span class="w-2 h-2 rounded-full shrink-0" :style="{ background: row.color }" />
                    <span class="truncate max-w-[130px]">{{ row.name }}</span>
                  </span>
                </td>
                <td class="py-1.5 px-2 text-right font-mono">{{ row.calls }}</td>
                <td class="py-1.5 px-2 text-right font-mono">{{ formatTokens(row.tokens) }}</td>
                <td class="py-1.5 px-2 text-right font-mono font-semibold text-amber-500">{{ fmt(row.credits) }}</td>
                <td class="py-1.5 px-2 text-right font-mono opacity-80">
                  {{ row.tokensPerCredit > 0 ? `${formatTokens(row.tokensPerCredit)}/cr` : '—' }}
                </td>
                <td class="py-1.5 px-2 text-right font-mono opacity-80">
                  {{ row.avgDurationSec > 0 ? `${row.avgDurationSec.toFixed(1)}s` : '—' }}
                </td>
                <td class="py-1.5 px-2 text-right font-mono text-emerald-500 dark:text-emerald-400">
                  {{ row.avgSpeed > 0 ? `${formatTokens(row.avgSpeed)}/s` : '—' }}
                </td>
                <td class="py-1.5 pl-2 text-right font-mono opacity-85">
                  {{ row.peakSpeed > 0 ? `${formatTokens(row.peakSpeed)}/s` : '—' }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- 5. 53 周用量热力图（对标图 2 热力图） -->
      <div v-if="heatmap?.items?.length" :class="cardClass">
        <QoderHeatmap
          :items="heatmap.items"
          :levels="heatmap.levels"
          :is-dark="isDark"
          :currency="currency"
        />
      </div>

      <!-- 6. 请求流水表（对标图 2 底部请求明细，支持搜索/筛选/排序/行内展开） -->
      <div id="obs-request-table" :class="cardClass" class="space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-semibold inline-flex items-center gap-1.5">
              <span class="i-lucide-list w-3.5 h-3.5 text-indigo-400" />
              {{ windowLabel }}请求明细
            </span>
            <Input
              v-model="searchQuery"
              icon="i-lucide-search"
              placeholder="搜索模型/会话…"
              clearable
              class="!w-36 !h-7"
            />
            <Select
              v-model="modelFilter"
              :options="modelFilterOptions"
              trigger-class="!h-7 !px-2 !rounded-lg !text-[11px] !w-auto min-w-[92px]"
            />
            <label v-if="summary.anomalyCount > 0" class="flex items-center gap-1 cursor-pointer text-[11px] text-rose-400 select-none">
              <Checkbox v-model="onlyAnomaly" />
              <span>仅异常</span>
            </label>
          </div>
          <span class="font-mono text-[11px] opacity-65">
            {{ filteredHistories.length }} 条 ·
            <strong class="text-amber-500">{{ fmt(filteredHistories.reduce((s, x) => s + (x.credits || 0), 0), 2) }}</strong>
          </span>
        </div>

        <div class="max-h-[240px] overflow-y-auto rounded-lg border" :class="isDark ? 'border-white/[0.08]' : 'border-slate-200'">
          <table class="w-full text-left text-xs">
            <thead class="sticky top-0 text-[10px]" :class="isDark ? 'bg-[#1d1942] text-indigo-200' : 'bg-slate-100 text-slate-600'">
              <tr>
                <th class="py-1.5 px-2.5 font-medium cursor-pointer" @click="toggleSort('time')">时间</th>
                <th class="py-1.5 px-2 font-medium">来源</th>
                <th class="py-1.5 px-2 font-medium">模型</th>
                <th class="py-1.5 px-2 font-medium text-right cursor-pointer" @click="toggleSort('tokens')">Tokens</th>
                <th class="py-1.5 px-2 font-medium text-right cursor-pointer" @click="toggleSort('duration')">耗时</th>
                <th class="py-1.5 px-2.5 font-medium text-right cursor-pointer" @click="toggleSort('credits')">{{ unitName(currency) }}</th>
              </tr>
            </thead>
            <tbody>
              <template v-for="item in filteredHistories" :key="item.business_id">
                <tr
                  class="border-t cursor-pointer transition-colors"
                  :class="[
                    isDark ? 'border-white/[0.05] hover:bg-white/[0.04]' : 'border-slate-100 hover:bg-slate-50',
                    item.isAnomaly ? (isDark ? 'bg-rose-950/25' : 'bg-rose-50/70') : '',
                  ]"
                  @click="expandedId = expandedId === item.business_id ? null : item.business_id"
                >
                  <td class="py-1.5 px-2.5 font-mono whitespace-nowrap">
                    {{ dayjs(item.begin_at || item.time).format('MM-DD HH:mm:ss') }}
                    <span v-if="item.isAnomaly" class="ml-1 px-1 rounded text-[9px] bg-rose-500/20 text-rose-400 font-sans">异常</span>
                  </td>
                  <td class="py-1.5 px-2 whitespace-nowrap">
                    <span class="px-1.5 py-0.5 rounded text-[10px]" :class="isDark ? 'bg-indigo-500/20 text-indigo-300' : 'bg-indigo-50 text-indigo-700'">
                      {{ item.source }}
                    </span>
                  </td>
                  <td class="py-1.5 px-2 truncate max-w-[130px]">{{ item.model_category }}</td>
                  <td class="py-1.5 px-2 text-right font-mono opacity-80">{{ formatTokens(item.total_tokens || 0) }}</td>
                  <td class="py-1.5 px-2 text-right font-mono opacity-75">{{ formatDuration(item.begin_at, item.finish_at) }}</td>
                  <td class="py-1.5 px-2.5 text-right font-mono font-semibold text-amber-500">{{ fmt(item.credits, 2) }}</td>
                </tr>
                <tr v-if="expandedId === item.business_id" :class="isDark ? 'bg-[#120f29]' : 'bg-slate-50'">
                  <td colspan="6" class="px-3 py-1.5 text-[10px] font-mono opacity-80 border-t" :class="isDark ? 'border-white/[0.06]' : 'border-slate-200'">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <div class="flex flex-wrap gap-x-3 gap-y-1">
                        <span>操作: {{ item.operation || item.kind || '—' }}</span>
                        <span :class="privacyMode ? 'blur-[3px]' : ''">会话: {{ item.session_id ? item.session_id.slice(0, 14) : '—' }}</span>
                        <span v-if="item.anomalyReason" class="text-rose-400 font-sans">{{ item.anomalyReason }}</span>
                      </div>
                      <Button
                        v-if="item.session_id"
                        variant="secondary"
                        size="sm"
                        icon="i-lucide-filter"
                        class="!h-5 !px-2 !text-[10px]"
                        @click.stop="searchQuery = item.session_id.slice(0, 8)"
                      >
                        仅看该会话
                      </Button>
                    </div>
                  </td>
                </tr>
              </template>
              <tr v-if="filteredHistories.length === 0">
                <td colspan="6" class="py-6">
                  <Empty title="暂无匹配的调用记录" description="尝试清空筛选条件" />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </TooltipProvider>
</template>
