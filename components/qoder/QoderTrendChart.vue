<script lang="ts" setup>
import { computed, ref, useId } from 'vue';
const areaGradId = `qoderAreaGrad-${useId()}`;
import { formatAxis, formatCredits } from '@/services/qoderCurrency';
import type { DisplayCurrency } from '@/types/qoder';

export interface ChartPoint {
  label: string;
  subLabel?: string;
  value: number;
  secondaryValue?: number;
  calls?: number;
  cost?: number;
  isHighlight?: boolean;
  /** 超出上控制限（SPC 异常点） */
  isAlert?: boolean;
}

/** 与 points 逐点对齐的速率/倍率副轴数据 */
export interface ChartRatePoint {
  /** 速率（cr/h） */
  rate?: number;
  /** 倍率 = 速率 ÷ 同刻基线 */
  multiplier: number;
}

/** 与 points 逐点对齐的控制带（UCL / LCL） */
export interface ChartBandPoint {
  lower: number;
  upper: number;
}

const props = withDefaults(
  defineProps<{
    points: ChartPoint[];
    comparePoints?: ChartPoint[];
    compareLabel?: string;
    unit?: string;
    showPoints?: boolean;
    showLabels?: boolean;
    showRate?: boolean;
    ratePoints?: ChartRatePoint[];
    rateLabel?: string;
    /** 控制带（SPC 上/下控制限），与 points 逐点对齐 */
    bandPoints?: ChartBandPoint[];
    bandLabel?: string;
    height?: number;
    mode?: 'area' | 'cumulative';
    chartStyle?: 'line' | 'bar';
    smooth?: boolean;
    isDark?: boolean;
    currency?: DisplayCurrency;
  }>(),
  {
    comparePoints: () => [],
    compareLabel: '昨日对比',
    unit: 'credits',
    showPoints: true,
    showLabels: true,
    showRate: false,
    ratePoints: () => [],
    rateLabel: '倍率',
    bandPoints: () => [],
    bandLabel: '控制带',
    height: 280,
    mode: 'area',
    chartStyle: 'line',
    smooth: true,
    isDark: true,
    currency: 'credits',
  },
);

const hoverIdx = ref<number | null>(null);

const width = 720;
const padLeft = 48;
const padRight = 22;
const padTop = 34;
const padBottom = 28;
const plotW = width - padLeft - padRight;
const plotH = computed(() => props.height - padTop - padBottom);

const maxValue = computed(() => {
  const vals = props.points.map((p) => (props.mode === 'cumulative' ? p.secondaryValue ?? p.value : p.value));
  const cmpVals = (props.comparePoints || []).map((p) =>
    props.mode === 'cumulative' ? p.secondaryValue ?? p.value : p.value,
  );
  const bandVals = props.bandPoints.map((b) => b.upper);
  const rawMax = Math.max(10, ...vals, ...cmpVals, ...bandVals);
  // 向上取整到好看的刻度
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const step = magnitude >= 1000 ? 2500 : magnitude >= 100 ? 250 : magnitude >= 10 ? 25 : 5;
  return Math.ceil((rawMax * 1.12) / step) * step;
});

const yTicks = computed(() => {
  const max = maxValue.value;
  return [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
    const val = max * ratio;
    const y = padTop + plotH.value * (1 - ratio);
    return {
      val: ratio === 0 ? '0' : formatAxis(val, props.currency),
      y,
    };
  });
});

const coords = computed(() => {
  const n = props.points.length;
  if (n === 0) return [];
  return props.points.map((p, i) => {
    const val = props.mode === 'cumulative' ? p.secondaryValue ?? p.value : p.value;
    const x = n === 1 ? padLeft + plotW / 2 : padLeft + (i / (n - 1)) * plotW;
    const y = padTop + plotH.value * (1 - Math.min(1, val / maxValue.value));
    return { x, y, val, point: p, index: i };
  });
});

function buildSmoothPath(pts: Array<{ x: number; y: number }>, baseY: number): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0]!.x.toFixed(1)} ${pts[0]!.y.toFixed(1)}`;
  if (!props.smooth) {
    return pts.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  }
  let d = `M ${pts[0]!.x.toFixed(1)} ${pts[0]!.y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[Math.min(pts.length - 1, i + 2)]!;
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = Math.min(baseY, Math.max(padTop, p1.y + (p2.y - p0.y) / 6));
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = Math.min(baseY, Math.max(padTop, p2.y - (p3.y - p1.y) / 6));
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

const linePath = computed(() => {
  const baseY = padTop + plotH.value;
  return buildSmoothPath(coords.value, baseY);
});

const areaPath = computed(() => {
  if (coords.value.length === 0) return '';
  const baseY = padTop + plotH.value;
  const first = coords.value[0];
  const last = coords.value[coords.value.length - 1];
  if (!first || !last) return '';
  return `${linePath.value} L ${last.x.toFixed(1)} ${baseY} L ${first.x.toFixed(1)} ${baseY} Z`;
});

const comparePath = computed(() => {
  const cmp = props.comparePoints || [];
  const n = coords.value.length;
  if (cmp.length === 0 || n === 0) return '';
  return cmp
    .slice(0, n)
    .map((p, i) => {
      const val = props.mode === 'cumulative' ? p.secondaryValue ?? p.value : p.value;
      const x = n === 1 ? padLeft + plotW / 2 : padLeft + (i / (n - 1)) * plotW;
      const y = padTop + plotH.value * (1 - Math.min(1, val / maxValue.value));
      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');
});

const xTickIndices = computed(() => {
  const n = coords.value.length;
  if (n <= 8) return coords.value.map((_, i) => i);
  const step = Math.ceil(n / 7);
  const set = new Set<number>();
  for (let i = 0; i < n; i += step) set.add(i);
  set.add(n - 1);
  return Array.from(set);
});

// 智能防重叠标注：优先保留峰值、今日(末点)与局部高点，避免密集点文字碰撞
const labelVisibleSet = computed(() => {
  const list = coords.value;
  const n = list.length;
  if (n === 0) return new Set<number>();
  if (n <= 10) return new Set(list.map((_, i) => i));

  const kept: Array<{ x: number; y: number; idx: number }> = [];
  const canPlace = (x: number, y: number) =>
    kept.every((k) => Math.abs(k.x - x) >= 24 || Math.abs(k.y - y) >= 34);

  // 1. 优先锁定全局峰值与今日末点
  let peakIdx = 0;
  list.forEach((c, i) => {
    const p = list[peakIdx];
    if (p && c.val > p.val) peakIdx = i;
  });

  const last = list[n - 1];
  if (last && last.val > 0) {
    kept.push({ x: last.x, y: last.y, idx: n - 1 });
  }
  const peak = list[peakIdx];
  if (peak && peak.val > 0 && peakIdx !== n - 1 && canPlace(peak.x, peak.y)) {
    kept.push({ x: peak.x, y: peak.y, idx: peakIdx });
  }

  // 2. 按数值从高到低贪心补入局部高点，确保互不遮挡
  const candidates = list
    .map((c, idx) => ({ c, idx }))
    .filter(({ c, idx }) => c.val > 0 && idx !== n - 1 && idx !== peakIdx)
    .sort((a, b) => b.c.val - a.c.val);

  for (const { c, idx } of candidates) {
    if (canPlace(c.x, c.y)) {
      kept.push({ x: c.x, y: c.y, idx });
    }
  }

  return new Set(kept.map((k) => k.idx));
});

const activeCoord = computed(() => {
  if (hoverIdx.value === null) return null;
  return coords.value[hoverIdx.value] || null;
});

const rateAligned = computed(
  () => props.showRate && props.ratePoints.length === props.points.length && props.points.length > 0,
);

const maxRate = computed(() => {
  if (!rateAligned.value) return 2;
  const raw = Math.max(1.6, ...props.ratePoints.map((p) => p.multiplier));
  return Math.ceil(raw * 1.15 * 2) / 2;
});

const rateCoords = computed(() => {
  if (!rateAligned.value) return [];
  const n = props.points.length;
  return props.ratePoints.map((p, i) => {
    const x = n === 1 ? padLeft + plotW / 2 : padLeft + (i / (n - 1)) * plotW;
    const y = padTop + plotH.value * (1 - Math.min(1, Math.max(0, p.multiplier / maxRate.value)));
    return { x, y, point: p, index: i };
  });
});

const ratePath = computed(() =>
  rateCoords.value.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' '),
);

const rateBaselineY = computed(() => padTop + plotH.value * (1 - Math.min(1, 1 / maxRate.value)));

const activeRate = computed(() => (activeCoord.value ? rateCoords.value[activeCoord.value.index] || null : null));

const bandAligned = computed(
  () => props.bandPoints.length === props.points.length && props.points.length > 0,
);

function bandX(i: number): number {
  const n = props.points.length;
  return n === 1 ? padLeft + plotW / 2 : padLeft + (i / (n - 1)) * plotW;
}

function bandY(v: number): number {
  return padTop + plotH.value * (1 - Math.min(1, Math.max(0, v / maxValue.value)));
}

const bandPaths = computed(() => {
  if (!bandAligned.value) return { area: '', upper: '' };
  const upper = props.bandPoints.map((b, i) => `${i === 0 ? 'M' : 'L'} ${bandX(i).toFixed(1)} ${bandY(b.upper).toFixed(1)}`).join(' ');
  const lowerReversed = [...props.bandPoints]
    .map((b, i) => ({ b, i }))
    .reverse()
    .map(({ b, i }) => `L ${bandX(i).toFixed(1)} ${bandY(b.lower).toFixed(1)}`)
    .join(' ');
  return { area: `${upper} ${lowerReversed} Z`, upper };
});
</script>

<template>
  <div class="relative w-full select-none">
    <div class="flex items-center justify-between text-[11px] mb-1 px-1">
      <span :class="isDark ? 'text-indigo-300/80' : 'text-slate-500'">
        {{ unit }}
        <span v-if="rateAligned" class="ml-2 inline-flex items-center gap-1 text-pink-400/90">
          <span class="w-3 h-0.5 bg-pink-400 inline-block" />
          {{ rateLabel }}（右轴，1x = 同刻基线）
        </span>
      </span>
      <span v-if="activeCoord" :class="isDark ? 'text-indigo-200' : 'text-slate-700'" class="font-mono text-[11px]">
        {{ activeCoord.point.subLabel || activeCoord.point.label }}:
        <strong class="text-indigo-400">{{ formatCredits(activeCoord.val, currency) }}</strong>
        <template v-if="activeCoord.point.calls !== undefined">
          · {{ activeCoord.point.calls }} 次
        </template>
        <template v-if="comparePoints && comparePoints[activeCoord.index]">
          <span class="opacity-65 ml-1.5">
            ({{ compareLabel }}: {{ formatCredits(mode === 'cumulative' ? comparePoints[activeCoord.index]!.secondaryValue ?? comparePoints[activeCoord.index]!.value : comparePoints[activeCoord.index]!.value, currency) }})
          </span>
        </template>
        <template v-if="activeRate">
          <span class="ml-1.5 text-pink-400">
            · {{ rateLabel }} {{ activeRate.point.multiplier.toFixed(2) }}x
            <template v-if="activeRate.point.rate !== undefined">· {{ formatCredits(activeRate.point.rate, currency) }}/h</template>
          </span>
        </template>
      </span>
    </div>

    <div v-if="points.length === 0" class="h-52 flex items-center justify-center text-xs opacity-60">
      暂无趋势数据
    </div>

    <svg
      v-else
      :viewBox="`0 0 ${width} ${height}`"
      class="w-full h-auto overflow-visible"
      @mouseleave="hoverIdx = null"
    >
      <defs>
        <linearGradient :id="areaGradId" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#6366f1" stop-opacity="0.42" />
          <stop offset="100%" stop-color="#6366f1" stop-opacity="0.02" />
        </linearGradient>
      </defs>

      <!-- Y 轴网格线与刻度 -->
      <g v-for="tick in yTicks" :key="tick.y">
        <line
          :x1="padLeft"
          :x2="width - padRight"
          :y1="tick.y"
          :y2="tick.y"
          :stroke="isDark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(100, 116, 139, 0.18)'"
          stroke-dasharray="2 3"
        />
        <text
          :x="padLeft - 8"
          :y="tick.y + 3"
          text-anchor="end"
          style="font-size: 10px"
          :fill="isDark ? '#8b8db8' : '#64748b'"
        >
          {{ tick.val }}
        </text>
      </g>

      <!-- 控制带（SPC 上/下控制限） -->
      <g v-if="bandAligned">
        <path :d="bandPaths.area" fill="#f43f5e" opacity="0.07" />
        <path
          :d="bandPaths.upper"
          fill="none"
          stroke="#f43f5e"
          stroke-width="1"
          stroke-dasharray="5 4"
          opacity="0.6"
        />
        <text
          :x="padLeft + 4"
          :y="bandY(bandPoints[0]!.upper) - 4"
          style="font-size: 9px; font-family: ui-monospace, monospace"
          fill="#f43f5e"
          opacity="0.75"
        >
          UCL {{ bandLabel }}
        </text>
      </g>

      <!-- 小时柱状图（当天总量趋势模式） -->
      <g v-if="mode === 'cumulative'">
        <rect
          v-for="c in coords"
          :key="'bar-' + c.index"
          :x="c.x - 6"
          :y="padTop + plotH * (1 - Math.min(1, c.point.value / maxValue))"
          width="12"
          :height="Math.max(0, plotH * Math.min(1, c.point.value / maxValue))"
          rx="2"
          fill="#f59e0b"
          opacity="0.45"
        />
      </g>

      <!-- 柱状图模式（当 chartStyle === 'bar' 时） -->
      <g v-if="chartStyle === 'bar'">
        <rect
          v-for="c in coords"
          :key="'main-bar-' + c.index"
          :x="c.x - Math.max(3, Math.min(14, (plotW / Math.max(1, coords.length)) * 0.36))"
          :y="c.y"
          :width="Math.max(6, Math.min(28, (plotW / Math.max(1, coords.length)) * 0.72))"
          :height="Math.max(0, padTop + plotH - c.y)"
          rx="3"
          :fill="c.point.isAlert ? '#f43f5e' : c.point.isHighlight ? '#f59e0b' : '#818cf8'"
          :style="{ opacity: hoverIdx === c.index ? 1 : 0.8 }"
        />
      </g>

      <!-- 折线/平滑面积模式 -->
      <template v-else>
        <!-- 昨日幽灵对比线 -->
        <path
          v-if="comparePath"
          :d="comparePath"
          fill="none"
          stroke="#22d3ee"
          stroke-width="1.5"
          stroke-dasharray="4 4"
          opacity="0.55"
        />

        <!-- 面积填充 & 折线 -->
        <path :d="areaPath" :fill="`url(#${areaGradId})`" />
        <path
          :d="linePath"
          fill="none"
          stroke="#818cf8"
          stroke-width="2.2"
          stroke-linejoin="round"
          stroke-linecap="round"
        />
      </template>

      <!-- 速率倍率副轴：1x 基线 + 倍率折线 -->
      <g v-if="rateAligned">
        <line
          :x1="padLeft"
          :x2="width - padRight"
          :y1="rateBaselineY"
          :y2="rateBaselineY"
          stroke="#f472b6"
          stroke-width="1"
          stroke-dasharray="6 4"
          opacity="0.55"
        />
        <text
          :x="width - padRight + 4"
          :y="rateBaselineY + 3"
          style="font-size: 10px; font-family: ui-monospace, monospace"
          fill="#f472b6"
        >
          1x
        </text>
        <text
          :x="width - padRight + 4"
          :y="padTop + 3"
          style="font-size: 10px; font-family: ui-monospace, monospace"
          fill="#f472b6"
          opacity="0.7"
        >
          {{ maxRate }}x
        </text>
        <path
          :d="ratePath"
          fill="none"
          stroke="#f472b6"
          stroke-width="1.6"
          stroke-linejoin="round"
          stroke-linecap="round"
          opacity="0.9"
        />
        <circle
          v-for="c in rateCoords"
          :key="'rate-' + c.index"
          :cx="c.x"
          :cy="c.y"
          :r="hoverIdx === c.index ? 3.5 : 1.8"
          fill="#f472b6"
        />
      </g>

      <!-- 悬停竖线（合成层平滑跟随） -->
      <line
        v-if="activeCoord"
        :x1="0"
        :x2="0"
        :y1="padTop"
        :y2="padTop + plotH"
        stroke="#a5b4fc"
        stroke-width="1"
        stroke-dasharray="3 3"
        class="pointer-events-none"
        :style="{
          transform: `translateX(${activeCoord.x}px)`,
          transition: 'transform 80ms var(--motion-ease-out)',
        }"
      />

      <!-- 数据点与竖排数值标签 -->
      <g v-for="c in coords" :key="c.index">
        <circle
          v-if="chartStyle === 'line' && (showPoints || hoverIdx === c.index)"
          :cx="c.x"
          :cy="c.y"
          :r="hoverIdx === c.index ? 4.5 : c.point.isHighlight ? 3.5 : 2.5"
          :fill="c.point.isAlert ? '#f43f5e' : c.point.isHighlight ? '#f59e0b' : '#c7d2fe'"
          :stroke="isDark ? '#151230' : '#ffffff'"
          stroke-width="1.5"
          class="transition-[r,fill] duration-[120ms]"
        />

        <!-- 竖排数值标签，还原截图高密度风格 -->
        <text
          v-if="showLabels && c.val > 0 && labelVisibleSet.has(c.index)"
          :x="c.x"
          :y="c.y - 8"
          :transform="`rotate(-90 ${c.x} ${c.y - 8})`"
          text-anchor="start"
          style="font-size: 10px; font-weight: 600"
          :fill="hoverIdx === c.index ? '#fbbf24' : isDark ? '#e2e8f0' : '#334155'"
          class="pointer-events-none transition-colors duration-[120ms]"
        >
          {{ formatAxis(c.val, currency) }}
        </text>

        <!-- 透明热区，严格等宽不重叠防闪烁 -->
        <rect
          :x="c.x - plotW / Math.max(1, coords.length) / 2"
          :y="padTop"
          :width="Math.max(4, plotW / Math.max(1, coords.length))"
          :height="plotH"
          fill="transparent"
          class="cursor-pointer"
          @mouseenter="hoverIdx = c.index"
        />
      </g>

      <!-- X 轴日期刻度 -->
      <g v-for="idx in xTickIndices" :key="'xtick-' + idx">
        <text
          v-if="coords[idx]"
          :x="coords[idx]!.x"
          :y="height - 6"
          text-anchor="middle"
          style="font-size: 10px"
          :fill="isDark ? '#8b8db8' : '#64748b'"
        >
          {{ coords[idx]!.point.label }}
        </text>
      </g>
    </svg>
  </div>
</template>
