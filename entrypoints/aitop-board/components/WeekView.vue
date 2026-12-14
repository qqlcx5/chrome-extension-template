<script lang="ts" setup>
import { ref } from 'vue';
import dayjs from 'dayjs';
import { Badge, Tooltip } from '@/components/ui';
import { lunarLabel } from '@/utils/lunar';
import type { AitopItem, DayItem, PlanEntry } from '@/types/aitop';
import { isDefect, type DayLoad } from '@/services/aitop/plan';
import { GOAL } from '@/services/aitop/goal';

const props = defineProps<{
  days: string[];
  loads: Record<string, DayLoad>;
  entries: Record<string, Array<{ item: AitopItem; entry: PlanEntry }>>;
  dayItems: Record<string, DayItem[]>;
  gaps: Record<string, number>;
  interrupts: Record<string, number>;
  restDays: string[];
  selected: string;
  todayStr: string;
  kindFilter?: 'all' | 'defect' | 'task';
}>();

const emit = defineEmits<{
  (e: 'select', date: string): void;
  (e: 'dropItem', payload: { objectId: string; date: string }): void;
  (e: 'openItem', objectId: string): void;
}>();

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const dragOverDate = ref<string | null>(null);

const isToday = (d: string) => d === props.todayStr;
const isSelected = (d: string) => d === props.selected;
const isRest = (d: string) => props.restDays.includes(d);
const isWeekend = (idx: number) => idx >= 5;
const load = (d: string) => props.loads[d];
const entriesOf = (d: string) => props.entries[d] ?? [];
const defectsOf = (d: string) => entriesOf(d).filter((e) => isDefect(e.item));
const tasksOf = (d: string) => entriesOf(d).filter((e) => !isDefect(e.item));
const defectHoursOf = (d: string) =>
  Math.round(defectsOf(d).reduce((s, e) => s + e.entry.appetite, 0) * 10) / 10;
const taskHoursOf = (d: string) =>
  Math.round(tasksOf(d).reduce((s, e) => s + e.entry.appetite, 0) * 10) / 10;
const unplannedOf = (d: string) =>
  (props.dayItems[d] ?? []).filter((i) => {
    if (i.planned) return false;
    if (props.kindFilter === 'defect') return i.defect;
    if (props.kindFilter === 'task') return !i.defect;
    return true;
  });

const showDefects = () => (props.kindFilter ?? 'all') !== 'task';
const showTasks = () => (props.kindFilter ?? 'all') !== 'defect';

const defectBarPct = (d: string) =>
  isRest(d) || !showDefects() ? 0 : Math.min(100, (defectHoursOf(d) / GOAL.dailyMax) * 100);
const taskBarPct = (d: string) => {
  if (isRest(d) || !showTasks()) return 0;
  const used = defectBarPct(d);
  return Math.min(100 - used, (taskHoursOf(d) / GOAL.dailyMax) * 100);
};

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
  <div class="grid h-full min-h-[460px] grid-cols-7 overflow-hidden rounded-2xl border border-slate-200/80 bg-slate-200/70 gap-px dark:border-white/[0.08] dark:bg-white/[0.08]">
    <div
      v-for="(d, idx) in days"
      :key="d"
      class="flex min-h-0 flex-col transition-colors"
      :class="[
        dragOverDate === d
          ? 'bg-indigo-500/12 ring-2 ring-inset ring-indigo-500/60'
          : isSelected(d)
            ? 'bg-indigo-50/70 dark:bg-indigo-500/[0.12]'
            : isWeekend(idx) || isRest(d)
              ? 'bg-slate-50/90 dark:bg-[#110e26]'
              : 'bg-white dark:bg-[#151230]',
      ]"
      @click="emit('select', d)"
      @dragover="onDragOver(d, $event)"
      @dragleave="dragOverDate === d && (dragOverDate = null)"
      @drop="onDrop(d, $event)"
    >
      <!-- Column Day Header -->
      <div class="shrink-0 border-b border-slate-200/70 px-2.5 py-2 dark:border-white/[0.06]">
        <div class="flex items-center justify-between gap-1">
          <div class="flex items-center gap-1.5">
            <span class="text-[11px] font-medium opacity-60">{{ WEEKDAYS[idx] }}</span>
            <span
              class="flex h-6 w-6 items-center justify-center rounded-full font-mono text-xs font-bold tabular-nums"
              :class="isToday(d) ? 'bg-indigo-500 text-white' : isSelected(d) ? 'text-indigo-600 dark:text-indigo-300' : ''"
            >
              {{ dayjs(d).format('D') }}
            </span>
          </div>
          <div class="flex items-center gap-1">
            <Badge v-if="interrupts[d]" variant="destructive" icon="i-lucide-zap" class="!gap-0.5 !px-1 !py-0 !text-[9px]">
              {{ interrupts[d] }}
            </Badge>
            <Badge v-if="gaps[d] && gaps[d]! > 0" variant="warning" class="!px-1 !py-0 !text-[9px]">
              {{ gaps[d] }}h
            </Badge>
            <Badge v-if="isRest(d)" variant="secondary" class="!px-1 !py-0 !text-[9px]">休</Badge>
          </div>
        </div>

        <div class="mt-0.5 flex items-center justify-between text-[10px] opacity-55">
          <span class="truncate">{{ lunarLabel(d) }}</span>
          <span class="font-mono tabular-nums">实 {{ load(d)?.aitopLogged ?? 0 }}h</span>
        </div>

        <!-- Dual-Color Stacked Capacity Bar (Defect Rose + Task Indigo) -->
        <div class="relative mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/10">
          <div class="h-full bg-rose-500 transition-all duration-200" :style="{ width: `${defectBarPct(d)}%` }" />
          <div class="h-full bg-indigo-500 transition-all duration-200" :style="{ width: `${taskBarPct(d)}%` }" />
          <span v-if="!isRest(d)" class="absolute inset-y-0 w-px bg-slate-500/75 dark:bg-white/60" style="left: 80%" />
        </div>

        <div class="mt-1 flex items-center justify-between font-mono text-[10px] tabular-nums">
          <span
            :class="
              load(d)?.over
                ? 'font-semibold text-rose-600 dark:text-rose-400'
                : load(d)?.stretch
                  ? 'font-semibold text-amber-600 dark:text-amber-400'
                  : 'opacity-70'
            "
          >
            排 {{ load(d)?.planned ?? 0 }}/{{ isRest(d) ? 0 : GOAL.dailyHours }}h
          </span>
          <span class="flex items-center gap-1 text-[9px] opacity-65">
            <span v-if="defectHoursOf(d) > 0 && showDefects()" class="text-rose-600 dark:text-rose-400">
              缺{{ defectHoursOf(d) }}h
            </span>
            <span v-if="taskHoursOf(d) > 0 && showTasks()" class="text-indigo-600 dark:text-indigo-300">
              任{{ taskHoursOf(d) }}h
            </span>
          </span>
        </div>
      </div>

      <!-- Dual-Track Swimlanes: Top = Defects, Bottom = Tasks -->
      <div class="flex flex-1 flex-col gap-2 overflow-y-auto p-2">
        <!-- Track 1: Defect Swimlane -->
        <div
          v-if="showDefects() && (defectsOf(d).length || (kindFilter ?? 'all') === 'all')"
          class="space-y-1 rounded-xl border border-rose-200/50 bg-rose-50/35 p-1.5 dark:border-rose-500/15 dark:bg-rose-500/[0.04]"
        >
          <div class="flex items-center justify-between px-0.5 text-[10px] font-semibold text-rose-600/85 dark:text-rose-400/90">
            <span class="flex items-center gap-1"><i class="i-lucide-bug h-2.5 w-2.5" />缺陷</span>
            <span class="font-mono text-[9px] opacity-75">{{ defectHoursOf(d) }}h</span>
          </div>
          <div
            v-for="e in defectsOf(d)"
            :key="e.item.objectId"
            draggable="true"
            class="group cursor-grab rounded-lg border-l-[3px] border-l-rose-500 bg-white/90 px-2 py-1.5 text-[11px] shadow-2xs transition-all hover:bg-rose-50 active:cursor-grabbing dark:bg-[#1a1536] dark:hover:bg-rose-500/15"
            @dragstart="onDragStart(e.item.objectId, $event)"
            @click.stop="
              emit('select', d);
              emit('openItem', e.item.objectId);
            "
          >
            <div class="flex items-center justify-between gap-1 font-mono text-[10px] opacity-65">
              <span class="truncate">{{ e.item.key }}</span>
              <span class="shrink-0 font-semibold tabular-nums">{{ e.entry.appetite }}h</span>
            </div>
            <p class="mt-0.5 line-clamp-2 font-medium leading-snug text-slate-800 dark:text-slate-100">
              {{ e.item.name || e.item.key }}
            </p>
          </div>
          <div v-if="!defectsOf(d).length" class="py-1 text-center text-[10px] opacity-30">—</div>
        </div>

        <!-- Track 2: Task Swimlane -->
        <div
          v-if="showTasks() && (tasksOf(d).length || (kindFilter ?? 'all') === 'all')"
          class="space-y-1 rounded-xl border border-indigo-200/50 bg-indigo-50/35 p-1.5 dark:border-indigo-500/15 dark:bg-indigo-500/[0.04]"
        >
          <div class="flex items-center justify-between px-0.5 text-[10px] font-semibold text-indigo-600/85 dark:text-indigo-300/90">
            <span class="flex items-center gap-1"><i class="i-lucide-check-square h-2.5 w-2.5" />任务</span>
            <span class="font-mono text-[9px] opacity-75">{{ taskHoursOf(d) }}h</span>
          </div>
          <div
            v-for="e in tasksOf(d)"
            :key="e.item.objectId"
            draggable="true"
            class="group cursor-grab rounded-lg border-l-[3px] border-l-indigo-500 bg-white/90 px-2 py-1.5 text-[11px] shadow-2xs transition-all hover:bg-indigo-50 active:cursor-grabbing dark:bg-[#1a1536] dark:hover:bg-indigo-500/15"
            @dragstart="onDragStart(e.item.objectId, $event)"
            @click.stop="
              emit('select', d);
              emit('openItem', e.item.objectId);
            "
          >
            <div class="flex items-center justify-between gap-1 font-mono text-[10px] opacity-65">
              <span class="truncate">{{ e.item.key }}</span>
              <span class="shrink-0 font-semibold tabular-nums">{{ e.entry.appetite }}h</span>
            </div>
            <p class="mt-0.5 line-clamp-2 font-medium leading-snug text-slate-800 dark:text-slate-100">
              {{ e.item.name || e.item.key }}
            </p>
          </div>
          <div v-if="!tasksOf(d).length" class="py-1 text-center text-[10px] opacity-30">—</div>
        </div>

        <!-- Unplanned logged items -->
        <Tooltip
          v-for="u in unplannedOf(d)"
          :key="`unplanned-${u.objectId}`"
          :content="`未排期但当天登记了 ${u.logged}h`"
        >
          <div
            class="rounded-lg border border-dashed border-amber-400/70 bg-amber-50/60 px-2 py-1 text-[10px] dark:border-amber-500/40 dark:bg-amber-500/10"
            @click.stop="
              emit('select', d);
              emit('openItem', u.objectId);
            "
          >
            <div class="flex items-center justify-between gap-1">
              <span class="truncate font-medium">{{ u.name }}</span>
              <span class="shrink-0 font-mono text-amber-700 dark:text-amber-300">{{ u.logged }}h</span>
            </div>
          </div>
        </Tooltip>
      </div>
    </div>
  </div>
</template>
