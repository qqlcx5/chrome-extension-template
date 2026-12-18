<script lang="ts" setup>
import { computed, nextTick, ref, watch } from 'vue';
import { Badge, Button, Input, Tooltip } from '@/components/ui';
import type { AitopItem, PlanEntry } from '@/types/aitop';
import { isDefect } from '@/services/aitop/plan';
import { remainingHours } from '@/services/aitop/goal';
import type { WriteCheck } from '@/services/aitop/writable';
import { useCockedStrips } from '../composables/useCockedStrips';

const props = defineProps<{
  item: AitopItem;
  entry?: PlanEntry;
  mode: 'backlog' | 'active';
  selected?: boolean;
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
  (e: 'plan'): void;
  (e: 'log', delta: number): void;
  (e: 'write'): void;
  (e: 'transition'): void;
  (e: 'unplan'): void;
  (e: 'openExternal'): void;
  (e: 'dragStart', objectId: string): void;
  (e: 'dragEnd'): void;
  (e: 'cockWarning', msg: string): void;
}>();

const { isCocked, getCockedNote, cock, uncock, updateCockedNote } = useCockedStrips();

const remaining = computed(() => remainingHours(props.item));
const defect = computed(() => isDefect(props.item));
const hasWriteDiff = computed(
  () => props.mode === 'active' && (props.localHours ?? 0) > 0 && props.localHours !== props.remoteHours,
);

const severityTone = computed(() =>
  props.item.severity === '致命' ? 'destructive' : props.item.severity === '严重' ? 'warning' : null,
);

const cocked = computed(() => isCocked(props.item.objectId));
const cockedNote = computed(() => getCockedNote(props.item.objectId));
const displayNextAction = computed(
  () => cockedNote.value?.nextAction || props.entry?.nextStep || '',
);
const displayIfThen = computed(() => cockedNote.value?.ifThen || '');

// 内联微缩 I-PASS 编辑态（零弹窗 <10 秒完成）
const editingIp = ref(false);
const draftNextAction = ref('');
const draftIfThen = ref('');
const showIfThenInput = ref(false);
const softLimitTip = ref<string | null>(null);

watch(cocked, (isNow) => {
  if (!isNow) {
    editingIp.value = false;
    softLimitTip.value = null;
  }
});

function openInlineEdit() {
  draftNextAction.value = displayNextAction.value;
  draftIfThen.value = displayIfThen.value;
  showIfThenInput.value = Boolean(displayIfThen.value);
  editingIp.value = true;
}

function saveInlineEdit() {
  updateCockedNote(props.item.objectId, {
    nextAction: draftNextAction.value.trim(),
    ifThen: draftIfThen.value.trim(),
  });
  editingIp.value = false;
}

function cancelInlineEdit() {
  editingIp.value = false;
}

async function handleToggleCock() {
  if (cocked.value) {
    uncock(props.item.objectId);
    editingIp.value = false;
    softLimitTip.value = null;
    return;
  }
  const initialAction = props.entry?.nextStep ?? '';
  const res = cock(props.item.objectId, { nextAction: initialAction });
  if (res.warning) {
    softLimitTip.value = res.warning;
    emit('cockWarning', res.warning);
  } else {
    softLimitTip.value = null;
  }
  if (!initialAction) {
    await nextTick();
    openInlineEdit();
  }
}

function handleUncock() {
  uncock(props.item.objectId);
  editingIp.value = false;
  softLimitTip.value = null;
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
    class="group relative flex cursor-pointer flex-col rounded-xl border px-2.5 py-2 transition-all duration-150 focus:outline-none"
    :class="[
      cocked ? 'translate-x-1.5' : '',
      selected
        ? 'border-indigo-500/80 bg-indigo-500/[0.07] shadow-xs dark:border-indigo-400/70 dark:bg-indigo-500/[0.14]'
        : cocked
          ? 'border-amber-400/75 bg-amber-50/55 shadow-xs hover:border-amber-500/85 dark:border-amber-400/45 dark:bg-amber-500/[0.08] dark:hover:border-amber-400/70'
          : 'border-transparent bg-white/80 hover:border-slate-200/90 hover:bg-white dark:bg-[#171433]/75 dark:hover:border-white/[0.12] dark:hover:bg-[#1b173c]',
    ]"
    @click="emit('select')"
    @keydown.enter.self="emit('select')"
    @dragstart="onDragStart"
    @dragend="onDragEnd"
  >
    <!-- Left Amber Folded-Corner Indicator Bar (Cocked Strip) -->
    <template v-if="cocked">
      <span
        class="pointer-events-none absolute bottom-1.5 left-0 top-1.5 w-[3px] rounded-r-full bg-amber-500 dark:bg-amber-400"
      />
      <span
        class="pointer-events-none absolute left-0 top-0 h-2.5 w-2.5 rounded-tl-xl bg-amber-500/85 dark:bg-amber-400/85"
        style="clip-path: polygon(0 0, 100% 0, 0 100%)"
      />
    </template>

    <!-- Active selection indicator bar -->
    <span
      v-else-if="selected"
      class="absolute bottom-2 left-0 top-2 w-[3px] rounded-r-full bg-indigo-500 dark:bg-indigo-400"
    />

    <!-- Primary Row -->
    <div class="flex items-center gap-2.5">
      <!-- Status / Type Dot -->
      <Tooltip :content="`${item.itemType} · ${item.status}${statusBlocked ? '（需先扭转状态才能登工时）' : ''}`">
        <div class="flex h-5 w-5 shrink-0 items-center justify-center">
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

      <!-- Main Content -->
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-1.5">
          <span class="truncate text-[13px] font-medium leading-tight text-slate-900 dark:text-slate-100">
            {{ item.name || item.key }}
          </span>
        </div>

        <div class="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] leading-none">
          <span class="font-mono opacity-55">{{ item.key }}</span>

          <span
            class="opacity-55"
            :class="statusBlocked ? 'font-medium text-amber-600 opacity-100 dark:text-amber-400' : ''"
          >
            · {{ item.status }}
          </span>

          <Badge v-if="severityTone" :variant="severityTone" class="!px-1 !py-0 !text-[9px]">
            {{ item.severity }}
          </Badge>

          <Badge
            v-if="planNote"
            :variant="planNote.warn ? 'warning' : 'secondary'"
            class="!px-1 !py-0 !text-[9px]"
          >
            {{ planNote.text }}
          </Badge>

          <span
            v-if="!cocked && entry?.nextStep"
            class="max-w-[140px] truncate text-[10px] text-amber-600 dark:text-amber-400"
            :title="`回来先做：${entry.nextStep}`"
          >
            ↳ {{ entry.nextStep }}
          </span>
        </div>
      </div>

      <!-- Right Controls: Mode-specific + Cocked Strip Trigger -->
      <div class="flex shrink-0 items-center gap-1" @click.stop>
        <!-- One-click Cock / Uncock button -->
        <Tooltip :content="cocked ? '已微错位（歪斜锚点）：点击归位' : '微错位（Cock Strip）：保留断点，切回秒续'">
          <Button
            variant="ghost"
            size="icon-sm"
            :icon="cocked ? 'i-lucide-bookmark-check' : 'i-lucide-corner-up-right'"
            class="!h-6 !w-6 transition-opacity"
            :class="
              cocked
                ? '!text-amber-600 opacity-100 hover:!bg-amber-500/15 dark:!text-amber-400'
                : 'opacity-0 group-hover:opacity-70 hover:!opacity-100'
            "
            @click="handleToggleCock"
          />
        </Tooltip>

        <!-- Backlog Mode -->
        <template v-if="mode === 'backlog'">
          <Tooltip content="在 AITOP 打开原详情页">
            <Button
              variant="ghost"
              size="icon-sm"
              icon="i-lucide-external-link"
              class="!h-6 !w-6 opacity-0 transition-opacity group-hover:opacity-65 hover:!opacity-100"
              @click="emit('openExternal')"
            />
          </Tooltip>

          <span
            class="font-mono text-[11px] tabular-nums"
            :class="remaining === null ? 'text-amber-600 dark:text-amber-400' : 'opacity-60'"
          >
            {{ remaining !== null ? `${remaining}h` : '无估时' }}
          </span>

          <Tooltip :content="`排入 ${targetDateLabel ?? '选中日'}`">
            <Button
              variant="secondary"
              size="icon-sm"
              icon="i-lucide-plus"
              class="!h-6 !w-6 !rounded-md opacity-75 transition-opacity group-hover:opacity-100"
              @click="emit('plan')"
            />
          </Tooltip>
        </template>

        <!-- Active (Day Execution) Mode -->
        <template v-else>
          <Button
            v-if="statusBlocked"
            variant="secondary"
            size="sm"
            icon="i-lucide-git-branch"
            class="!h-6 !rounded-md !border-amber-300/80 !bg-amber-50 !px-1.5 !text-[10px] !text-amber-700 dark:!border-amber-500/35 dark:!bg-amber-500/15 dark:!text-amber-300"
            @click="emit('transition')"
          >
            扭状态
          </Button>

          <div class="flex items-center rounded-lg border border-slate-200/90 bg-slate-50/80 p-0.5 dark:border-white/[0.08] dark:bg-black/20">
            <button
              type="button"
              class="flex h-5 w-5 items-center justify-center rounded-md text-slate-600 hover:bg-white hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/10"
              title="减少 0.5h"
              @click="emit('log', -0.5)"
            >
              <i class="i-lucide-minus h-3 w-3" />
            </button>
            <span
              class="w-10 text-center font-mono text-[11px] font-semibold tabular-nums"
              :class="hasWriteDiff ? 'text-indigo-600 dark:text-indigo-300' : ''"
              :title="`本地 ${localHours ?? 0}h / AITOP ${remoteHours ?? 0}h`"
            >
              {{ localHours ?? 0 }}h
            </span>
            <button
              type="button"
              class="flex h-5 w-5 items-center justify-center rounded-md text-slate-600 hover:bg-white hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/10"
              title="增加 0.5h"
              @click="emit('log', 0.5)"
            >
              <i class="i-lucide-plus h-3 w-3" />
            </button>
          </div>

          <Tooltip
            v-if="hasWriteDiff"
            :content="writeCheck?.ok ? `写回 ${localHours}h 到 AITOP` : writeCheck?.reason ?? '当前不可写回'"
          >
            <Button
              variant="primary"
              size="sm"
              icon="i-lucide-cloud-upload"
              class="!h-6 !rounded-md !px-1.5 !text-[10px]"
              :disabled="writing || !writeCheck?.ok"
              @click="emit('write')"
            >
              {{ writing ? '…' : '写回' }}
            </Button>
          </Tooltip>

          <Tooltip v-else-if="entry" content="移出当日排期">
            <Button
              variant="ghost"
              size="icon-sm"
              icon="i-lucide-x"
              class="!h-6 !w-6 opacity-0 transition-opacity group-hover:opacity-70 hover:!opacity-100"
              @click="emit('unplan')"
            />
          </Tooltip>
        </template>
      </div>
    </div>

    <!-- Inline Micro I-PASS Breakpoint Card (When Cocked) -->
    <div
      v-if="cocked"
      class="mt-1.5 border-t border-amber-300/50 pt-1.5 pl-6 dark:border-amber-400/20"
      @click.stop
    >
      <!-- Inline Edit Mode (<10s zero-modal) -->
      <div v-if="editingIp" class="space-y-1">
        <div class="flex items-center gap-1">
          <Input
            v-model="draftNextAction"
            placeholder="回来第一件事（Next Action，回车保存）"
            class="!h-6 flex-1 !rounded-md !text-[11px]"
            @keydown.enter.prevent="saveInlineEdit"
            @keydown.esc.prevent="cancelInlineEdit"
          />
          <Tooltip content="添加 If-Then 应急预案（可选）">
            <Button
              variant="ghost"
              size="icon-sm"
              icon="i-lucide-git-fork"
              class="!h-6 !w-6 shrink-0"
              :class="showIfThenInput ? '!text-amber-600 dark:!text-amber-400' : 'opacity-65'"
              @click="showIfThenInput = !showIfThenInput"
            />
          </Tooltip>
          <Button
            variant="primary"
            size="sm"
            icon="i-lucide-check"
            class="!h-6 shrink-0 !rounded-md !px-1.5 !text-[10px]"
            @click="saveInlineEdit"
          >
            存
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            icon="i-lucide-x"
            class="!h-6 !w-6 shrink-0"
            @click="cancelInlineEdit"
          />
        </div>
        <Input
          v-if="showIfThenInput"
          v-model="draftIfThen"
          placeholder="If-Then（可选）：若遇到阻塞，则先…"
          class="!h-6 !rounded-md !text-[10px]"
          @keydown.enter.prevent="saveInlineEdit"
          @keydown.esc.prevent="cancelInlineEdit"
        />
      </div>

      <!-- Inline Read / Highlight Pointer Mode -->
      <div v-else class="flex items-center justify-between gap-1.5">
        <button
          type="button"
          class="flex min-w-0 flex-1 items-center gap-1 rounded px-1 py-0.5 text-left text-[11px] transition-colors hover:bg-amber-500/10"
          title="点击原地编辑 Next Action / If-Then"
          @click="openInlineEdit"
        >
          <i class="i-lucide-corner-down-right h-3 w-3 shrink-0 text-amber-600 dark:text-amber-400" />
          <span
            v-if="displayNextAction"
            class="truncate font-medium text-amber-800 dark:text-amber-200"
          >
            {{ displayNextAction }}
          </span>
          <span v-else class="truncate text-amber-700/70 italic dark:text-amber-300/70">
            点击写 1 行回来先做什么…
          </span>
          <span
            v-if="displayIfThen"
            class="hidden shrink-0 rounded bg-amber-500/15 px-1 py-0.5 text-[9px] text-amber-700 sm:inline dark:text-amber-300"
            :title="`If-Then：${displayIfThen}`"
          >
            If-Then
          </span>
        </button>

        <Tooltip content="一键归位（取消歪斜锚点）">
          <Button
            variant="ghost"
            size="sm"
            icon="i-lucide-undo-2"
            class="!h-5 shrink-0 !rounded !px-1.5 !text-[10px] !text-amber-700 hover:!bg-amber-500/15 dark:!text-amber-300"
            @click="handleUncock"
          >
            归位
          </Button>
        </Tooltip>
      </div>

      <!-- Soft limit (>3) friendly non-blocking hint -->
      <div
        v-if="softLimitTip"
        class="mt-1 flex items-center gap-1 text-[10px] text-amber-700 dark:text-amber-300"
      >
        <i class="i-lucide-info h-3 w-3 shrink-0" />
        <span class="truncate">{{ softLimitTip }}</span>
      </div>
    </div>
  </div>
</template>
