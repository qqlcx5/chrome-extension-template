<script lang="ts" setup>
import { computed, ref } from 'vue';
import { formatAxis, formatCredits } from '@/services/qoderCurrency';
import type { DisplayCurrency, QoderBurndownPoint } from '@/types/qoder';

const props = withDefaults(
  defineProps<{
    points: QoderBurndownPoint[];
    limitCredits: number;
    burnRate: number;
    projectedExhaustDate?: string;
    projectedSurplus: number;
    isDark?: boolean;
    height?: number;
    currency?: DisplayCurrency;
  }>(),
  {
    isDark: true,
    height: 270,
    currency: 'credits',
  },
);

const hoverIdx = ref<number | null>(null);

const width = 720;
const padLeft = 52;
const padRight = 22;
const padTop = 28;
const padBottom = 28;
const plotW = width - padLeft - padRight;
const plotH = computed(() => props.height - padTop - padBottom);

const maxVal = computed(() => Math.max(100, props.limitCredits, ...props.points.map((p) => p.idealRemaining)));

const yTicks = computed(() =>
  [0, 0.25, 0.5, 0.75, 1].map((r) => ({
    val: formatAxis(maxVal.value * r, props.currency),
    y: padTop + plotH.value * (1 - r),
  })),
);

const coords = computed(() => {
  const n = props.points.length;
  if (n === 0) return [];
  const toY = (v: number) => padTop + plotH.value * (1 - Math.min(1, Math.max(0, v) / maxVal.value));
  return props.points.map((p, i) => {
    const x = n === 1 ? padLeft + plotW / 2 : padLeft + (i / (n - 1)) * plotW;
    return {
      x,
      idealY: toY(p.idealRemaining),
      actualY: p.actualRemaining !== undefined ? toY(p.actualRemaining) : null,
      projY: p.projectedRemaining !== undefined ? toY(p.projectedRemaining) : null,
      point: p,
      index: i,
    };
  });
});

const idealPath = computed(() =>
  coords.value.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.idealY.toFixed(1)}`).join(' '),
);

const actualPath = computed(() => {
  const pts = coords.value.filter((c) => c.actualY !== null);
  return pts.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.actualY!.toFixed(1)}`).join(' ');
});

const projPath = computed(() => {
  const pts = coords.value.filter((c) => c.projY !== null);
  return pts.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.projY!.toFixed(1)}`).join(' ');
});

const todayCoord = computed(() => coords.value.find((c) => c.point.isToday) || null);
const activeCoord = computed(() => (hoverIdx.value !== null ? coords.value[hoverIdx.value] || null : null));

const xTickIndices = computed(() => {
  const n = coords.value.length;
  if (n <= 8) return coords.value.map((_, i) => i);
  const step = Math.ceil(n / 7);
  const set = new Set<number>();
  for (let i = 0; i < n; i += step) set.add(i);
  set.add(n - 1);
  return Array.from(set);
});
</script>

<template>
  <div class="space-y-2 select-none">
    <!-- 图例与当前诊断结论 -->
    <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] px-1">
      <div class="flex items-center gap-3">
        <span class="flex items-center gap-1.5">
          <span class="w-3 h-0.5 border-t-2 border-dashed border-cyan-400 inline-block" />
          <span class="opacity-75">理想剩余配速</span>
        </span>
        <span class="flex items-center gap-1.5">
          <span class="w-3 h-0.5 bg-indigo-400 inline-block" />
          <span class="opacity-75">实际剩余</span>
        </span>
        <span class="flex items-center gap-1.5">
          <span class="w-3 h-0.5 border-t-2 border-dotted border-amber-400 inline-block" />
          <span class="opacity-75">7日配速预测</span>
        </span>
      </div>

      <div v-if="activeCoord" class="font-mono">
        {{ activeCoord.point.date }} · 理想: {{ formatCredits(activeCoord.point.idealRemaining, currency) }}
        <template v-if="activeCoord.point.actualRemaining !== undefined">
          · 实际: <strong class="text-indigo-400">{{ formatCredits(activeCoord.point.actualRemaining, currency) }}</strong>
        </template>
        <template v-else-if="activeCoord.point.projectedRemaining !== undefined">
          · 预测: <strong class="text-amber-400">{{ formatCredits(activeCoord.point.projectedRemaining, currency) }}</strong>
        </template>
      </div>
      <div v-else class="font-mono">
        <span
          :class="
            burnRate > 1.3
              ? 'text-rose-400'
              : burnRate > 1.0
                ? 'text-amber-400'
                : 'text-emerald-400'
          "
        >
          燃烧率 {{ burnRate.toFixed(2) }}x
        </span>
        <span class="opacity-65 ml-1.5">
          <template v-if="projectedExhaustDate">
            · 预计 {{ projectedExhaustDate }} 耗尽
          </template>
          <template v-else>
            · 预计周期末结余 {{ formatCredits(Math.max(0, projectedSurplus), currency) }}
          </template>
        </span>
      </div>
    </div>

    <div v-if="points.length === 0" class="h-52 flex items-center justify-center text-xs opacity-60">
      暂无配速数据
    </div>

    <svg
      v-else
      :viewBox="`0 0 ${width} ${height}`"
      class="w-full h-auto overflow-visible"
      @mouseleave="hoverIdx = null"
    >
      <!-- Y 轴网格线 -->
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

      <!-- 今日竖线 -->
      <line
        v-if="todayCoord"
        :x1="todayCoord.x"
        :x2="todayCoord.x"
        :y1="padTop"
        :y2="padTop + plotH"
        stroke="#6366f1"
        stroke-width="1"
        stroke-dasharray="3 3"
        opacity="0.6"
      />

      <!-- 理想剩余线 -->
      <path
        :d="idealPath"
        fill="none"
        stroke="#22d3ee"
        stroke-width="1.6"
        stroke-dasharray="5 4"
        opacity="0.75"
      />

      <!-- 实际剩余曲线 -->
      <path
        v-if="actualPath"
        :d="actualPath"
        fill="none"
        stroke="#818cf8"
        stroke-width="2.4"
        stroke-linejoin="round"
        stroke-linecap="round"
      />

      <!-- 预测剩余曲线 -->
      <path
        v-if="projPath"
        :d="projPath"
        fill="none"
        stroke="#fbbf24"
        stroke-width="2"
        stroke-dasharray="2 4"
        stroke-linecap="round"
      />

      <!-- 今日节点高亮 -->
      <circle
        v-if="todayCoord && todayCoord.actualY !== null"
        :cx="todayCoord.x"
        :cy="todayCoord.actualY"
        r="4"
        fill="#f59e0b"
        :stroke="isDark ? '#151230' : '#ffffff'"
        stroke-width="1.5"
      />

      <!-- 悬停指示（合成层平滑跟随） -->
      <line
        v-if="activeCoord"
        :x1="0"
        :x2="0"
        :y1="padTop"
        :y2="padTop + plotH"
        stroke="#a5b4fc"
        stroke-width="1"
        stroke-dasharray="2 2"
        class="pointer-events-none"
        :style="{
          transform: `translateX(${activeCoord.x}px)`,
          transition: 'transform 80ms var(--motion-ease-out)',
        }"
      />

      <!-- 交互热区 -->
      <rect
        v-for="c in coords"
        :key="'hit-' + c.index"
        :x="c.x - plotW / Math.max(1, coords.length) / 2"
        :y="padTop"
        :width="Math.max(4, plotW / Math.max(1, coords.length))"
        :height="plotH"
        fill="transparent"
        class="cursor-pointer"
        @mouseenter="hoverIdx = c.index"
      />

      <!-- X 轴刻度 -->
      <g v-for="idx in xTickIndices" :key="'bxtick-' + idx">
        <text
          v-if="coords[idx]"
          :x="coords[idx]!.x"
          :y="height - 6"
          text-anchor="middle"
          style="font-size: 10px"
          :fill="isDark ? '#8b8db8' : '#64748b'"
        >
          {{ coords[idx]!.point.shortDate }}
        </text>
      </g>
    </svg>
  </div>
</template>
