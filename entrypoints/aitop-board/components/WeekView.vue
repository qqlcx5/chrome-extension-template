<script lang="ts" setup>
import { computed, ref } from 'vue';
import dayjs from 'dayjs';
import { Badge, Tooltip } from '@/components/ui';
import { lunarLabel } from '@/utils/lunar';
import type { AitopItem, DayItem, PlanEntry } from '@/types/aitop';
import {
  entryActiveDays,
  entryDailyHours,
  entryEndDate,
  isDefect,
  type DayLoad,
} from '@/services/aitop/plan';
import { GOAL } from '@/services/aitop/goal';

const props = defineProps<{
  days: string[];
  loads: Record<string, DayLoad>;
  entries: Record<string, Array<{ item: AitopItem; entry: PlanEntry }>>;
  spanEntries: Array<{ item: AitopItem; entry: PlanEntry }>;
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
  (e: 'adjustSpan', payload: { objectId: string; delta: number }): void;
  (e: 'openItem', objectId: string): void;
}>();

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const dragOverDate = ref<string | null>(null);

const isToday = (d: string) => d === props.todayStr;
const isSelected = (d: string) => d === props.selected;
const isRest = (d: string) => props.restDays.includes(d);
const isWeekend = (idx: number) => idx >= 5;
const load = (d: string) => props.loads[d];

const showDefects = computed(() => (props.kindFilter ?? 'all') !== 'task');
const showTasks = computed(() => (props.kindFilter ?? 'all') !== 'defect');

const defectHoursOf = (d: string) =>
  Math.round(
    (props.entries[d] ?? [])
      .filter((e) => isDefect(e.item))
      .reduce((s, e) => s + entryDailyHours(e.entry, d, props.restDays), 0) * 10,
  ) / 10;

const taskHoursOf = (d: string) =>
  Math.round(
    (props.entries[d] ?? [])
      .filter((e) => !isDefect(e.item))
      .reduce((s, e) => s + entryDailyHours(e.entry, d, props.restDays), 0) * 10,
  ) / 10;

const defectBarPct = (d: string) =>
  isRest(d) || !showDefects.value ? 0 : Math.min(100, (defectHoursOf(d) / GOAL.dailyMax) * 100);
const taskBarPct = (d: string) => {
  if (isRest(d) || !showTasks.value) return 0;
  const used = defectBarPct(d);
  return Math.min(100 - used, (taskHoursOf(d) / GOAL.dailyMax) * 100);
};

interface SpanBar {
  item: AitopItem;
  entry: PlanEntry;
  startCol: number; // 1..7
  spanCols: number; // 1..7
  contLeft: boolean;
  contRight: boolean;
  workDays: number;
  dailyHours: number;
  rangeText: string;
}

function buildBars(list: Array<{ item: AitopItem; entry: PlanEntry }>): SpanBar[] {
  const weekStart = props.days[0];
  const weekEnd = props.days[6];
  if (!weekStart || !weekEnd) return [];

  return list
    .map(({ item, entry }) => {
      const end = entryEndDate(entry);
      const clampedStart = entry.date < weekStart ? weekStart : entry.date;
      const clampedEnd = end > weekEnd ? weekEnd : end;
      const startIdx = Math.max(0, props.days.indexOf(clampedStart));
      const endIdx = Math.max(startIdx, props.days.indexOf(clampedEnd));
      const active = entryActiveDays(entry, props.restDays);
      const workDays = active.length;
      const dailyHours = Math.round((entry.appetite / Math.max(1, workDays)) * 10) / 10;
      const rangeText =
        end > entry.date
          ? `${dayjs(entry.date).format('M/D')}–${dayjs(end).format('M/D')}`
          : dayjs(entry.date).format('M/D');
      return {
        item,
        entry,
        startCol: startIdx + 1,
        spanCols: endIdx - startIdx + 1,
        contLeft: entry.date < weekStart,
        contRight: end > weekEnd,
        workDays,
        dailyHours,
        rangeText,
      };
    })
    .sort((a, b) => a.startCol - b.startCol || b.spanCols - a.spanCols);
}

const defectBars = computed(() => buildBars(props.spanEntries.filter((e) => isDefect(e.item))));
const taskBars = computed(() => buildBars(props.spanEntries.filter((e) => !isDefect(e.item))));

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
  <div class="flex h-full min-h-[420px] flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white dark:border-white/[0.08] dark:bg-[#151230]">
    <!-- 7-Column Sticky Week Header -->
    <div class="grid shrink-0 grid-cols-7 gap-px border-b border-slate-200/80 bg-slate-200/75 dark:border-white/[0.08] dark:bg-white/[0.08]">
      <div
        v-for="(d, idx) in days"
        :key="d"
        class="cursor-pointer px-2.5 py-2 transition-colors"
        :class="[
          dragOverDate === d
            ? 'bg-indigo-500/15 ring-2 ring-inset ring-indigo-500/60'
            : isSelected(d)
              ? 'bg-indigo-50/85 dark:bg-indigo-500/[0.15]'
              : isWeekend(idx) || isRest(d)
                ? 'bg-slate-50/90 dark:bg-[#110e26]'
                : 'bg-white hover:bg-slate-50/70 dark:bg-[#151230] dark:hover:bg-[#1a1638]',
        ]"
        @click="emit('select', d)"
        @dragover="onDragOver(d, $event)"
        @dragleave="dragOverDate === d && (dragOverDate = null)"
        @drop="onDrop(d, $event)"
      >
        <div class="flex items-center justify-between gap-1">
          <div class="flex items-center gap-1.5">
            <span class="text-[11px] font-medium opacity-60">{{ WEEKDAYS[idx] }}</span>
            <span
              class="flex h-5 w-5 items-center justify-center rounded-full font-mono text-xs font-bold tabular-nums"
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

        <!-- Dual-Color Stacked Daily Capacity Bar -->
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
            {{ load(d)?.planned ?? 0 }}/{{ isRest(d) ? 0 : GOAL.dailyHours }}h
          </span>
          <span class="flex items-center gap-1 text-[9px] opacity-65">
            <span v-if="defectHoursOf(d) > 0 && showDefects" class="text-rose-600 dark:text-rose-400">
              缺{{ defectHoursOf(d) }}
            </span>
            <span v-if="taskHoursOf(d) > 0 && showTasks" class="text-indigo-600 dark:text-indigo-300">
              任{{ taskHoursOf(d) }}
            </span>
          </span>
        </div>
      </div>
    </div>

    <!-- Gantt Dual-Track Timeline Body -->
    <div class="relative flex-1 overflow-y-auto">
      <!-- Background 7-Column Drop Grid -->
      <div class="pointer-events-none absolute inset-0 grid grid-cols-7 divide-x divide-slate-200/60 dark:divide-white/[0.06]">
        <div
          v-for="(d, idx) in days"
          :key="`bg-${d}`"
          :class="[
            dragOverDate === d
              ? 'bg-indigo-500/10'
              : isSelected(d)
                ? 'bg-indigo-50/40 dark:bg-indigo-500/[0.06]'
                : isWeekend(idx) || isRest(d)
                  ? 'bg-slate-50/75 dark:bg-[#110e26]/70'
                  : '',
          ]"
        />
      </div>

      <!-- Interactive Drop Layer + Dual Swimlanes -->
      <div class="relative z-10 divide-y divide-slate-200/70 dark:divide-white/[0.07]">
        <!-- Swimlane 1: Defects -->
        <div v-if="showDefects" class="p-2.5">
          <div class="mb-2 flex items-center justify-between px-1">
            <span class="flex items-center gap-1.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
              <i class="i-lucide-bug h-3.5 w-3.5" />
              <span>缺陷修复区间</span>
              <span class="font-mono text-[10px] opacity-70">{{ defectBars.length }} 条</span>
            </span>
            <span class="text-[10px] opacity-45">拖到顶部日期平移区间 · 悬停 +/- 伸缩天数</span>
          </div>

          <div v-if="defectBars.length" class="space-y-1.5">
            <div v-for="bar in defectBars" :key="bar.item.objectId" class="grid grid-cols-7 gap-1">
              <div
                draggable="true"
                class="group relative flex cursor-grab items-center gap-1.5 border border-rose-300/80 bg-rose-50/95 px-2.5 py-1.5 text-xs shadow-2xs transition-all hover:border-rose-400 hover:bg-rose-100/85 active:cursor-grabbing dark:border-rose-500/35 dark:bg-rose-500/18 dark:hover:bg-rose-500/28"
                :class="[
                  bar.contLeft ? 'rounded-l-none border-l-dashed' : 'rounded-l-xl border-l-[3px] border-l-rose-500',
                  bar.contRight ? 'rounded-r-none border-r-dashed' : 'rounded-r-xl',
                ]"
                :style="{ gridColumn: `${bar.startCol} / span ${bar.spanCols}` }"
                @dragstart="onDragStart(bar.item.objectId, $event)"
                @click="emit('openItem', bar.item.objectId)"
              >
                <i v-if="bar.contLeft" class="i-lucide-chevron-left h-3 w-3 shrink-0 text-rose-500 opacity-75" />
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <span class="font-mono text-[10px] font-semibold text-rose-700/80 dark:text-rose-300">
                      {{ bar.item.key }}
                    </span>
                    <span class="truncate text-[12px] font-medium text-slate-900 dark:text-slate-100">
                      {{ bar.item.name || bar.item.key }}
                    </span>
                  </div>
                  <div class="mt-0.5 flex items-center gap-2 font-mono text-[10px] opacity-65 tabular-nums">
                    <span>{{ bar.rangeText }}</span>
                    <span>· 总 {{ bar.entry.appetite }}h</span>
                    <span v-if="bar.workDays > 1">({{ bar.dailyHours }}h/天)</span>
                  </div>
                </div>

                <!-- Quick Span Stretch Controls -->
                <div
                  class="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100"
                  @click.stop
                >
                  <Tooltip content="缩短 1 天">
                    <button
                      type="button"
                      class="flex h-5 w-5 items-center justify-center rounded bg-white/80 text-slate-600 hover:bg-white hover:text-slate-900 dark:bg-black/30 dark:text-slate-200"
                      @click="emit('adjustSpan', { objectId: bar.item.objectId, delta: -1 })"
                    >
                      <i class="i-lucide-minus h-3 w-3" />
                    </button>
                  </Tooltip>
                  <Tooltip content="延长 1 天">
                    <button
                      type="button"
                      class="flex h-5 w-5 items-center justify-center rounded bg-white/80 text-slate-600 hover:bg-white hover:text-slate-900 dark:bg-black/30 dark:text-slate-200"
                      @click="emit('adjustSpan', { objectId: bar.item.objectId, delta: 1 })"
                    >
                      <i class="i-lucide-plus h-3 w-3" />
                    </button>
                  </Tooltip>
                </div>
                <i v-if="bar.contRight" class="i-lucide-chevron-right h-3 w-3 shrink-0 text-rose-500 opacity-75" />
              </div>
            </div>
          </div>

          <div v-else class="py-4 text-center text-[11px] opacity-40">本周暂无排期的缺陷区间</div>
        </div>

        <!-- Swimlane 2: Tasks -->
        <div v-if="showTasks" class="p-2.5">
          <div class="mb-2 flex items-center justify-between px-1">
            <span class="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-600 dark:text-indigo-300">
              <i class="i-lucide-check-square h-3.5 w-3.5" />
              <span>研发任务区间</span>
              <span class="font-mono text-[10px] opacity-70">{{ taskBars.length }} 条</span>
            </span>
          </div>

          <div v-if="taskBars.length" class="space-y-1.5">
            <div v-for="bar in taskBars" :key="bar.item.objectId" class="grid grid-cols-7 gap-1">
              <div
                draggable="true"
                class="group relative flex cursor-grab items-center gap-1.5 border border-indigo-300/80 bg-indigo-50/95 px-2.5 py-1.5 text-xs shadow-2xs transition-all hover:border-indigo-400 hover:bg-indigo-100/85 active:cursor-grabbing dark:border-indigo-500/35 dark:bg-indigo-500/18 dark:hover:bg-indigo-500/28"
                :class="[
                  bar.contLeft ? 'rounded-l-none border-l-dashed' : 'rounded-l-xl border-l-[3px] border-l-indigo-500',
                  bar.contRight ? 'rounded-r-none border-r-dashed' : 'rounded-r-xl',
                ]"
                :style="{ gridColumn: `${bar.startCol} / span ${bar.spanCols}` }"
                @dragstart="onDragStart(bar.item.objectId, $event)"
                @click="emit('openItem', bar.item.objectId)"
              >
                <i v-if="bar.contLeft" class="i-lucide-chevron-left h-3 w-3 shrink-0 text-indigo-500 opacity-75" />
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <span class="font-mono text-[10px] font-semibold text-indigo-700/80 dark:text-indigo-300">
                      {{ bar.item.key }}
                    </span>
                    <span class="truncate text-[12px] font-medium text-slate-900 dark:text-slate-100">
                      {{ bar.item.name || bar.item.key }}
                    </span>
                  </div>
                  <div class="mt-0.5 flex items-center gap-2 font-mono text-[10px] opacity-65 tabular-nums">
                    <span>{{ bar.rangeText }}</span>
                    <span>· 总 {{ bar.entry.appetite }}h</span>
                    <span v-if="bar.workDays > 1">({{ bar.dailyHours }}h/天)</span>
                  </div>
                </div>

                <!-- Quick Span Stretch Controls -->
                <div
                  class="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100"
                  @click.stop
                >
                  <Tooltip content="缩短 1 天">
                    <button
                      type="button"
                      class="flex h-5 w-5 items-center justify-center rounded bg-white/80 text-slate-600 hover:bg-white hover:text-slate-900 dark:bg-black/30 dark:text-slate-200"
                      @click="emit('adjustSpan', { objectId: bar.item.objectId, delta: -1 })"
                    >
                      <i class="i-lucide-minus h-3 w-3" />
                    </button>
                  </Tooltip>
                  <Tooltip content="延长 1 天">
                    <button
                      type="button"
                      class="flex h-5 w-5 items-center justify-center rounded bg-white/80 text-slate-600 hover:bg-white hover:text-slate-900 dark:bg-black/30 dark:text-slate-200"
                      @click="emit('adjustSpan', { objectId: bar.item.objectId, delta: 1 })"
                    >
                      <i class="i-lucide-plus h-3 w-3" />
                    </button>
                  </Tooltip>
                </div>
                <i v-if="bar.contRight" class="i-lucide-chevron-right h-3 w-3 shrink-0 text-indigo-500 opacity-75" />
              </div>
            </div>
          </div>

          <div v-else class="py-4 text-center text-[11px] opacity-40">本周暂无排期的研发任务区间</div>
        </div>
      </div>
    </div>
  </div>
</template>
