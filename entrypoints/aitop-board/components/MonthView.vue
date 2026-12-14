<script lang="ts" setup>
import { ref } from 'vue';
import dayjs from 'dayjs';
import { Badge } from '@/components/ui';
import { lunarLabel } from '@/utils/lunar';
import type { DayItem } from '@/types/aitop';
import type { DayLoad, MonthCell } from '@/services/aitop/plan';
import { GOAL } from '@/services/aitop/goal';

const props = defineProps<{
  cells: MonthCell[];
  loads: Record<string, DayLoad>;
  counts: Record<string, number>;
  gaps: Record<string, number>;
  interrupts: Record<string, number>;
  totals: { planned: number; aitop: number; local: number; gap: number; interrupts: number };
  dayItems: Record<string, DayItem[]>;
  restDays: string[];
  selected: string;
  todayStr: string;
  kindFilter?: 'all' | 'defect' | 'task';
}>();

const emit = defineEmits<{
  (e: 'select', date: string): void;
  (e: 'openDay', date: string): void;
  (e: 'dropItem', payload: { objectId: string; date: string }): void;
  (e: 'openItem', objectId: string): void;
}>();

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const dragOverDate = ref<string | null>(null);

const isToday = (d: string) => d === props.todayStr;
const isSelected = (d: string) => d === props.selected;
const isRest = (d: string) => props.restDays.includes(d);
const load = (d: string) => props.loads[d];
const itemsOf = (d: string) => {
  const list = props.dayItems[d] ?? [];
  if (props.kindFilter === 'defect') return list.filter((i) => i.defect);
  if (props.kindFilter === 'task') return list.filter((i) => !i.defect);
  return list;
};

const defectBarPct = (d: string) => {
  if (isRest(d) || props.kindFilter === 'task') return 0;
  const h = (props.dayItems[d] ?? []).filter((i) => i.planned && i.defect).reduce((s, i) => s + i.appetite, 0);
  return Math.min(100, (h / GOAL.dailyMax) * 100);
};
const taskBarPct = (d: string) => {
  if (isRest(d) || props.kindFilter === 'defect') return 0;
  const used = defectBarPct(d);
  const h = (props.dayItems[d] ?? []).filter((i) => i.planned && !i.defect).reduce((s, i) => s + i.appetite, 0);
  return Math.min(100 - used, (h / GOAL.dailyMax) * 100);
};

function isWeekend(date: string): boolean {
  const day = dayjs(date).day();
  return day === 0 || day === 6;
}

function onDragStart(objectId: string, e: DragEvent) {
  if (!e.dataTransfer) return;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', objectId);
}

function onDragOver(date: string, e: DragEvent) {
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  dragOverDate.value = date;
}

function onDrop(date: string, e: DragEvent) {
  e.preventDefault();
  dragOverDate.value = null;
  const objectId = e.dataTransfer?.getData('text/plain');
  if (objectId) emit('dropItem', { objectId, date });
}
</script>

<template>
  <div class="flex flex-col overflow-hidden rounded-2xl border border-slate-200/80 dark:border-white/[0.08]">
    <!-- Weekday Header -->
    <div class="sticky top-0 z-10 grid shrink-0 grid-cols-7 border-b border-slate-200/80 bg-slate-50/95 text-center text-[11px] font-medium opacity-75 backdrop-blur-xs dark:border-white/[0.07] dark:bg-[#120f29]/95">
      <div v-for="(w, idx) in WEEKDAYS" :key="w" class="py-2" :class="idx >= 5 ? 'opacity-65' : ''">
        {{ w }}
      </div>
    </div>

    <!-- Hairline Month Grid (natural height, scrolls smoothly inside parent) -->
    <div class="grid grid-cols-7 gap-px bg-slate-200/75 dark:bg-white/[0.08]">
      <div
        v-for="c in cells"
        :key="c.date"
        class="flex min-h-[116px] cursor-pointer flex-col p-1.5 transition-colors"
        :class="[
          dragOverDate === c.date
            ? 'bg-indigo-500/15 ring-2 ring-inset ring-indigo-500/60'
            : isSelected(c.date)
              ? 'bg-indigo-50/80 ring-1 ring-inset ring-indigo-500/70 dark:bg-indigo-500/[0.15]'
              : isWeekend(c.date) || isRest(c.date)
                ? 'bg-slate-50/85 hover:bg-slate-100/80 dark:bg-[#110e26] dark:hover:bg-[#171334]'
                : 'bg-white hover:bg-slate-50/80 dark:bg-[#151230] dark:hover:bg-[#1b173c]',
          !c.inMonth ? 'opacity-40' : '',
        ]"
        @click="emit('select', c.date)"
        @dragover="onDragOver(c.date, $event)"
        @dragleave="dragOverDate === c.date && (dragOverDate = null)"
        @drop="onDrop(c.date, $event)"
      >
        <!-- Top Row: Day number + lunar + badges -->
        <div class="flex items-center justify-between gap-1">
          <div class="flex min-w-0 items-center gap-1">
            <span
              class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-bold tabular-nums"
              :class="isToday(c.date) ? 'bg-indigo-500 text-white' : ''"
            >
              {{ dayjs(c.date).format('D') }}
            </span>
            <span class="truncate text-[9px] opacity-45">{{ lunarLabel(c.date) }}</span>
          </div>

          <div class="flex shrink-0 items-center gap-0.5">
            <span
              v-if="interrupts[c.date]"
              class="h-1.5 w-1.5 rounded-full bg-rose-500"
              :title="`插单 ${interrupts[c.date]} 次`"
            />
            <span
              v-if="gaps[c.date] && gaps[c.date]! > 0"
              class="h-1.5 w-1.5 rounded-full bg-amber-500"
              :title="`待补登 ${gaps[c.date]}h`"
            />
            <Badge v-if="isRest(c.date)" variant="secondary" class="!px-1 !py-0 !text-[9px]">休</Badge>
          </div>
        </div>

        <!-- Middle: Item Chips (Defect = Rose, Task = Indigo) -->
        <div class="mt-1 flex-1 space-y-0.5 overflow-hidden">
          <div
            v-for="item in itemsOf(c.date).slice(0, 3)"
            :key="item.objectId"
            draggable="true"
            class="flex items-center gap-1 rounded px-1 py-0.5 text-[10px] leading-tight transition-opacity hover:opacity-85"
            :class="
              !item.planned
                ? 'border border-dashed border-amber-400/80 bg-amber-50/70 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/12 dark:text-amber-300'
                : item.defect
                  ? 'bg-rose-500/12 text-rose-800 dark:bg-rose-500/20 dark:text-rose-200'
                  : 'bg-indigo-500/12 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-200'
            "
            :title="`${item.key} ${item.name}`"
            @dragstart="onDragStart(item.objectId, $event)"
            @click.stop="
              emit('select', c.date);
              emit('openItem', item.objectId);
            "
          >
            <span
              class="h-1.5 w-1.5 shrink-0 rounded-full"
              :class="item.defect ? 'bg-rose-500' : item.planned ? 'bg-indigo-500' : 'bg-amber-500'"
            />
            <span class="min-w-0 flex-1 truncate">{{ item.name }}</span>
            <span class="shrink-0 font-mono text-[9px] opacity-65">
              {{ item.planned ? `${item.appetite}h` : `${item.logged}h` }}
            </span>
          </div>
          <button
            v-if="itemsOf(c.date).length > 3"
            type="button"
            class="mt-0.5 inline-flex items-center rounded bg-slate-200/70 px-1.5 py-0.5 font-mono text-[9px] font-medium text-slate-700 hover:bg-indigo-500 hover:text-white dark:bg-white/10 dark:text-slate-200"
            @click.stop="emit('openDay', c.date)"
          >
            +{{ itemsOf(c.date).length - 3 }} 条
          </button>
        </div>

        <!-- Bottom: Dual-Color Stacked Capacity Bar (Defect Rose + Task Indigo) -->
        <div class="mt-1 shrink-0">
          <div class="relative flex h-1 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/10">
            <div class="h-full bg-rose-500 transition-all duration-200" :style="{ width: `${defectBarPct(c.date)}%` }" />
            <div class="h-full bg-indigo-500 transition-all duration-200" :style="{ width: `${taskBarPct(c.date)}%` }" />
            <span v-if="!isRest(c.date)" class="absolute inset-y-0 w-px bg-slate-500/70 dark:bg-white/50" style="left: 80%" />
          </div>
          <div class="mt-0.5 flex items-center justify-between font-mono text-[9px] tabular-nums opacity-65">
            <span
              :class="
                load(c.date)?.over
                  ? 'font-semibold text-rose-600 dark:text-rose-400'
                  : load(c.date)?.stretch
                    ? 'font-semibold text-amber-600 dark:text-amber-400'
                    : ''
              "
            >
              排 {{ load(c.date)?.planned ?? 0 }}h
            </span>
            <span>实 {{ load(c.date)?.aitopLogged ?? 0 }}h</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
