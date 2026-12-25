<script lang="ts" setup>
import { computed } from 'vue';
import type { ScoredNode } from './types';

const props = defineProps<{
  nodes: ScoredNode[];
  paretoCount: number;
  activeId: string | null;
  hoveredId: string | null;
  effortSplit: number;
  urgencySplit: number;
}>();

const emit = defineEmits<{
  (e: 'select', objectId: string): void;
  (e: 'hover', objectId: string | null): void;
}>();

const CHART_W = 680;
const CHART_H = 360;
const PAD = { top: 24, right: 28, bottom: 42, left: 48 };

const chart = computed(() => {
  const maxEffort = Math.max(8, ...props.nodes.map((n) => n.effort)) * 1.1;
  const maxUrgency = Math.max(60, ...props.nodes.map((n) => n.urgency)) * 1.1;
  const innerW = CHART_W - PAD.left - PAD.right;
  const innerH = CHART_H - PAD.top - PAD.bottom;

  const toX = (effort: number) => PAD.left + (effort / maxEffort) * innerW;
  const toY = (urgency: number) => PAD.top + innerH - (urgency / maxUrgency) * innerH;

  const points = props.nodes.map((n) => ({
    node: n,
    x: toX(n.effort),
    y: toY(n.urgency),
    r: n.pinned ? 8.5 : n.isPareto ? 7 : n.eevdfEligible ? 6.5 : 5,
  }));

  const frontier = points
    .filter((p) => p.node.isPareto)
    .sort((a, b) => a.x - b.x)
    .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');

  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => ({
    x: PAD.left + innerW * t,
    label: `${Math.round(maxEffort * t)}h`,
  }));
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => ({
    y: PAD.top + innerH - innerH * t,
    label: `${Math.round(maxUrgency * t)}`,
  }));

  return {
    points,
    frontier,
    xTicks,
    yTicks,
    effortSplitX: toX(Math.min(maxEffort, props.effortSplit)),
    urgencySplitY: toY(Math.min(maxUrgency, props.urgencySplit)),
    innerW,
    innerH,
  };
});
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-1">
    <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
      <div class="flex items-center gap-3 text-[11px] opacity-75">
        <span class="flex items-center gap-1"><i class="h-2.5 w-2.5 rounded-full bg-amber-500" />置顶</span>
        <span class="flex items-center gap-1"><i class="h-2.5 w-2.5 rounded-full bg-rose-500" />缺陷</span>
        <span class="flex items-center gap-1"><i class="h-2.5 w-2.5 rounded-full bg-indigo-500" />任务</span>
        <span class="flex items-center gap-1">
          <span class="inline-block h-0.5 w-4 border-t-2 border-dashed border-emerald-500" />
          帕累托前沿 ({{ paretoCount }})
        </span>
      </div>
      <span class="text-[11px] opacity-55">越靠左上角 = 紧迫度越高、耗时越短（优先收割）</span>
    </div>

    <div class="rounded-2xl border border-slate-200/80 bg-white/95 p-3 shadow-xs dark:border-white/[0.08] dark:bg-[#14112d]/95">
      <svg :viewBox="`0 0 ${CHART_W} ${CHART_H}`" class="h-auto w-full select-none">
        <g class="stroke-slate-200/70 dark:stroke-white/[0.07]" stroke-width="1">
          <line
            v-for="t in chart.xTicks"
            :key="`gx-${t.label}`"
            :x1="t.x"
            :y1="PAD.top"
            :x2="t.x"
            :y2="PAD.top + chart.innerH"
          />
          <line
            v-for="t in chart.yTicks"
            :key="`gy-${t.label}`"
            :x1="PAD.left"
            :y1="t.y"
            :x2="PAD.left + chart.innerW"
            :y2="t.y"
          />
        </g>
        <line
          :x1="chart.effortSplitX"
          :y1="PAD.top"
          :x2="chart.effortSplitX"
          :y2="PAD.top + chart.innerH"
          stroke="#94a3b8"
          stroke-dasharray="4 4"
          stroke-opacity="0.55"
        />
        <line
          :x1="PAD.left"
          :y1="chart.urgencySplitY"
          :x2="PAD.left + chart.innerW"
          :y2="chart.urgencySplitY"
          stroke="#94a3b8"
          stroke-dasharray="4 4"
          stroke-opacity="0.55"
        />
        <polyline
          v-if="chart.frontier"
          :points="chart.frontier"
          fill="none"
          stroke="#10b981"
          stroke-width="2"
          stroke-dasharray="5 3"
          stroke-opacity="0.85"
        />
        <g class="fill-slate-500 dark:fill-slate-400">
          <text
            v-for="t in chart.xTicks"
            :key="`tx-${t.label}`"
            :x="t.x"
            :y="CHART_H - 18"
            text-anchor="middle"
            style="font-size: 10px; font-family: monospace"
          >
            {{ t.label }}
          </text>
          <text
            v-for="t in chart.yTicks"
            :key="`ty-${t.label}`"
            :x="PAD.left - 8"
            :y="t.y + 3"
            text-anchor="end"
            style="font-size: 10px; font-family: monospace"
          >
            {{ t.label }}
          </text>
          <text
            :x="PAD.left + chart.innerW / 2"
            :y="CHART_H - 3"
            text-anchor="middle"
            style="font-size: 11px; font-weight: 600"
          >
            剩余工时 (h) →
          </text>
          <text
            :x="14"
            :y="PAD.top + chart.innerH / 2"
            text-anchor="middle"
            :transform="`rotate(-90 14 ${PAD.top + chart.innerH / 2})`"
            style="font-size: 11px; font-weight: 600"
          >
            紧迫度 ↑
          </text>
        </g>
        <g v-for="p in chart.points" :key="p.node.item.objectId">
          <circle
            :cx="p.x"
            :cy="p.y"
            :r="activeId === p.node.item.objectId ? p.r + 3 : p.r"
            :fill="p.node.pinned ? '#f59e0b' : p.node.defect ? '#f43f5e' : '#6366f1'"
            :fill-opacity="activeId === p.node.item.objectId || hoveredId === p.node.item.objectId ? 1 : 0.78"
            :stroke="p.node.isPareto ? '#10b981' : '#ffffff'"
            :stroke-width="p.node.isPareto ? 2.5 : 1.5"
            class="cursor-pointer transition-all duration-150"
            @mouseenter="emit('hover', p.node.item.objectId)"
            @mouseleave="emit('hover', null)"
            @click="emit('select', p.node.item.objectId)"
          />
          <text
            v-if="p.node.isPareto || p.node.pinned || activeId === p.node.item.objectId"
            :x="p.x + p.r + 4"
            :y="p.y + 3"
            class="pointer-events-none fill-slate-700 dark:fill-slate-200"
            style="font-size: 10px; font-family: monospace; font-weight: 600"
          >
            #{{ p.node.rank }} {{ p.node.item.key.split('-').pop() }}
          </text>
        </g>
      </svg>
    </div>
  </div>
</template>
