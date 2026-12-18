<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import dayjs from 'dayjs';
import { Button, Kbd, Tooltip } from '@/components/ui';
import { GOAL } from '@/services/aitop/goal';
import type { DayLoad } from '@/services/aitop/plan';
import type { DayItem } from '@/types/aitop';
import type {
  DayContextSwitchInfo,
  GhostDayProjection,
  GhostProbeResult,
} from '../composables/useBoardPlan';

const props = defineProps<{
  days: string[];
  loads: Record<string, DayLoad>;
  dayItems?: Record<string, DayItem[]>;
  gaps: Record<string, number>;
  interrupts: Record<string, number>;
  restDays: string[];
  selected: string;
  todayStr: string;
  /** 可选：每日上下文切换税（同日 >3 个异构上下文计 0.5h） */
  contextSwitchTaxByDay?: Record<string, DayContextSwitchInfo>;
  /** 可选：Factorio Ghost 沙盒预演结果（未来 5~7 日水位形变） */
  ghostPreview?: GhostProbeResult | null;
  /** 可选：当前 Ghost 预演的任务标题/Key */
  ghostLabel?: string | null;
  /** 可选：当前 Ghost 预演的目标日期 */
  ghostTargetDate?: string | null;
}>();

const emit = defineEmits<{
  (e: 'select', date: string): void;
  (e: 'shiftWeek', delta: number): void;
  (e: 'goToday'): void;
  (e: 'toggleRest'): void;
  (e: 'dropItem', payload: { objectId: string; date: string }): void;
  (e: 'dragHoverDate', payload: { date: string; objectId?: string } | null): void;
  (e: 'confirmGhost'): void;
  (e: 'cancelGhost'): void;
}>();

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const PLANNABLE_PCT = (GOAL.dailyPlannableHours / GOAL.dailyMax) * 100; // 70%
const BUFFER_END_PCT = (GOAL.dailyHours / GOAL.dailyMax) * 100; // 80%
const SWITCH_TAX_HATCH_STYLE =
  'repeating-linear-gradient(-45deg, rgba(244, 63, 94, 0.58) 0 3px, rgba(148, 163, 184, 0.42) 3px 6px)';

const dragOverDate = ref<string | null>(null);

const isToday = (d: string) => d === props.todayStr;
const isSelected = (d: string) => d === props.selected;
const isRest = (d: string) => props.restDays.includes(d);
const load = (d: string) => props.loads[d];

const ghostByDate = computed<Record<string, GhostDayProjection>>(() => {
  if (!props.ghostPreview?.days?.length) return {};
  return Object.fromEntries(props.ghostPreview.days.map((day) => [day.date, day]));
});

const hasActiveGhost = computed(() => Boolean(props.ghostPreview?.days?.length));

const switchTaxOf = (d: string): DayContextSwitchInfo | undefined => props.contextSwitchTaxByDay?.[d];
const ghostOf = (d: string): GhostDayProjection | undefined => ghostByDate.value[d];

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

const ghostDeltaPct = (d: string) => {
  const g = ghostOf(d);
  if (!g || g.deltaPlanned <= 0) return 0;
  const used = defectPct(d) + taskPct(d);
  return Math.max(0, Math.min(100 - used, (g.deltaPlanned / GOAL.dailyMax) * 100));
};

const switchTaxPct = (d: string) => {
  if (isRest(d)) return 0;
  const g = ghostOf(d);
  const taxHours = g ? g.switchTaxHours : (switchTaxOf(d)?.taxHours ?? 0);
  if (taxHours <= 0) return 0;
  const used = defectPct(d) + taskPct(d) + ghostDeltaPct(d);
  return Math.max(0, Math.min(100 - used, (taxHours / GOAL.dailyMax) * 100));
};

const switchTaxTooltip = (d: string): string => {
  const info = switchTaxOf(d);
  const g = ghostOf(d);
  const count = g ? g.contextCount : (info?.contextCount ?? 0);
  const tax = g ? g.switchTaxHours : (info?.taxHours ?? 0);
  const names = info?.contexts?.slice(0, 4).join(' / ');
  return `同日 ${count} 个异构上下文（>3），计 +${tax}h 切换损耗${names ? `：${names}` : ''}`;
};

const dayDisplayHours = (d: string): number => {
  const g = ghostOf(d);
  if (g) return g.afterPlanned;
  return load(d)?.planned ?? 0;
};

const dayHoursToneClass = (d: string): string => {
  const g = ghostOf(d);
  if (g) {
    if (g.level === 'over') return 'font-semibold text-rose-600 dark:text-rose-400';
    if (g.level === 'stretch' || g.level === 'buffer') return 'font-semibold text-amber-600 dark:text-amber-400';
    return 'text-indigo-600 dark:text-indigo-300';
  }
  if (load(d)?.over) return 'font-semibold text-rose-600 dark:text-rose-400';
  if ((load(d)?.planned ?? 0) > GOAL.dailyPlannableHours) return 'font-semibold text-amber-600 dark:text-amber-400';
  return 'opacity-65';
};

function onDragOver(date: string, e: DragEvent) {
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  if (dragOverDate.value !== date) {
    dragOverDate.value = date;
    const objectId = e.dataTransfer?.getData('text/plain') || undefined;
    emit('dragHoverDate', { date, objectId });
  }
}

function onDragLeave(date: string) {
  if (dragOverDate.value === date) {
    dragOverDate.value = null;
    emit('dragHoverDate', null);
  }
}

function onDrop(date: string, e: DragEvent) {
  e.preventDefault();
  dragOverDate.value = null;
  emit('dragHoverDate', null);
  const objectId = e.dataTransfer?.getData('text/plain');
  if (objectId) emit('dropItem', { objectId, date });
}

// Ghost 沙盒键盘快捷键：Enter 确认落盘、Esc 零成本撤销
function onGlobalKeydown(e: KeyboardEvent) {
  if (!hasActiveGhost.value) return;
  const target = e.target as HTMLElement | null;
  const tag = target?.tagName?.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || target?.isContentEditable) return;

  if (e.key === 'Enter') {
    e.preventDefault();
    emit('confirmGhost');
  } else if (e.key === 'Escape') {
    e.preventDefault();
    emit('cancelGhost');
  }
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onGlobalKeydown);
  }
});

onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onGlobalKeydown);
  }
});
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

      <div class="flex items-center gap-2">
        <!-- Legend for 7h / 1h buffer / 10h cap -->
        <span class="hidden items-center gap-1.5 text-[10px] text-slate-400 tabular-nums md:inline-flex dark:text-slate-500">
          <span>{{ GOAL.dailyPlannableHours }}h 基准</span>
          <span>·</span>
          <span>{{ GOAL.interruptBufferHours }}h 缓冲</span>
          <span>·</span>
          <span>{{ GOAL.dailyMax }}h 上限</span>
        </span>

        <Tooltip :content="isRest(selected) ? '恢复选中日为工作日' : '将选中日标记为休息日（不排活）'">
          <Button
            variant="ghost"
            size="sm"
            :icon="isRest(selected) ? 'i-lucide-sun' : 'i-lucide-moon'"
            class="!h-5 !rounded-md !px-1.5 !text-[10px] opacity-75 hover:!opacity-100"
            @click="emit('toggleRest')"
          >
            {{ isRest(selected) ? '取消休息' : '设休息' }}
          </Button>
        </Tooltip>
      </div>
    </div>

    <!-- Factorio Ghost Sandbox Probe Bar (Only visible during preview) -->
    <div
      v-if="hasActiveGhost && ghostPreview"
      class="mb-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1 text-[11px]"
      :class="
        ghostPreview.hasOverflow
          ? 'border-rose-400/60 bg-rose-50/80 text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/12 dark:text-rose-200'
          : ghostPreview.hasSwitchTax
            ? 'border-amber-400/60 bg-amber-50/80 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/12 dark:text-amber-200'
            : 'border-indigo-400/50 bg-indigo-50/80 text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-500/12 dark:text-indigo-200'
      "
    >
      <div class="flex min-w-0 items-center gap-1.5">
        <i class="i-lucide-ghost h-3.5 w-3.5 shrink-0" />
        <span class="truncate font-medium">
          Ghost 预演{{ ghostLabel ? `：${ghostLabel}` : '' }}
        </span>
        <span class="shrink-0 font-mono text-[10px] tabular-nums opacity-85">
          峰值 {{ ghostPreview.maxEffectiveLoad }}h
        </span>
        <span
          v-if="ghostPreview.hasOverflow"
          class="shrink-0 rounded bg-rose-500/15 px-1 py-0.5 text-[10px] font-semibold"
        >
          超 {{ GOAL.dailyMax }}h 冲突
        </span>
        <span
          v-else-if="ghostPreview.hasSwitchTax"
          class="shrink-0 rounded bg-amber-500/15 px-1 py-0.5 text-[10px] font-semibold"
        >
          触发 +0.5h 切换税
        </span>
      </div>

      <div class="flex shrink-0 items-center gap-1.5">
        <Button
          variant="primary"
          size="sm"
          icon="i-lucide-check"
          class="!h-5 !rounded !px-1.5 !text-[10px]"
          @click="emit('confirmGhost')"
        >
          确认落盘 <Kbd class="ml-0.5 !border-white/30 !bg-white/15 !text-[8px] !text-white">Enter</Kbd>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          icon="i-lucide-x"
          class="!h-5 !rounded !px-1.5 !text-[10px]"
          @click="emit('cancelGhost')"
        >
          撤销 <Kbd class="ml-0.5 !text-[8px] opacity-75">Esc</Kbd>
        </Button>
      </div>
    </div>

    <!-- 7 Sleek Tactile Day Pills -->
    <div class="grid grid-cols-7 gap-1">
      <button
        v-for="(d, idx) in days"
        :key="d"
        type="button"
        class="group relative flex flex-col rounded-lg border px-1.5 py-1 text-left transition-all duration-150 focus:outline-none"
        :class="[
          dragOverDate === d || ghostTargetDate === d
            ? ghostOf(d)?.level === 'over'
              ? 'scale-[1.02] border-rose-500 bg-rose-500/12 ring-2 ring-rose-500/35'
              : 'scale-[1.02] border-indigo-500 bg-indigo-500/15 ring-2 ring-indigo-500/35'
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
          <div class="flex items-center gap-0.5 font-mono text-[9px] tabular-nums">
            <span :class="dayHoursToneClass(d)">
              {{ isRest(d) ? '休' : `${dayDisplayHours(d)}h` }}
            </span>
            <span
              v-if="ghostOf(d) && ghostOf(d)!.deltaPlanned > 0"
              class="font-semibold text-indigo-600 dark:text-indigo-300"
            >
              +{{ ghostOf(d)!.deltaPlanned }}
            </span>
          </div>
        </div>

        <!-- Stacked Capacity Bar: 7h Baseline + 1h Buffer Slot + 10h Cap + Ghost Projection + Switch Tax Hatch -->
        <div class="relative mt-1 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/10">
          <!-- 1h Interrupt Buffer Slot Background (70% ~ 80%) -->
          <span
            v-if="!isRest(d)"
            class="pointer-events-none absolute inset-y-0 bg-amber-400/20 dark:bg-amber-300/15"
            :style="{ left: `${PLANNABLE_PCT}%`, width: `${BUFFER_END_PCT - PLANNABLE_PCT}%` }"
          />

          <!-- Defect & Task Actual Planned Segments -->
          <div
            class="relative z-10 h-full bg-rose-500 transition-all duration-150"
            :style="{ width: `${defectPct(d)}%` }"
          />
          <div
            class="relative z-10 h-full bg-indigo-500 transition-all duration-150"
            :style="{ width: `${taskPct(d)}%` }"
          />

          <!-- Factorio Ghost Translucent Projection Block -->
          <div
            v-if="ghostDeltaPct(d) > 0"
            class="relative z-10 h-full border-r border-dashed transition-all duration-100"
            :class="
              ghostOf(d)?.level === 'over'
                ? 'border-rose-600 bg-rose-500/45'
                : ghostOf(d)?.level === 'stretch' || ghostOf(d)?.level === 'buffer'
                  ? 'border-amber-600 bg-amber-400/50'
                  : 'border-indigo-600 bg-indigo-400/45'
            "
            :style="{ width: `${ghostDeltaPct(d)}%` }"
          />

          <!-- Context Switch Tax 0.5h Diagonal Hatch Segment (>3 contexts) -->
          <Tooltip v-if="switchTaxPct(d) > 0" :content="switchTaxTooltip(d)">
            <div
              class="relative z-20 h-full shrink-0 transition-all duration-150"
              :style="{
                width: `${switchTaxPct(d)}%`,
                backgroundImage: SWITCH_TAX_HATCH_STYLE,
              }"
            />
          </Tooltip>

          <!-- 7h Plannable Baseline Tick -->
          <span
            v-if="!isRest(d)"
            class="pointer-events-none absolute inset-y-0 z-20 w-px bg-slate-500/75 dark:bg-white/60"
            :style="{ left: `${PLANNABLE_PCT}%` }"
          />
          <!-- 8h Benchmark / Buffer End Tick -->
          <span
            v-if="!isRest(d)"
            class="pointer-events-none absolute inset-y-0 z-20 w-px bg-amber-500/70 dark:bg-amber-300/60"
            :style="{ left: `${BUFFER_END_PCT}%` }"
          />
        </div>
      </button>
    </div>
  </div>
</template>
