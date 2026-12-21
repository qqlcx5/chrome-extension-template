<script lang="ts" setup>
import { computed, onUnmounted, ref } from 'vue';
import dayjs from 'dayjs';
import { formatCredits } from '@/services/qoderCurrency';
import type { DisplayCurrency, QoderHeatmapItem } from '@/types/qoder';

const props = withDefaults(
  defineProps<{
    items: QoderHeatmapItem[];
    levels?: number[];
    isDark?: boolean;
    currency?: DisplayCurrency;
  }>(),
  {
    levels: () => [200, 600, 1500, 3000],
    isDark: true,
    currency: 'credits',
  },
);

const hoveredItem = ref<QoderHeatmapItem | null>(null);
let clearHoverTimer: ReturnType<typeof setTimeout> | null = null;

function onCellEnter(item: QoderHeatmapItem) {
  if (clearHoverTimer) {
    clearTimeout(clearHoverTimer);
    clearHoverTimer = null;
  }
  hoveredItem.value = item;
}

function onCellLeave() {
  if (clearHoverTimer) clearTimeout(clearHoverTimer);
  clearHoverTimer = setTimeout(() => {
    hoveredItem.value = null;
    clearHoverTimer = null;
  }, 80);
}

onUnmounted(() => {
  if (clearHoverTimer) clearTimeout(clearHoverTimer);
});

// 按周对齐（53 周），补齐首周前导空白
const weeks = computed(() => {
  if (props.items.length === 0) return [];
  const first = props.items[0];
  const leadingEmpty = first ? dayjs(first.date).day() : 0; // 0=周日 .. 6=周六
  const padded: Array<QoderHeatmapItem | null> = [
    ...Array.from({ length: leadingEmpty }, () => null),
    ...props.items,
  ];
  const cols: Array<Array<QoderHeatmapItem | null>> = [];
  for (let i = 0; i < padded.length; i += 7) {
    cols.push(padded.slice(i, i + 7));
  }
  return cols;
});

const monthLabels = computed(() => {
  const labels: Array<{ colIndex: number; text: string }> = [];
  let lastMonth = -1;
  weeks.value.forEach((week, colIdx) => {
    const firstValid = week.find((d) => d !== null);
    if (!firstValid) return;
    const m = dayjs(firstValid.date).month();
    if (m !== lastMonth) {
      labels.push({ colIndex: colIdx, text: `${m + 1}月` });
      lastMonth = m;
    }
  });
  return labels;
});

const stats = computed(() => {
  let total = 0;
  let activeDays = 0;
  let currentStreak = 0;
  let maxStreak = 0;
  let maxVal = 0;
  let maxDate = '';

  for (const item of props.items) {
    const v = item.value || 0;
    total += v;
    if (v > 0) {
      activeDays++;
      currentStreak++;
      if (currentStreak > maxStreak) maxStreak = currentStreak;
    } else {
      currentStreak = 0;
    }
    if (v > maxVal) {
      maxVal = v;
      maxDate = item.date;
    }
  }
  return { total, activeDays, maxStreak, maxVal, maxDate };
});

function getLevelColor(val: number): string {
  if (val <= 0) return props.isDark ? 'bg-[#1e1b42]' : 'bg-slate-100';
  const l1 = props.levels[0] ?? 200;
  const l2 = props.levels[1] ?? 600;
  const l3 = props.levels[2] ?? 1500;
  const l4 = props.levels[3] ?? 3000;
  if (val <= l1) return props.isDark ? 'bg-indigo-900/75' : 'bg-indigo-200';
  if (val <= l2) return props.isDark ? 'bg-indigo-700' : 'bg-indigo-400';
  if (val <= l3) return props.isDark ? 'bg-indigo-500' : 'bg-indigo-500';
  if (val <= l4) return props.isDark ? 'bg-violet-400' : 'bg-violet-600';
  return 'bg-amber-400';
}
</script>

<template>
  <div class="space-y-2.5 select-none">
    <!-- 顶部统计摘要 -->
    <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
      <div class="flex items-center gap-3 flex-wrap">
        <span class="font-semibold">53 周活跃热力图</span>
        <span class="opacity-70 text-[11px]">
          年度累计 <strong class="text-indigo-400 font-mono">{{ formatCredits(stats.total, currency) }}</strong>
          · 活跃 <strong class="font-mono">{{ stats.activeDays }}</strong> 天
          · 最长连用 <strong class="text-amber-400 font-mono">{{ stats.maxStreak }}</strong> 天
        </span>
      </div>

      <span v-if="hoveredItem" class="font-mono text-xs text-amber-400">
        {{ hoveredItem.date }}: <strong>{{ formatCredits(hoveredItem.value, currency) }}</strong>
      </span>
      <span v-else-if="stats.maxDate" class="text-[11px] opacity-60 font-mono">
        峰值 {{ stats.maxDate }} ({{ formatCredits(stats.maxVal, currency) }})
      </span>
    </div>

    <!-- 热力图网格 -->
    <div class="overflow-x-auto pb-1">
      <div class="inline-block min-w-max">
        <!-- 月份刻度 -->
        <div class="relative h-4 mb-1 ml-5 text-[10px] opacity-60">
          <span
            v-for="m in monthLabels"
            :key="m.colIndex"
            class="absolute whitespace-nowrap"
            :style="{ left: `${m.colIndex * 13}px` }"
          >
            {{ m.text }}
          </span>
        </div>

        <div class="flex gap-1.5">
          <!-- 星期轴 -->
          <div class="flex flex-col justify-between text-[9px] opacity-50 py-0.5 w-3.5 shrink-0">
            <span>日</span>
            <span>三</span>
            <span>六</span>
          </div>

          <!-- 53周格子 -->
          <div class="inline-flex gap-[3px] p-1 -m-1">
            <div v-for="(week, wIdx) in weeks" :key="wIdx" class="flex flex-col gap-[3px]">
              <template v-for="(item, dIdx) in week" :key="dIdx">
                <div
                  v-if="item"
                  class="w-[10px] h-[10px] rounded-[2px] transition-transform duration-[120ms] ease-[var(--motion-ease-out)] hover:relative hover:z-10 hover:scale-[1.18] cursor-pointer"
                  :class="getLevelColor(item.value)"
                  @mouseenter="onCellEnter(item)"
                  @mouseleave="onCellLeave"
                />
                <div v-else class="w-[10px] h-[10px]" />
              </template>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 色阶图例 -->
    <div class="flex items-center justify-end gap-1.5 text-[10px] opacity-65">
      <span>少</span>
      <span class="w-2.5 h-2.5 rounded-[2px]" :class="isDark ? 'bg-[#1e1b42]' : 'bg-slate-100'" />
      <span class="w-2.5 h-2.5 rounded-[2px]" :class="isDark ? 'bg-indigo-900/75' : 'bg-indigo-200'" />
      <span class="w-2.5 h-2.5 rounded-[2px]" :class="isDark ? 'bg-indigo-700' : 'bg-indigo-400'" />
      <span class="w-2.5 h-2.5 rounded-[2px]" :class="isDark ? 'bg-indigo-500' : 'bg-indigo-500'" />
      <span class="w-2.5 h-2.5 rounded-[2px]" :class="isDark ? 'bg-violet-400' : 'bg-violet-600'" />
      <span class="w-2.5 h-2.5 rounded-[2px] bg-amber-400" />
      <span>多 (峰值)</span>
    </div>
  </div>
</template>
