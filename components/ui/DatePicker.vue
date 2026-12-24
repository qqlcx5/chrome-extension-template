<script lang="ts" setup>
import { computed, ref, shallowRef, watch } from 'vue';
import {
  CalendarCell,
  CalendarCellTrigger,
  CalendarGrid,
  CalendarGridBody,
  CalendarGridHead,
  CalendarGridRow,
  CalendarHeadCell,
  CalendarHeader,
  CalendarHeading,
  CalendarNext,
  CalendarPrev,
  CalendarRoot,
  PopoverContent,
  PopoverPortal,
  PopoverRoot,
  PopoverTrigger,
  type DateValue,
} from 'reka-ui';
import { cn } from '@/utils/cn';
import {
  formatDateVal,
  getDefaultDateShortcuts,
  parseDateStr,
  todayStr,
  type DateShortcut,
} from './dateUtils';

interface Props {
  modelValue?: string | null;
  placeholder?: string;
  clearable?: boolean;
  disabled?: boolean;
  min?: string;
  max?: string;
  size?: 'sm' | 'md';
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  shortcuts?: DateShortcut[];
  class?: string;
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: '',
  placeholder: '选择日期',
  clearable: true,
  disabled: false,
  size: 'sm',
  side: 'bottom',
  align: 'start',
});

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void;
  (e: 'change', value: string): void;
}>();

const open = ref(false);
const internalValue = computed<DateValue | undefined>({
  get: () => parseDateStr(props.modelValue),
  set: (val) => {
    const str = formatDateVal(val);
    emit('update:modelValue', str);
    emit('change', str);
    if (str) open.value = false;
  },
});

const placeholderDate = shallowRef<DateValue>(parseDateStr(props.modelValue) ?? parseDateStr(todayStr())!);

watch(open, (isOpen) => {
  if (isOpen) {
    placeholderDate.value = parseDateStr(props.modelValue) ?? parseDateStr(todayStr())!;
  }
});

const minVal = computed(() => parseDateStr(props.min));
const maxVal = computed(() => parseDateStr(props.max));
const resolvedShortcuts = computed(() => props.shortcuts ?? getDefaultDateShortcuts());

function applyShortcut(shortcut: DateShortcut) {
  const str = shortcut.value();
  emit('update:modelValue', str);
  emit('change', str);
  open.value = false;
}

function clearValue(e: MouseEvent) {
  e.stopPropagation();
  emit('update:modelValue', '');
  emit('change', '');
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
          <i class="i-lucide-calendar h-3.5 w-3.5 shrink-0 text-slate-400 transition-colors group-hover:text-indigo-500" />
          <span
            v-if="modelValue"
            class="truncate tabular-nums"
          >
            {{ modelValue }}
          </span>
          <span v-else class="truncate font-sans opacity-45">
            {{ placeholder }}
          </span>
        </span>
        <span
          v-if="clearable && modelValue && !disabled"
          role="button"
          tabindex="-1"
          class="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-slate-400 opacity-0 transition-opacity hover:bg-slate-200/80 hover:text-slate-700 group-hover:opacity-100 dark:hover:bg-white/15 dark:hover:text-white"
          title="清空日期"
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
        class="z-[60] flex overflow-hidden rounded-xl border border-slate-200/90 bg-white/98 text-slate-900 shadow-xl backdrop-blur-xl focus:outline-none dark:border-white/12 dark:bg-[#171433]/98 dark:text-slate-100"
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

        <!-- Calendar Panel -->
        <CalendarRoot
          v-model="internalValue"
          v-model:placeholder="placeholderDate"
          v-slot="{ grid, weekDays }"
          locale="zh-CN"
          :week-starts-on="1"
          :min-value="minVal"
          :max-value="maxVal"
          fixed-weeks
          class="p-3"
        >
          <CalendarHeader class="mb-2 flex items-center justify-between gap-2">
            <CalendarPrev
              class="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
            >
              <i class="i-lucide-chevron-left h-4 w-4" />
            </CalendarPrev>
            <CalendarHeading class="text-[12.5px] font-semibold tabular-nums" />
            <CalendarNext
              class="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
            >
              <i class="i-lucide-chevron-right h-4 w-4" />
            </CalendarNext>
          </CalendarHeader>

          <div v-for="month in grid" :key="month.value.toString()" class="w-[238px]">
            <CalendarGrid class="w-full border-collapse select-none">
              <CalendarGridHead>
                <CalendarGridRow class="mb-1 grid grid-cols-7">
                  <CalendarHeadCell
                    v-for="day in weekDays"
                    :key="day"
                    class="py-1 text-center text-[10.5px] font-medium text-slate-400 dark:text-slate-500"
                  >
                    {{ day }}
                  </CalendarHeadCell>
                </CalendarGridRow>
              </CalendarGridHead>
              <CalendarGridBody class="grid gap-y-0.5">
                <CalendarGridRow
                  v-for="(weekDates, idx) in month.rows"
                  :key="`w-${idx}`"
                  class="grid grid-cols-7"
                >
                  <CalendarCell
                    v-for="weekDate in weekDates"
                    :key="weekDate.toString()"
                    :date="weekDate"
                    class="relative p-0 text-center"
                  >
                    <CalendarCellTrigger
                      :day="weekDate"
                      :month="month.value"
                      class="mx-auto flex h-8 w-8 items-center justify-center rounded-lg font-mono text-[11.5px] tabular-nums transition-colors hover:bg-indigo-500/12 hover:text-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 data-[disabled]:pointer-events-none data-[outside-view]:opacity-30 data-[selected]:bg-indigo-500 data-[selected]:font-semibold data-[selected]:text-white data-[today]:font-bold data-[today]:text-indigo-600 data-[unavailable]:line-through data-[unavailable]:opacity-35 data-[disabled]:opacity-25 dark:hover:bg-indigo-400/20 dark:hover:text-indigo-200 dark:data-[today]:text-indigo-300 dark:data-[selected]:text-white"
                    />
                  </CalendarCell>
                </CalendarGridRow>
              </CalendarGridBody>
            </CalendarGrid>
          </div>
        </CalendarRoot>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>
