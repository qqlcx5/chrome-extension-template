<script lang="ts" setup>
import { ref } from 'vue';
import dayjs from 'dayjs';
import { Button, Tooltip } from '@/components/ui';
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
const TARGET_PCT = (GOAL.dailyHours / GOAL.dailyMax) * 100; // 80%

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
  <div class="shrink-0 border-b border-slate-200/80 bg-white/75 px-3 py-2 dark:border-white/[0.07] dark:bg-[#120f29]/75">
    <!-- Compact Inline Strip Controls -->
    <div class="mb-1.5 flex items-center justify-between gap-2">
      <div class="flex items-center gap-1">
        <Button variant="ghost" size="icon-sm" icon="i-lucide-chevron-left" class="!h-6 !w-6" @click="emit('shiftWeek', -1)" />
        <span class="font-mono text-[11px] font-semibold tabular-nums opacity-80">
          {{ dayjs(days[0]).format('MM/DD') }} – {{ dayjs(days[6]).format('MM/DD') }}
        </span>
        <Button variant="ghost" size="icon-sm" icon="i-lucide-chevron-right" class="!h-6 !w-6" @click="emit('shiftWeek', 1)" />
        <Button
          v-if="selected !== todayStr || !days.includes(todayStr)"
          variant="secondary"
          size="sm"
          class="!h-5 !rounded-md !px-1.5 !text-[10px]"
          @click="emit('goToday')"
        >
          回今天
        </Button>
      </div>

      <div class="flex flex-wrap items-center gap-1.5">
        <Button
          variant="secondary"
          size="sm"
          icon="i-lucide-calendar-range"
          class="!h-6 !rounded-md !px-2 !text-[10.5px]"
          @click="emit('planBySchedule')"
        >
          排 2 周
        </Button>
        <Button
          variant="primary"
          size="sm"
          icon="i-lucide-wand-2"
          class="!h-6 !rounded-md !px-2 !text-[10.5px]"
          :disabled="restToday"
          @click="emit('fillToday')"
        >
          补今日
        </Button>
        <Tooltip content="将当前日期未完成的排期一键顺延到下一工作日">
          <Button
            variant="secondary"
            size="sm"
            icon="i-lucide-calendar-arrow-up"
            class="!h-6 !rounded-md !px-2 !text-[10.5px]"
            :disabled="!hasSelectedEntries"
            @click="emit('postponeUndone')"
          >
            未完顺延
          </Button>
        </Tooltip>
        <Tooltip v-if="!popup" content="蒙特卡洛 1000 次概率试算：评估新增插单的大概交付日">
          <Button
            variant="secondary"
            size="sm"
            icon="i-lucide-dice-5"
            class="!h-6 !rounded-md !px-2 !text-[10.5px]"
            @click="emit('openInsertForecast')"
          >
            插单试算
          </Button>
        </Tooltip>

        <span class="hidden h-3 w-px bg-slate-200 sm:inline-block dark:bg-white/10" />

        <Tooltip :content="isRest(selected) ? '恢复选中日为工作日' : '将选中日标记为休息日（不排活）'">
          <Button
            variant="ghost"
            size="sm"
            :icon="isRest(selected) ? 'i-lucide-sun' : 'i-lucide-moon'"
            class="!h-6 !rounded-md !px-1.5 !text-[10px] opacity-75 hover:!opacity-100"
            @click="emit('toggleRest')"
          >
            {{ isRest(selected) ? '取消休息' : '设休息' }}
          </Button>
        </Tooltip>
      </div>
    </div>

    <!-- 7 Day Capacity Pills -->
    <div class="grid grid-cols-7 gap-1">
      <button
        v-for="(d, idx) in days"
        :key="d"
        type="button"
        class="group relative flex flex-col rounded-lg border px-1.5 py-1 text-left transition-all duration-150 focus:outline-none"
        :class="[
          dragOverDate === d
            ? 'scale-[1.02] border-indigo-500 bg-indigo-500/15 ring-2 ring-indigo-500/35'
            : isSelected(d)
              ? 'border-indigo-500 bg-indigo-500/[0.08] dark:bg-indigo-500/[0.16]'
              : 'border-slate-200/75 bg-white hover:border-slate-300 hover:bg-slate-50 dark:border-white/[0.07] dark:bg-[#171433] dark:hover:border-white/[0.16]',
          isRest(d) ? 'opacity-55' : '',
        ]"
        @click="emit('select', d)"
        @dragover="onDragOver(d, $event)"
        @dragleave="onDragLeave(d)"
        @drop="onDrop(d, $event)"
      >
        <div class="flex items-center justify-between gap-0.5">
          <div class="flex items-center gap-1">
            <span class="text-[9px] opacity-50">{{ WEEKDAYS[idx] }}</span>
            <span
              class="flex h-4 w-4 items-center justify-center rounded-full font-mono text-[11px] font-bold tabular-nums"
              :class="isToday(d) ? 'bg-indigo-500 text-white' : ''"
            >
              {{ dayjs(d).format('D') }}
            </span>
          </div>
          <div class="flex items-center gap-1 font-mono text-[9px] tabular-nums">
            <span v-if="(gaps[d] ?? 0) > 0" class="h-1.5 w-1.5 rounded-full bg-amber-500" :title="`待写回 ${gaps[d]}h`" />
            <span :class="dayHoursToneClass(d)">
              {{ isRest(d) ? '休' : `${load(d)?.planned ?? 0}h` }}
            </span>
          </div>
        </div>

        <!-- Dual-color Capacity Bar (Defect Rose + Task Indigo + 80% Target Tick) -->
        <div class="relative mt-1 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/10">
          <div
            class="relative z-10 h-full bg-rose-500 transition-all duration-150"
            :style="{ width: `${defectPct(d)}%` }"
          />
          <div
            class="relative z-10 h-full bg-indigo-500 transition-all duration-150"
            :style="{ width: `${taskPct(d)}%` }"
          />
          <span
            v-if="!isRest(d)"
            class="pointer-events-none absolute inset-y-0 z-20 w-px bg-slate-500/70 dark:bg-white/55"
            :style="{ left: `${TARGET_PCT}%` }"
          />
        </div>
      </button>
    </div>
  </div>
</template>
