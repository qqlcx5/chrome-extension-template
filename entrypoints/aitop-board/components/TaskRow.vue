<script lang="ts" setup>
import { computed, ref } from 'vue';
import { Badge, Button, Tooltip } from '@/components/ui';
import type { AitopItem, PlanEntry } from '@/types/aitop';
import { isClosed, isDefect, itemAgeDays } from '@/services/aitop/plan';
import { remainingHours } from '@/services/aitop/goal';
import type { WriteCheck } from '@/services/aitop/writable';
import { useCockedStrips } from '../composables/useCockedStrips';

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
  (e: 'write'): void;
  (e: 'transition'): void;
  (e: 'unplan'): void;
  (e: 'snooze'): void;
  (e: 'openExternal'): void;
  (e: 'dragStart', objectId: string): void;
  (e: 'dragEnd'): void;
}>();

const { isCocked, toggleCock, getCockedNote } = useCockedStrips();
const cocked = computed(() => Boolean(props.showCock && isCocked(props.item.objectId)));
const cockedNextAction = computed(() => getCockedNote(props.item.objectId)?.nextAction || props.entry?.nextStep || '');

const remaining = computed(() => remainingHours(props.item));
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
      cocked ? 'translate-x-1' : '',
      checked
        ? 'border-indigo-500/85 bg-indigo-500/[0.09] shadow-xs dark:border-indigo-400/70 dark:bg-indigo-500/[0.18]'
        : selected
          ? 'border-indigo-500/75 bg-indigo-500/[0.06] shadow-xs dark:border-indigo-400/65 dark:bg-indigo-500/[0.12]'
          : cocked
            ? 'border-amber-400/70 bg-amber-50/50 dark:border-amber-400/45 dark:bg-amber-500/[0.08]'
            : 'border-transparent bg-white/85 hover:border-slate-200/90 hover:bg-white dark:bg-[#171433]/75 dark:hover:border-white/[0.12] dark:hover:bg-[#1b173c]',
    ]"
    @click="onRowClick"
    @keydown.enter.self="emit('select')"
    @dragstart="onDragStart"
    @dragend="onDragEnd"
  >
    <span
      v-if="cocked"
      class="pointer-events-none absolute bottom-1.5 left-0 top-1.5 w-[3px] rounded-r-full bg-amber-500 dark:bg-amber-400"
    />
    <span
      v-else-if="selected"
      class="absolute bottom-2 left-0 top-2 w-[3px] rounded-r-full bg-indigo-500 dark:bg-indigo-400"
    />

    <div class="flex items-start gap-2">
      <!-- On-demand Multi-Select Checkbox (only rendered in selectMode) -->
      <span
        v-if="selectMode"
        class="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors"
        :class="
          checked
            ? 'border-indigo-500 bg-indigo-500 text-white'
            : 'border-slate-300 bg-white text-transparent dark:border-white/30 dark:bg-white/[0.05]'
        "
      >
        <i class="i-lucide-check h-3 w-3" />
      </span>

      <!-- Status / Type Dot -->
      <Tooltip :content="`${item.itemType} · ${item.status}${statusBlocked ? '（需先扭转状态才能登工时）' : ''}`">
        <div class="mt-1 flex h-3.5 w-3.5 shrink-0 items-center justify-center">
          <span
            class="h-2.5 w-2.5 rounded-full transition-transform group-hover:scale-110"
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

      <!-- Main Info -->
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-1.5">
          <span class="truncate text-[12.5px] font-medium leading-tight text-slate-900 dark:text-slate-100">
            {{ item.name || item.key }}
          </span>
        </div>

        <!-- Line 2: Key (click to copy), Status, Severity, Plan Note -->
        <div class="mt-1 flex flex-wrap items-center gap-1 text-[10.5px] leading-none">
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
            已登 {{ totalLogged }}h · 可收尾
          </Badge>
          <Badge
            v-else-if="totalLogged > 0"
            variant="indigo"
            class="font-mono !px-1 !py-0 !text-[9px]"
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
        </div>

        <!-- Line 3: Rich Context Metadata (Version / DefectType / Remote Plan / Age / Hours Progress) -->
        <div class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] leading-none text-slate-500 tabular-nums dark:text-slate-400">
          <span v-if="item.version" class="max-w-[96px] truncate" :title="`版本：${item.version}`">
            {{ item.version }}
          </span>
          <span v-if="item.defectType" class="max-w-[80px] truncate opacity-80" :title="`类型：${item.defectType}`">
            {{ item.defectType }}
          </span>
          <span v-if="remotePlanLabel" title="AITOP 原单计划起止日期">
            原排 {{ remotePlanLabel }}
          </span>
          <span
            v-if="ageDays !== null && ageDays > 0"
            :class="ageDays >= 7 ? 'text-amber-600 dark:text-amber-400' : 'opacity-75'"
            :title="`已创建 ${ageDays} 天`"
          >
            {{ ageDays }}d
          </span>
          <span
            v-if="item.planHours != null || (item.doneHours ?? 0) > 0"
            class="opacity-80"
            :title="`已登 ${item.doneHours ?? 0}h / 计划 ${item.planHours ?? '-'}h`"
          >
            已{{ item.doneHours ?? 0 }}/{{ item.planHours ?? '-' }}h
          </span>
          <span
            v-if="cockedNextAction"
            class="max-w-[140px] truncate font-sans text-amber-600 dark:text-amber-400"
            :title="`回来先做：${cockedNextAction}`"
          >
            ↳ {{ cockedNextAction }}
          </span>
        </div>
      </div>

      <!-- Right Actions (draggable=false & mousedown.stop prevent HTML5 drag from hijacking button clicks) -->
      <div class="flex shrink-0 items-center gap-1" draggable="false" @mousedown.stop @click.stop>
        <Tooltip
          v-if="showCock"
          :content="cocked ? '已标为待续断点（点击取消）' : '标为待续断点（保留现场，切回秒续）'"
        >
          <Button
            variant="ghost"
            size="icon-sm"
            :icon="cocked ? 'i-lucide-bookmark-check' : 'i-lucide-corner-up-right'"
            class="!h-6 !w-6 transition-opacity"
            :class="
              cocked
                ? '!text-amber-600 opacity-100 hover:!bg-amber-500/15 dark:!text-amber-400'
                : 'opacity-0 group-hover:opacity-65 hover:!opacity-100'
            "
            @click="toggleCock(item.objectId, entry?.nextStep)"
          />
        </Tooltip>
        <!-- Backlog Mode -->
        <template v-if="mode === 'backlog'">
          <Tooltip v-if="statusBlocked" content="当前状态不可登工时，点击推进状态">
            <Button
              variant="secondary"
              size="sm"
              class="!h-6 !rounded-md !border-amber-300/80 !bg-amber-50 !px-1.5 !text-[10px] !text-amber-700 hover:!bg-amber-100 dark:!border-amber-500/35 dark:!bg-amber-500/15 dark:!text-amber-300"
              @click="emit('transition')"
            >
              推进状态
            </Button>
          </Tooltip>

          <span
            class="font-mono text-[10.5px] tabular-nums"
            :class="remaining === null ? 'text-amber-600/85 dark:text-amber-400/85' : 'opacity-65'"
          >
            {{ remaining !== null ? `${remaining}h` : '未估时' }}
          </span>

          <Tooltip :content="`排入${targetDateLabel ?? '选中日'}`">
            <Button
              variant="secondary"
              size="icon-sm"
              icon="i-lucide-plus"
              class="!h-6 !w-6 !rounded-md"
              @click="emit('plan')"
            />
          </Tooltip>

          <Tooltip :content="snoozed ? '恢复到活跃待排期' : '挂起（移出活跃列表）'">
            <Button
              variant="ghost"
              size="icon-sm"
              :icon="snoozed ? 'i-lucide-sun' : 'i-lucide-moon-star'"
              class="!h-6 !w-6 opacity-0 transition-opacity group-hover:opacity-65 hover:!opacity-100"
              @click="emit('snooze')"
            />
          </Tooltip>

          <Tooltip content="在 AITOP 打开原详情页">
            <Button
              variant="ghost"
              size="icon-sm"
              icon="i-lucide-external-link"
              class="!h-6 !w-6 opacity-0 transition-opacity group-hover:opacity-65 hover:!opacity-100"
              @click="emit('openExternal')"
            />
          </Tooltip>
        </template>

        <!-- Active Mode -->
        <template v-else>
          <Tooltip v-if="statusBlocked" content="当前状态不可登工时，点击推进状态">
            <Button
              variant="secondary"
              size="sm"
              class="!h-6 !rounded-md !border-amber-300/80 !bg-amber-50 !px-1.5 !text-[10px] !text-amber-700 dark:!border-amber-500/35 dark:!bg-amber-500/15 dark:!text-amber-300"
              @click="emit('transition')"
            >
              推进状态
            </Button>
          </Tooltip>

          <!-- Local Hour Stepper -->
          <div class="flex items-center rounded-md border border-slate-200/80 bg-slate-50/90 dark:border-white/[0.1] dark:bg-white/[0.04]">
            <button
              type="button"
              :disabled="(localHours ?? 0) <= 0"
              class="px-1 py-0.5 font-mono text-[10px] opacity-65 hover:text-indigo-600 hover:opacity-100 disabled:pointer-events-none disabled:opacity-25"
              title="减 0.5h"
              @click="emit('log', -0.5)"
            >
              -
            </button>
            <span
              class="min-w-[26px] text-center font-mono text-[10.5px] font-semibold tabular-nums"
              :class="(localHours ?? 0) > 0 ? 'text-indigo-600 dark:text-indigo-300' : 'opacity-50'"
              :title="`本地 ${localHours ?? 0}h / AITOP ${remoteHours ?? 0}h`"
            >
              {{ localHours ?? 0 }}h
            </span>
            <button
              type="button"
              class="px-1 py-0.5 font-mono text-[10px] opacity-65 hover:text-indigo-600 hover:opacity-100"
              title="加 0.5h"
              @click="emit('log', 0.5)"
            >
              +
            </button>
          </div>

          <Tooltip
            v-if="hasWriteDiff"
            :content="writeCheck?.ok ? `写回 ${localHours}h 到 AITOP` : (writeCheck?.reason ?? '当前不可写回')"
          >
            <Button
              variant="primary"
              size="sm"
              class="!h-6 !rounded-md !px-1.5 !text-[10px]"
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
              class="!h-6 !w-6 opacity-0 transition-opacity group-hover:opacity-75 hover:!opacity-100"
              @click="emit('postpone')"
            />
          </Tooltip>

          <Tooltip content="移出当日排期">
            <Button
              variant="ghost"
              size="icon-sm"
              icon="i-lucide-x"
              class="!h-6 !w-6 opacity-0 transition-opacity group-hover:opacity-75 hover:!text-rose-500 hover:!opacity-100"
              @click="emit('unplan')"
            />
          </Tooltip>
        </template>
      </div>
    </div>
  </div>
</template>
