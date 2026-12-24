<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import dayjs from 'dayjs';
import { Badge, Button, DatePicker, DateRangePicker, HoursInput, Progress, Tooltip } from '@/components/ui';
import type { AitopItem } from '@/types/aitop';
import { isClosed, isDefect } from '@/services/aitop/plan';
import type { WriteCheck } from '@/services/aitop/writable';

const props = defineProps<{
  item: AitopItem;
  selectedDate: string;
  todayStr: string;
  localHoursOfDate: (date: string) => number;
  writeCheckOfDate: (date: string, hours: number) => WriteCheck;
  isWritingDate: (date: string) => boolean;
  savingDates?: boolean;
  statusBlocked?: boolean;
  requiredStatus?: string;
}>();

const emit = defineEmits<{
  (
    e: 'saveDates',
    payload: {
      planStart?: string;
      planEnd?: string;
      planHours?: number | null;
      actualStart?: string;
      actualEnd?: string;
    },
  ): void;
  (e: 'setLocalHours', payload: { date: string; hours: number }): void;
  (e: 'writeDateHours', payload: { date: string; hours: number }): void;
  (e: 'clearDateHours', date: string): void;
  (e: 'transition'): void;
}>();

// === 1. Plan & Actual Dates Editor ===
const draftPlanStart = ref('');
const draftPlanEnd = ref('');
const draftPlanHours = ref<string | number>('');
const draftActualStart = ref('');
const draftActualEnd = ref('');
const confirmingClearDate = ref<string | null>(null);
let clearDateTimer: ReturnType<typeof setTimeout> | null = null;

function syncDraftsFromItem() {
  draftPlanStart.value = props.item.planStart ?? '';
  draftPlanEnd.value = props.item.planEnd ?? '';
  draftPlanHours.value = props.item.planHours != null ? String(props.item.planHours) : '';
  draftActualStart.value = props.item.actualStart ?? '';
  draftActualEnd.value = props.item.actualEnd ?? '';
}

watch(
  () => props.item.objectId,
  () => {
    syncDraftsFromItem();
    confirmingClearDate.value = null;
  },
  { immediate: true },
);

watch(
  () => [
    props.item.planStart,
    props.item.planEnd,
    props.item.planHours,
    props.item.actualStart,
    props.item.actualEnd,
  ],
  () => {
    if (!datesDirty.value) syncDraftsFromItem();
  },
);

const datesDirty = computed(() => {
  return (
    draftActualStart.value !== (props.item.actualStart ?? '') ||
    draftActualEnd.value !== (props.item.actualEnd ?? '')
  );
});

function submitDates() {
  const payload: {
    actualStart?: string;
    actualEnd?: string;
  } = {};

  const safeActualEnd =
    draftActualEnd.value && draftActualStart.value && draftActualEnd.value < draftActualStart.value
      ? draftActualStart.value
      : draftActualEnd.value;
  if (draftActualStart.value !== (props.item.actualStart ?? '')) {
    payload.actualStart = draftActualStart.value;
  }
  if (safeActualEnd !== (props.item.actualEnd ?? '')) {
    payload.actualEnd = safeActualEnd;
  }

  if (Object.keys(payload).length === 0) return;
  emit('saveDates', payload);
}

// === 2. Daily Man-Hours Ledger (AITOP Native Style + Direct Input) ===
const extraDate = ref(props.todayStr);
const extraHours = ref('1');
const showAddRow = ref(false);

function handleClearDateClick(date: string) {
  if (confirmingClearDate.value !== date) {
    confirmingClearDate.value = date;
    if (clearDateTimer) clearTimeout(clearDateTimer);
    clearDateTimer = setTimeout(() => {
      confirmingClearDate.value = null;
    }, 3000);
    return;
  }
  confirmingClearDate.value = null;
  if (clearDateTimer) clearTimeout(clearDateTimer);
  emit('clearDateHours', date);
}

const remoteByDate = computed(() => {
  const map = new Map<string, number>();
  for (const r of props.item.manHours ?? []) {
    if (r.workDate && r.hours > 0) map.set(r.workDate, r.hours);
  }
  return map;
});

const dailyRows = computed(() => {
  const dates = new Set<string>();
  for (const r of props.item.manHours ?? []) {
    if (r.workDate && r.hours > 0) dates.add(r.workDate);
  }
  if (props.selectedDate <= props.todayStr) dates.add(props.selectedDate);
  if (props.todayStr) dates.add(props.todayStr);

  return [...dates]
    .sort((a, b) => b.localeCompare(a))
    .map((date) => {
      const remote = remoteByDate.value.get(date) ?? 0;
      const local = props.localHoursOfDate(date);
      const effective = local > 0 ? local : remote;
      const isFuture = date > props.todayStr;
      const check = props.writeCheckOfDate(date, effective);
      return {
        date,
        remote,
        local,
        effective,
        isFuture,
        dirty: local > 0 && local !== remote,
        check,
        writing: props.isWritingDate(date),
      };
    });
});

const totalLogged = computed(() => {
  const sum = dailyRows.value.reduce((acc, r) => acc + Math.max(r.remote, r.local), 0);
  const base = Math.max(sum, props.item.doneHours ?? 0);
  return Math.round(base * 10) / 10;
});

const estimateHours = computed(() => props.item.planHours ?? props.item.aiHours ?? 0);
const progressPct = computed(() =>
  estimateHours.value > 0 ? Math.min(100, Math.round((totalLogged.value / estimateHours.value) * 100)) : 0,
);
const looksDone = computed(
  () => !isClosed(props.item) && totalLogged.value > 0 && (estimateHours.value <= 0 || totalLogged.value >= estimateHours.value),
);

function onHoursInput(date: string, raw: string) {
  const v = Number(raw);
  if (!Number.isFinite(v)) return;
  const clamped = Math.max(0, Math.min(12, Math.round(v * 10) / 10));
  emit('setLocalHours', { date, hours: clamped });
}

function stepHours(date: string, current: number, delta: number) {
  const next = Math.max(0, Math.min(12, Math.round((current + delta) * 10) / 10));
  emit('setLocalHours', { date, hours: next });
}

function submitExtraDate() {
  if (!extraDate.value || extraDate.value > props.todayStr) return;
  const h = Number(extraHours.value);
  if (!Number.isFinite(h) || h <= 0 || h > 12) return;
  const rounded = Math.round(h * 10) / 10;
  emit('setLocalHours', { date: extraDate.value, hours: rounded });
  emit('writeDateHours', { date: extraDate.value, hours: rounded });
  showAddRow.value = false;
}
</script>

<template>
  <div class="space-y-3">
    <!-- Block 1: Plan & Actual Schedule (Directly Editable & Syncs to AITOP) -->
    <div class="rounded-xl border border-slate-200/80 bg-white/90 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
      <div class="mb-2 flex items-center justify-between gap-2">
        <span class="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
          <i class="i-lucide-calendar-clock h-3.5 w-3.5 text-indigo-500" />
          <span>计划与实际时间（直写 AITOP）</span>
        </span>
        <div class="flex items-center gap-1">
          <Button
            v-if="datesDirty"
            variant="ghost"
            size="sm"
            class="!h-6 !px-1.5 !text-[10.5px]"
            @click="syncDraftsFromItem"
          >
            重置
          </Button>
          <Button
            v-if="datesDirty"
            variant="primary"
            size="sm"
            icon="i-lucide-cloud-upload"
            class="!h-6 !rounded-md !px-2 !text-[10.5px]"
            :disabled="savingDates"
            @click="submitDates"
          >
            {{ savingDates ? '保存中…' : '保存写回' }}
          </Button>
        </div>
      </div>

      <div class="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div>
          <label class="mb-1 flex items-center gap-1.5 text-[10.5px] opacity-60">
            <span>计划起止日期</span>
            <span class="rounded bg-slate-200/70 px-1 py-0 text-[9.5px] dark:bg-white/10">只读</span>
          </label>
          <div class="flex h-7 items-center gap-1.5 rounded-lg border border-slate-200/70 bg-slate-100/70 px-2.5 font-mono text-[11px] text-slate-600 tabular-nums dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-slate-300">
            <i class="i-lucide-calendar h-3 w-3 shrink-0 opacity-50" />
            <span class="truncate">
              {{ item.planStart || item.planEnd ? `${item.planStart || '-'} → ${item.planEnd || '-'}` : '未设置' }}
            </span>
          </div>
        </div>
        <div>
          <label class="mb-1 flex items-center gap-1.5 text-[10.5px] opacity-60">
            <span>计划用时 (h)</span>
            <span class="rounded bg-slate-200/70 px-1 py-0 text-[9.5px] dark:bg-white/10">只读</span>
          </label>
          <div class="flex h-7 items-center rounded-lg border border-slate-200/70 bg-slate-100/70 px-2.5 font-mono text-[11px] text-slate-600 tabular-nums dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-slate-300">
            {{ item.planHours != null ? `${item.planHours} h` : '-' }}
          </div>
        </div>
      </div>

      <div class="mt-2">
        <label class="mb-1 flex items-center justify-between text-[10.5px] opacity-60">
          <span>实际起止日期</span>
          <button
            v-if="!draftActualStart && !draftActualEnd"
            type="button"
            class="text-[10px] text-indigo-600 hover:underline dark:text-indigo-300"
            @click="
              draftActualStart = todayStr;
              draftActualEnd = todayStr;
            "
          >
            填今天
          </button>
        </label>
        <DateRangePicker
          :model-value="draftActualStart || draftActualEnd ? [draftActualStart, draftActualEnd] : null"
          start-placeholder="实际开始"
          end-placeholder="实际完成"
          @update:model-value="
            (v) => {
              draftActualStart = v?.[0] ?? '';
              draftActualEnd = v?.[1] ?? '';
            }
          "
        />
      </div>
    </div>

    <!-- Block 2: Daily Man-Hours Ledger (Matches AITOP's Per-Day Table UX) -->
    <div class="rounded-xl border border-slate-200/80 bg-white/90 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
      <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span class="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
            <i class="i-lucide-clock-3 h-3.5 w-3.5 text-indigo-500" />
            <span>完成用时（按天明细）</span>
          </span>
          <Badge
            :variant="totalLogged > 0 ? 'success' : 'secondary'"
            class="font-mono !px-2 !py-0 !text-[10.5px] font-semibold tabular-nums"
          >
            总计 {{ totalLogged }}h{{ estimateHours > 0 ? ` / ${estimateHours}h` : '' }}
          </Badge>
          <Badge v-if="looksDone" variant="indigo" class="!px-1.5 !py-0 !text-[10px]">
            已有工时 · 可收尾
          </Badge>
        </div>

        <div class="flex items-center gap-1.5">
          <Button
            v-if="looksDone"
            variant="primary"
            size="sm"
            icon="i-lucide-check-circle-2"
            class="!h-6 !rounded-md !px-2 !text-[10.5px]"
            @click="emit('transition')"
          >
            标记完成
          </Button>
          <Button
            variant="ghost"
            size="sm"
            icon="i-lucide-plus"
            class="!h-6 !rounded-md !px-2 !text-[10.5px]"
            @click="showAddRow = !showAddRow"
          >
            补录日期
          </Button>
        </div>
      </div>

      <!-- Progress bar + rule hint -->
      <div v-if="estimateHours > 0" class="mb-2.5">
        <Progress :model-value="progressPct" :accent="totalLogged >= estimateHours ? 'green' : 'indigo'" class="!h-1.5" />
      </div>
      <p class="mb-2 text-[10.5px] opacity-55">
        支持 0–12 小时一位小数；同日跨事项合计 ≤ 12h；今日之后不可登记。
      </p>

      <!-- Add Past Date Row -->
      <div
        v-if="showAddRow"
        class="mb-2 flex flex-wrap items-center gap-1.5 rounded-lg border border-indigo-200/80 bg-indigo-50/45 p-2 dark:border-indigo-500/30 dark:bg-indigo-500/10"
      >
        <DatePicker
          v-model="extraDate"
          :max="todayStr"
          :clearable="false"
          class="!w-[144px]"
        />
        <HoursInput
          v-model="extraHours"
          size="sm"
          :step="0.1"
          :min="0.1"
          :max="12"
          :show-unit="false"
          aria-label="补录工时"
        />
        <span class="text-[11px] opacity-65">小时</span>
        <Button variant="primary" size="sm" class="ml-auto !h-7 !px-2.5 !text-[11px]" @click="submitExtraDate">
          写入 AITOP
        </Button>
      </div>

      <!-- Per-Day Rows -->
      <div class="divide-y divide-slate-200/60 rounded-lg border border-slate-200/75 dark:divide-white/[0.06] dark:border-white/[0.08]">
        <div
          v-for="row in dailyRows"
          :key="row.date"
          class="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 text-xs"
          :class="row.date === selectedDate ? 'bg-indigo-500/[0.04] dark:bg-indigo-500/[0.08]' : ''"
        >
          <div class="flex items-center gap-1.5 font-mono text-[11.5px] tabular-nums">
            <span class="font-medium">{{ row.date }}</span>
            <Badge v-if="row.date === todayStr" variant="indigo" class="!px-1 !py-0 !text-[9px]">今天</Badge>
            <span v-if="row.remote > 0" class="text-[10px] text-emerald-600 dark:text-emerald-400">
              AITOP {{ row.remote }}h
            </span>
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            <!-- Quick Hour Presets -->
            <div class="hidden items-center gap-0.5 sm:flex">
              <button
                v-for="preset in [0.5, 1, 2, 4]"
                :key="preset"
                type="button"
                :disabled="row.isFuture"
                class="rounded px-1.5 py-0.5 font-mono text-[10.5px] transition-colors disabled:opacity-30"
                :class="
                  row.effective === preset
                    ? 'bg-indigo-500 font-semibold text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-indigo-500/12 hover:text-indigo-700 dark:bg-white/[0.06] dark:text-slate-300'
                "
                @click="onHoursInput(row.date, String(preset))"
              >
                {{ preset }}
              </button>
            </div>

            <!-- Global HoursInput (0.1 precision) -->
            <HoursInput
              :model-value="row.effective"
              size="sm"
              :step="0.1"
              :min="0"
              :max="12"
              :disabled="row.isFuture"
              aria-label="当日工时"
              @update:model-value="(h) => emit('setLocalHours', { date: row.date, hours: h })"
            />

            <Button
              v-if="statusBlocked && row.effective > 0 && row.effective !== row.remote"
              variant="secondary"
              size="sm"
              class="!h-6 !border-amber-300 !bg-amber-50 !px-2 !text-[10px] !text-amber-700 dark:!border-amber-500/35 dark:!bg-amber-500/15 dark:!text-amber-300"
              @click="emit('transition')"
            >
              先推进→{{ requiredStatus ?? '处理中' }}
            </Button>

            <Tooltip
              v-else-if="row.effective > 0 && row.effective !== row.remote"
              :content="row.check.ok ? `写回 ${row.effective}h 到 AITOP` : (row.check.reason ?? '不可写回')"
            >
              <Button
                variant="primary"
                size="sm"
                class="!h-6 !rounded-md !px-2 !text-[10px]"
                :disabled="!row.check.ok || row.writing"
                @click="emit('writeDateHours', { date: row.date, hours: row.effective })"
              >
                {{ row.writing ? '…' : '写回' }}
              </Button>
            </Tooltip>

            <Tooltip v-if="row.remote > 0" content="清除该日 AITOP 已登工时">
              <Button
                v-if="confirmingClearDate === row.date"
                variant="destructive"
                size="sm"
                class="!h-6 !rounded-md !px-1.5 !text-[10px]"
                :disabled="row.writing"
                @click="handleClearDateClick(row.date)"
              >
                确认清除?
              </Button>
              <Button
                v-else
                variant="ghost"
                size="icon-sm"
                icon="i-lucide-trash-2"
                class="!h-6 !w-6 opacity-50 hover:!text-rose-500 hover:opacity-100"
                :disabled="row.writing"
                @click="handleClearDateClick(row.date)"
              />
            </Tooltip>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
