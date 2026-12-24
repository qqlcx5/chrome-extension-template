<script lang="ts" setup>
import { computed, ref } from 'vue';
import dayjs from 'dayjs';
import { Button, DropdownMenu, Tooltip, type DropdownGroup } from '@/components/ui';
import { GOAL } from '@/services/aitop/goal';
import type { DayLoad } from '@/services/aitop/plan';
import type { DayItem } from '@/types/aitop';

const props = defineProps<{
  popup?: boolean;
  days: string[];
  loads: Record<string, DayLoad>;
  dayItems?: Record<string, DayItem[]>;
  gaps: Record<string, number>;
  interrupts: Record<string, number>;
  restDays: string[];
  selected: string;
  todayStr: string;
  restToday?: boolean;
  hasSelectedEntries?: boolean;
}>();

const emit = defineEmits<{
  (e: 'select', date: string): void;
  (e: 'shiftWeek', delta: number): void;
  (e: 'goToday'): void;
  (e: 'toggleRest'): void;
  (e: 'planBySchedule'): void;
  (e: 'fillToday'): void;
  (e: 'postponeUndone'): void;
  (e: 'openInsertForecast'): void;
  (e: 'dropItem', payload: { objectId: string; date: string }): void;
}>();

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const TARGET_PCT = (GOAL.dailyHours / GOAL.dailyMax) * 100;

const dragOverDate = ref<string | null>(null);

const isToday = (d: string) => d === props.todayStr;
const isSelected = (d: string) => d === props.selected;
const isRest = (d: string) => props.restDays.includes(d);
const load = (d: string) => props.loads[d];

const defectPct = (d: string) => {
  if (isRest(d)) return 0;
  const h = (props.dayItems?.[d] ?? [])
    .filter((i) => i.planned && i.defect)
    .reduce((s, i) => s + i.appetite, 0);
  return Math.min(100, (h / GOAL.dailyMax) * 100);
};

const taskPct = (d: string) => {
  if (isRest(d)) return 0;
  const used = defectPct(d);
  const h = (props.dayItems?.[d] ?? [])
    .filter((i) => i.planned && !i.defect)
    .reduce((s, i) => s + i.appetite, 0);
  return Math.min(100 - used, (h / GOAL.dailyMax) * 100);
};

const dayHoursToneClass = (d: string): string => {
  if (isRest(d)) return 'opacity-50';
  const info = load(d);
  if (info?.over) return 'font-semibold text-rose-600 dark:text-rose-400';
  if (info?.stretch) return 'font-semibold text-amber-600 dark:text-amber-400';
  return 'opacity-65';
};

const scheduleToolGroups = computed<DropdownGroup[]>(() => [
  {
    actions: [
      { label: '自动填充今日排期 (8h)', icon: 'i-lucide-wand-2', disabled: props.restToday, onSelect: () => emit('fillToday') },
      { label: '自动排未来两周', icon: 'i-lucide-calendar-range', onSelect: () => emit('planBySchedule') },
      { label: '未完成顺延下一工作日', icon: 'i-lucide-calendar-arrow-up', disabled: !props.hasSelectedEntries, onSelect: () => emit('postponeUndone') },
      ...(!props.popup
        ? [{ label: '插单交付预测', icon: 'i-lucide-dice-5', onSelect: () => emit('openInsertForecast') }]
        : []),
    ],
  },
  {
    actions: [
      {
        label: isRest(props.selected) ? '恢复为工作日' : '将选中日设为休息日',
        icon: isRest(props.selected) ? 'i-lucide-sun' : 'i-lucide-moon',
        onSelect: () => emit('toggleRest'),
      },
    ],
  },
]);

function onDragOver(d: string, e: DragEvent) {
  e.preventDefault();
  dragOverDate.value = d;
}

function onDragLeave(d: string) {
  if (dragOverDate.value === d) dragOverDate.value = null;
}

function onDrop(d: string, e: DragEvent) {
  e.preventDefault();
  dragOverDate.value = null;
  const objectId = e.dataTransfer?.getData('text/plain');
  if (objectId) emit('dropItem', { objectId, date: d });
}
</script>

<template>
  <div class="flex shrink-0 items-center gap-2 border-b border-slate-200/75 bg-white/80 px-3 py-1.5 lg:px-4 dark:border-white/[0.06] dark:bg-[#100d24]/80">
    <!-- Week Navigation -->
    <div class="flex shrink-0 items-center gap-0.5">
      <Button variant="ghost" size="icon-sm" icon="i-lucide-chevron-left" class="!h-6 !w-6" @click="emit('shiftWeek', -1)" />
      <span class="hidden font-mono text-[10.5px] font-semibold tabular-nums opacity-70 sm:inline">
        {{ dayjs(days[0]).format('MM/DD') }}–{{ dayjs(days[6]).format('MM/DD') }}
      </span>
      <Button variant="ghost" size="icon-sm" icon="i-lucide-chevron-right" class="!h-6 !w-6" @click="emit('shiftWeek', 1)" />
      <Tooltip v-if="selected !== todayStr || !days.includes(todayStr)" content="回到今天">
        <Button variant="secondary" size="sm" class="!ml-0.5 !h-5 !rounded !px-1.5 !text-[10px]" @click="emit('goToday')">
          今
        </Button>
      </Tooltip>
    </div>

    <!-- Single-Line 7-Day Capacity Pills -->
    <div class="grid min-w-0 flex-1 grid-cols-7 gap-1">
      <button
        v-for="(d, idx) in days"
        :key="d"
        type="button"
        class="group relative flex flex-col rounded-lg border px-1.5 py-0.5 text-left transition-all duration-150 focus:outline-none"
        :class="[
          dragOverDate === d
            ? 'border-indigo-500 bg-indigo-500/15 ring-2 ring-indigo-500/30'
            : isSelected(d)
              ? 'border-indigo-500 bg-indigo-500/[0.08] dark:bg-indigo-500/[0.18]'
              : 'border-slate-200/70 bg-white/90 hover:border-slate-300 dark:border-white/[0.06] dark:bg-[#171433]/80 dark:hover:border-white/[0.16]',
          isRest(d) ? 'opacity-50' : '',
        ]"
        @click="emit('select', d)"
        @dragover="onDragOver(d, $event)"
        @dragleave="onDragLeave(d)"
        @drop="onDrop(d, $event)"
      >
        <div class="flex items-center justify-between gap-0.5 leading-none">
          <div class="flex items-center gap-1">
            <span class="text-[9px] opacity-45">{{ WEEKDAYS[idx] }}</span>
            <span
              class="flex h-4 min-w-[16px] items-center justify-center rounded-full px-0.5 font-mono text-[10.5px] font-semibold tabular-nums"
              :class="isToday(d) ? 'bg-indigo-500 text-white' : ''"
            >
              {{ dayjs(d).format('D') }}
            </span>
          </div>
          <div class="flex items-center gap-0.5 font-mono text-[9.5px] tabular-nums">
            <span v-if="(gaps[d] ?? 0) > 0" class="h-1.5 w-1.5 rounded-full bg-amber-500" :title="`待写回 ${gaps[d]}h`" />
            <span :class="dayHoursToneClass(d)">
              {{ isRest(d) ? '休' : `${load(d)?.planned ?? 0}h` }}
            </span>
          </div>
        </div>
        <div class="relative mt-1 flex h-1 w-full overflow-hidden rounded-full bg-slate-200/75 dark:bg-white/10">
          <div class="relative z-10 h-full bg-rose-500 transition-all duration-150" :style="{ width: `${defectPct(d)}%` }" />
          <div class="relative z-10 h-full bg-indigo-500 transition-all duration-150" :style="{ width: `${taskPct(d)}%` }" />
          <span
            v-if="!isRest(d)"
            class="pointer-events-none absolute inset-y-0 z-20 w-px bg-slate-500/60 dark:bg-white/50"
            :style="{ left: `${TARGET_PCT}%` }"
          />
        </div>
      </button>
    </div>

    <!-- Compact Schedule Actions Menu -->
    <DropdownMenu :groups="scheduleToolGroups" align="end">
      <template #trigger>
        <Button
          variant="secondary"
          size="sm"
          icon="i-lucide-wand-2"
          class="!h-7 shrink-0 !rounded-lg !px-2 !text-[10.5px]"
        >
          排期 ▾
        </Button>
      </template>
    </DropdownMenu>
  </div>
</template>
