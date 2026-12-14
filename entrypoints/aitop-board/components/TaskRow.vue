<script lang="ts" setup>
import { computed } from 'vue';
import { Badge, Button, Tooltip } from '@/components/ui';
import type { AitopItem, PlanEntry } from '@/types/aitop';
import { isDefect } from '@/services/aitop/plan';
import { remainingHours } from '@/services/aitop/goal';
import type { WriteCheck } from '@/services/aitop/writable';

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
}>();

const remaining = computed(() => remainingHours(props.item));
const defect = computed(() => isDefect(props.item));
const hasWriteDiff = computed(
  () => props.mode === 'active' && (props.localHours ?? 0) > 0 && props.localHours !== props.remoteHours,
);

const severityTone = computed(() =>
  props.item.severity === '致命' ? 'destructive' : props.item.severity === '严重' ? 'warning' : null,
);

function onDragStart(e: DragEvent) {
  if (!e.dataTransfer) return;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', props.item.objectId);
}
</script>

<template>
  <div
    draggable="true"
    role="button"
    tabindex="0"
    class="group relative flex cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 transition-all duration-150 focus:outline-none"
    :class="[
      selected
        ? 'border-indigo-500/80 bg-indigo-500/[0.07] shadow-xs dark:border-indigo-400/70 dark:bg-indigo-500/[0.14]'
        : 'border-transparent bg-white/80 hover:border-slate-200/90 hover:bg-white dark:bg-[#171433]/75 dark:hover:border-white/[0.12] dark:hover:bg-[#1b173c]',
    ]"
    @click="emit('select')"
    @keydown.enter.self="emit('select')"
    @dragstart="onDragStart"
  >
    <!-- Active selection indicator bar -->
    <span
      v-if="selected"
      class="absolute bottom-2 left-0 top-2 w-[3px] rounded-r-full bg-indigo-500 dark:bg-indigo-400"
    />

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

    <!-- Main Content: 2 ultra-clean lines max -->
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
          v-if="entry?.nextStep"
          class="max-w-[140px] truncate text-[10px] text-amber-600 dark:text-amber-400"
          :title="`回来先做：${entry.nextStep}`"
        >
          ↳ {{ entry.nextStep }}
        </span>
      </div>
    </div>

    <!-- Right Controls: Mode-specific -->
    <div class="flex shrink-0 items-center gap-1.5" @click.stop>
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
</template>
