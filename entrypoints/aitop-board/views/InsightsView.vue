<script lang="ts" setup>
import type { AitopItem } from '@/types/aitop';
import type { HeatCell, ReviewStats, TypeSlice, WeekPoint } from '@/services/aitop/plan';
import type { RingItem } from '../composables/useBoardPlan';
import Panel from '../components/Panel.vue';
import CapacityRings from '../components/CapacityRings.vue';
import DefectTaskChart from '../components/DefectTaskChart.vue';
import HoursTrendChart from '../components/HoursTrendChart.vue';
import HoursHeatmap from '../components/HoursHeatmap.vue';
import TypeDonut from '../components/TypeDonut.vue';
import ReviewCard from '../components/ReviewCard.vue';
import ReviewBars from '../components/ReviewBars.vue';

defineProps<{
  items: AitopItem[];
  anchor: string;
  rings: RingItem[];
  weekPoints: WeekPoint[];
  baseline: number;
  heatCells: HeatCell[];
  typeSlices: TypeSlice[];
  review: ReviewStats;
  weekBarsMean: number;
}>();
</script>

<template>
  <div class="flex-1 overflow-y-auto p-4">
    <div class="mx-auto grid max-w-[1360px] grid-cols-1 gap-3.5 lg:grid-cols-2">
      <Panel
        class="lg:col-span-2"
        title="任务 vs 缺陷 可视化对比"
        description="对比在办积压结构、缺陷严重度分布与近 8 周实登工时投入比例"
        icon="i-lucide-git-compare-arrows"
      >
        <DefectTaskChart :items="items" :anchor="anchor" />
      </Panel>

      <Panel
        class="lg:col-span-2"
        title="核心容量与填报进度"
        description="今日 8h、本周、清空进度与近 14 个工作日填报率"
        icon="i-lucide-gauge"
      >
        <CapacityRings :rings="rings" />
      </Panel>

      <Panel
        title="周趋势（近 8 周）"
        description="计划 / AITOP 实际 / 本地登记；红点数字是当周插单次数"
        icon="i-lucide-bar-chart-3"
      >
        <HoursTrendChart :weeks="weekPoints" :baseline="baseline" />
      </Panel>

      <Panel
        title="类型分布（近 4 周）"
        description="看时间花在哪类事项上，不做绩效排名"
        icon="i-lucide-pie-chart"
      >
        <TypeDonut :slices="typeSlices" />
      </Panel>

      <Panel
        title="工时热力（近 12 周）"
        description="颜色越深当天登记越多；红色是超 10h 的那天"
        icon="i-lucide-grid-3x3"
      >
        <HoursHeatmap :cells="heatCells" />
      </Panel>

      <Panel title="个人复盘" description="只跟自己比，不做排名" icon="i-lucide-clipboard-check">
        <ReviewCard :stats="review" />
        <ReviewBars class="mt-3" :weeks="weekPoints" :mean="weekBarsMean" />
      </Panel>
    </div>
  </div>
</template>
