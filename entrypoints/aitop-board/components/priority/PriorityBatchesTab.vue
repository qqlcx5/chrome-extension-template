<script lang="ts" setup>
import { computed } from 'vue';
import { Badge, Button } from '@/components/ui';
import { GOAL } from '@/services/aitop/goal';
import type { ScoredNode } from './types';

interface CapacityBatch {
  dayIndex: number;
  title: string;
  targetDate: string;
  nodes: ScoredNode[];
  hours: number;
  defects: number;
  tasks: number;
}

const props = defineProps<{
  nodes: ScoredNode[];
  todayStr: string;
  activeId: string | null;
}>();

const emit = defineEmits<{
  (e: 'select', objectId: string): void;
  (e: 'planBatch', payload: { objectIds: string[]; targetDate: string }): void;
}>();

const BATCH_TITLES = ['第 1 批 · 今日推荐', '第 2 批 · 次日推进', '第 3 批 · 第 3 工作日', '后续缓冲池'];

const batches = computed<CapacityBatch[]>(() => {
  const cap = GOAL.dailyPlannableHours;
  const out: CapacityBatch[] = [];
  const cursor = new Date(`${props.todayStr}T00:00:00`);
  const pad = (n: number) => String(n).padStart(2, '0');

  const nextWorkday = () => {
    while (cursor.getDay() === 0 || cursor.getDay() === 6) {
      cursor.setDate(cursor.getDate() + 1);
    }
    const d = `${cursor.getFullYear()}-${pad(cursor.getMonth() + 1)}-${pad(cursor.getDate())}`;
    cursor.setDate(cursor.getDate() + 1);
    return d;
  };

  let cur: CapacityBatch | null = null;
  for (const n of props.nodes) {
    if (!cur || (cur.nodes.length > 0 && cur.hours + n.effort > cap + 0.5 && out.length < 4)) {
      const idx = out.length;
      cur = {
        dayIndex: idx + 1,
        title: BATCH_TITLES[idx] ?? '后续缓冲池',
        targetDate: nextWorkday(),
        nodes: [],
        hours: 0,
        defects: 0,
        tasks: 0,
      };
      out.push(cur);
    }
    cur.nodes.push(n);
    cur.hours = Math.round((cur.hours + n.effort) * 10) / 10;
    if (n.defect) cur.defects++;
    else cur.tasks++;
  }
  return out;
});
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-1">
    <div
      v-for="batch in batches"
      :key="batch.dayIndex"
      class="rounded-2xl border border-slate-200/80 bg-white/95 p-3.5 shadow-xs dark:border-white/[0.08] dark:bg-[#14112d]/95"
    >
      <div class="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <Badge :variant="batch.dayIndex === 1 ? 'indigo' : batch.dayIndex <= 3 ? 'secondary' : 'outline'" class="!text-[11px]">
            {{ batch.title }}
          </Badge>
          <span class="font-mono text-[11px] opacity-60">{{ batch.targetDate }}</span>
          <span class="font-mono text-[11px] font-semibold tabular-nums">{{ batch.hours }}h</span>
          <span class="text-[11px] opacity-55">
            · 缺陷 {{ batch.defects }} / 任务 {{ batch.tasks }}
          </span>
        </div>
        <Button
          v-if="batch.dayIndex <= 3 && batch.nodes.length"
          :variant="batch.dayIndex === 1 ? 'primary' : 'secondary'"
          size="sm"
          icon="i-lucide-calendar-plus"
          class="!h-7 !px-2.5 !text-[11px]"
          @click="emit('planBatch', { objectIds: batch.nodes.map((n) => n.item.objectId), targetDate: batch.targetDate })"
        >
          整批排入 {{ batch.dayIndex === 1 ? '今日' : batch.targetDate.slice(5) }}
        </Button>
      </div>
      <div class="grid grid-cols-1 gap-1.5 md:grid-cols-2 xl:grid-cols-3">
        <div
          v-for="n in batch.nodes"
          :key="n.item.objectId"
          class="flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-xs transition-colors"
          :class="
            activeId === n.item.objectId
              ? 'border-indigo-400 bg-indigo-50/60 dark:border-indigo-500/50 dark:bg-indigo-500/12'
              : 'border-slate-200/70 bg-slate-50/40 hover:border-indigo-300 dark:border-white/[0.06] dark:bg-white/[0.02]'
          "
          @click="emit('select', n.item.objectId)"
        >
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5 font-mono text-[10px]">
              <span class="font-bold text-indigo-600 dark:text-indigo-300">#{{ n.rank }}</span>
              <span class="opacity-60">{{ n.item.key }}</span>
              <span v-if="n.pinned" class="text-amber-500">置顶</span>
              <span v-else-if="n.eevdfEligible" class="text-rose-500">老化</span>
            </div>
            <div class="mt-0.5 truncate font-medium">{{ n.item.name || n.item.key }}</div>
          </div>
          <span class="shrink-0 font-mono text-[11px] font-semibold tabular-nums">{{ n.effort }}h</span>
        </div>
      </div>
    </div>
  </div>
</template>
