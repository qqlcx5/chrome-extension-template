<script lang="ts" setup>
import { computed } from 'vue';
import dayjs from 'dayjs';
import { Tooltip } from '@/components/ui';
import { entryEndDate } from '@/services/aitop/plan';
import type { BlueprintCard, BlueprintWeekBounds, ThemeSwimlane } from './types';

const props = defineProps<{
  swimlanes: ThemeSwimlane[];
  todayStr: string;
  weekBounds: BlueprintWeekBounds;
}>();

const emit = defineEmits<{
  (e: 'openInWorkspace', objectId: string): void;
  (e: 'planTo', payload: { objectId: string; date: string }): void;
}>();

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

const roadmapDays = computed(() => {
  const start = dayjs(props.weekBounds.thisWeekStart);
  return Array.from({ length: 14 }, (_, i) => {
    const d = start.add(i, 'day');
    const date = d.format('YYYY-MM-DD');
    return {
      date,
      label: d.format('MM/DD'),
      weekday: WEEKDAYS[d.day()],
      isWeekend: d.day() === 0 || d.day() === 6,
      isToday: date === props.todayStr,
    };
  });
});

function barStyle(card: BlueprintCard): { left: string; width: string } | null {
  if (!card.entry || card.closed) return null;
  const start = dayjs(props.weekBounds.thisWeekStart);
  const end = start.add(13, 'day');
  const s = dayjs(card.entry.date);
  const e = dayjs(entryEndDate(card.entry));
  if (e.isBefore(start, 'day') || s.isAfter(end, 'day')) return null;

  const clampedStart = s.isBefore(start, 'day') ? start : s;
  const clampedEnd = e.isAfter(end, 'day') ? end : e;
  const leftIdx = clampedStart.diff(start, 'day');
  const span = Math.max(1, clampedEnd.diff(clampedStart, 'day') + 1);
  return {
    left: `${(leftIdx / 14) * 100}%`,
    width: `${(span / 14) * 100}%`,
  };
}
</script>

<template>
  <div
    class="overflow-x-auto rounded-2xl border border-slate-200/80 bg-white/95 shadow-xs dark:border-white/[0.08] dark:bg-[#14112d]/95"
  >
    <div class="min-w-[900px]">
      <div class="grid grid-cols-[200px_1fr] border-b border-slate-200/80 bg-slate-50/90 dark:border-white/[0.07] dark:bg-white/[0.03]">
        <div class="px-4 py-2 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
          主题 / 事项（近两周排期跨度）
        </div>
        <div class="grid grid-cols-14">
          <div
            v-for="d in roadmapDays"
            :key="d.date"
            class="border-l border-slate-200/50 py-1.5 text-center font-mono text-[10px] dark:border-white/[0.05]"
            :class="
              d.isToday
                ? 'bg-indigo-500/12 font-bold text-indigo-700 dark:text-indigo-300'
                : d.isWeekend
                  ? 'bg-slate-100/70 opacity-50 dark:bg-white/[0.02]'
                  : 'opacity-70'
            "
          >
            <div>{{ d.label }}</div>
            <div class="text-[9px]">周{{ d.weekday }}</div>
          </div>
        </div>
      </div>

      <div v-for="lane in swimlanes" :key="lane.theme" class="border-b border-slate-200/60 last:border-b-0 dark:border-white/[0.05]">
        <div class="flex items-center justify-between bg-slate-50/50 px-4 py-1.5 text-[11px] font-semibold dark:bg-white/[0.02]">
          <span>{{ lane.theme }}</span>
          <span class="font-mono text-[10px] opacity-55 tabular-nums">
            在办 {{ lane.totalCount - lane.doneCount }} 条 · 剩 {{ lane.openHours }}h
          </span>
        </div>
        <div
          v-for="c in [...lane.thisWeek, ...lane.nextWeek, ...lane.unplanned.slice(0, 3)]"
          :key="c.item.objectId"
          class="grid grid-cols-[200px_1fr] items-center border-t border-slate-100/80 hover:bg-slate-50/60 dark:border-white/[0.04] dark:hover:bg-white/[0.02]"
        >
          <div class="flex min-w-0 items-center gap-1.5 px-4 py-2">
            <i
              class="h-2 w-2 shrink-0 rounded-full"
              :class="c.defect ? 'bg-rose-500' : c.blocked ? 'bg-amber-500' : c.entry ? 'bg-indigo-500' : 'bg-slate-300'"
            />
            <button
              type="button"
              class="truncate text-left text-xs hover:text-indigo-600 dark:hover:text-indigo-300"
              @click="emit('openInWorkspace', c.item.objectId)"
            >
              {{ c.item.name || c.item.key }}
            </button>
          </div>
          <div class="relative h-8 border-l border-slate-200/50 dark:border-white/[0.05]">
            <div class="pointer-events-none absolute inset-0 grid grid-cols-14">
              <div
                v-for="d in roadmapDays"
                :key="d.date"
                class="border-l border-slate-100/70 first:border-l-0 dark:border-white/[0.03]"
                :class="d.isToday ? 'bg-indigo-500/[0.06]' : d.isWeekend ? 'bg-slate-100/40 dark:bg-white/[0.015]' : ''"
              />
            </div>
            <Tooltip v-if="barStyle(c)" :content="`${c.item.key} · ${c.entry?.date} ~ ${entryEndDate(c.entry!)} · ${c.hours}h`">
              <button
                type="button"
                class="absolute top-1.5 flex h-5 items-center gap-1 overflow-hidden rounded-md px-2 font-mono text-[10px] font-medium text-white shadow-xs transition-opacity hover:opacity-90"
                :class="c.defect ? 'bg-rose-500' : c.blocked ? 'bg-amber-500' : 'bg-indigo-500'"
                :style="barStyle(c)!"
                @click="emit('openInWorkspace', c.item.objectId)"
              >
                <span class="truncate">{{ c.item.key }}</span>
                <span class="shrink-0 opacity-85">{{ c.hours }}h</span>
              </button>
            </Tooltip>
            <div v-else class="flex h-full items-center px-3 text-[10px] text-slate-400">
              <span>未排进近两周</span>
              <button
                type="button"
                class="ml-2 rounded bg-indigo-500/12 px-1.5 py-0.5 text-[10px] font-medium text-indigo-600 hover:bg-indigo-500/20 dark:text-indigo-300"
                @click="emit('planTo', { objectId: c.item.objectId, date: todayStr })"
              >
                排今天
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
