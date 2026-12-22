<script lang="ts" setup>
import { computed, ref } from 'vue';
import dayjs from 'dayjs';
import { buildHourlyRateSeries, extrapolatePartial, HOUR_MS, type RateBaselineContext } from '@/services/qoderRate';
import { formatAxis, formatCredits } from '@/services/qoderCurrency';
import type { DisplayCurrency, QoderUsageHistoryItem } from '@/types/qoder';

const props = withDefaults(
  defineProps<{
    histories: QoderUsageHistoryItem[];
    height?: number;
    isDark?: boolean;
    currency?: DisplayCurrency;
    /** 无同刻历史时的小时基线兜底（cr/h） */
    globalHourBaseline?: number;
  }>(),
  {
    height: 225,
    isDark: true,
    currency: 'credits',
    globalHourBaseline: 1,
  },
);

const PALETTE = ['#6366f1', '#06b6d4', '#10b981', '#f59e0b', '#ec4899', '#94a3b8'];

const hoverHour = ref<number | null>(null);
const selectedModel = ref<string | null>(null);

const WINDOW_HOURS = 24;

function formatVal(credits: number): string {
  return formatCredits(credits, props.currency);
}

// 滚动窗口：最近 24 小时（不按自然日切分，跨零点也连续）
const windowStartMs = computed(() => {
  const currentHourStart = dayjs().startOf('hour').valueOf();
  return currentHourStart - (WINDOW_HOURS - 1) * HOUR_MS;
});

const windowItems = computed(() =>
  props.histories.filter((h) => {
    const ts = h.begin_at || h.time;
    return ts >= windowStartMs.value && ts < windowStartMs.value + WINDOW_HOURS * HOUR_MS;
  }),
);

// 统计窗口内 Top 5 模型，其余归入「其他」
const modelSeries = computed(() => {
  const totals = new Map<string, number>();
  for (const h of windowItems.value) {
    const m = h.model_category || 'unknown';
    totals.set(m, (totals.get(m) || 0) + (Number(h.credits) || 0));
  }
  const sorted = [...totals.entries()].sort((a, b) => b[1] - a[1]);
  const top5 = sorted.slice(0, 5).map(([name]) => name);
  const hasOthers = sorted.length > 5;
  const names = hasOthers ? [...top5, '其他'] : top5;

  return names.map((name, idx) => ({
    name,
    color: PALETTE[idx % PALETTE.length]!,
    total:
      name === '其他'
        ? sorted.slice(5).reduce((s, [, v]) => s + v, 0)
        : (totals.get(name) || 0),
  }));
});

const topModelSet = computed(() => new Set(modelSeries.value.filter((m) => m.name !== '其他').map((m) => m.name)));

const hourlyBuckets = computed(() => {
  const start = windowStartMs.value;
  const buckets = Array.from({ length: WINDOW_HOURS }, (_, idx) => {
    const bucketStart = start + idx * HOUR_MS;
    const d = dayjs(bucketStart);
    return {
      hour: idx,
      label: d.format('HH:00'),
      dayLabel: d.format('MM-DD'),
      isNewDay: idx === 0 || d.date() !== dayjs(bucketStart - HOUR_MS).date(),
      total: 0,
      byModel: new Map<string, number>(),
    };
  });

  for (const item of windowItems.value) {
    const idx = Math.floor(((item.begin_at || item.time) - start) / HOUR_MS);
    const b = buckets[idx];
    if (!b) continue;
    const rawModel = item.model_category || 'unknown';
    const mKey = topModelSet.value.has(rawModel) ? rawModel : '其他';
    const cr = Number(item.credits) || 0;
    b.total += cr;
    b.byModel.set(mKey, (b.byModel.get(mKey) || 0) + cr);
  }

  return buckets;
});

const maxHourTotal = computed(() => {
  let m = 1;
  for (const b of hourlyBuckets.value) {
    const val = selectedModel.value ? (b.byModel.get(selectedModel.value) || 0) : b.total;
    if (val > m) m = val;
  }
  return m;
});

const padL = 42;
const padR = 12;
const padT = 14;
const padB = 24;
const vbW = 680;
const vbH = computed(() => Math.max(180, props.height));
const plotW = vbW - padL - padR;
const plotH = computed(() => vbH.value - padT - padB);

const stackedBars = computed(() => {
  const colW = plotW / 24;
  const barW = Math.max(8, colW * 0.62);
  const offset = (colW - barW) / 2;

  return hourlyBuckets.value.map((b) => {
    const x = padL + b.hour * colW + offset;
    let curY = padT + plotH.value;
    const segments: Array<{ model: string; color: string; y: number; h: number; value: number }> = [];

    for (const m of modelSeries.value) {
      if (selectedModel.value && selectedModel.value !== m.name) continue;
      const val = b.byModel.get(m.name) || 0;
      if (val <= 0) continue;
      const segH = Math.max(1.5, (val / maxHourTotal.value) * plotH.value);
      curY -= segH;
      segments.push({
        model: m.name,
        color: m.color,
        y: curY,
        h: segH,
        value: val,
      });
    }

    return {
      hour: b.hour,
      label: b.label,
      dayLabel: b.dayLabel,
      isNewDay: b.isNewDay,
      x,
      colX: padL + b.hour * colW,
      colW,
      barW,
      total: selectedModel.value ? (b.byModel.get(selectedModel.value) || 0) : b.total,
      segments,
    };
  });
});

const hoveredBucket = computed(() => {
  if (hoverHour.value === null) return null;
  const b = hourlyBuckets.value[hoverHour.value];
  if (!b) return null;
  const items = modelSeries.value
    .map((m) => ({
      name: m.name,
      color: m.color,
      value: b.byModel.get(m.name) || 0,
    }))
    .filter((i) => i.value > 0)
    .sort((a, c) => c.value - a.value);
  return { ...b, items, rate: rateSeries.value[hoverHour.value] ?? null };
});

// 逐小时速率与倍率（同钟点基线），当前小时未走完按已过分钟外推
const rateSeries = computed(() => {
  const ctx: RateBaselineContext = {
    basis: 'hour',
    globalHourBaseline: props.globalHourBaseline,
    taskBaseline: 0,
    dayBaseline: props.globalHourBaseline * 24,
  };
  const series = buildHourlyRateSeries(props.histories, windowStartMs.value, WINDOW_HOURS, ctx);
  const elapsed = dayjs().minute() / 60;
  const last = series[series.length - 1];
  if (last) {
    last.rate = extrapolatePartial(last.rate, elapsed);
    last.multiplier = extrapolatePartial(last.multiplier, elapsed);
  }
  return series;
});

function multiplierTone(m: number): string {
  if (m >= 2) return 'text-rose-400';
  if (m >= 1.3) return 'text-amber-400';
  return 'text-emerald-400';
}

function toggleModel(name: string) {
  selectedModel.value = selectedModel.value === name ? null : name;
}
</script>

<template>
  <div class="space-y-2">
    <!-- 图例（可点击单独筛选模型） -->
    <div class="flex flex-wrap items-center justify-between gap-2 text-[11px]">
      <div class="flex flex-wrap items-center gap-2">
        <button
          v-for="m in modelSeries"
          :key="m.name"
          type="button"
          :aria-pressed="selectedModel === m.name"
          class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border apple-pressable cursor-pointer"
          :class="[
            selectedModel && selectedModel !== m.name ? 'opacity-35' : 'opacity-100',
            isDark ? 'bg-[#1a173d] border-[#2e2960]' : 'bg-white border-slate-200',
          ]"
          @click="toggleModel(m.name)"
        >
          <span class="w-2 h-2 rounded-full shrink-0" :style="{ backgroundColor: m.color }" />
          <span class="font-medium truncate max-w-[110px]">{{ m.name }}</span>
          <span class="font-mono opacity-65">{{ formatVal(m.total) }}</span>
        </button>
      </div>
      <span v-if="selectedModel" class="text-[10px] opacity-60 cursor-pointer underline" @click="selectedModel = null">
        显示全部模型
      </span>
    </div>

    <!-- 24小时堆叠柱状图 -->
    <div class="relative w-full">
      <svg :viewBox="`0 0 ${vbW} ${vbH}`" class="w-full h-auto overflow-visible select-none">
        <!-- Y轴参考线 -->
        <g v-for="step in [0, 0.5, 1]" :key="step">
          <line
            :x1="padL"
            :x2="vbW - padR"
            :y1="padT + plotH * (1 - step)"
            :y2="padT + plotH * (1 - step)"
            :stroke="isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)'"
            stroke-dasharray="3 3"
          />
          <text
            :x="padL - 6"
            :y="padT + plotH * (1 - step) + 3"
            text-anchor="end"
            :fill="isDark ? 'rgba(226,232,240,0.55)' : 'rgba(51,65,85,0.65)'"
            style="font-size: 10px; font-family: ui-monospace, monospace"
          >
            {{ formatAxis(maxHourTotal * step, currency) }}
          </text>
        </g>

        <!-- 柱状列与悬停热区 -->
        <g
          v-for="bar in stackedBars"
          :key="bar.hour"
          class="cursor-pointer"
          @mouseenter="hoverHour = bar.hour"
          @mouseleave="hoverHour = null"
        >
          <rect
            :x="bar.colX"
            :y="padT"
            :width="bar.colW"
            :height="plotH"
            :fill="hoverHour === bar.hour ? (isDark ? 'rgba(255,255,255,0.05)' : 'rgba(99,102,241,0.06)') : 'transparent'"
            rx="3"
            class="transition-[fill] duration-[120ms]"
          />
          <rect
            v-for="seg in bar.segments"
            :key="seg.model"
            :x="bar.x"
            :y="seg.y"
            :width="bar.barW"
            :height="seg.h"
            :fill="seg.color"
            :style="{ opacity: hoverHour !== null && hoverHour !== bar.hour ? 0.68 : 1 }"
            rx="1.5"
            class="transition-opacity duration-[120ms]"
          />
          <!-- X轴刻度 (每3小时) + 跨日标记 -->
          <text
            v-if="bar.hour % 3 === 0 || bar.hour === 23"
            :x="bar.colX + bar.colW / 2"
            :y="vbH - 6"
            text-anchor="middle"
            :fill="isDark ? 'rgba(226,232,240,0.55)' : 'rgba(51,65,85,0.65)'"
            style="font-size: 10px; font-family: ui-monospace, monospace"
          >
            {{ bar.label }}
          </text>
          <text
            v-if="bar.isNewDay"
            :x="bar.colX + bar.colW / 2"
            :y="vbH - 18"
            text-anchor="middle"
            :fill="isDark ? 'rgba(129,140,248,0.9)' : 'rgba(79,70,229,0.9)'"
            style="font-size: 9px; font-family: ui-monospace, monospace; font-weight: 600"
          >
            {{ bar.dayLabel }}
          </text>
        </g>
      </svg>

      <!-- 悬停浮窗（自动镜像防遮挡右侧柱子） -->
      <Transition name="motion-pop">
      <div
        v-if="hoveredBucket"
        class="absolute top-1 z-10 rounded-lg border px-2.5 py-2 text-[11px] shadow-md pointer-events-none min-w-[155px] backdrop-blur-md"
        :class="[
          isDark ? 'bg-[#171336]/95 border-[#322d68] text-slate-100' : 'bg-white/95 border-slate-200 text-slate-900',
          (hoverHour ?? 0) >= 12 ? 'left-2' : 'right-2',
        ]"
      >
        <div class="font-mono font-semibold flex items-center justify-between gap-3 mb-1">
          <span>{{ hoveredBucket.dayLabel }} {{ hoveredBucket.label }}</span>
          <span>{{ formatVal(hoveredBucket.total) }}</span>
        </div>
        <div v-if="hoveredBucket.rate" class="flex items-center justify-between gap-2 text-[10px] font-mono mb-1">
          <span class="opacity-70">速率 {{ formatVal(hoveredBucket.rate.rate) }}/h</span>
          <span :class="multiplierTone(hoveredBucket.rate.multiplier)">
            {{ hoveredBucket.rate.multiplier.toFixed(2) }}x · 基线 {{ formatVal(hoveredBucket.rate.baseline) }}
          </span>
        </div>
        <div v-if="hoveredBucket.items.length" class="space-y-0.5">
          <div v-for="item in hoveredBucket.items" :key="item.name" class="flex items-center justify-between gap-2 text-[10px]">
            <span class="inline-flex items-center gap-1 truncate">
              <span class="w-1.5 h-1.5 rounded-full shrink-0" :style="{ backgroundColor: item.color }" />
              <span class="truncate max-w-[95px]">{{ item.name }}</span>
            </span>
            <span class="font-mono opacity-85">{{ formatVal(item.value) }}</span>
          </div>
        </div>
        <div v-else class="text-[10px] opacity-55">该时段无消耗</div>
      </div>
      </Transition>
    </div>
  </div>
</template>
