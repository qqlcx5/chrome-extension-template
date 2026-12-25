<script lang="ts" setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import dayjs from 'dayjs';
import { Button, DatePicker, DropdownMenu, Popover, Tooltip, type DropdownGroup } from '@/components/ui';
import {
  COPY_FORMAT_META,
  getCopyFormatMeta,
  loadPreferredCopyFormat,
  savePreferredCopyFormat,
  type CopyFormat,
} from '../utils/exportText';

const props = defineProps<{
  count: number;
  visibleCount?: number;
  allVisibleSelected?: boolean;
  selectedDate: string;
  todayStr: string;
  tomorrowStr: string;
  blockedCount?: number;
  writableCount?: number;
  running?: boolean;
}>();

const emit = defineEmits<{
  (e: 'clear'): void;
  (e: 'selectAll'): void;
  (e: 'invert'): void;
  (e: 'planDate', date: string): void;
  (e: 'unplan'): void;
  (e: 'snooze', snooze: boolean): void;
  (e: 'transition'): void;
  (e: 'complete'): void;
  (e: 'log', delta: number): void;
  (e: 'logCustom'): void;
  (e: 'workflow'): void;
  (e: 'write'): void;
  (e: 'copy', mode: CopyFormat): void;
}>();

const customDate = ref(props.tomorrowStr);
const preferredCopy = ref<CopyFormat>(loadPreferredCopyFormat());
const justCopied = ref(false);
let copyResetTimer: ReturnType<typeof setTimeout> | null = null;

watch(
  () => props.tomorrowStr,
  (val) => {
    if (!customDate.value) customDate.value = val;
  },
);

onBeforeUnmount(() => {
  if (copyResetTimer) clearTimeout(copyResetTimer);
});

const preferredCopyMeta = computed(() => getCopyFormatMeta(preferredCopy.value));

function triggerCopy(mode: CopyFormat, remember = true) {
  if (remember && preferredCopy.value !== mode) {
    preferredCopy.value = mode;
    savePreferredCopyFormat(mode);
  }
  emit('copy', mode);
  justCopied.value = true;
  if (copyResetTimer) clearTimeout(copyResetTimer);
  copyResetTimer = setTimeout(() => {
    justCopied.value = false;
  }, 1500);
}

const selectedDateLabel = computed(() =>
  props.selectedDate === props.todayStr ? '今天' : dayjs(props.selectedDate).format('M/D'),
);

const nextMondayStr = computed(() => {
  const d = dayjs(props.todayStr);
  const offset = (8 - d.day()) % 7 || 7;
  return d.add(offset, 'day').format('YYYY-MM-DD');
});

const copyMenuGroups = computed<DropdownGroup[]>(() => [
  {
    actions: COPY_FORMAT_META.slice(0, 4).map((m) => ({
      label: `${m.label}${m.value === preferredCopy.value ? ' · 默认' : ''}`,
      icon: m.value === preferredCopy.value ? 'i-lucide-check' : m.icon,
      onSelect: () => triggerCopy(m.value, true),
    })),
  },
  {
    actions: COPY_FORMAT_META.slice(4).map((m) => ({
      label: `${m.label}${m.value === preferredCopy.value ? ' · 默认' : ''}`,
      icon: m.value === preferredCopy.value ? 'i-lucide-check' : m.icon,
      onSelect: () => triggerCopy(m.value, true),
    })),
  },
]);

const logMenuGroups = computed<DropdownGroup[]>(() => [
  {
    actions: [
      { label: '批量记 +0.5h（本地）', icon: 'i-lucide-clock', onSelect: () => emit('log', 0.5) },
      { label: '批量记 +1h（本地）', icon: 'i-lucide-clock', onSelect: () => emit('log', 1) },
      { label: '批量记 +2h（本地）', icon: 'i-lucide-clock', onSelect: () => emit('log', 2) },
    ],
  },
  {
    actions: [
      {
        label: '自定义 / 记录并写回…',
        icon: 'i-lucide-sliders-horizontal',
        onSelect: () => emit('logCustom'),
      },
    ],
  },
]);

const moreMenuGroups = computed<DropdownGroup[]>(() => [
  {
    actions: [
      {
        label: `排到下周一 (${nextMondayStr.value.slice(5)})`,
        icon: 'i-lucide-calendar-arrow-up',
        onSelect: () => emit('planDate', nextMondayStr.value),
      },
      { label: '批量挂起（移出活跃）', icon: 'i-lucide-moon-star', onSelect: () => emit('snooze', true) },
      { label: '批量恢复活跃', icon: 'i-lucide-sun', onSelect: () => emit('snooze', false) },
    ],
  },
  {
    actions: [
      {
        label: '移出排期',
        icon: 'i-lucide-calendar-x',
        destructive: true,
        onSelect: () => emit('unplan'),
      },
    ],
  },
]);

const selectionMenuGroups = computed<DropdownGroup[]>(() => [
  {
    actions: [
      ...(props.visibleCount && props.visibleCount > 0
        ? [
            {
              label: props.allVisibleSelected
                ? '已全选当前视图'
                : `全选当前 (${props.visibleCount})`,
              icon: 'i-lucide-check-square',
              disabled: props.allVisibleSelected,
              onSelect: () => emit('selectAll'),
            },
            {
              label: '反选当前视图',
              icon: 'i-lucide-repeat-2',
              onSelect: () => emit('invert'),
            },
          ]
        : []),
      {
        label: '清空选中',
        icon: 'i-lucide-x',
        destructive: true,
        onSelect: () => emit('clear'),
      },
    ],
  },
]);

function applyCustomDate() {
  if (!customDate.value) return;
  emit('planDate', customDate.value);
}
</script>

<template>
  <Transition name="batch-bar">
    <div
      v-if="count > 0"
      class="pointer-events-auto fixed bottom-4 left-1/2 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center gap-1.5 rounded-2xl border border-indigo-400/50 bg-white/95 px-2.5 py-2 shadow-xl backdrop-blur-md dark:border-indigo-400/35 dark:bg-[#171336]/95"
    >
      <!-- Group 1: Selection Summary -->
      <div class="flex items-center gap-1">
        <DropdownMenu :groups="selectionMenuGroups" side="top" align="start">
          <template #trigger>
            <button
              type="button"
              class="inline-flex h-7 items-center gap-1 rounded-lg bg-indigo-500/12 px-2 font-mono text-[11px] font-semibold text-indigo-700 tabular-nums transition-colors hover:bg-indigo-500/20 dark:bg-indigo-400/20 dark:text-indigo-200 dark:hover:bg-indigo-400/30"
              title="点击展开全选 / 反选 / 清空"
            >
              <span>已选 {{ count }}</span>
              <i class="i-lucide-chevron-up h-3 w-3 opacity-70" />
            </button>
          </template>
        </DropdownMenu>
        <Tooltip content="清空选中并退出多选 (Esc)">
          <Button
            variant="ghost"
            size="icon-sm"
            icon="i-lucide-x"
            class="!h-7 !w-7 !rounded-lg opacity-65 hover:opacity-100"
            @click="emit('clear')"
          />
        </Tooltip>
      </div>

      <span class="h-4 w-px bg-slate-200 dark:bg-white/10" />

      <!-- Group 2: Primary Copy Split Button -->
      <div class="flex items-center">
        <Tooltip :content="`${preferredCopyMeta.description}（点击直接复制，右侧下拉可切换并记住默认格式）`">
          <Button
            variant="secondary"
            size="sm"
            :icon="justCopied ? 'i-lucide-check' : preferredCopyMeta.icon"
            class="!h-7 !rounded-l-lg !rounded-r-none !border-r-0 !px-2.5 !text-[11px]"
            :class="
              justCopied
                ? '!border-emerald-400/70 !bg-emerald-50 !text-emerald-700 dark:!border-emerald-500/45 dark:!bg-emerald-500/15 dark:!text-emerald-300'
                : '!border-indigo-200/90 !bg-indigo-50/70 !text-indigo-700 hover:!bg-indigo-100/80 dark:!border-indigo-400/30 dark:!bg-indigo-500/15 dark:!text-indigo-200'
            "
            @click="triggerCopy(preferredCopy, false)"
          >
            {{ justCopied ? '已复制' : preferredCopyMeta.shortLabel }}
          </Button>
        </Tooltip>
        <DropdownMenu :groups="copyMenuGroups" side="top" align="start">
          <template #trigger>
            <Button
              variant="secondary"
              size="icon-sm"
              icon="i-lucide-chevron-down"
              class="!h-7 !w-6 !rounded-l-none !rounded-r-lg !border-indigo-200/90 !bg-indigo-50/70 !text-indigo-700 hover:!bg-indigo-100/80 dark:!border-indigo-400/30 dark:!bg-indigo-500/15 dark:!text-indigo-200"
              aria-label="切换复制格式"
            />
          </template>
        </DropdownMenu>
      </div>

      <span class="h-4 w-px bg-slate-200 dark:bg-white/10" />

      <!-- Group 3: Schedule Actions -->
      <div class="flex items-center gap-1">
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
          明天
        </Button>

        <Popover side="top" align="center" class="!w-auto !p-2.5">
          <template #trigger>
            <Button
              variant="ghost"
              size="sm"
              icon="i-lucide-calendar"
              class="!h-7 !rounded-lg border border-slate-200/80 !px-2 !text-[11px] dark:border-white/10"
              :disabled="running"
            >
              改期
            </Button>
          </template>
          <div class="flex items-center gap-1.5">
            <DatePicker
              v-model="customDate"
              class="!w-[144px]"
              :clearable="false"
            />
            <Button variant="primary" size="sm" class="!h-7 !rounded-lg !px-2.5 !text-[11px]" @click="applyCustomDate">
              确定
            </Button>
          </div>
        </Popover>
      </div>

      <span class="h-4 w-px bg-slate-200 dark:bg-white/10" />

      <!-- Group 4: Status & Hours -->
      <div class="flex items-center gap-1">
        <Tooltip content="一键组合：自动扭转开工 → 记录/写回工时 → 切换完成">
          <Button
            variant="primary"
            size="sm"
            icon="i-lucide-zap"
            class="!h-7 !rounded-lg !px-2 !text-[11px]"
            :disabled="running"
            @click="emit('workflow')"
          >
            一键处理
          </Button>
        </Tooltip>

        <Tooltip
          :content="
            (blockedCount ?? 0) > 0
              ? `批量扭转选中的 ${blockedCount} 条待开工事项（可预览排除）`
              : '打开批量扭转弹窗（支持开工 / 完成）'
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
            :disabled="running"
            @click="emit('transition')"
          >
            {{ running ? '处理中…' : `推进${(blockedCount ?? 0) > 0 ? ` (${blockedCount})` : ''}` }}
          </Button>
        </Tooltip>

        <Tooltip content="批量切换为「已处理 / 已解决 / 已完成」（缺陷可选解决方案）">
          <Button
            variant="secondary"
            size="sm"
            icon="i-lucide-check-circle-2"
            class="!h-7 !rounded-lg !px-2 !text-[11px] !border-emerald-200/90 !bg-emerald-50/70 !text-emerald-700 hover:!bg-emerald-100/80 dark:!border-emerald-500/30 dark:!bg-emerald-500/15 dark:!text-emerald-300"
            :disabled="running"
            @click="emit('complete')"
          >
            完成
          </Button>
        </Tooltip>

        <DropdownMenu :groups="logMenuGroups" side="top" align="end">
          <template #trigger>
            <Button
              variant="secondary"
              size="sm"
              icon="i-lucide-clock"
              class="!h-7 !rounded-lg !px-2 !text-[11px]"
              :disabled="running"
            >
              记工时
            </Button>
          </template>
        </DropdownMenu>

        <Tooltip
          :content="
            (writableCount ?? 0) > 0
              ? `将选中项在 ${selectedDateLabel} 的 ${writableCount} 条待写回工时写回 AITOP`
              : `选中项在 ${selectedDateLabel} 暂无可写回的本地工时`
          "
        >
          <Button
            variant="secondary"
            size="sm"
            icon="i-lucide-cloud-upload"
            class="!h-7 !rounded-lg !px-2 !text-[11px]"
            :disabled="running || (writableCount ?? 0) === 0"
            @click="emit('write')"
          >
            写回{{ (writableCount ?? 0) > 0 ? ` (${writableCount})` : '' }}
          </Button>
        </Tooltip>

        <DropdownMenu :groups="moreMenuGroups" side="top" align="end">
          <template #trigger>
            <Button
              variant="ghost"
              size="icon-sm"
              icon="i-lucide-more-horizontal"
              class="!h-7 !w-7 !rounded-lg border border-slate-200/80 dark:border-white/10"
              :disabled="running"
              aria-label="更多批量操作"
            />
          </template>
        </DropdownMenu>
      </div>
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
