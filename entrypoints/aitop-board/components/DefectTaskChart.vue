<script lang="ts" setup>
import { computed } from 'vue';
import dayjs from 'dayjs';
import type { AitopItem } from '@/types/aitop';
import { isDefect, weekDays } from '@/services/aitop/plan';
import { isOpen, remainingHours } from '@/services/aitop/goal';

const props = defineProps<{
  items: AitopItem[];
  anchor: string;
}>();

const openDefects = computed(() => props.items.filter((i) => isOpen(i) && isDefect(i)));
const openTasks = computed(() => props.items.filter((i) => isOpen(i) && !isDefect(i)));

const defectRemHours = computed(
  () => Math.round(openDefects.value.reduce((s, i) => s + (remainingHours(i) ?? 0), 0) * 10) / 10,
);
const taskRemHours = computed(
  () => Math.round(openTasks.value.reduce((s, i) => s + (remainingHours(i) ?? 0), 0) * 10) / 10,
);

const totalOpenCount = computed(() => openDefects.value.length + openTasks.value.length);
const defectCountPct = computed(() =>
  totalOpenCount.value ? Math.round((openDefects.value.length / totalOpenCount.value) * 100) : 0,
);

const totalRemHours = computed(() => Math.round((defectRemHours.value + taskRemHours.value) * 10) / 10);
const defectHoursPct = computed(() =>
  totalRemHours.value ? Math.round((defectRemHours.value / totalRemHours.value) * 100) : 0,
);

/** 近 8 周：每周 AITOP 实登工时按「缺陷 vs 任务」拆解 */
const weeklySplit = computed(() => {
  const out: Array<{ label: string; defect: number; task: number; total: number }> = [];
  for (let i = 7; i >= 0; i--) {
    const start = dayjs(props.anchor).subtract(i, 'week').format('YYYY-MM-DD');
    const ds = new Set(weekDays(start));
    let defect = 0;
    let task = 0;
    for (const item of props.items) {
      const sum = item.manHours.reduce((acc, r) => (ds.has(r.workDate) ? acc + r.hours : acc), 0);
      if (sum <= 0) continue;
      if (isDefect(item)) defect += sum;
      else task += sum;
    }
    defect = Math.round(defect * 10) / 10;
    task = Math.round(task * 10) / 10;
    const total = Math.round((defect + task) * 10) / 10;
    out.push({ label: dayjs(weekDays(start)[0]).format('M/D'), defect, task, total });
  }
  return out;
});

const maxWeekTotal = computed(() => Math.max(8, ...weeklySplit.value.map((w) => w.total)));

/** 在办缺陷严重度分布 */
const severityBars = computed(() => {
  const defs = [
    { key: '致命', color: 'bg-rose-600' },
    { key: '严重', color: 'bg-amber-500' },
    { key: '一般', color: 'bg-indigo-500' },
    { key: '轻微', color: 'bg-slate-400' },
  ];
  const counts = new Map<string, number>();
  for (const d of openDefects.value) {
    const s = d.severity || '一般';
    counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  const max = Math.max(1, ...defs.map((d) => counts.get(d.key) ?? 0));
  return defs.map((d) => {
    const count = counts.get(d.key) ?? 0;
    return { ...d, count, pct: Math.round((count / max) * 100) };
  });
});
</script>

<template>
  <div class="grid grid-cols-1 gap-4 lg:grid-cols-3">
    <!-- 1. Open Backlog Split (Count + Remaining Hours) -->
    <div class="space-y-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
      <div class="flex items-center justify-between text-xs font-semibold">
        <span>在办结构（缺陷 vs 任务）</span>
        <span class="font-mono text-[11px] font-normal opacity-60">共 {{ totalOpenCount }} 条</span>
      </div>

      <!-- Count Split Bar -->
      <div>
        <div class="mb-1 flex items-center justify-between text-[11px]">
          <span class="flex items-center gap-1 text-rose-600 dark:text-rose-400">
            <i class="i-lucide-bug h-3 w-3" />缺陷 {{ openDefects.length }} 条 ({{ defectCountPct }}%)
          </span>
          <span class="flex items-center gap-1 text-indigo-600 dark:text-indigo-300">
            任务 {{ openTasks.length }} 条 ({{ totalOpenCount ? 100 - defectCountPct : 0 }}%)
            <i class="i-lucide-check-square h-3 w-3" />
          </span>
        </div>
        <div class="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/10">
          <div class="h-full bg-rose-500 transition-all duration-300" :style="{ width: `${defectCountPct}%` }" />
          <div
            class="h-full bg-indigo-500 transition-all duration-300"
            :style="{ width: `${totalOpenCount ? 100 - defectCountPct : 0}%` }"
          />
        </div>
      </div>

      <!-- Remaining Hours Split Bar -->
      <div>
        <div class="mb-1 flex items-center justify-between font-mono text-[11px] tabular-nums">
          <span class="text-rose-600 dark:text-rose-400">剩 {{ defectRemHours }}h</span>
          <span class="opacity-55">估时总量 {{ totalRemHours }}h</span>
          <span class="text-indigo-600 dark:text-indigo-300">剩 {{ taskRemHours }}h</span>
        </div>
        <div class="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/10">
          <div class="h-full bg-rose-500/85 transition-all duration-300" :style="{ width: `${defectHoursPct}%` }" />
          <div
            class="h-full bg-indigo-500/85 transition-all duration-300"
            :style="{ width: `${totalRemHours ? 100 - defectHoursPct : 0}%` }"
          />
        </div>
      </div>

      <!-- Severity Breakdown -->
      <div class="border-t border-slate-200/70 pt-2.5 dark:border-white/[0.06]">
        <div class="mb-1.5 text-[11px] font-medium opacity-70">在办缺陷严重度</div>
        <div class="space-y-1.5">
          <div v-for="s in severityBars" :key="s.key" class="flex items-center gap-2 text-[11px]">
            <span class="w-8 shrink-0 opacity-70">{{ s.key }}</span>
            <div class="h-2 flex-1 overflow-hidden rounded-full bg-slate-200/70 dark:bg-white/[0.08]">
              <div class="h-full rounded-full transition-all duration-300" :class="s.color" :style="{ width: `${s.pct}%` }" />
            </div>
            <span class="w-6 shrink-0 text-right font-mono text-[10px] opacity-75 tabular-nums">{{ s.count }}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- 2. 8-Week Stacked Hours Comparison (Defect vs Task) -->
    <div class="flex flex-col rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 lg:col-span-2 dark:border-white/[0.08] dark:bg-white/[0.03]">
      <div class="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span class="font-semibold">近 8 周实登工时对比（救火修 Bug vs 研发任务）</span>
        <div class="flex items-center gap-3 text-[11px] opacity-75">
          <span class="flex items-center gap-1"><span class="h-2.5 w-2.5 rounded-xs bg-rose-500" />缺陷工时</span>
          <span class="flex items-center gap-1"><span class="h-2.5 w-2.5 rounded-xs bg-indigo-500" />任务工时</span>
        </div>
      </div>

      <div class="grid flex-1 grid-cols-8 items-end gap-2 pt-4">
        <div v-for="w in weeklySplit" :key="w.label" class="flex h-36 flex-col items-center justify-end gap-1">
          <span class="font-mono text-[10px] opacity-65 tabular-nums">{{ w.total > 0 ? `${w.total}h` : '0' }}</span>
          <div
            class="flex w-full max-w-[34px] flex-1 flex-col justify-end overflow-hidden rounded-t-md bg-slate-200/45 dark:bg-white/[0.05]"
            :title="`${w.label} 周：缺陷 ${w.defect}h · 任务 ${w.task}h`"
          >
            <div
              v-if="w.task > 0"
              class="w-full bg-indigo-500/90 transition-all duration-300"
              :style="{ height: `${(w.task / maxWeekTotal) * 100}%` }"
            />
            <div
              v-if="w.defect > 0"
              class="w-full bg-rose-500/90 transition-all duration-300"
              :style="{ height: `${(w.defect / maxWeekTotal) * 100}%` }"
            />
          </div>
          <span class="font-mono text-[10px] opacity-55 tabular-nums">{{ w.label }}</span>
        </div>
      </div>
    </div>
  </div>
</template>
