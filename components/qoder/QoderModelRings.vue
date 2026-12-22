<script lang="ts" setup>
import { computed, ref } from 'vue';
import dayjs from 'dayjs';
import { Button, SegmentedControl, Tooltip, TooltipProvider } from '@/components/ui';
import { formatAxis, formatCredits, unitName } from '@/services/qoderCurrency';
import type { DisplayCurrency, QoderModelStat, QoderSourceStat, QoderUsageHistoryItem } from '@/types/qoder';

const props = withDefaults(
  defineProps<{
    models: QoderModelStat[];
    sources: QoderSourceStat[];
    compareModels?: QoderModelStat[];
    compareSources?: QoderSourceStat[];
    histories?: QoderUsageHistoryItem[];
    totalCredits: number;
    totalTokens: number;
    dayLabel?: string;
    numberUnit?: 'en' | 'zh';
    displayCurrency?: DisplayCurrency;
    isDark?: boolean;
  }>(),
  {
    compareModels: () => [],
    compareSources: () => [],
    histories: () => [],
    dayLabel: '今日',
    numberUnit: 'en',
    displayCurrency: 'credits',
    isDark: true,
  },
);

const emit = defineEmits<{
  (e: 'filter-model', model: string): void;
  (e: 'filter-source', source: string): void;
  (e: 'drill-session', sessionId: string): void;
}>();

const PALETTE = ['#818cf8', '#22d3ee', '#34d399', '#f59e0b', '#fb7185', '#a78bfa'];

const viewMode = ref<'curves' | 'quadrant'>('curves');
const metricMode = ref<'credits' | 'tokens' | 'calls'>('credits');
const splitBy = ref<'model' | 'source'>('model');

// Datadog / Grafana 风格双向联动状态
const hoveredName = ref<string | null>(null);
const selectedName = ref<string | null>(null);
const hoveredHourIdx = ref<number | null>(null);

const focusedName = computed(() => hoveredName.value ?? selectedName.value);

const viewOptions = [
  { value: 'curves', label: '趋势曲线', icon: 'i-lucide-trending-up' },
  { value: 'quadrant', label: '性价比象限', icon: 'i-lucide-scatter-chart' },
];

const metricOptions = computed(() => [
  { value: 'credits', label: unitName(props.displayCurrency) },
  { value: 'tokens', label: 'Tokens' },
  { value: 'calls', label: '请求' },
]);

const splitOptions = [
  { value: 'model', label: '模型' },
  { value: 'source', label: '来源' },
];

function formatCreditsVal(credits: number): string {
  return formatCredits(credits, props.displayCurrency);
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

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '—';
  if (sec < 60) return `${sec.toFixed(1)}s`;
  return `${(sec / 60).toFixed(1)}m`;
}

// 昨日对比索引（按模型/来源名 -> 昨日数值）
const compareMap = computed(() => {
  const map = new Map<string, number>();
  if (splitBy.value === 'source') {
    for (const s of props.compareSources) {
      map.set(
        s.source,
        metricMode.value === 'tokens' ? s.tokens : metricMode.value === 'calls' ? s.calls : s.credits,
      );
    }
  } else {
    for (const m of props.compareModels) {
      map.set(
        m.model,
        metricMode.value === 'tokens' ? m.tokens : metricMode.value === 'calls' ? m.calls : m.credits,
      );
    }
  }
  return map;
});

function calcDelta(name: string, curVal: number): { label: string; tone: 'up' | 'down' | 'new' | 'flat' } | null {
  if (props.compareModels.length === 0 && props.compareSources.length === 0) return null;
  const prev = compareMap.value.get(name) ?? 0;
  if (prev <= 0 && curVal > 0) return { label: '新', tone: 'new' };
  if (prev <= 0) return null;
  const pct = Math.round(((curVal - prev) / prev) * 100);
  if (Math.abs(pct) < 5) return { label: '持平', tone: 'flat' };
  return { label: `${pct > 0 ? '+' : ''}${pct}%`, tone: pct > 0 ? 'up' : 'down' };
}

// 每个模型/来源的详细体检数据（P95 耗时、异常次数、最近 20 次交互点阵）
interface HealthDotItem {
  status: 'ok' | 'warn' | 'err' | 'empty';
  history?: QoderUsageHistoryItem;
  tooltip?: string;
}

const detailStatsByKey = computed(() => {
  const map = new Map<
    string,
    {
      p95Sec: number;
      anomalyCount: number;
      anomalyCredits: number;
      dots: HealthDotItem[];
    }
  >();

  const grouped = new Map<string, QoderUsageHistoryItem[]>();
  for (const h of props.histories) {
    const key = splitBy.value === 'source' ? h.source || 'Other' : h.model_category || 'Unknown';
    const arr = grouped.get(key) ?? [];
    arr.push(h);
    grouped.set(key, arr);
  }

  for (const [key, list] of grouped.entries()) {
    const durations = list
      .map((h) => Math.max(0, ((h.finish_at || 0) - (h.begin_at || 0)) / 1000))
      .filter((d) => d > 0)
      .sort((a, b) => a - b);
    const p95Idx = durations.length > 0 ? Math.min(durations.length - 1, Math.floor(durations.length * 0.95)) : -1;
    const p95Sec = p95Idx >= 0 ? durations[p95Idx]! : 0;

    let anomalyCount = 0;
    let anomalyCredits = 0;
    for (const h of list) {
      if (h.isAnomaly) {
        anomalyCount++;
        anomalyCredits += Number(h.credits) || 0;
      }
    }

    const recent = list.slice(0, 20);
    const dots: HealthDotItem[] = recent.map((h) => {
      const status: 'ok' | 'warn' | 'err' = h.isAnomaly ? 'err' : (h.credits || 0) >= 15 ? 'warn' : 'ok';
      const dur = Math.max(0, Math.round(((h.finish_at || 0) - (h.begin_at || 0)) / 1000));
      const ts = dayjs(h.begin_at || h.time).format('HH:mm:ss');
      const reason = h.anomalyReason ? ` · ${h.anomalyReason}` : '';
      return {
        status,
        history: h,
        tooltip: `${ts} · ${formatCreditsVal(h.credits)} · ${formatTokens(h.total_tokens || 0)} tok · ${dur}s${reason}`,
      };
    });
    while (dots.length < 20) dots.push({ status: 'empty' });

    map.set(key, { p95Sec, anomalyCount, anomalyCredits, dots });
  }
  return map;
});

// 找出今日性价比最高（tok/cr 最高且调用 >= 2 次）的经济参考模型，用于省流测算
const bestEconomyModel = computed(() => {
  const candidates = props.models.filter((m) => m.credits > 0 && m.tokens > 0 && m.calls >= 2);
  if (candidates.length < 2) return null;
  return [...candidates].sort((a, b) => b.tokensPerCredit - a.tokensPerCredit)[0] ?? null;
});

// 统一排行条目（支持按模型 / 按来源）
const rankedItems = computed(() => {
  if (splitBy.value === 'source') {
    const totalCalls = props.sources.reduce((s, x) => s + x.calls, 0);
    return props.sources.map((s, idx) => {
      const val =
        metricMode.value === 'tokens'
          ? s.tokens
          : metricMode.value === 'calls'
            ? s.calls
            : s.credits;
      const total =
        metricMode.value === 'tokens'
          ? props.totalTokens
          : metricMode.value === 'calls'
            ? totalCalls
            : props.totalCredits;
      const creditShare = props.totalCredits > 0 ? (s.credits / props.totalCredits) * 100 : 0;
      const tokenShare = props.totalTokens > 0 ? (s.tokens / props.totalTokens) * 100 : 0;
      const divergence = tokenShare > 1 ? creditShare / tokenShare : 1;
      const tokPerCr = s.credits > 0 ? s.tokens / s.credits : 0;
      return {
        name: s.source,
        color: PALETTE[idx % PALETTE.length]!,
        credits: s.credits,
        tokens: s.tokens,
        calls: s.calls,
        avgCredits: s.calls > 0 ? s.credits / s.calls : 0,
        tokensPerCredit: tokPerCr,
        percentage: total > 0 ? (val / total) * 100 : s.percentage,
        creditShare,
        tokenShare,
        divergence,
        delta: calcDelta(s.source, val),
        displayVal:
          metricMode.value === 'tokens'
            ? formatTokens(s.tokens)
            : metricMode.value === 'calls'
              ? String(s.calls)
              : formatCreditsVal(s.credits),
        tokensPerSecond: 0,
        avgDurationSec: 0,
      };
    });
  }

  const totalCalls = props.models.reduce((s, x) => s + x.calls, 0);
  return props.models.map((m, idx) => {
    const val =
      metricMode.value === 'tokens'
        ? m.tokens
        : metricMode.value === 'calls'
          ? m.calls
          : m.credits;
    const total =
      metricMode.value === 'tokens'
        ? props.totalTokens
        : metricMode.value === 'calls'
          ? totalCalls
          : props.totalCredits;
    const creditShare = props.totalCredits > 0 ? (m.credits / props.totalCredits) * 100 : 0;
    const tokenShare = props.totalTokens > 0 ? (m.tokens / props.totalTokens) * 100 : 0;
    const divergence = tokenShare > 1 ? creditShare / tokenShare : 1;
    return {
      name: m.model,
      color: PALETTE[idx % PALETTE.length]!,
      credits: m.credits,
      tokens: m.tokens,
      calls: m.calls,
      avgCredits: m.avgCredits,
      tokensPerCredit: m.tokensPerCredit,
      percentage: total > 0 ? (val / total) * 100 : m.percentage,
      creditShare,
      tokenShare,
      divergence,
      delta: calcDelta(m.model, val),
      displayVal:
        metricMode.value === 'tokens'
          ? formatTokens(m.tokens)
          : metricMode.value === 'calls'
            ? String(m.calls)
            : formatCreditsVal(m.credits),
      tokensPerSecond: m.tokensPerSecond,
      avgDurationSec: m.avgDurationSec,
    };
  });
});

// 多系列 24h 平滑贝塞尔曲线数据（Top 4，支持悬停查数 + 峰值标记 + 按小时反刷右侧排行）
const curveSeries = computed(() => {
  const topItems = rankedItems.value.slice(0, 4);
  const topNames = topItems.map((r) => r.name);
  if (topNames.length === 0) {
    return { series: [], hours: [] as number[], maxVal: 1, w: 400, hPx: 196, pL: 38, pR: 12, pT: 16, plotH: 158, plotW: 350, buckets: new Map<string, number[]>() };
  }

  const activeHoursSet = new Set<number>();
  const buckets = new Map<string, number[]>();
  topNames.forEach((name) => buckets.set(name, Array.from({ length: 24 }, () => 0)));

  for (const h of props.histories) {
    const key = splitBy.value === 'source' ? h.source || 'Other' : h.model_category || 'Unknown';
    const arr = buckets.get(key);
    if (!arr) continue;
    const hr = dayjs(h.begin_at || h.time).hour();
    if (hr >= 0 && hr < 24) {
      activeHoursSet.add(hr);
      const delta =
        metricMode.value === 'tokens'
          ? Number(h.total_tokens) || 0
          : metricMode.value === 'calls'
            ? 1
            : Number(h.credits) || 0;
      arr[hr] = (arr[hr] ?? 0) + delta;
    }
  }

  const minH = activeHoursSet.size > 0 ? Math.max(0, Math.min(...activeHoursSet) - 1) : 0;
  const maxH = activeHoursSet.size > 0 ? Math.min(23, Math.max(...activeHoursSet) + 1) : 23;
  const hours: number[] = [];
  for (let hr = minH; hr <= maxH; hr++) hours.push(hr);
  if (hours.length < 2) {
    hours.length = 0;
    for (let hr = 0; hr <= 23; hr += 3) hours.push(hr);
  }

  let maxVal = 1;
  topNames.forEach((name) => {
    const arr = buckets.get(name)!;
    hours.forEach((hr) => {
      if ((arr[hr] ?? 0) > maxVal) maxVal = arr[hr]!;
    });
  });

  const w = 400;
  const hPx = 196;
  const pL = 38;
  const pR = 12;
  const pT = 16;
  const pB = 22;
  const plotW = w - pL - pR;
  const plotH = hPx - pT - pB;

  const series = topNames.map((name, idx) => {
    const arr = buckets.get(name)!;
    let peakVal = -1;
    let peakIdx = 0;
    const pts = hours.map((hr, i) => {
      const val = arr[hr] ?? 0;
      if (val > peakVal) {
        peakVal = val;
        peakIdx = i;
      }
      const x = hours.length === 1 ? pL + plotW / 2 : pL + (i / (hours.length - 1)) * plotW;
      const y = pT + plotH * (1 - val / (maxVal * 1.12));
      return { x, y, val, hr };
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
      color: PALETTE[idx % PALETTE.length]!,
      line,
      area,
      pts,
      peak: pts[peakIdx],
    };
  });

  return { series, hours, maxVal: maxVal * 1.12, w, hPx, pL, pR, pT, plotH, plotW, buckets };
});

// 悬停小时的实时切片读数（左图 → 右表联动）
const hoveredHourSlice = computed(() => {
  const idx = hoveredHourIdx.value;
  if (idx === null || viewMode.value !== 'curves') return null;
  const hr = curveSeries.value.hours[idx];
  if (hr === undefined) return null;
  const x =
    curveSeries.value.hours.length === 1
      ? curveSeries.value.pL + curveSeries.value.plotW / 2
      : curveSeries.value.pL + (idx / (curveSeries.value.hours.length - 1)) * curveSeries.value.plotW;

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
  return { hr, idx, x, label: `${String(hr).padStart(2, '0')}:00`, entries, total, byName };
});

function formatMetricVal(val: number): string {
  if (metricMode.value === 'tokens') return formatTokens(val);
  if (metricMode.value === 'calls') return `${Math.round(val)} 次`;
  return formatCreditsVal(val);
}

// Artificial Analysis 风格：帕累托性价比象限（X = 每百万 Token 成本，Y = 吞吐 tok/s，半径 = 消耗占比）
const quadrantData = computed(() => {
  const w = 400;
  const hPx = 196;
  const pL = 44;
  const pR = 18;
  const pT = 18;
  const pB = 26;
  const plotW = w - pL - pR;
  const plotH = hPx - pT - pB;

  const valid = props.models
    .map((m, idx) => {
      const costPer1M = m.tokens > 0 ? (m.credits / m.tokens) * 1_000_000 : m.avgCredits;
      return {
        name: m.model,
        color: PALETTE[idx % PALETTE.length]!,
        credits: m.credits,
        tokens: m.tokens,
        calls: m.calls,
        costPer1M,
        speed: m.tokensPerSecond,
        tokensPerCredit: m.tokensPerCredit,
        avgCredits: m.avgCredits,
      };
    })
    .filter((m) => m.credits > 0);

  if (valid.length === 0) {
    return { points: [], w, hPx, pL, pR, pT, pB, plotW, plotH, maxCost: 1, maxSpeed: 1, midX: pL + plotW / 2, midY: pT + plotH / 2 };
  }

  const maxCost = Math.max(...valid.map((v) => v.costPer1M)) * 1.18 || 1;
  const maxSpeed = Math.max(...valid.map((v) => v.speed)) * 1.2 || 1;
  const maxCredits = Math.max(...valid.map((v) => v.credits)) || 1;

  const sortedCosts = [...valid.map((v) => v.costPer1M)].sort((a, b) => a - b);
  const sortedSpeeds = [...valid.map((v) => v.speed)].sort((a, b) => a - b);
  const medCost = sortedCosts[Math.floor(sortedCosts.length / 2)] ?? maxCost / 2;
  const medSpeed = sortedSpeeds[Math.floor(sortedSpeeds.length / 2)] ?? maxSpeed / 2;

  const points = valid.map((v) => {
    const x = pL + (v.costPer1M / maxCost) * plotW;
    const y = pT + plotH * (1 - v.speed / maxSpeed);
    const r = 6 + Math.sqrt(v.credits / maxCredits) * 11;
    return { ...v, x, y, r };
  });

  return {
    points,
    w,
    hPx,
    pL,
    pR,
    pT,
    pB,
    plotW,
    plotH,
    maxCost,
    maxSpeed,
    midX: pL + (medCost / maxCost) * plotW,
    midY: pT + plotH * (1 - medSpeed / maxSpeed),
  };
});

// 计算某模型若切 30% 给最经济主力模型能省多少 Credits
function estimateSavings(item: { name: string; credits: number; tokens: number; tokensPerCredit: number }): {
  targetName: string;
  savedCredits: number;
} | null {
  if (splitBy.value !== 'model') return null;
  const best = bestEconomyModel.value;
  if (!best || best.model === item.name || item.tokensPerCredit <= 0) return null;
  if (best.tokensPerCredit <= item.tokensPerCredit * 1.25) return null;
  const shiftedTokens = item.tokens * 0.3;
  const currentCost = shiftedTokens / item.tokensPerCredit;
  const newCost = shiftedTokens / best.tokensPerCredit;
  const saved = currentCost - newCost;
  if (saved < 2) return null;
  return { targetName: best.model, savedCredits: saved };
}

function toggleSelect(name: string) {
  selectedName.value = selectedName.value === name ? null : name;
}

function handleDrillFilter(name: string) {
  if (splitBy.value === 'source') {
    emit('filter-source', name);
  } else {
    emit('filter-model', name);
  }
}
</script>

<template>
  <TooltipProvider :delay-duration="220" :skip-delay-duration="450">
    <div class="space-y-2.5">
      <div v-if="models.length === 0" class="py-10 text-center text-xs opacity-55">
        {{ dayLabel }}暂无模型消耗数据
      </div>

      <template v-else>
        <!-- 顶部控制栏：指标 + 曲线/性价比象限 + 拆分维度 -->
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 flex-wrap">
            <SegmentedControl v-model="viewMode" :options="viewOptions" class="!w-auto" />
            <SegmentedControl
              v-if="viewMode === 'curves'"
              v-model="metricMode"
              :options="metricOptions"
              class="!w-auto"
            />
          </div>
          <div class="flex items-center gap-2 text-xs">
            <span
              v-if="hoveredHourSlice"
              class="text-[11px] font-mono px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-400"
            >
              联动时段 {{ hoveredHourSlice.label }}
            </span>
            <span
              v-else-if="selectedName"
              class="text-[11px] px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-400 inline-flex items-center gap-1 cursor-pointer"
              @click="selectedName = null"
            >
              聚焦 {{ selectedName }}
              <span class="i-lucide-x w-3 h-3" />
            </span>
            <SegmentedControl v-model="splitBy" :options="splitOptions" class="!w-auto" />
          </div>
        </div>

        <!-- 主体分栏：左侧交互图（趋势曲线 / 性价比象限） + 右侧可展开体检排行 -->
        <div class="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
          <!-- 左侧 7 列 -->
          <div
            class="md:col-span-7 relative rounded-xl border p-3"
            :class="isDark ? 'bg-[#191538] border-[#2c275b]' : 'bg-slate-50/90 border-slate-200'"
          >
            <Transition name="motion-tab" mode="out-in">
              <!-- 模式 1：多系列平滑曲线（支持双向联动刷选 + 独奏高亮） -->
              <div v-if="viewMode === 'curves'" key="mode-curves" class="relative">
                <svg
                  :viewBox="`0 0 ${curveSeries.w} ${curveSeries.hPx}`"
                  class="w-full h-auto overflow-visible select-none"
                  @mouseleave="hoveredHourIdx = null"
                >
                  <!-- Y 轴虚线 -->
                  <g v-for="r in [0, 0.5, 1]" :key="r">
                    <line
                      :x1="curveSeries.pL"
                      :x2="curveSeries.w - curveSeries.pR"
                      :y1="curveSeries.pT + curveSeries.plotH * (1 - r)"
                      :y2="curveSeries.pT + curveSeries.plotH * (1 - r)"
                      :stroke="isDark ? 'rgba(148,163,184,0.14)' : 'rgba(100,116,139,0.18)'"
                      stroke-dasharray="2 3"
                    />
                    <text
                      :x="curveSeries.pL - 5"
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
                            : formatAxis(curveSeries.maxVal * r, displayCurrency)
                      }}
                    </text>
                  </g>

                  <!-- 面积与平滑曲线（使用内联 style.opacity 避免 UnoCSS Attributify 误解析） -->
                  <g
                    v-for="s in curveSeries.series"
                    :key="s.name"
                    class="transition-opacity duration-[160ms]"
                    :style="{ opacity: focusedName && focusedName !== s.name ? 0.14 : 1 }"
                  >
                    <path :d="s.area" :fill="s.color" :style="{ opacity: focusedName === s.name ? 0.24 : 0.13 }" />
                    <path
                      :d="s.line"
                      fill="none"
                      :stroke="s.color"
                      :stroke-width="focusedName === s.name ? 2.6 : 1.9"
                      stroke-linecap="round"
                    />
                    <!-- 独奏聚焦时标出峰值点 -->
                    <g v-if="focusedName === s.name && s.peak && s.peak.val > 0 && !hoveredHourSlice">
                      <circle :cx="s.peak.x" :cy="s.peak.y" r="3.5" :fill="s.color" :stroke="isDark ? '#191538' : '#ffffff'" stroke-width="1.5" />
                      <text
                        :x="s.peak.x"
                        :y="Math.max(11, s.peak.y - 7)"
                        text-anchor="middle"
                        style="font-size: 9px; font-weight: 600"
                        :fill="s.color"
                      >
                        峰值 {{ formatMetricVal(s.peak.val) }}
                      </text>
                    </g>
                  </g>

                  <!-- 磁吸悬停竖线 + 交点圆 -->
                  <g v-if="hoveredHourSlice" class="pointer-events-none">
                    <line
                      :x1="0"
                      :x2="0"
                      :y1="curveSeries.pT"
                      :y2="curveSeries.pT + curveSeries.plotH"
                      stroke="#a5b4fc"
                      stroke-width="1"
                      stroke-dasharray="2 2"
                      :style="{
                        transform: `translateX(${hoveredHourSlice.x}px)`,
                        transition: 'transform 80ms var(--motion-ease-out)',
                      }"
                    />
                    <circle
                      v-for="e in hoveredHourSlice.entries.filter((x) => x.val > 0)"
                      :key="`pt-${e.name}`"
                      :cx="hoveredHourSlice.x"
                      :cy="e.y"
                      r="3.2"
                      :fill="e.color"
                      :stroke="isDark ? '#191538' : '#ffffff'"
                      stroke-width="1.5"
                    />
                  </g>

                  <!-- 透明小时交互热区 -->
                  <rect
                    v-for="(hr, i) in curveSeries.hours"
                    :key="`hit-${hr}`"
                    :x="
                      (curveSeries.hours.length === 1
                        ? curveSeries.pL + curveSeries.plotW / 2
                        : curveSeries.pL + (i / (curveSeries.hours.length - 1)) * curveSeries.plotW) -
                      curveSeries.plotW / Math.max(1, curveSeries.hours.length) / 2
                    "
                    :y="curveSeries.pT"
                    :width="Math.max(10, curveSeries.plotW / Math.max(1, curveSeries.hours.length))"
                    :height="curveSeries.plotH"
                    fill="transparent"
                    class="cursor-crosshair"
                    @mouseenter="hoveredHourIdx = i"
                  />

                  <!-- X 轴小时刻度 -->
                  <g v-for="(hr, i) in curveSeries.hours" :key="`x-${hr}`">
                    <text
                      v-if="i % Math.max(1, Math.floor(curveSeries.hours.length / 6)) === 0 || i === curveSeries.hours.length - 1"
                      :x="
                        curveSeries.hours.length === 1
                          ? curveSeries.pL + curveSeries.plotW / 2
                          : curveSeries.pL + (i / (curveSeries.hours.length - 1)) * curveSeries.plotW
                      "
                      :y="curveSeries.hPx - 5"
                      text-anchor="middle"
                      style="font-size: 9px"
                      :fill="hoveredHourIdx === i ? '#818cf8' : isDark ? '#8b8db8' : '#64748b'"
                    >
                      {{ String(hr).padStart(2, '0') }}:00
                    </text>
                  </g>
                </svg>

                <!-- 悬停浮窗（左右自动镜像防遮挡） -->
                <Transition name="motion-pop">
                  <div
                    v-if="hoveredHourSlice"
                    class="absolute top-1 z-10 rounded-lg border px-2.5 py-1.5 text-[10px] shadow-md pointer-events-none min-w-[140px] backdrop-blur-md space-y-0.5 font-mono"
                    :class="[
                      isDark ? 'bg-[#14112e]/95 border-white/15 text-slate-100' : 'bg-white/95 border-slate-200 text-slate-900',
                      hoveredHourSlice.idx >= curveSeries.hours.length / 2 ? 'left-1.5' : 'right-1.5',
                    ]"
                  >
                    <div class="font-semibold flex items-center justify-between gap-2 pb-0.5 border-b border-black/5 dark:border-white/10">
                      <span>{{ hoveredHourSlice.label }}</span>
                      <span>{{ formatMetricVal(hoveredHourSlice.total) }}</span>
                    </div>
                    <div
                      v-for="e in hoveredHourSlice.entries.filter((x) => x.val > 0)"
                      :key="`tip-${e.name}`"
                      class="flex items-center justify-between gap-2"
                    >
                      <span class="inline-flex items-center gap-1 truncate">
                        <span class="w-1.5 h-1.5 rounded-full shrink-0" :style="{ background: e.color }" />
                        <span class="truncate max-w-[84px]">{{ e.name }}</span>
                      </span>
                      <span>{{ formatMetricVal(e.val) }}</span>
                    </div>
                    <div v-if="hoveredHourSlice.total <= 0" class="opacity-55">该时段无消耗</div>
                  </div>
                </Transition>
              </div>

              <!-- 模式 2：Artificial Analysis 帕累托性价比象限（单价 vs 速度 vs 消耗气泡） -->
              <div v-else key="mode-quadrant" class="relative">
                <svg :viewBox="`0 0 ${quadrantData.w} ${quadrantData.hPx}`" class="w-full h-auto overflow-visible select-none">
                  <!-- 四象限中位参考线 -->
                  <line
                    :x1="quadrantData.midX"
                    :x2="quadrantData.midX"
                    :y1="quadrantData.pT"
                    :y2="quadrantData.pT + quadrantData.plotH"
                    :stroke="isDark ? 'rgba(148,163,184,0.2)' : 'rgba(100,116,139,0.22)'"
                    stroke-dasharray="3 3"
                  />
                  <line
                    :x1="quadrantData.pL"
                    :x2="quadrantData.w - quadrantData.pR"
                    :y1="quadrantData.midY"
                    :y2="quadrantData.midY"
                    :stroke="isDark ? 'rgba(148,163,184,0.2)' : 'rgba(100,116,139,0.22)'"
                    stroke-dasharray="3 3"
                  />

                  <!-- 象限语义标注 -->
                  <text :x="quadrantData.pL + 4" :y="quadrantData.pT + 10" style="font-size: 9px; font-weight: 600" fill="#10b981" opacity="0.8">
                    ↖ 高效省流前沿
                  </text>
                  <text :x="quadrantData.w - quadrantData.pR - 4" :y="quadrantData.pT + quadrantData.plotH - 4" text-anchor="end" style="font-size: 9px; font-weight: 600" fill="#f43f5e" opacity="0.75">
                    高耗低速区 ↘
                  </text>

                  <!-- 坐标轴边框 -->
                  <line
                    :x1="quadrantData.pL"
                    :x2="quadrantData.w - quadrantData.pR"
                    :y1="quadrantData.pT + quadrantData.plotH"
                    :y2="quadrantData.pT + quadrantData.plotH"
                    :stroke="isDark ? 'rgba(148,163,184,0.25)' : 'rgba(100,116,139,0.28)'"
                  />
                  <line
                    :x1="quadrantData.pL"
                    :x2="quadrantData.pL"
                    :y1="quadrantData.pT"
                    :y2="quadrantData.pT + quadrantData.plotH"
                    :stroke="isDark ? 'rgba(148,163,184,0.25)' : 'rgba(100,116,139,0.28)'"
                  />

                  <!-- 轴标签 -->
                  <text :x="quadrantData.pL + quadrantData.plotW / 2" :y="quadrantData.hPx - 4" text-anchor="middle" style="font-size: 9px" :fill="isDark ? '#8b8db8' : '#64748b'">
                    单位成本（cr / 1M tok · 越左越省钱）→
                  </text>
                  <text
                    :x="11"
                    :y="quadrantData.pT + quadrantData.plotH / 2"
                    text-anchor="middle"
                    :transform="`rotate(-90 11 ${quadrantData.pT + quadrantData.plotH / 2})`"
                    style="font-size: 9px"
                    :fill="isDark ? '#8b8db8' : '#64748b'"
                  >
                    吞吐 tok/s ↑
                  </text>

                  <!-- 模型气泡 -->
                  <g
                    v-for="pt in quadrantData.points"
                    :key="`q-${pt.name}`"
                    class="cursor-pointer transition-opacity duration-[160ms]"
                    :style="{ opacity: focusedName && focusedName !== pt.name ? 0.25 : 1 }"
                    @mouseenter="hoveredName = pt.name"
                    @mouseleave="hoveredName = null"
                    @click="toggleSelect(pt.name)"
                  >
                    <circle
                      :cx="pt.x"
                      :cy="pt.y"
                      :r="pt.r"
                      :fill="pt.color"
                      fill-opacity="0.32"
                      :stroke="pt.color"
                      :stroke-width="focusedName === pt.name ? 2.4 : 1.6"
                    />
                    <text
                      :x="pt.x"
                      :y="pt.y - pt.r - 4"
                      text-anchor="middle"
                      style="font-size: 9px; font-weight: 600"
                      :fill="isDark ? '#e2e8f0' : '#1e293b'"
                    >
                      {{ pt.name.length > 14 ? `${pt.name.slice(0, 13)}…` : pt.name }}
                    </text>
                  </g>
                </svg>
                <div class="text-[10px] opacity-60 mt-1 flex items-center justify-between">
                  <span>气泡大小 = 总消耗 · 点击气泡可展开右侧体检</span>
                  <span v-if="bestEconomyModel" class="font-mono text-emerald-500 dark:text-emerald-400">
                    最省：{{ bestEconomyModel.model }}
                  </span>
                </div>
              </div>
            </Transition>
          </div>

          <!-- 右侧 5 列：可联动、可展开体检抽屉 + 交互式 20 格点阵 -->
          <div class="md:col-span-5 space-y-2 max-h-[255px] overflow-y-auto pr-1">
            <div
              v-for="item in rankedItems"
              :key="item.name"
              class="rounded-xl border p-2 transition-[border-color,background-color,opacity] duration-[150ms] cursor-pointer"
              :class="[
                selectedName === item.name
                  ? isDark
                    ? 'bg-indigo-500/[0.12] border-indigo-400/50'
                    : 'bg-indigo-50/70 border-indigo-300'
                  : isDark
                    ? 'bg-[#191538]/70 border-white/[0.06] hover:border-white/[0.16]'
                    : 'bg-white border-slate-200/80 hover:border-slate-300',
                focusedName && focusedName !== item.name ? 'opacity-65' : 'opacity-100',
              ]"
              @mouseenter="hoveredName = item.name"
              @mouseleave="hoveredName = null"
              @click="toggleSelect(item.name)"
            >
              <div class="flex items-center justify-between gap-1.5 text-xs">
                <span class="flex items-center gap-1.5 font-medium min-w-0">
                  <span class="w-2 h-2 rounded-full shrink-0" :style="{ background: item.color }" />
                  <span class="truncate">{{ item.name }}</span>
                  <!-- Morningstar 溢价背离标签 -->
                  <Tooltip
                    v-if="item.divergence >= 1.35 && item.creditShare >= 20"
                    :content="`花钱占比 ${item.creditShare.toFixed(0)}% vs Token 占比 ${item.tokenShare.toFixed(0)}%（单位溢价 ${item.divergence.toFixed(1)}x）`"
                  >
                    <span class="text-[9px] px-1 py-0.2 rounded bg-amber-500/18 text-amber-500 dark:text-amber-300 font-mono shrink-0">
                      溢价 {{ item.divergence.toFixed(1) }}x
                    </span>
                  </Tooltip>
                  <!-- 昨日环比 -->
                  <span
                    v-if="item.delta && item.delta.tone !== 'flat'"
                    class="text-[9px] px-1 py-0.2 rounded font-mono shrink-0"
                    :class="
                      item.delta.tone === 'up'
                        ? 'bg-rose-500/15 text-rose-400'
                        : item.delta.tone === 'down'
                          ? 'bg-emerald-500/15 text-emerald-500 dark:text-emerald-400'
                          : 'bg-indigo-500/15 text-indigo-400'
                    "
                  >
                    {{ item.delta.label }}
                  </span>
                </span>
                <span class="font-mono font-bold shrink-0">
                  {{
                    hoveredHourSlice
                      ? formatMetricVal(hoveredHourSlice.byName.get(item.name) ?? 0)
                      : item.displayVal
                  }}
                </span>
              </div>

              <!-- 合成层 scaleX 进度条（悬停左图小时时同步切换为该小时占比） -->
              <div class="w-full h-1.5 rounded-full overflow-hidden my-1.5" :class="isDark ? 'bg-[#24204c]' : 'bg-slate-200'">
                <div
                  class="h-full w-full rounded-full origin-left transition-transform duration-[260ms] ease-[var(--motion-ease-out)]"
                  :style="{
                    transform: `scaleX(${
                      hoveredHourSlice
                        ? hoveredHourSlice.total > 0
                          ? Math.min(1, (hoveredHourSlice.byName.get(item.name) ?? 0) / hoveredHourSlice.total)
                          : 0
                        : Math.max(0.03, Math.min(1, item.percentage / 100))
                    })`,
                    background: item.color,
                  }"
                />
              </div>

              <div class="text-[10px] opacity-70 font-mono flex flex-wrap items-center justify-between gap-1">
                <span>
                  {{ formatTokens(item.tokens) }} tok
                  <template v-if="item.tokensPerCredit > 0"> · {{ formatTokens(item.tokensPerCredit) }}/cr</template>
                  <template v-if="item.tokensPerSecond > 0"> · {{ formatTokens(item.tokensPerSecond) }}/s</template>
                  · {{ item.percentage.toFixed(0) }}%
                </span>

                <!-- 交互式 20 格健康点阵：悬停看单次详情，点击直达该会话流水 -->
                <div
                  v-if="detailStatsByKey.get(item.name)"
                  class="inline-flex items-center gap-[1.5px]"
                  @click.stop
                >
                  <template v-for="(dot, dIdx) in detailStatsByKey.get(item.name)!.dots" :key="dIdx">
                    <Tooltip v-if="dot.history" :content="dot.tooltip">
                      <button
                        type="button"
                        class="w-[4.5px] h-2.5 rounded-[1px] border-0 p-0 cursor-pointer transition-transform duration-[100ms] hover:scale-y-125 hover:brightness-110"
                        :class="
                          dot.status === 'err'
                            ? 'bg-rose-500'
                            : dot.status === 'warn'
                              ? 'bg-amber-400'
                              : 'bg-emerald-400/85'
                        "
                        @click="dot.history.session_id ? emit('drill-session', dot.history.session_id) : handleDrillFilter(item.name)"
                      />
                    </Tooltip>
                    <span
                      v-else
                      class="w-[4.5px] h-2 rounded-[1px]"
                      :class="isDark ? 'bg-[#2a2455]' : 'bg-slate-200'"
                    />
                  </template>
                </div>
              </div>

              <!-- Apple 电池用量风格：点击展开「模型体检抽屉」 -->
              <div class="motion-collapse-grid" :data-open="selectedName === item.name" @click.stop>
                <div class="motion-collapse-inner">
                  <div
                    class="mt-2 pt-2 border-t text-[10px] space-y-1.5"
                    :class="isDark ? 'border-white/10' : 'border-slate-200/90'"
                  >
                    <div class="grid grid-cols-3 gap-1.5 font-mono">
                      <div class="rounded-md px-1.5 py-1" :class="isDark ? 'bg-white/[0.04]' : 'bg-slate-100/80'">
                        <div class="opacity-60 text-[9px]">单次均价</div>
                        <div class="font-semibold">{{ formatCreditsVal(item.avgCredits) }}</div>
                      </div>
                      <div class="rounded-md px-1.5 py-1" :class="isDark ? 'bg-white/[0.04]' : 'bg-slate-100/80'">
                        <div class="opacity-60 text-[9px]">均/P95 耗时</div>
                        <div class="font-semibold">
                          {{ formatSec(item.avgDurationSec) }} / {{ formatSec(detailStatsByKey.get(item.name)?.p95Sec ?? 0) }}
                        </div>
                      </div>
                      <div class="rounded-md px-1.5 py-1" :class="isDark ? 'bg-white/[0.04]' : 'bg-slate-100/80'">
                        <div class="opacity-60 text-[9px]">异常调用</div>
                        <div
                          class="font-semibold"
                          :class="(detailStatsByKey.get(item.name)?.anomalyCount ?? 0) > 0 ? 'text-rose-400' : 'text-emerald-400'"
                        >
                          {{ detailStatsByKey.get(item.name)?.anomalyCount ?? 0 }} / {{ item.calls }} 次
                        </div>
                      </div>
                    </div>

                    <!-- 即时替换省钱测算 -->
                    <div
                      v-if="estimateSavings(item)"
                      class="rounded-md px-2 py-1 flex items-center gap-1.5"
                      :class="isDark ? 'bg-emerald-500/10 text-emerald-300' : 'bg-emerald-50 text-emerald-700'"
                    >
                      <span class="i-lucide-piggy-bank w-3.5 h-3.5 shrink-0" />
                      <span>
                        若将 30% 调用改用 <strong>{{ estimateSavings(item)!.targetName }}</strong>，{{ dayLabel }}约省
                        <strong class="font-mono">{{ formatCreditsVal(estimateSavings(item)!.savedCredits) }}</strong>
                      </span>
                    </div>

                    <div class="flex items-center justify-end">
                      <Button
                        variant="secondary"
                        size="sm"
                        icon="i-lucide-list-filter"
                        class="!h-6 !px-2 !text-[10px]"
                        @click="handleDrillFilter(item.name)"
                      >
                        仅看该{{ splitBy === 'source' ? '来源' : '模型' }}流水
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </template>
    </div>
  </TooltipProvider>
</template>
