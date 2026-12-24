<script lang="ts" setup>
import { computed, ref } from 'vue';
import { Badge, Button, HoursInput, Tooltip } from '@/components/ui';
import type { AitopItem, PlanEntry } from '@/types/aitop';
import { isClosed, isDefect, itemAgeDays } from '@/services/aitop/plan';
import { remainingHours } from '@/services/aitop/goal';
import type { WriteCheck } from '@/services/aitop/writable';

const props = defineProps<{
  item: AitopItem;
  entry?: PlanEntry;
  mode: 'backlog' | 'active';
  selected?: boolean;
  selectMode?: boolean;
  checked?: boolean;
  snoozed?: boolean;
  showCock?: boolean;
  planNote?: { text: string; warn?: boolean };
  statusBlocked?: boolean;
  localHours?: number;
  remoteHours?: number;
  writeCheck?: WriteCheck;
  writing?: boolean;
  targetDateLabel?: string;
}>();

const emit = defineEmits<{
  (e: 'select'): void;
  (e: 'toggleCheck', shiftKey: boolean): void;
  (e: 'plan'): void;
  (e: 'postpone'): void;
  (e: 'log', delta: number): void;
  (e: 'setHours', hours: number): void;
  (e: 'write'): void;
  (e: 'transition'): void;
  (e: 'unplan'): void;
  (e: 'snooze'): void;
  (e: 'openExternal'): void;
  (e: 'dragStart', objectId: string): void;
  (e: 'dragEnd'): void;
}>();

const remaining = computed(() => remainingHours(props.item));

function onRowHoursInput(raw: string) {
  const num = Number(raw);
  if (!Number.isFinite(num)) return;
  const clamped = Math.max(0, Math.min(12, Math.round(num * 10) / 10));
  emit('setHours', clamped);
}
const defect = computed(() => isDefect(props.item));
const totalLogged = computed(() => {
  const sum = (props.item.manHours ?? []).reduce((a, r) => a + (r.hours || 0), 0);
  return Math.round(Math.max(sum, props.item.doneHours ?? 0, props.localHours ?? 0) * 10) / 10;
});
const looksDone = computed(() => {
  if (isClosed(props.item) || totalLogged.value <= 0) return false;
  const est = props.item.planHours ?? props.item.aiHours ?? 0;
  return est <= 0 || totalLogged.value >= est;
});
const ageDays = computed(() => (isClosed(props.item) ? null : itemAgeDays(props.item)));
const hasWriteDiff = computed(
  () => props.mode === 'active' && (props.localHours ?? 0) > 0 && props.localHours !== props.remoteHours,
);

const severityTone = computed(() =>
  props.item.severity === '致命' ? 'destructive' : props.item.severity === '严重' ? 'warning' : null,
);

const remotePlanLabel = computed(() => {
  const s = props.item.planStart?.slice(5);
  const e = props.item.planEnd?.slice(5);
  if (s && e) return s === e ? s : `${s}~${e}`;
  if (e) return `止${e}`;
  if (s) return `起${s}`;
  return '';
});

const copiedKey = ref(false);

async function copyKey(e: MouseEvent) {
  e.stopPropagation();
  const text = e.shiftKey ? `${props.item.key} ${props.item.name}` : props.item.key;
  try {
    await navigator.clipboard.writeText(text);
    copiedKey.value = true;
    setTimeout(() => (copiedKey.value = false), 1200);
  } catch {}
}

function onRowClick(e: MouseEvent) {
  if (props.selectMode || e.ctrlKey || e.metaKey) {
    emit('toggleCheck', e.shiftKey);
    return;
  }
  emit('select');
}

function onDragStart(e: DragEvent) {
  if (!e.dataTransfer) return;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', props.item.objectId);
  emit('dragStart', props.item.objectId);
}

function onDragEnd() {
  emit('dragEnd');
}
</script>

<template>
  <div
    draggable="true"
    role="button"
    tabindex="0"
    class="group relative flex cursor-pointer flex-col rounded-xl border px-2 py-2 transition-all duration-150 focus:outline-none"
    :class="[
      checked
        ? 'border-indigo-500/85 bg-indigo-500/[0.09] shadow-xs dark:border-indigo-400/70 dark:bg-indigo-500/[0.18]'
        : selected
          ? 'border-indigo-500/75 bg-indigo-500/[0.06] shadow-xs dark:border-indigo-400/65 dark:bg-indigo-500/[0.12]'
          : 'border-transparent bg-white/85 hover:border-slate-200/90 hover:bg-white dark:bg-[#171433]/75 dark:hover:border-white/[0.12] dark:hover:bg-[#1b173c]',
    ]"
    @click="onRowClick"
    @keydown.enter.self="emit('select')"
    @dragstart="onDragStart"
    @dragend="onDragEnd"
  >
    <span
      v-if="selected"
      class="absolute bottom-2 left-0 top-2 w-[3px] rounded-r-full bg-indigo-500 dark:bg-indigo-400"
    />

    <div class="flex flex-col gap-1.5">
      <!-- Row 1: Hover Checkbox/Dot + Full-Width Title (never squeezed by buttons) -->
      <div class="flex items-start gap-2">
        <div
          class="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center"
          draggable="false"
          @mousedown.stop
          @click.stop="emit('toggleCheck', $event.shiftKey)"
        >
          <span
            role="checkbox"
            :aria-checked="Boolean(checked)"
            :title="checked ? '取消勾选' : '勾选以批量操作（Shift 连选）'"
            class="flex h-4 w-4 items-center justify-center rounded border transition-all"
            :class="[
              checked
                ? 'border-indigo-500 bg-indigo-500 text-white opacity-100'
                : selectMode
                  ? 'border-slate-300 bg-white text-transparent opacity-100 hover:border-indigo-400 dark:border-white/30 dark:bg-white/[0.05]'
                  : 'hidden border-slate-300 bg-white text-transparent group-hover:flex hover:border-indigo-400 dark:border-white/30 dark:bg-white/[0.05]',
            ]"
          >
            <i class="i-lucide-check h-3 w-3" />
          </span>

          <Tooltip
            v-if="!selectMode && !checked"
            :content="`${item.itemType} · ${item.status}${statusBlocked ? '（需先扭转状态才能登工时）' : ''}`"
          >
            <div class="flex h-4 w-4 items-center justify-center group-hover:hidden">
              <span
                class="h-2.5 w-2.5 rounded-full transition-transform"
                :class="
                  statusBlocked
                    ? 'border-2 border-amber-500 bg-transparent dark:border-amber-400'
                    : defect
                      ? 'bg-rose-500'
                      : 'bg-indigo-500'
                "
              />
            </div>
          </Tooltip>
        </div>

        <span class="min-w-0 flex-1 line-clamp-2 text-[13.5px] font-medium leading-snug text-slate-900 dark:text-slate-100">
          {{ item.name || item.key }}
        </span>
      </div>

      <!-- Row 2: Metadata (Left) + Compact Controls (Right) -->
      <div class="flex items-center justify-between gap-2 pl-6">
        <div class="flex min-w-0 flex-wrap items-center gap-1 text-[10.5px] leading-none">
          <button
            type="button"
            draggable="false"
            class="inline-flex items-center gap-0.5 rounded px-0.5 font-mono opacity-65 transition-colors hover:bg-indigo-500/10 hover:text-indigo-600 hover:opacity-100 dark:hover:text-indigo-300"
            title="点击复制单号（Shift+点击 复制单号+标题）"
            @mousedown.stop
            @click="copyKey"
          >
            <span>{{ item.key }}</span>
            <i v-if="copiedKey" class="i-lucide-check h-2.5 w-2.5 text-emerald-500" />
          </button>
          <span
            class="opacity-60"
            :class="statusBlocked ? 'font-medium text-amber-600 opacity-100 dark:text-amber-400' : ''"
          >
            · {{ item.status }}
          </span>
          <Badge v-if="severityTone" :variant="severityTone" class="!px-1 !py-0 !text-[9px]">
            {{ item.severity }}
          </Badge>
          <Badge
            v-if="looksDone"
            variant="success"
            class="!px-1 !py-0 !text-[9px]"
            title="已登记工时达到预估或已有工时记录，可直接流转收尾"
          >
            已登 {{ totalLogged }}h
          </Badge>
          <Badge
            v-if="planNote"
            :variant="planNote.warn ? 'warning' : 'secondary'"
            class="!px-1 !py-0 !text-[9px]"
          >
            {{ planNote.text }}
          </Badge>
          <span v-if="item.version" class="max-w-[90px] truncate font-mono text-[10px] opacity-45" :title="`版本：${item.version}`">
            {{ item.version }}
          </span>
          <span v-if="remotePlanLabel" class="hidden font-mono text-[10px] opacity-45 sm:inline" title="AITOP 原单计划起止日期">
            {{ remotePlanLabel }}
          </span>
        </div>

        <!-- Right Compact Actions -->
        <div class="flex shrink-0 items-center gap-1" draggable="false" @mousedown.stop @click.stop>
          <template v-if="mode === 'backlog'">
            <Tooltip v-if="statusBlocked" content="当前状态不可登工时，点击推进状态">
              <Button
                variant="secondary"
                size="sm"
                class="!h-5 !rounded !border-amber-300/80 !bg-amber-50 !px-1.5 !text-[10px] !text-amber-700 hover:!bg-amber-100 dark:!border-amber-500/35 dark:!bg-amber-500/15 dark:!text-amber-300"
                @click="emit('transition')"
              >
                推进
              </Button>
            </Tooltip>
            <span
              class="font-mono text-[10px] tabular-nums"
              :class="remaining === null ? 'text-amber-600/85 dark:text-amber-400/85' : 'opacity-60'"
            >
              {{ remaining !== null ? `${remaining}h` : '未估' }}
            </span>
            <Tooltip :content="`排入${targetDateLabel ?? '选中日'}`">
              <Button variant="secondary" size="icon-sm" icon="i-lucide-plus" class="!h-5 !w-5 !rounded" @click="emit('plan')" />
            </Tooltip>
            <Tooltip :content="snoozed ? '恢复到活跃待排期' : '挂起'">
              <Button
                variant="ghost"
                size="icon-sm"
                :icon="snoozed ? 'i-lucide-sun' : 'i-lucide-moon-star'"
                class="!h-5 !w-5 opacity-0 transition-opacity group-hover:opacity-65 hover:!opacity-100"
                @click="emit('snooze')"
              />
            </Tooltip>
          </template>
          <template v-else>
            <Tooltip v-if="statusBlocked" content="当前状态不可登工时，点击推进状态">
              <Button
                variant="secondary"
                size="sm"
                class="!h-5 !rounded !border-amber-300/80 !bg-amber-50 !px-1.5 !text-[10px] !text-amber-700 dark:!border-amber-500/35 dark:!bg-amber-500/15 dark:!text-amber-300"
                @click="emit('transition')"
              >
                推进
              </Button>
            </Tooltip>
            <HoursInput
              :model-value="localHours ?? 0"
              size="xs"
              :step="0.1"
              :max="12"
              :show-steppers="false"
              aria-label="当日工时"
              @update:model-value="(h) => emit('setHours', h)"
            />
            <Tooltip
              v-if="hasWriteDiff"
              :content="writeCheck?.ok ? `写回 ${localHours}h 到 AITOP` : (writeCheck?.reason ?? '当前不可写回')"
            >
              <Button
                variant="primary"
                size="sm"
                class="!h-5 !rounded !px-1.5 !text-[10px]"
                :disabled="!writeCheck?.ok || writing"
                @click="emit('write')"
              >
                {{ writing ? '…' : '写回' }}
              </Button>
            </Tooltip>
            <Tooltip content="顺延到下一工作日">
              <Button
                variant="ghost"
                size="icon-sm"
                icon="i-lucide-calendar-arrow-up"
                class="!h-5 !w-5 opacity-0 transition-opacity group-hover:opacity-75 hover:!opacity-100"
                @click="emit('postpone')"
              />
            </Tooltip>
            <Tooltip content="移出当日排期">
              <Button
                variant="ghost"
                size="icon-sm"
                icon="i-lucide-x"
                class="!h-5 !w-5 opacity-0 transition-opacity group-hover:opacity-75 hover:!text-rose-500 hover:!opacity-100"
                @click="emit('unplan')"
              />
            </Tooltip>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>
