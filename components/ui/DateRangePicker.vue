<script lang="ts" setup>
import { computed, ref, shallowRef, watch } from 'vue';
import {
  PopoverContent,
  PopoverPortal,
  PopoverRoot,
  PopoverTrigger,
  RangeCalendarCell,
  RangeCalendarCellTrigger,
  RangeCalendarGrid,
  RangeCalendarGridBody,
  RangeCalendarGridHead,
  RangeCalendarGridRow,
  RangeCalendarHeadCell,
  RangeCalendarHeader,
  RangeCalendarHeading,
  RangeCalendarNext,
  RangeCalendarPrev,
  RangeCalendarRoot,
  type DateRange,
  type DateValue,
} from 'reka-ui';
import { cn } from '@/utils/cn';
import {
  formatDateVal,
  getDefaultRangeShortcuts,
  parseDateStr,
  todayStr,
  type DateRangeShortcut,
} from './dateUtils';

interface Props {
  modelValue?: [string, string] | null;
  startPlaceholder?: string;
  endPlaceholder?: string;
  clearable?: boolean;
  disabled?: boolean;
  min?: string;
  max?: string;
  numberOfMonths?: 1 | 2;
  size?: 'sm' | 'md';
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  shortcuts?: DateRangeShortcut[];
  class?: string;
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: null,
  startPlaceholder: '开始日期',
  endPlaceholder: '结束日期',
  clearable: true,
  disabled: false,
  numberOfMonths: 2,
  size: 'sm',
  side: 'bottom',
  align: 'start',
});

const emit = defineEmits<{
  (e: 'update:modelValue', value: [string, string] | null): void;
  (e: 'change', value: [string, string] | null): void;
}>();

const open = ref(false);

const internalValue = shallowRef<DateRange>({
  start: parseDateStr(props.modelValue?.[0]),
  end: parseDateStr(props.modelValue?.[1]),
});

const placeholderDate = shallowRef<DateValue>(
  parseDateStr(props.modelValue?.[0]) ?? parseDateStr(todayStr())!,
);

watch(
  () => props.modelValue,
  (val) => {
    internalValue.value = {
      start: parseDateStr(val?.[0]),
      end: parseDateStr(val?.[1]),
    };
  },
  { deep: true },
);

watch(open, (isOpen) => {
  if (isOpen) {
    internalValue.value = {
      start: parseDateStr(props.modelValue?.[0]),
      end: parseDateStr(props.modelValue?.[1]),
    };
    placeholderDate.value = parseDateStr(props.modelValue?.[0]) ?? parseDateStr(todayStr())!;
  }
});

function handleRangeUpdate(val: DateRange) {
  internalValue.value = val;
  if (val.start && val.end) {
    const startStr = formatDateVal(val.start);
    const endStr = formatDateVal(val.end);
    const pair: [string, string] = startStr <= endStr ? [startStr, endStr] : [endStr, startStr];
    emit('update:modelValue', pair);
    emit('change', pair);
    open.value = false;
  }
}

const minVal = computed(() => parseDateStr(props.min));
const maxVal = computed(() => parseDateStr(props.max));
const resolvedShortcuts = computed(() => props.shortcuts ?? getDefaultRangeShortcuts());

function applyShortcut(shortcut: DateRangeShortcut) {
  const [s, e] = shortcut.value();
  emit('update:modelValue', [s, e]);
  emit('change', [s, e]);
  open.value = false;
}

function clearValue(e: MouseEvent) {
  e.stopPropagation();
  internalValue.value = { start: undefined, end: undefined };
  emit('update:modelValue', null);
  emit('change', null);
}

const triggerHeightClass = computed(() =>
  props.size === 'md' ? 'h-9 px-3 text-xs' : 'h-7 px-2 text-[11px]',
);
</script>

<template>
  <PopoverRoot v-model:open="open">
    <PopoverTrigger as-child>
      <button
        type="button"
        :disabled="disabled"
        :class="
          cn(
            'group inline-flex w-full items-center justify-between gap-1.5 rounded-lg border border-black/12 bg-white text-left font-mono text-neutral-900 shadow-2xs transition-colors hover:border-indigo-400/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/35 disabled:cursor-not-allowed disabled:opacity-45 dark:border-white/15 dark:bg-zinc-900/90 dark:text-neutral-100 dark:hover:border-indigo-400/60',
            triggerHeightClass,
            props.class,
          )
        "
      >
        <span class="flex min-w-0 items-center gap-1.5">
          <i class="i-lucide-calendar-range h-3.5 w-3.5 shrink-0 text-slate-400 transition-colors group-hover:text-indigo-500" />
          <template v-if="modelValue && (modelValue[0] || modelValue[1])">
            <span class="truncate tabular-nums">{{ modelValue[0] || startPlaceholder }}</span>
            <span class="shrink-0 text-slate-400">→</span>
            <span class="truncate tabular-nums">{{ modelValue[1] || endPlaceholder }}</span>
          </template>
          <span v-else class="truncate font-sans opacity-45">
            {{ startPlaceholder }} 至 {{ endPlaceholder }}
          </span>
        </span>
        <span
          v-if="clearable && modelValue && !disabled"
          role="button"
          tabindex="-1"
          class="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-slate-400 opacity-0 transition-opacity hover:bg-slate-200/80 hover:text-slate-700 group-hover:opacity-100 dark:hover:bg-white/15 dark:hover:text-white"
          title="清空日期区间"
          @click="clearValue"
        >
          <i class="i-lucide-x h-3 w-3" />
        </span>
      </button>
    </PopoverTrigger>

    <PopoverPortal>
      <PopoverContent
        :side="side"
        :align="align"
        :side-offset="6"
        :collision-padding="10"
        class="z-[60] flex max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl border border-slate-200/90 bg-white/98 text-slate-900 shadow-xl backdrop-blur-xl focus:outline-none dark:border-white/12 dark:bg-[#171433]/98 dark:text-slate-100"
      >
        <!-- Left Shortcuts Sidebar (Element Plus style) -->
        <div
          v-if="resolvedShortcuts.length"
          class="flex w-[92px] shrink-0 flex-col gap-0.5 border-r border-slate-200/75 bg-slate-50/70 p-2 dark:border-white/[0.08] dark:bg-white/[0.02]"
        >
          <button
            v-for="sc in resolvedShortcuts"
            :key="sc.label"
            type="button"
            class="rounded-md px-2 py-1.5 text-left text-[11.5px] font-medium text-slate-600 transition-colors hover:bg-indigo-500/12 hover:text-indigo-700 dark:text-slate-300 dark:hover:bg-indigo-400/20 dark:hover:text-indigo-200"
            @click="applyShortcut(sc)"
          >
            {{ sc.label }}
          </button>
        </div>

        <!-- Dual-Month Linked Range Calendar -->
        <RangeCalendarRoot
          :model-value="internalValue"
          v-model:placeholder="placeholderDate"
          v-slot="{ grid, weekDays }"
          locale="zh-CN"
          :week-starts-on="1"
          :number-of-months="numberOfMonths"
          :min-value="minVal"
          :max-value="maxVal"
          fixed-weeks
          class="p-3"
          @update:model-value="handleRangeUpdate"
        >
          <RangeCalendarHeader class="mb-2 flex items-center justify-between gap-2">
            <RangeCalendarPrev
              class="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
            >
              <i class="i-lucide-chevron-left h-4 w-4" />
            </RangeCalendarPrev>
            <RangeCalendarHeading class="text-[12.5px] font-semibold tabular-nums" />
            <RangeCalendarNext
              class="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
            >
              <i class="i-lucide-chevron-right h-4 w-4" />
            </RangeCalendarNext>
          </RangeCalendarHeader>

          <div class="flex flex-col gap-4 sm:flex-row">
            <div v-for="month in grid" :key="month.value.toString()" class="w-[238px]">
              <div
                v-if="numberOfMonths > 1"
                class="mb-1 text-center font-mono text-[11px] font-semibold text-slate-500 tabular-nums dark:text-slate-400"
              >
                {{ month.value.year }}年{{ month.value.month }}月
              </div>
              <RangeCalendarGrid class="w-full border-collapse select-none">
                <RangeCalendarGridHead>
                  <RangeCalendarGridRow class="mb-1 grid grid-cols-7">
                    <RangeCalendarHeadCell
                      v-for="day in weekDays"
                      :key="day"
                      class="py-1 text-center text-[10.5px] font-medium text-slate-400 dark:text-slate-500"
                    >
                      {{ day }}
                    </RangeCalendarHeadCell>
                  </RangeCalendarGridRow>
                </RangeCalendarGridHead>
                <RangeCalendarGridBody class="grid gap-y-0.5">
                  <RangeCalendarGridRow
                    v-for="(weekDates, idx) in month.rows"
                    :key="`rw-${idx}`"
                    class="grid grid-cols-7"
                  >
                    <RangeCalendarCell
                      v-for="weekDate in weekDates"
                      :key="weekDate.toString()"
                      :date="weekDate"
                      class="relative p-0 text-center"
                    >
                      <RangeCalendarCellTrigger
                        :day="weekDate"
                        :month="month.value"
                        class="mx-auto flex h-8 w-full items-center justify-center rounded-md font-mono text-[11.5px] tabular-nums transition-colors hover:bg-indigo-500/15 hover:text-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 data-[disabled]:pointer-events-none data-[disabled]:opacity-25 data-[highlighted]:rounded-none data-[highlighted]:bg-indigo-500/10 data-[highlighted-end]:rounded-r-lg data-[highlighted-start]:rounded-l-lg data-[outside-view]:opacity-25 data-[selected]:rounded-none data-[selected]:bg-indigo-500/15 data-[selected]:text-indigo-800 data-[selection-end]:rounded-r-lg data-[selection-end]:bg-indigo-500 data-[selection-end]:font-semibold data-[selection-end]:text-white data-[selection-start]:rounded-l-lg data-[selection-start]:bg-indigo-500 data-[selection-start]:font-semibold data-[selection-start]:text-white data-[today]:font-bold dark:hover:bg-indigo-400/20 dark:data-[highlighted]:bg-indigo-400/15 dark:data-[selected]:bg-indigo-400/20 dark:data-[selected]:text-indigo-100 dark:data-[selection-start]:bg-indigo-500 dark:data-[selection-start]:text-white dark:data-[selection-end]:bg-indigo-500 dark:data-[selection-end]:text-white"
                      />
                    </RangeCalendarCell>
                  </RangeCalendarGridRow>
                </RangeCalendarGridBody>
              </RangeCalendarGrid>
            </div>
          </div>
        </RangeCalendarRoot>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>
