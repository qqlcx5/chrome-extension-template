<script lang="ts" setup>
import { Button, Progress } from '@/components/ui';
import { sumBlueprintHours, type BlueprintWeekBounds, type ThemeSwimlane } from './types';

const props = defineProps<{
  swimlanes: ThemeSwimlane[];
  todayStr: string;
  weekBounds: BlueprintWeekBounds;
}>();

const emit = defineEmits<{
  (e: 'planLaneUnplanned', payload: { lane: ThemeSwimlane; targetDate: string; label: string }): void;
}>();

type HeatTone = 'slate' | 'indigo' | 'amber' | 'emerald';

function heatCellClass(count: number, tone: HeatTone): string {
  if (count <= 0) return 'opacity-35';
  if (tone === 'indigo') {
    return count >= 4
      ? 'bg-indigo-500/20 text-indigo-800 dark:bg-indigo-500/25 dark:text-indigo-200 font-semibold'
      : 'bg-indigo-500/10 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300';
  }
  if (tone === 'amber') {
    return count >= 4
      ? 'bg-amber-500/20 text-amber-800 dark:bg-amber-500/25 dark:text-amber-200 font-semibold'
      : 'bg-amber-500/10 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300';
  }
  if (tone === 'emerald') {
    return count >= 4
      ? 'bg-emerald-500/20 text-emerald-800 dark:bg-emerald-500/25 dark:text-emerald-200 font-semibold'
      : 'bg-emerald-500/10 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300';
  }
  return count >= 4
    ? 'bg-slate-200/80 text-slate-800 dark:bg-white/[0.12] dark:text-slate-100 font-semibold'
    : 'bg-slate-100/80 text-slate-700 dark:bg-white/[0.06] dark:text-slate-300';
}
</script>

<template>
  <div
    class="overflow-x-auto rounded-2xl border border-slate-200/80 bg-white/95 shadow-xs dark:border-white/[0.08] dark:bg-[#14112d]/95"
  >
    <table class="w-full min-w-[760px] border-collapse text-xs">
      <thead>
        <tr class="border-b border-slate-200/80 bg-slate-50/90 text-[11px] font-semibold text-slate-600 dark:border-white/[0.07] dark:bg-white/[0.03] dark:text-slate-300">
          <th class="px-4 py-2.5 text-left">主题工作流</th>
          <th class="px-3 py-2.5 text-center">待规划</th>
          <th class="px-3 py-2.5 text-center">本周主攻</th>
          <th class="px-3 py-2.5 text-center">下周衔接</th>
          <th class="px-3 py-2.5 text-center">已收尾</th>
          <th class="px-3 py-2.5 text-right">剩余工时</th>
          <th class="w-[150px] px-3 py-2.5 text-left">交付进度</th>
          <th class="px-4 py-2.5 text-right">快捷动作</th>
        </tr>
      </thead>
      <tbody class="divide-y divide-slate-200/60 dark:divide-white/[0.05]">
        <tr
          v-for="lane in swimlanes"
          :key="lane.theme"
          class="transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.02]"
        >
          <td class="px-4 py-2.5">
            <div class="font-semibold text-slate-900 dark:text-slate-100">{{ lane.theme }}</div>
            <div class="mt-0.5 text-[10px] opacity-55">共 {{ lane.totalCount }} 条</div>
          </td>
          <td class="px-2 py-2 text-center">
            <span class="inline-flex min-w-[72px] flex-col items-center rounded-lg px-2 py-1 font-mono text-[10px] tabular-nums" :class="heatCellClass(lane.unplanned.length, 'slate')">
              <span>{{ lane.unplanned.length }} 条</span>
              <span class="opacity-75">{{ sumBlueprintHours(lane.unplanned) }}h</span>
            </span>
          </td>
          <td class="px-2 py-2 text-center">
            <span class="inline-flex min-w-[72px] flex-col items-center rounded-lg px-2 py-1 font-mono text-[10px] tabular-nums" :class="heatCellClass(lane.thisWeek.length, 'indigo')">
              <span>{{ lane.thisWeek.length }} 条</span>
              <span class="opacity-75">{{ sumBlueprintHours(lane.thisWeek) }}h</span>
            </span>
          </td>
          <td class="px-2 py-2 text-center">
            <span class="inline-flex min-w-[72px] flex-col items-center rounded-lg px-2 py-1 font-mono text-[10px] tabular-nums" :class="heatCellClass(lane.nextWeek.length, 'amber')">
              <span>{{ lane.nextWeek.length }} 条</span>
              <span class="opacity-75">{{ sumBlueprintHours(lane.nextWeek) }}h</span>
            </span>
          </td>
          <td class="px-2 py-2 text-center">
            <span class="inline-flex min-w-[72px] flex-col items-center rounded-lg px-2 py-1 font-mono text-[10px] tabular-nums" :class="heatCellClass(lane.done.length, 'emerald')">
              <span>{{ lane.done.length }} 条</span>
              <span class="opacity-75">{{ sumBlueprintHours(lane.done) }}h</span>
            </span>
          </td>
          <td class="px-3 py-2.5 text-right font-mono font-semibold tabular-nums">
            {{ lane.openHours }}h
          </td>
          <td class="px-3 py-2.5">
            <div class="flex items-center gap-2">
              <Progress :model-value="lane.progressPct" class="!h-1.5 flex-1" />
              <span class="w-9 text-right font-mono text-[10px] opacity-65 tabular-nums">{{ lane.progressPct }}%</span>
            </div>
          </td>
          <td class="px-4 py-2.5 text-right">
            <div class="flex justify-end gap-1">
              <Button
                v-if="lane.unplanned.length"
                variant="secondary"
                size="sm"
                class="!h-6 !px-2 !text-[10px]"
                @click="emit('planLaneUnplanned', { lane, targetDate: props.todayStr, label: '本周' })"
              >
                排本周
              </Button>
              <Button
                v-if="lane.unplanned.length"
                variant="ghost"
                size="sm"
                class="!h-6 !px-2 !text-[10px]"
                @click="emit('planLaneUnplanned', { lane, targetDate: props.weekBounds.nextWeekStart, label: '下周' })"
              >
                排下周
              </Button>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
