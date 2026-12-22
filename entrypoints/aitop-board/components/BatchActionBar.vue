<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import dayjs from 'dayjs';
import { Badge, Button, DropdownMenu, Tooltip } from '@/components/ui';

const props = defineProps<{
  count: number;
  selectedDate: string;
  todayStr: string;
  tomorrowStr: string;
  blockedCount?: number;
  writableCount?: number;
  running?: boolean;
}>();

const emit = defineEmits<{
  (e: 'clear'): void;
  (e: 'planDate', date: string): void;
  (e: 'unplan'): void;
  (e: 'snooze', snooze: boolean): void;
  (e: 'transition'): void;
  (e: 'log', delta: number): void;
  (e: 'write'): void;
  (e: 'copy', mode: 'keys' | 'report'): void;
}>();

const customDate = ref(props.tomorrowStr);
const datePickerOpen = ref(false);

watch(
  () => props.count,
  (n) => {
    if (n === 0) datePickerOpen.value = false;
  },
);

function toggleDatePicker() {
  if (!datePickerOpen.value) {
    customDate.value = props.tomorrowStr;
  }
  datePickerOpen.value = !datePickerOpen.value;
}

const selectedDateLabel = computed(() =>
  props.selectedDate === props.todayStr ? '今天' : dayjs(props.selectedDate).format('M/D'),
);

const nextMondayStr = computed(() => {
  const d = dayjs(props.todayStr);
  const offset = (8 - d.day()) % 7 || 7;
  return d.add(offset, 'day').format('YYYY-MM-DD');
});

const LOG_MENU_ITEMS = [
  { label: '批量记 +0.5h', icon: 'i-lucide-clock', onSelect: () => emit('log', 0.5) },
  { label: '批量记 +1h', icon: 'i-lucide-clock', onSelect: () => emit('log', 1) },
  { label: '批量记 +2h', icon: 'i-lucide-clock', onSelect: () => emit('log', 2) },
];

const MORE_MENU_ITEMS = computed(() => [
  { label: `排到下周一 (${nextMondayStr.value.slice(5)})`, icon: 'i-lucide-calendar-arrow-up', onSelect: () => emit('planDate', nextMondayStr.value) },
  { label: '批量挂起（移出活跃）', icon: 'i-lucide-moon-star', onSelect: () => emit('snooze', true) },
  { label: '批量恢复活跃', icon: 'i-lucide-sun', onSelect: () => emit('snooze', false) },
  { label: '复制 Key + 标题', icon: 'i-lucide-copy', onSelect: () => emit('copy', 'keys') },
  { label: '复制为日报格式', icon: 'i-lucide-file-text', onSelect: () => emit('copy', 'report') },
]);

function applyCustomDate() {
  if (!customDate.value) return;
  emit('planDate', customDate.value);
  datePickerOpen.value = false;
}
</script>

<template>
  <Transition name="batch-bar">
    <div
      v-if="count > 0"
      class="pointer-events-auto fixed bottom-4 left-1/2 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center gap-1.5 rounded-2xl border border-indigo-400/50 bg-white/95 px-3 py-2 shadow-xl backdrop-blur-md dark:border-indigo-400/35 dark:bg-[#171336]/95"
    >
      <div class="flex items-center gap-1.5 pr-1">
        <Badge variant="indigo" class="font-mono !px-2 !py-0.5 !text-[11px] font-semibold tabular-nums">
          已选 {{ count }} 项
        </Badge>
        <Tooltip content="清空选中 (Esc)">
          <Button variant="ghost" size="icon-sm" icon="i-lucide-x" class="!h-6 !w-6 opacity-65 hover:opacity-100" @click="emit('clear')" />
        </Tooltip>
      </div>

      <span class="h-4 w-px bg-slate-200 dark:bg-white/10" />

      <!-- Schedule actions -->
      <Button
        variant="secondary"
        size="sm"
        icon="i-lucide-calendar-check"
        class="!h-7 !rounded-lg !px-2 !text-[11px]"
        :disabled="running"
        @click="emit('planDate', selectedDate)"
      >
        排{{ selectedDateLabel }}
      </Button>

      <Button
        variant="secondary"
        size="sm"
        icon="i-lucide-calendar-arrow-up"
        class="!h-7 !rounded-lg !px-2 !text-[11px]"
        :disabled="running"
        @click="emit('planDate', tomorrowStr)"
      >
        顺延明天
      </Button>

      <!-- Custom date inline popover -->
      <div class="relative flex items-center">
        <Button
          variant="ghost"
          size="sm"
          icon="i-lucide-calendar"
          class="!h-7 !rounded-lg border border-slate-200/80 !px-2 !text-[11px] dark:border-white/10"
          :disabled="running"
          @click="toggleDatePicker"
        >
          改期
        </Button>
        <div
          v-if="datePickerOpen"
          class="absolute bottom-9 left-0 z-50 flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-2 shadow-lg dark:border-white/15 dark:bg-[#1b173d]"
        >
          <input
            v-model="customDate"
            type="date"
            class="h-7 rounded-md border border-slate-200 bg-transparent px-1.5 font-mono text-[11px] outline-none focus:border-indigo-500 dark:border-white/15"
          />
          <Button variant="primary" size="sm" class="!h-7 !px-2 !text-[11px]" @click="applyCustomDate">
            确定
          </Button>
        </div>
      </div>

      <Button
        variant="ghost"
        size="sm"
        icon="i-lucide-calendar-x"
        class="!h-7 !rounded-lg border border-slate-200/80 !px-2 !text-[11px] text-rose-600 hover:bg-rose-500/10 dark:border-white/10 dark:text-rose-400"
        :disabled="running"
        @click="emit('unplan')"
      >
        移出
      </Button>

      <span class="h-4 w-px bg-slate-200 dark:bg-white/10" />

      <!-- Execution & Writeback actions -->
      <Tooltip
        :content="
          (blockedCount ?? 0) > 0
            ? `将选中的 ${blockedCount} 条「待扭转」事项批量扭转到可登记工时状态（处理中 / 进行中）`
            : '选中项里暂无待扭转事项'
        "
      >
        <Button
          variant="secondary"
          size="sm"
          icon="i-lucide-git-branch"
          class="!h-7 !rounded-lg !px-2 !text-[11px]"
          :class="
            (blockedCount ?? 0) > 0
              ? '!border-amber-300 !bg-amber-50 !text-amber-700 hover:!bg-amber-100 dark:!border-amber-500/35 dark:!bg-amber-500/15 dark:!text-amber-300'
              : ''
          "
          :disabled="running || (blockedCount ?? 0) === 0"
          @click="emit('transition')"
        >
          {{ running ? '处理中…' : `推进状态${(blockedCount ?? 0) > 0 ? ` (${blockedCount})` : ''}` }}
        </Button>
      </Tooltip>

      <DropdownMenu :items="LOG_MENU_ITEMS" side="top">
        <Button
          variant="secondary"
          size="sm"
          icon="i-lucide-clock"
          class="!h-7 !rounded-lg !px-2 !text-[11px]"
          :disabled="running"
        >
          记工时
        </Button>
      </DropdownMenu>

      <Tooltip
        :content="
          (writableCount ?? 0) > 0
            ? `将选中项在 ${selectedDateLabel} 的 ${writableCount} 条待写回本地工时写回 AITOP`
            : `选中项在 ${selectedDateLabel} 暂无可写回的本地工时`
        "
      >
        <Button
          variant="primary"
          size="sm"
          icon="i-lucide-cloud-upload"
          class="!h-7 !rounded-lg !px-2 !text-[11px]"
          :disabled="running || (writableCount ?? 0) === 0"
          @click="emit('write')"
        >
          写回{{ (writableCount ?? 0) > 0 ? ` (${writableCount})` : '' }}
        </Button>
      </Tooltip>

      <DropdownMenu :items="MORE_MENU_ITEMS" side="top" align="end">
        <Button
          variant="ghost"
          size="icon-sm"
          icon="i-lucide-more-horizontal"
          class="!h-7 !w-7 !rounded-lg border border-slate-200/80 dark:border-white/10"
          :disabled="running"
        />
      </DropdownMenu>
    </div>
  </Transition>
</template>

<style scoped>
.batch-bar-enter-active,
.batch-bar-leave-active {
  transition:
    opacity 0.16s ease,
    transform 0.16s ease;
}
.batch-bar-enter-from,
.batch-bar-leave-to {
  opacity: 0;
  transform: translate(-50%, 10px);
}
</style>
