<script lang="ts" setup>
import { computed, ref } from 'vue';
import dayjs from 'dayjs';
import { SegmentedControl } from '@/components/ui';
import { formatAxis, formatCredits, unitName } from '@/services/qoderCurrency';
import type { DisplayCurrency, QoderModelStat, QoderSourceStat, QoderUsageHistoryItem } from '@/types/qoder';

const props = withDefaults(
  defineProps<{
    models: QoderModelStat[];
    sources: QoderSourceStat[];
    histories?: QoderUsageHistoryItem[];
    totalCredits: number;
    totalTokens: number;
    dayLabel?: string;
    numberUnit?: 'en' | 'zh';
    displayCurrency?: DisplayCurrency;
    isDark?: boolean;
  }>(),
  {
    histories: () => [],
    dayLabel: '今日',
    numberUnit: 'en',
    displayCurrency: 'credits',
    isDark: true,
  },
);

function formatCreditsVal(credits: number): string {
  return formatCredits(credits, props.displayCurrency);
}

const PALETTE = ['#818cf8', '#22d3ee', '#34d399', '#f59e0b', '#fb7185', '#a78bfa'];

const viewMode = ref<'curves' | 'rings'>('curves');
const metricMode = ref<'credits' | 'tokens' | 'calls'>('credits');
const splitBy = ref<'model' | 'source'>('model');

const viewOptions = [
  { value: 'curves', label: '曲线', icon: 'i-lucide-trending-up' },
  { value: 'rings', label: '双环', icon: 'i-lucide-pie-chart' },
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

function formatTokens(tokens: number): string {
  if (props.numberUnit === 'zh') {
    if (tokens >= 100_000_000) return `${(tokens / 100_000_000).toFixed(2)}亿`;
    if (tokens >= 10_000) return `${(tokens / 10_000).toFixed(1)}万`;
    return String(tokens);
  }
  if (tokens >= 1_000_000_000) return `${(tokens / 1_000_000_000).toFixed(2)}B`;
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`;
  return String(tokens);
}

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
      return {
        name: s.source,
        color: PALETTE[idx % PALETTE.length]!,
        credits: s.credits,
        tokens: s.tokens,
        calls: s.calls,
        percentage: total > 0 ? (val / total) * 100 : s.percentage,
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
    return {
      name: m.model,
      color: PALETTE[idx % PALETTE.length]!,
      credits: m.credits,
      tokens: m.tokens,
      calls: m.calls,
      percentage: total > 0 ? (val / total) * 100 : m.percentage,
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

// 多系列 24h 平滑贝塞尔曲线数据（取 Top 4 维度）
const curveSeries = computed(() => {
  const topNames = rankedItems.value.slice(0, 4).map((r) => r.name);
  if (topNames.length === 0) return { series: [], hours: [] as number[], maxVal: 1 };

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
  const hPx = 190;
  const pL = 36;
  const pR = 12;
  const pT = 14;
  const pB = 22;
  const plotW = w - pL - pR;
  const plotH = hPx - pT - pB;

  const series = topNames.map((name, idx) => {
    const arr = buckets.get(name)!;
    const pts = hours.map((hr, i) => {
      const val = arr[hr] ?? 0;
      const x = hours.length === 1 ? pL + plotW / 2 : pL + (i / (hours.length - 1)) * plotW;
      const y = pT + plotH * (1 - val / (maxVal * 1.12));
      return { x, y };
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
    };
  });

  return { series, hours, maxVal: maxVal * 1.12, w, hPx, pL, pR, pT, plotH, plotW };
});

// 双环图数据
const radius = 38;
const circumference = 2 * Math.PI * radius;

function buildSegments(items: Array<{ label: string; value: number }>, total: number) {
  if (total <= 0 || items.length === 0) return [];
  let accPct = 0;
  return items.map((item, idx) => {
    const pct = (item.value / total) * 100;
    const len = (pct / 100) * circumference;
    const gap = Math.max(0, circumference - len);
    const offset = -(accPct / 100) * circumference;
    accPct += pct;
    return {
      label: item.label,
      color: PALETTE[idx % PALETTE.length]!,
      dashArray: `${len.toFixed(2)} ${gap.toFixed(2)}`,
      dashOffset: offset,
    };
  });
}

const creditSegments = computed(() =>
  buildSegments(
    props.models.map((m) => ({ label: m.model, value: m.credits })),
    props.totalCredits,
  ),
);

const tokenSegments = computed(() =>
  buildSegments(
    props.models.map((m) => ({ label: m.model, value: m.tokens })),
    props.totalTokens,
  ),
);

function getModelHealthDots(modelName: string): Array<'ok' | 'warn' | 'err' | 'empty'> {
  const list = props.histories.filter((h) => (h.model_category || 'Unknown') === modelName).slice(0, 20);
  const dots: Array<'ok' | 'warn' | 'err' | 'empty'> = list.map((h) => {
    if (h.isAnomaly) return 'err';
    if ((h.credits || 0) >= 15) return 'warn';
    return 'ok';
  });
  while (dots.length < 20) dots.push('empty');
  return dots;
}
</script>

<template>
  <div class="space-y-3">
    <div v-if="models.length === 0" class="py-10 text-center text-xs opacity-55">
      {{ dayLabel }}暂无模型消耗数据
    </div>

    <template v-else>
      <!-- 顶部控制栏：指标 + 曲线/双环 + 拆分维度 -->
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <SegmentedControl v-model="metricMode" :options="metricOptions" class="!w-auto" />
          <SegmentedControl v-model="viewMode" :options="viewOptions" class="!w-auto" />
        </div>
        <div class="flex items-center gap-2 text-xs">
          <span class="opacity-60 text-[11px]">拆分维度</span>
          <SegmentedControl v-model="splitBy" :options="splitOptions" class="!w-auto" />
        </div>
      </div>

      <!-- 主体分栏：左侧曲线/双环 + 右侧带进度条的排行明细 -->
      <div class="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
        <!-- 左侧 7 列 -->
        <div
          class="md:col-span-7 rounded-xl border p-3"
          :class="isDark ? 'bg-[#191538] border-[#2c275b]' : 'bg-slate-50 border-slate-200'"
        >
          <!-- 多系列平滑曲线 ↔ 双环模式 -->
          <Transition name="motion-tab" mode="out-in">
          <div v-if="viewMode === 'curves'" key="mode-curves">
            <svg :viewBox="`0 0 ${curveSeries.w ?? 400} ${curveSeries.hPx ?? 190}`" class="w-full h-auto">
              <!-- Y 轴虚线 -->
              <g v-for="r in [0, 0.5, 1]" :key="r">
                <line
                  :x1="curveSeries.pL ?? 36"
                  :x2="(curveSeries.w ?? 400) - (curveSeries.pR ?? 12)"
                  :y1="(curveSeries.pT ?? 14) + (curveSeries.plotH ?? 154) * (1 - r)"
                  :y2="(curveSeries.pT ?? 14) + (curveSeries.plotH ?? 154) * (1 - r)"
                  :stroke="isDark ? 'rgba(148,163,184,0.14)' : 'rgba(100,116,139,0.18)'"
                  stroke-dasharray="2 3"
                />
                <text
                  :x="(curveSeries.pL ?? 36) - 5"
                  :y="(curveSeries.pT ?? 14) + (curveSeries.plotH ?? 154) * (1 - r) + 3"
                  text-anchor="end"
                  style="font-size: 9px"
                  :fill="isDark ? '#8b8db8' : '#64748b'"
                >
                  {{
                    metricMode === 'tokens'
                      ? formatTokens(Math.round((curveSeries.maxVal ?? 1) * r))
                      : metricMode === 'calls'
                        ? String(Math.round((curveSeries.maxVal ?? 1) * r))
                        : formatAxis((curveSeries.maxVal ?? 1) * r, displayCurrency)
                  }}
                </text>
              </g>

              <!-- 面积与平滑曲线 -->
              <g v-for="s in curveSeries.series" :key="s.name">
                <path :d="s.area" :fill="s.color" opacity="0.14" />
                <path :d="s.line" fill="none" :stroke="s.color" stroke-width="2" stroke-linecap="round" />
              </g>

              <!-- X 轴小时刻度 -->
              <g v-for="(hr, i) in curveSeries.hours" :key="hr">
                <text
                  v-if="i % Math.max(1, Math.floor(curveSeries.hours.length / 6)) === 0 || i === curveSeries.hours.length - 1"
                  :x="
                    curveSeries.hours.length === 1
                      ? (curveSeries.pL ?? 36) + (curveSeries.plotW ?? 352) / 2
                      : (curveSeries.pL ?? 36) + (i / (curveSeries.hours.length - 1)) * (curveSeries.plotW ?? 352)
                  "
                  :y="(curveSeries.hPx ?? 190) - 5"
                  text-anchor="middle"
                  style="font-size: 9px"
                  :fill="isDark ? '#8b8db8' : '#64748b'"
                >
                  {{ String(hr).padStart(2, '0') }}:00
                </text>
              </g>
            </svg>
          </div>

          <!-- 双环模式 -->
          <div v-else key="mode-rings" class="grid grid-cols-2 gap-3 py-2">
            <div class="flex flex-col items-center gap-1.5">
              <div class="relative w-24 h-24">
                <svg viewBox="0 0 100 100" class="w-full h-full -rotate-90">
                  <circle cx="50" cy="50" :r="radius" fill="none" :stroke="isDark ? '#25204d' : '#e2e8f0'" stroke-width="10" />
                  <circle
                    v-for="seg in creditSegments"
                    :key="'c-' + seg.label"
                    cx="50"
                    cy="50"
                    :r="radius"
                    fill="none"
                    :stroke="seg.color"
                    stroke-width="10"
                    class="apple-ring-stroke"
                    :stroke-dasharray="seg.dashArray"
                    :stroke-dashoffset="seg.dashOffset"
                  />
                </svg>
                <div class="absolute inset-0 flex flex-col items-center justify-center">
                  <span class="text-xs font-bold font-mono text-amber-400">{{ formatCredits(totalCredits, displayCurrency) }}</span>
                  <span class="text-[9px] opacity-60">{{ unitName(displayCurrency) }}</span>
                </div>
              </div>
            </div>

            <div class="flex flex-col items-center gap-1.5">
              <div class="relative w-24 h-24">
                <svg viewBox="0 0 100 100" class="w-full h-full -rotate-90">
                  <circle cx="50" cy="50" :r="radius" fill="none" :stroke="isDark ? '#25204d' : '#e2e8f0'" stroke-width="10" />
                  <circle
                    v-for="seg in tokenSegments"
                    :key="'t-' + seg.label"
                    cx="50"
                    cy="50"
                    :r="radius"
                    fill="none"
                    :stroke="seg.color"
                    stroke-width="10"
                    class="apple-ring-stroke"
                    :stroke-dasharray="seg.dashArray"
                    :stroke-dashoffset="seg.dashOffset"
                  />
                </svg>
                <div class="absolute inset-0 flex flex-col items-center justify-center">
                  <span class="text-xs font-bold font-mono text-indigo-400">{{ formatTokens(totalTokens) }}</span>
                  <span class="text-[9px] opacity-60">Tokens</span>
                </div>
              </div>
            </div>
          </div>
          </Transition>
        </div>

        <!-- 右侧 5 列：截图同款维度拆分排行 + 20点阵健康条 -->
        <div class="md:col-span-5 space-y-2.5 max-h-[240px] overflow-y-auto pr-1">
          <div v-for="item in rankedItems" :key="item.name" class="space-y-1">
            <div class="flex items-center justify-between text-xs">
              <span class="flex items-center gap-1.5 font-medium truncate">
                <span class="w-2 h-2 rounded-full shrink-0" :style="{ background: item.color }" />
                <span class="truncate">{{ item.name }}</span>
              </span>
              <span class="font-mono font-bold shrink-0 ml-2">{{ item.displayVal }}</span>
            </div>

            <div class="w-full h-1.5 rounded-full overflow-hidden" :class="isDark ? 'bg-[#24204c]' : 'bg-slate-200'">
              <div
                class="h-full w-full rounded-full origin-left transition-transform duration-[320ms] ease-[var(--motion-ease-out)]"
                :style="{ transform: `scaleX(${Math.max(3, Math.min(100, item.percentage)) / 100})`, background: item.color }"
              />
            </div>

            <div class="text-[10px] opacity-65 font-mono flex flex-wrap items-center justify-between gap-1">
              <span>
                {{ formatTokens(item.tokens) }} tok ·
                {{ formatCreditsVal(item.credits) }}
                <template v-if="item.tokensPerSecond > 0"> · {{ formatTokens(item.tokensPerSecond) }}/s</template>
                · {{ item.percentage.toFixed(0) }}%
              </span>
              <div v-if="splitBy === 'model'" class="inline-flex items-center gap-[1.5px]" title="近20次调用健康点阵">
                <span
                  v-for="(st, dIdx) in getModelHealthDots(item.name)"
                  :key="dIdx"
                  class="w-1 h-2 rounded-[1px]"
                  :class="
                    st === 'err'
                      ? 'bg-rose-500'
                      : st === 'warn'
                        ? 'bg-amber-400'
                        : st === 'ok'
                          ? 'bg-emerald-400'
                          : isDark
                            ? 'bg-[#262152]'
                            : 'bg-slate-200'
                  "
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
