<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import dayjs from 'dayjs';
import DOMPurify from 'dompurify';
import { Badge, Button, Empty, Input, Kbd, SegmentedControl, Select, Skeleton, Tooltip } from '@/components/ui';
import type { AitopItem, PlanEntry } from '@/types/aitop';
import { entryActiveDays, entryEndDate, isClosed, isDefect, itemAgeDays } from '@/services/aitop/plan';
import { remainingHours } from '@/services/aitop/goal';
import {
  fetchItemComments,
  fetchItemDetail,
  fetchItemValue,
  itemDetailPageUrl,
  type AitopComment,
  type AitopItemDetail,
} from '@/services/aitop/source';
import { buildAiDevContextPack, loadAitmsExportContext } from '@/services/aitop/aiContextPack';
import type { ReconcileItem, WriteCheck } from '@/services/aitop/writable';
import ScheduleHoursPanel from './ScheduleHoursPanel.vue';

export type InspectorTab = 'detail' | 'reconcile';

const props = defineProps<{
  tab: InspectorTab;
  hideTabBar?: boolean;
  workspaceKey?: string;
  item: AitopItem | null;
  entry?: PlanEntry;
  selectedDate: string;
  todayStr: string;
  tomorrowStr: string;
  localHours: number;
  remoteHours: number;
  localHoursOfDate?: (date: string) => number;
  writeCheck?: WriteCheck;
  writeCheckOfDate?: (date: string, hours: number) => WriteCheck;
  writing?: boolean;
  isWritingDate?: (date: string) => boolean;
  savingPlanHours?: boolean;
  savingSolution?: boolean;
  snoozed?: boolean;
  statusBlocked?: boolean;
  requiredStatus?: string;
  canInterrupt: boolean;
  timerActive?: boolean;
  timerRunning?: boolean;
  timerText?: string;
  reconcileRows: ReconcileItem[];
  hoursAvailable: boolean;
  copied: boolean;
  writingAll: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:tab', v: InspectorTab): void;
  (e: 'plan', date: string): void;
  (e: 'planRange', payload: { startDate: string; endDate: string }): void;
  (e: 'writeSchedule', payload: { startDate: string; endDate: string; hours: number }): void;
  (e: 'unplan'): void;
  (e: 'toggleSnooze'): void;
  (e: 'appetite', hours: number): void;
  (e: 'log', delta: number): void;
  (e: 'setLocalHours', payload: { date: string; hours: number }): void;
  (e: 'write'): void;
  (e: 'writeDateHours', payload: { date: string; hours: number }): void;
  (e: 'clearHours'): void;
  (e: 'clearDateHours', date: string): void;
  (e: 'saveDates', payload: { planStart?: string; planEnd?: string; planHours?: number | null; actualStart?: string; actualEnd?: string }): void;
  (e: 'updatePlanHours', hours: number): void;
  (e: 'updateSolution', solution: string): void;
  (e: 'reason', text: string): void;
  (e: 'transition'): void;
  (e: 'interrupt'): void;
  (e: 'handoff'): void;
  (e: 'openExternal'): void;
  (e: 'toggleTimer'): void;
  (e: 'finishTimer'): void;
  (e: 'startWorking'): void;
  (e: 'copyPending'): void;
  (e: 'writeRow', row: ReconcileItem): void;
  (e: 'dismissRow', row: ReconcileItem): void;
  (e: 'writeAll'): void;
}>();

const gapRows = computed(() => props.reconcileRows.filter((r) => r.gap > 0));
const totalGap = computed(() => Math.round(gapRows.value.reduce((s, r) => s + r.gap, 0) * 10) / 10);
const staleCount = computed(() => gapRows.value.filter((r) => !r.fresh).length);
const writableRows = computed(() => gapRows.value.filter((r) => r.check.ok));

const TAB_OPTIONS = computed(() => [
  { value: 'detail', label: '事项详情', icon: 'i-lucide-layout-panel-left' },
  {
    value: 'reconcile',
    label: gapRows.value.length ? `工时对账 (${gapRows.value.length})` : '工时对账',
    icon: 'i-lucide-scale',
  },
]);

const reasonModel = computed({
  get: () => props.entry?.reason ?? '',
  set: (v: string) => emit('reason', v),
});

const age = computed(() => (props.item && !isClosed(props.item) ? itemAgeDays(props.item) : null));
const remaining = computed(() => (props.item ? remainingHours(props.item) : null));
const severityVariant = computed(() =>
  props.item?.severity === '致命' ? 'destructive' : props.item?.severity === '严重' ? 'warning' : 'secondary',
);

const copiedForAi = ref(false);
const copiedKey = ref(false);
const confirmingClearRemote = ref(false);
let clearRemoteTimer: ReturnType<typeof setTimeout> | null = null;

function handleClearRemoteClick() {
  if (!confirmingClearRemote.value) {
    confirmingClearRemote.value = true;
    if (clearRemoteTimer) clearTimeout(clearRemoteTimer);
    clearRemoteTimer = setTimeout(() => {
      confirmingClearRemote.value = false;
    }, 3000);
    return;
  }
  confirmingClearRemote.value = false;
  if (clearRemoteTimer) clearTimeout(clearRemoteTimer);
  emit('clearHours');
}

watch(
  () => props.item?.objectId,
  () => {
    confirmingClearRemote.value = false;
  },
);

async function copyItemKey(withTitle = false) {
  if (!props.item) return;
  const text = withTitle ? `${props.item.key} ${props.item.name}` : props.item.key;
  try {
    await navigator.clipboard.writeText(text);
    copiedKey.value = true;
    setTimeout(() => (copiedKey.value = false), 1400);
  } catch {}
}

async function copyItemForAi() {
  if (!props.item) return;
  const aitmsContext = await loadAitmsExportContext();
  const text = buildAiDevContextPack({
    item: props.item,
    itemUrl: itemDetailPageUrl(props.workspaceKey ?? '', props.item),
    entry: props.entry,
    detail: detailData.value,
    comments: commentsData.value,
    aitmsContext,
  });
  await navigator.clipboard.writeText(text);
  copiedForAi.value = true;
  setTimeout(() => (copiedForAi.value = false), 1500);
}

const SPAN_OPTIONS = [
  { value: '1', label: '1天' },
  { value: '2', label: '2天' },
  { value: '3', label: '3天' },
  { value: '5', label: '5天' },
];

const APPETITE_OPTIONS = [
  { value: '1', label: '1h' },
  { value: '2', label: '2h' },
  { value: '4', label: '4h' },
  { value: '8', label: '8h' },
  { value: '16', label: '16h' },
];

const WEEKDAY_ZH = ['日', '一', '二', '三', '四', '五', '六'];

function formatDateOptionLabel(d: string): string {
  const prefix = d === props.todayStr ? '今天 ' : d === props.tomorrowStr ? '明天 ' : '';
  return `${prefix}${d.slice(5)} (周${WEEKDAY_ZH[dayjs(d).day()]})`;
}

const DATE_SELECT_OPTIONS = computed(() => {
  const base = dayjs(props.todayStr);
  const set = new Set<string>();
  for (let i = -3; i <= 14; i++) {
    set.add(base.add(i, 'day').format('YYYY-MM-DD'));
  }
  if (props.selectedDate) set.add(props.selectedDate);
  if (props.entry?.date) set.add(props.entry.date);
  if (entryEnd.value) set.add(entryEnd.value);
  return [...set]
    .sort()
    .map((d) => ({ value: d, label: formatDateOptionLabel(d) }));
});

const entryEnd = computed(() => (props.entry ? entryEndDate(props.entry) : ''));
const entryWorkDays = computed(() => (props.entry ? entryActiveDays(props.entry).length : 0));
const entryDailySplit = computed(() =>
  props.entry && entryWorkDays.value > 0
    ? Math.round((props.entry.appetite / entryWorkDays.value) * 10) / 10
    : 0,
);

const currentSpanValue = computed(() => {
  if (!props.entry) return '';
  const diff = dayjs(entryEnd.value).diff(dayjs(props.entry.date), 'day') + 1;
  return ['1', '2', '3', '5'].includes(String(diff)) ? String(diff) : '';
});

const currentAppetiteValue = computed(() => {
  if (!props.entry) return '';
  return ['1', '2', '4', '8', '16'].includes(String(props.entry.appetite)) ? String(props.entry.appetite) : '';
});

function setSpanDays(spanDays: number) {
  if (!props.entry) return;
  const end = dayjs(props.entry.date).add(Math.max(0, spanDays - 1), 'day').format('YYYY-MM-DD');
  emit('planRange', { startDate: props.entry.date, endDate: end });
}

function handleStartDateSelect(val: string) {
  if (!props.entry || !val) return;
  const curEnd = entryEndDate(props.entry);
  emit('planRange', { startDate: val, endDate: curEnd < val ? val : curEnd });
}

function handleEndDateSelect(val: string) {
  if (!props.entry || !val) return;
  emit('planRange', { startDate: props.entry.date, endDate: val < props.entry.date ? props.entry.date : val });
}

const SOLUTION_OPTIONS = [
  { value: '已解决', label: '已解决' },
  { value: '重复缺陷', label: '重复缺陷' },
  { value: '设计如此', label: '设计如此' },
  { value: '无法复现', label: '无法复现' },
  { value: '外部原因', label: '外部原因' },
  { value: '不予解决', label: '不予解决' },
  { value: '延期处理', label: '延期处理' },
  { value: '转需求', label: '转需求' },
];
const solutionDraft = ref('已解决');
const solutionSaveError = ref('');

interface PendingSolutionSave {
  objectId: string;
  targetSolution: string;
  prevDetail: AitopItemDetail | null;
  prevSolution: string;
  prevCacheEntry?: DetailCache;
}
const pendingSolutionSave = ref<PendingSolutionSave | null>(null);

function saveSolutionDraft() {
  if (!solutionDraft.value || !props.item) return;
  const objectId = props.item.objectId;
  const prevCache = detailCache.get(objectId);
  solutionSaveError.value = '';
  pendingSolutionSave.value = {
    objectId,
    targetSolution: solutionDraft.value,
    prevDetail: detailData.value ? { ...detailData.value } : null,
    prevSolution: detailData.value?.solution ?? prevCache?.detail?.solution ?? '已解决',
    prevCacheEntry: prevCache
      ? {
          detail: prevCache.detail ? { ...prevCache.detail } : null,
          comments: [...prevCache.comments],
          error: prevCache.error,
          at: prevCache.at,
        }
      : undefined,
  };
  emit('updateSolution', solutionDraft.value);
}

watch(
  () => props.savingSolution,
  async (saving, prevSaving) => {
    if (!prevSaving || saving || !pendingSolutionSave.value) return;
    const pending = pendingSolutionSave.value;
    pendingSolutionSave.value = null;

    const landed = await fetchItemValue(pending.objectId, 'solution');
    const landedVal = Array.isArray(landed.value) ? landed.value[0] : landed.value;
    const confirmed = landed.ok && String(landedVal ?? '') === pending.targetSolution;

    if (confirmed) {
      const baseDetail = pending.prevDetail ?? detailCache.get(pending.objectId)?.detail ?? null;
      if (baseDetail) {
        const nextDetail: AitopItemDetail = { ...baseDetail, solution: pending.targetSolution };
        if (props.item?.objectId === pending.objectId) {
          detailData.value = nextDetail;
        }
        const existing = detailCache.get(pending.objectId);
        detailCache.set(pending.objectId, {
          detail: nextDetail,
          comments: existing?.comments ?? commentsData.value,
          at: Date.now(),
        });
        writeDetailStore(detailCache);
      }
      solutionSaveError.value = '';
      return;
    }

    // 写回失败或远端未落库：回滚 detailCache 与当前展示并明确提示
    if (pending.prevCacheEntry) {
      detailCache.set(pending.objectId, pending.prevCacheEntry);
    } else {
      detailCache.delete(pending.objectId);
    }
    writeDetailStore(detailCache);

    if (props.item?.objectId === pending.objectId) {
      detailData.value = pending.prevDetail;
      solutionDraft.value = pending.prevSolution || '已解决';
      solutionSaveError.value = '解决方案写回失败或未落库，已回滚本地缓存';
    }
  },
);

// 在线编辑非缺陷计划工时 PlanTime
const editingPlanHours = ref(false);
const planHoursInput = ref('');

function startEditPlanHours() {
  planHoursInput.value = props.item?.planHours != null ? String(props.item.planHours) : '';
  editingPlanHours.value = true;
}

function submitPlanHours() {
  const val = Number(planHoursInput.value);
  if (!Number.isFinite(val) || val < 0) return;
  emit('updatePlanHours', val);
  editingPlanHours.value = false;
}

// 按需加载并持久化缓存 AITOP 事项详情与评论（LRU 最多 50 条，重开插件 0ms 秒开）
type DetailCache = { detail: AitopItemDetail | null; comments: AitopComment[]; error?: string; at?: number };
const DETAIL_CACHE_KEY = 'aitop-board-detail-cache-v3';
const DETAIL_CACHE_MAX = 50;

function readDetailStore(): Map<string, DetailCache> {
  try {
    const raw = localStorage.getItem(DETAIL_CACHE_KEY);
    if (!raw) return new Map();
    const parsed = JSON.parse(raw) as Array<[string, DetailCache]>;
    return Array.isArray(parsed) ? new Map(parsed) : new Map();
  } catch {
    return new Map();
  }
}

function writeDetailStore(map: Map<string, DetailCache>) {
  try {
    const entries = [...map.entries()].slice(-DETAIL_CACHE_MAX);
    localStorage.setItem(DETAIL_CACHE_KEY, JSON.stringify(entries));
  } catch {
    /* localStorage 满时静默降级为内存缓存 */
  }
}

const detailCache = readDetailStore();
const detailLoading = ref(false);
const detailData = ref<AitopItemDetail | null>(null);
const commentsData = ref<AitopComment[]>([]);
const detailError = ref('');

const sortedManHours = computed(() =>
  [...(props.item?.manHours ?? [])]
    .filter((m) => m.hours > 0)
    .sort((a, b) => b.workDate.localeCompare(a.workDate)),
);

const totalRemoteLogged = computed(() => {
  if (props.item?.doneHours != null) return props.item.doneHours;
  const sum = sortedManHours.value.reduce((s, m) => s + m.hours, 0);
  return sum > 0 ? Math.round(sum * 10) / 10 : null;
});

const safeDescriptionHtml = computed(() =>
  detailData.value?.descriptionHtml ? DOMPurify.sanitize(detailData.value.descriptionHtml) : '',
);

const safeComments = computed(() =>
  commentsData.value.map((c) => ({
    ...c,
    safeHtml: DOMPurify.sanitize(c.contentHtml),
  })),
);

const attachments = computed(() => detailData.value?.attachments ?? []);
const imageAttachments = computed(() => attachments.value.filter((a) => a.isImage));
const fileAttachments = computed(() => attachments.value.filter((a) => !a.isImage));
const lightboxImage = ref<{ url: string; name: string } | null>(null);

const scheduleSummaryText = computed(() => {
  if (!props.entry) return '未排期';
  const start = props.entry.date === props.todayStr ? '今天' : props.entry.date === props.tomorrowStr ? '明天' : props.entry.date.slice(5);
  const range = entryEnd.value > props.entry.date ? `${start} ~ ${entryEnd.value.slice(5)}` : start;
  return `${range} · ${entryWorkDays.value}天 · ${props.entry.appetite}h`;
});

function onDescriptionClick(e: MouseEvent) {
  const target = e.target as HTMLElement | null;
  if (target?.tagName === 'IMG') {
    const img = target as HTMLImageElement;
    if (img.src) {
      lightboxImage.value = { url: img.src, name: img.alt || '描述图片' };
    }
  }
}

async function loadRemoteDetail(objectId: string, force = false) {
  editingPlanHours.value = false;
  if (!force && detailCache.has(objectId)) {
    const hit = detailCache.get(objectId)!;
    detailCache.delete(objectId);
    detailCache.set(objectId, hit);
    detailData.value = hit.detail;
    commentsData.value = hit.comments;
    detailError.value = hit.error ?? '';
    solutionDraft.value = hit.detail?.solution || '已解决';
    return;
  }
  detailLoading.value = true;
  detailError.value = '';
  const [dRes, cRes] = await Promise.all([fetchItemDetail(objectId), fetchItemComments(objectId)]);
  if (props.item?.objectId !== objectId) return;
  detailLoading.value = false;
  if (!dRes.ok) {
    detailData.value = null;
    commentsData.value = cRes.comments;
    detailError.value = dRes.error ?? '获取详情失败';
    return;
  }
  detailData.value = dRes.detail ?? null;
  commentsData.value = cRes.comments;
  solutionDraft.value = dRes.detail?.solution || '已解决';
  detailCache.set(objectId, { detail: detailData.value, comments: commentsData.value, at: Date.now() });
  writeDetailStore(detailCache);
}

watch(
  () => props.item?.objectId,
  (id) => {
    solutionSaveError.value = '';
    if (!id) {
      detailData.value = null;
      commentsData.value = [];
      detailError.value = '';
      return;
    }
    void loadRemoteDetail(id);
  },
  { immediate: true },
);
</script>

<template>
  <section
    class="flex h-full min-h-0 flex-col bg-white/85 dark:bg-[#100d24]/85"
  >
    <!-- Unified Single-Row Top Command Bar -->
    <div
      class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/70 px-4 py-2 dark:border-white/[0.07] dark:bg-white/[0.02]"
    >
      <!-- Left: Status + Focus Timer (Clean single-purpose detail bar) -->
      <div class="flex flex-wrap items-center gap-2">
        <template v-if="item">
          <Tooltip v-if="statusBlocked || !timerRunning" content="一键开干：自动排入今天 + 扭转至处理中 + 启动专注计时">
            <Button
              variant="primary"
              size="sm"
              icon="i-lucide-rocket"
              class="!h-7 !rounded-lg !px-2.5 !text-[11px]"
              @click="emit('startWorking')"
            >
              一键开干
            </Button>
          </Tooltip>
          <Button
            :variant="statusBlocked ? 'secondary' : 'secondary'"
            size="sm"
            icon="i-lucide-git-branch"
            class="!h-7 !rounded-lg !px-2.5 !text-[11px]"
            :class="statusBlocked ? '!border-amber-300 !bg-amber-50 !text-amber-800 dark:!border-amber-500/35 dark:!bg-amber-500/15 dark:!text-amber-300' : ''"
            @click="emit('transition')"
          >
            {{ item.status }}
            <span v-if="statusBlocked" class="ml-1 opacity-85">→ {{ requiredStatus }}</span>
          </Button>

          <Button
            :variant="timerRunning ? 'primary' : 'secondary'"
            size="sm"
            :icon="timerRunning ? 'i-lucide-pause' : 'i-lucide-timer'"
            class="!h-7 !rounded-lg !px-2.5 !text-[11px] font-mono tabular-nums"
            @click="emit('toggleTimer')"
          >
            {{ timerActive ? (timerRunning ? `暂停 ${timerText}` : `继续 ${timerText}`) : '计时' }}
          </Button>
          <Button
            v-if="timerActive"
            variant="secondary"
            size="sm"
            icon="i-lucide-check-circle-2"
            class="!h-7 !rounded-lg !px-2 !text-[11px] text-emerald-600 dark:text-emerald-400"
            @click="emit('finishTimer')"
          >
            记时
          </Button>
        </template>
      </div>

      <!-- Right: Time Log + Writeback + Utility Actions -->
      <div v-if="item" class="flex flex-wrap items-center gap-1.5">
        <div class="flex items-center gap-1 rounded-lg border border-slate-200/80 bg-white px-1 py-0.5 dark:border-white/[0.1] dark:bg-white/[0.04]">
          <span class="pl-1 font-mono text-[10px] opacity-55">{{ selectedDate.slice(5) }}</span>
          <Button
            variant="ghost"
            size="icon-sm"
            icon="i-lucide-minus"
            class="!h-6 !w-6 !rounded-md"
            @click="emit('log', -0.5)"
          />
          <span class="w-10 text-center font-mono text-xs font-bold tabular-nums">{{ localHours }}h</span>
          <Button
            variant="ghost"
            size="icon-sm"
            icon="i-lucide-plus"
            class="!h-6 !w-6 !rounded-md"
            @click="emit('log', 0.5)"
          />
        </div>

        <Button
          variant="primary"
          size="sm"
          icon="i-lucide-cloud-upload"
          class="!h-7 !rounded-lg !px-2.5 !text-[11px]"
          :disabled="writing || localHours <= 0 || localHours === remoteHours || !writeCheck?.ok"
          @click="emit('write')"
        >
          {{ writing ? '写回中…' : `写回 ${localHours}h` }}
        </Button>

        <Tooltip v-if="remoteHours > 0" :content="`清除 AITOP 在 ${selectedDate} 的已登工时记录`">
          <Button
            :variant="confirmingClearRemote ? 'destructive' : 'ghost'"
            size="sm"
            class="!h-7 !rounded-lg !px-1.5 !text-[11px]"
            :class="confirmingClearRemote ? '' : 'text-rose-600 hover:bg-rose-500/10 dark:text-rose-400'"
            :disabled="writing"
            @click="handleClearRemoteClick"
          >
            {{ confirmingClearRemote ? '确认清除?' : '清远端' }}
          </Button>
        </Tooltip>

        <div class="hidden h-4 w-px bg-slate-200 sm:block dark:bg-white/[0.1]" />

        <Tooltip content="复制该单据 Key、标题、状态、原单链接与描述，直接发给 AI 核实">
          <Button
            variant="secondary"
            size="sm"
            :icon="copiedForAi ? 'i-lucide-check' : 'i-lucide-sparkles'"
            class="!h-7 !rounded-lg !px-2 !text-[11px]"
            @click="copyItemForAi"
          >
            {{ copiedForAi ? '已复制' : 'AI' }}
          </Button>
        </Tooltip>
        <Tooltip content="在新标签页打开 AITOP 原事项详情页">
          <Button
            variant="secondary"
            size="icon-sm"
            icon="i-lucide-external-link"
            class="!h-7 !w-7 !rounded-lg"
            @click="emit('openExternal')"
          />
        </Tooltip>
        <Tooltip content="重新从 AITOP 拉取该事项描述与评论">
          <Button
            variant="ghost"
            size="icon-sm"
            icon="i-lucide-refresh-cw"
            class="!h-7 !w-7 !rounded-lg"
            :class="detailLoading ? '[&_i]:animate-spin' : ''"
            :disabled="detailLoading"
            @click="loadRemoteDetail(item.objectId, true)"
          />
        </Tooltip>
      </div>

      <p
        v-if="item && localHours > 0 && localHours !== remoteHours && writeCheck && !writeCheck.ok"
        class="w-full text-[11px] text-amber-600 dark:text-amber-400"
      >
        {{ writeCheck.reason }}
      </p>
    </div>

    <!-- Wide Linear-Style Command Canvas -->
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
      <template v-if="item">

        <!-- Two-Column Linear-Style Body: Wide Narrative Left + Compact Properties Rail Right -->
        <div class="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto xl:grid-cols-[minmax(0,1fr)_280px] xl:overflow-hidden">
          <!-- LEFT NARRATIVE CANVAS: Title + Description + SBAR/Reason + Comments -->
          <div class="min-w-0 space-y-5 p-5 xl:overflow-y-auto">
            <!-- Header Badges & Full Title -->
            <div>
              <div class="flex flex-wrap items-center gap-1.5">
                <Tooltip content="点击复制单号（Shift+点击 复制单号+标题）">
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 rounded px-1 py-0.5 font-mono text-xs font-semibold text-indigo-600 transition-colors hover:bg-indigo-500/10 dark:text-indigo-300"
                    @click="copyItemKey($event.shiftKey)"
                  >
                    <span>{{ item.key }}</span>
                    <i :class="copiedKey ? 'i-lucide-check text-emerald-500' : 'i-lucide-copy opacity-45'" class="h-3 w-3" />
                  </button>
                </Tooltip>
                <Badge :variant="isDefect(item) ? 'destructive' : 'indigo'" class="!px-1.5 !py-0 !text-[10px]">
                  {{ item.itemType }}
                </Badge>
                <Badge v-if="item.severity" :variant="severityVariant" class="!px-1.5 !py-0 !text-[10px]">
                  {{ item.severity }}
                </Badge>
                <Badge v-if="entry?.priority" variant="warning" class="!px-1.5 !py-0 !text-[10px]">
                  {{ entry.priority }}
                </Badge>
                <Badge v-if="age !== null" variant="secondary" class="font-mono !px-1.5 !py-0 !text-[10px]">
                  在办 {{ age }}d
                </Badge>
                <Badge v-if="item.version" variant="secondary" class="!px-1.5 !py-0 !text-[10px]">
                  {{ item.version }}
                </Badge>
                <Badge v-if="item.defectType" variant="secondary" class="!px-1.5 !py-0 !text-[10px]">
                  {{ item.defectType }}
                </Badge>
              </div>
              <h2 class="mt-2 text-base font-semibold leading-snug text-slate-900 dark:text-slate-100">
                {{ item.name || item.key }}
              </h2>

              <!-- At-a-Glance Key Facts Strip (No need to jump back to AITOP for core info) -->
              <div
                class="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-xl border border-slate-200/80 bg-slate-50/75 px-3.5 py-2.5 text-[11px] sm:grid-cols-3 dark:border-white/[0.08] dark:bg-white/[0.03]"
              >
                <div class="flex items-center gap-1.5 truncate">
                  <span class="shrink-0 opacity-55">状态</span>
                  <span class="truncate font-semibold" :class="statusBlocked ? 'text-amber-600 dark:text-amber-400' : ''">
                    {{ item.status }}
                  </span>
                </div>
                <div v-if="detailData?.environment" class="flex items-center gap-1.5 truncate">
                  <span class="shrink-0 opacity-55">环境</span>
                  <Badge variant="secondary" class="!px-1.5 !py-0 !text-[10px]">{{ detailData.environment }}</Badge>
                </div>
                <div v-if="detailData?.belongSystem" class="flex items-center gap-1.5 truncate">
                  <span class="shrink-0 opacity-55">系统</span>
                  <span class="truncate font-medium">{{ detailData.belongSystem }}</span>
                </div>
                <div v-if="detailData?.createdBy" class="flex items-center gap-1.5 truncate">
                  <span class="shrink-0 opacity-55">提单</span>
                  <span class="truncate font-medium">{{ detailData.createdBy }}</span>
                </div>
                <div v-if="detailData?.repairUser || detailData?.owner" class="flex items-center gap-1.5 truncate">
                  <span class="shrink-0 opacity-55">{{ isDefect(item) ? '修复' : '负责' }}</span>
                  <span class="truncate font-medium">{{ detailData?.repairUser || detailData?.owner }}</span>
                </div>
                <div v-if="detailData?.verifier" class="flex items-center gap-1.5 truncate">
                  <span class="shrink-0 opacity-55">验证</span>
                  <span class="truncate font-medium">{{ detailData.verifier }}</span>
                </div>
                <div v-if="detailData?.testPhase" class="flex items-center gap-1.5 truncate">
                  <span class="shrink-0 opacity-55">阶段</span>
                  <span class="truncate font-medium">{{ detailData.testPhase }}</span>
                </div>
                <div v-if="detailData?.reopenNumber" class="flex items-center gap-1.5 truncate">
                  <span class="shrink-0 opacity-55">Reopen</span>
                  <Badge variant="warning" class="!px-1.5 !py-0 font-mono !text-[10px]">{{ detailData.reopenNumber }} 次</Badge>
                </div>
                <div v-if="attachments.length > 0" class="flex items-center gap-1.5 truncate">
                  <span class="shrink-0 opacity-55">附件</span>
                  <Badge variant="indigo" class="!px-1.5 !py-0 font-mono !text-[10px]">
                    <i class="i-lucide-paperclip mr-0.5 h-2.5 w-2.5" />{{ attachments.length }} 个
                  </Badge>
                </div>
              </div>
              <div v-if="detailData?.tags?.length" class="mt-2 flex flex-wrap gap-1">
                <Badge v-for="t in detailData.tags" :key="t" variant="secondary" class="!px-1.5 !py-0 !text-[10px]">
                  # {{ t }}
                </Badge>
              </div>
            </div>

            <!-- Description Block (Always Visible, Spacious, Click Image to Zoom) -->
            <div>
              <div class="mb-2 flex items-center justify-between gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <span class="flex items-center gap-1.5">
                  <i class="i-lucide-file-text h-3.5 w-3.5 text-indigo-500" />
                  <span>{{ isDefect(item) ? '缺陷描述' : '任务描述' }}</span>
                </span>
                <span class="text-[10px] font-normal opacity-50">点击图片可放大查看</span>
              </div>
              <div v-if="detailLoading" class="space-y-2 rounded-xl border border-slate-200/70 p-3.5 dark:border-white/[0.07]">
                <Skeleton class="h-4 w-2/3" />
                <Skeleton class="h-16 w-full" />
              </div>
              <p v-else-if="detailError" class="rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                {{ detailError }}
              </p>
              <div
                v-else-if="safeDescriptionHtml"
                class="rounded-xl border border-slate-200/80 bg-slate-50/50 px-4 py-3 text-xs leading-relaxed text-slate-700 dark:border-white/[0.08] dark:bg-white/[0.02] dark:text-slate-200 [&_img]:my-2 [&_img]:max-w-full [&_img]:cursor-zoom-in [&_img]:rounded-lg [&_img]:border [&_img]:border-slate-200/80 [&_p]:my-1"
                @click="onDescriptionClick"
                v-html="safeDescriptionHtml"
              />
              <p
                v-else
                class="rounded-xl border border-dashed border-slate-200/80 px-4 py-3 text-xs opacity-50 dark:border-white/[0.08]"
              >
                暂无详细描述
              </p>
            </div>

            <!-- Uploaded Attachments Block (Upload_attachment) -->
            <div v-if="attachments.length > 0" class="border-t border-slate-200/70 pt-4 dark:border-white/[0.07]">
              <div class="mb-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <span class="flex items-center gap-1.5">
                  <i class="i-lucide-paperclip h-3.5 w-3.5 text-indigo-500" />
                  <span>上传附件 ({{ attachments.length }})</span>
                </span>
              </div>

              <!-- Image Thumbnails Grid -->
              <div v-if="imageAttachments.length" class="mb-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                <div
                  v-for="att in imageAttachments"
                  :key="att.uid"
                  class="group relative overflow-hidden rounded-xl border border-slate-200/80 bg-slate-100/70 transition-all hover:border-indigo-400/70 dark:border-white/[0.1] dark:bg-white/[0.03]"
                >
                  <button
                    type="button"
                    class="block w-full cursor-zoom-in text-left focus:outline-none"
                    @click="lightboxImage = { url: att.url, name: att.name }"
                  >
                    <img
                      :src="att.url"
                      :alt="att.name"
                      loading="lazy"
                      class="h-28 w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                    />
                  </button>
                  <div class="flex items-center justify-between gap-1.5 border-t border-slate-200/70 bg-white/90 px-2 py-1 text-[10.5px] dark:border-white/[0.08] dark:bg-[#171433]/90">
                    <span class="truncate font-medium" :title="att.name">{{ att.name }}</span>
                    <a
                      :href="att.url"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="shrink-0 text-indigo-600 opacity-75 hover:opacity-100 dark:text-indigo-300"
                      title="在新标签打开原图"
                      @click.stop
                    >
                      <i class="i-lucide-external-link h-3 w-3" />
                    </a>
                  </div>
                </div>
              </div>

              <!-- Non-Image File Cards -->
              <div v-if="fileAttachments.length" class="space-y-1.5">
                <a
                  v-for="att in fileAttachments"
                  :key="att.uid"
                  :href="att.url"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/60 px-3 py-2 text-xs transition-colors hover:border-indigo-400/60 hover:bg-indigo-50/40 dark:border-white/[0.08] dark:bg-white/[0.03] dark:hover:bg-indigo-500/10"
                >
                  <div class="flex min-w-0 items-center gap-2">
                    <i class="i-lucide-file-down h-4 w-4 shrink-0 text-indigo-500" />
                    <span class="truncate font-medium" :title="att.name">{{ att.name }}</span>
                    <Badge v-if="att.ext" variant="secondary" class="!px-1.5 !py-0 font-mono !text-[9px] uppercase">
                      {{ att.ext }}
                    </Badge>
                  </div>
                  <span class="flex shrink-0 items-center gap-1 text-[11px] text-indigo-600 dark:text-indigo-300">
                    <span>打开/下载</span>
                    <i class="i-lucide-external-link h-3 w-3" />
                  </span>
                </a>
              </div>
            </div>

            <!-- Unified Plan/Actual Dates + Per-Day Man-Hours Ledger (AITOP Native Parity) -->
            <div class="border-t border-slate-200/70 pt-4 dark:border-white/[0.07]">
              <ScheduleHoursPanel
                :item="item"
                :selected-date="selectedDate"
                :today-str="todayStr"
                :local-hours-of-date="(d) => localHoursOfDate ? localHoursOfDate(d) : (d === selectedDate ? localHours : 0)"
                :write-check-of-date="(d, h) => writeCheckOfDate ? writeCheckOfDate(d, h) : (writeCheck ?? { ok: false, reason: '校验未就绪' })"
                :is-writing-date="(d) => isWritingDate ? isWritingDate(d) : (d === selectedDate && !!writing)"
                :saving-dates="savingPlanHours"
                :status-blocked="statusBlocked"
                :required-status="requiredStatus"
                @save-dates="emit('saveDates', $event)"
                @set-local-hours="emit('setLocalHours', $event)"
                @write-date-hours="emit('writeDateHours', $event)"
                @clear-date-hours="emit('clearDateHours', $event)"
                @transition="emit('transition')"
              />
            </div>

            <!-- Compact Note & Optional Handoff (Only expands SBAR box when content exists) -->
            <div v-if="entry" class="space-y-2 border-t border-slate-200/70 pt-3.5 dark:border-white/[0.07]">
              <div
                v-if="entry.handoff && (entry.handoff.situation || entry.handoff.recommendation || entry.handoff.need)"
                class="space-y-1 rounded-xl border border-amber-200/80 bg-amber-50/60 px-3.5 py-2.5 text-xs dark:border-amber-500/25 dark:bg-amber-500/10"
              >
                <div class="flex items-center justify-between">
                  <span class="font-semibold text-amber-800 dark:text-amber-200">断点交接</span>
                  <button
                    type="button"
                    class="text-[11px] text-amber-700 hover:underline dark:text-amber-300"
                    @click="emit('handoff')"
                  >
                    编辑
                  </button>
                </div>
                <p v-if="entry.handoff.situation"><span class="font-medium opacity-65">现状：</span>{{ entry.handoff.situation }}</p>
                <p v-if="entry.handoff.recommendation"><span class="font-medium opacity-65">回来先做：</span>{{ entry.handoff.recommendation }}</p>
                <p v-if="entry.handoff.need"><span class="font-medium opacity-65">需要协调：</span>{{ entry.handoff.need }}</p>
              </div>
              <div
                v-else-if="entry.nextStep"
                class="flex items-center justify-between gap-2 rounded-xl border border-amber-200/80 bg-amber-50/60 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-200"
              >
                <span class="truncate">回来先做：{{ entry.nextStep }}</span>
                <button type="button" class="shrink-0 text-[11px] hover:underline" @click="emit('handoff')">完善交接</button>
              </div>

              <div class="flex items-center gap-2">
                <Input
                  v-model="reasonModel"
                  class="flex-1 !h-8 !text-xs"
                  placeholder="记录推进备注或估时理由…"
                  clearable
                />
                <Button
                  v-if="!entry.handoff && !entry.nextStep"
                  variant="ghost"
                  size="sm"
                  icon="i-lucide-bookmark-plus"
                  class="shrink-0 !h-8 !px-2 !text-[11px] opacity-70 hover:opacity-100"
                  @click="emit('handoff')"
                >
                  记断点
                </Button>
              </div>
            </div>

            <!-- AITOP Comments Timeline (Always Visible) -->
            <div class="border-t border-slate-200/70 pt-4 dark:border-white/[0.07]">
              <div class="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <i class="i-lucide-message-square h-3.5 w-3.5 text-indigo-500" />
                <span>AITOP 评论 ({{ safeComments.length }})</span>
              </div>
              <div v-if="safeComments.length" class="space-y-2">
                <div
                  v-for="c in safeComments"
                  :key="c.objectId"
                  class="rounded-xl border border-slate-200/70 bg-slate-50/60 px-3.5 py-2.5 text-xs dark:border-white/[0.06] dark:bg-white/[0.02]"
                >
                  <div class="flex items-center justify-between gap-2 text-[11px] opacity-60">
                    <span class="font-medium">{{ c.author }}</span>
                    <span v-if="c.createdAt" class="font-mono">{{ dayjs(c.createdAt).format('YYYY-MM-DD HH:mm') }}</span>
                  </div>
                  <div class="mt-1 leading-relaxed opacity-90 [&_p]:my-0.5" v-html="c.safeHtml" />
                </div>
              </div>
              <p v-else class="text-xs opacity-45">暂无评论</p>
            </div>
          </div>

          <!-- RIGHT STRUCTURED PROPERTIES RAIL (Clean Flat Key-Value Rows, Zero Collapsibles) -->
          <aside
            class="border-t border-slate-200/80 bg-slate-50/45 p-4 xl:overflow-y-auto xl:border-t-0 xl:border-l dark:border-white/[0.07] dark:bg-white/[0.015]"
          >
            <!-- Section 1: AITOP Original Properties -->
            <div class="text-[11px] font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
              原单属性
            </div>
            <dl class="mt-2 divide-y divide-slate-200/60 text-xs dark:divide-white/[0.06]">
              <div class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">计划起止</dt>
                <dd class="font-mono text-[11px] font-medium tabular-nums">
                  {{ item.planStart || item.planEnd ? `${item.planStart ?? '-'} ~ ${item.planEnd ?? '-'}` : '未设置' }}
                </dd>
              </div>
              <div class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">实际起止</dt>
                <dd class="font-mono text-[11px] font-medium tabular-nums">
                  {{
                    item.actualStart || item.actualEnd
                      ? `${item.actualStart ?? '-'} ~ ${item.actualEnd ?? '进行中'}`
                      : '未开始'
                  }}
                </dd>
              </div>
              <div class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">计划用时</dt>
                <dd class="flex items-center gap-1.5 font-mono text-[11px] font-medium tabular-nums">
                  <template v-if="!editingPlanHours">
                    <span>{{ item.planHours != null ? `${item.planHours}h` : '未设置' }}</span>
                    <Tooltip v-if="!isDefect(item)" content="点击直接修改并写回 AITOP 计划用时">
                      <button
                        type="button"
                        class="rounded px-1 py-0.5 text-[10px] text-indigo-600 hover:bg-indigo-500/10 dark:text-indigo-300"
                        @click="startEditPlanHours"
                      >
                        修改
                      </button>
                    </Tooltip>
                  </template>
                  <template v-else>
                    <Input
                      v-model="planHoursInput"
                      type="number"
                      step="0.5"
                      min="0"
                      placeholder="小时"
                      class="!h-6 !w-20 !px-1.5 !text-[11px]"
                      @keydown.enter="submitPlanHours"
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      class="!h-6 !rounded-md !px-2 !text-[10px]"
                      :disabled="savingPlanHours"
                      @click="submitPlanHours"
                    >
                      {{ savingPlanHours ? '…' : '存' }}
                    </Button>
                    <Button variant="ghost" size="icon-sm" icon="i-lucide-x" class="!h-6 !w-6" @click="editingPlanHours = false" />
                  </template>
                </dd>
              </div>
              <div class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">已完成 / 剩余</dt>
                <dd class="font-mono text-[11px] font-medium tabular-nums">
                  <span>{{ totalRemoteLogged != null ? `${totalRemoteLogged}h` : '-' }}</span>
                  <span class="mx-1 opacity-40">/</span>
                  <span :class="remaining === null ? 'text-amber-600 dark:text-amber-400' : ''">
                    {{ remaining !== null ? `剩 ${remaining}h` : '无估时' }}
                  </span>
                </dd>
              </div>
              <div v-if="item.workloadDays != null || item.aiHours != null" class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">工作量 / AI</dt>
                <dd class="font-mono text-[11px] font-medium tabular-nums">
                  <span>{{ item.workloadDays != null ? `${item.workloadDays}天` : '-' }}</span>
                  <span v-if="item.aiHours != null" class="ml-1.5 opacity-65">AI {{ item.aiHours }}h</span>
                </dd>
              </div>
              <div v-if="detailData?.taskType" class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">任务类型</dt>
                <dd class="truncate text-[11px] font-medium">{{ detailData.taskType }}</dd>
              </div>
              <div v-if="detailData?.owner" class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">负责人</dt>
                <dd class="truncate text-[11px] font-medium">{{ detailData.owner }}</dd>
              </div>
              <div v-if="item.version || detailData?.version" class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">版本</dt>
                <dd class="truncate text-[11px] font-medium">{{ item.version || detailData?.version }}</dd>
              </div>
              <div v-if="detailData?.sprint" class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">迭代</dt>
                <dd class="truncate text-[11px] font-medium">{{ detailData.sprint }}</dd>
              </div>
              <div v-if="detailData?.environment" class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">环境</dt>
                <dd class="truncate text-[11px] font-medium">{{ detailData.environment }}</dd>
              </div>
              <div v-if="detailData?.testPhase" class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">测试阶段</dt>
                <dd class="truncate text-[11px] font-medium">{{ detailData.testPhase }}</dd>
              </div>
              <div v-if="detailData?.belongSystem" class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">所属系统</dt>
                <dd class="truncate text-[11px] font-medium">{{ detailData.belongSystem }}</dd>
              </div>
              <div v-if="detailData?.defectSource" class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">缺陷来源</dt>
                <dd class="truncate text-[11px] font-medium">{{ detailData.defectSource }}</dd>
              </div>
              <div v-if="detailData?.discoveryMode" class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">发现方式</dt>
                <dd class="truncate text-[11px] font-medium">{{ detailData.discoveryMode }}</dd>
              </div>
              <div v-if="detailData?.probability" class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">出现概率</dt>
                <dd class="truncate text-[11px] font-medium">{{ detailData.probability }}</dd>
              </div>
              <div v-if="detailData?.fixVersion" class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">修复版本</dt>
                <dd class="truncate text-[11px] font-medium">{{ detailData.fixVersion }}</dd>
              </div>
              <div v-if="detailData?.createdBy" class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">提单人</dt>
                <dd class="truncate text-[11px] font-medium">{{ detailData.createdBy }}</dd>
              </div>
              <div v-if="detailData?.assignee" class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">经办人</dt>
                <dd class="truncate text-[11px] font-medium">{{ detailData.assignee }}</dd>
              </div>
              <div v-if="detailData?.repairUser" class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">修复人</dt>
                <dd class="truncate text-[11px] font-medium">{{ detailData.repairUser }}</dd>
              </div>
              <div v-if="detailData?.verifier" class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">验证人</dt>
                <dd class="truncate text-[11px] font-medium">{{ detailData.verifier }}</dd>
              </div>
              <div v-if="item.defectType" class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">缺陷类型</dt>
                <dd class="truncate text-[11px] font-medium">{{ item.defectType }}</dd>
              </div>
              <div v-if="item.createdAt" class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">创建 / 更新</dt>
                <dd class="font-mono text-[10.5px] opacity-80 tabular-nums">
                  {{ item.createdAt.slice(5, 10) }} / {{ (item.updatedAt ?? item.createdAt).slice(5, 10) }}
                </dd>
              </div>
              <div v-if="writeCheck" class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">工时写回</dt>
                <dd
                  class="truncate text-[11px] font-medium"
                  :class="
                    localHours <= 0
                      ? 'opacity-55'
                      : writeCheck.ok
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400'
                  "
                  :title="localHours <= 0 ? '在顶部记工时后即可写回 AITOP' : (writeCheck.reason ?? '允许写回')"
                >
                  {{ localHours <= 0 ? '今日未记工时' : writeCheck.ok ? '允许写回' : writeCheck.reason }}
                </dd>
              </div>
              <div v-if="detailData?.reopenNumber" class="flex items-center justify-between gap-2 py-2">
                <dt class="shrink-0 opacity-60">Reopen</dt>
                <dd class="font-mono text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                  {{ detailData.reopenNumber }} 次
                </dd>
              </div>
            </dl>

            <!-- Defect Solution Selector -->
            <div v-if="isDefect(item)" class="mt-3 border-t border-slate-200/70 pt-3 dark:border-white/[0.07]">
              <div class="mb-1.5 text-[11px] font-medium opacity-70">缺陷解决方案</div>
              <div class="flex items-center gap-1.5">
                <Select v-model="solutionDraft" :options="SOLUTION_OPTIONS" class="min-w-0 flex-1 !h-7 !text-xs" />
                <Button
                  variant="secondary"
                  size="sm"
                  icon="i-lucide-check"
                  class="!h-7 shrink-0 !rounded-lg !px-2 !text-[11px]"
                  :disabled="savingSolution"
                  @click="saveSolutionDraft"
                >
                  {{ savingSolution ? '…' : '保存' }}
                </Button>
              </div>
              <p v-if="solutionSaveError" class="mt-1 text-[11px] text-rose-500 dark:text-rose-400">
                {{ solutionSaveError }}
              </p>
            </div>

            <!-- AITOP Logged Man-Hours (Promoted up so it is always visible) -->
            <div class="mt-3 border-t border-slate-200/70 pt-3 dark:border-white/[0.07]">
              <div class="flex items-center justify-between text-[11px] font-medium opacity-70">
                <span>AITOP 已登工时</span>
                <span class="font-mono text-[10px]">{{ sortedManHours.length }} 天</span>
              </div>
              <div v-if="sortedManHours.length" class="mt-1.5 flex flex-wrap gap-1.5">
                <span
                  v-for="m in sortedManHours"
                  :key="m.workDate"
                  class="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10px] tabular-nums"
                  :class="
                    m.workDate === selectedDate
                      ? 'border-indigo-400/60 bg-indigo-500/12 font-semibold text-indigo-700 dark:text-indigo-300'
                      : 'border-slate-200/70 bg-white text-slate-600 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-slate-300'
                  "
                >
                  <span>{{ m.workDate.slice(5) }}</span>
                  <span>{{ m.hours }}h</span>
                </span>
              </div>
              <p v-else class="mt-1 text-[11px] opacity-45">暂无远端登记记录</p>
            </div>

            <!-- Section 2: Local Schedule Card (Always Expanded) -->
            <div class="mt-3.5 rounded-xl border border-slate-200/80 bg-white/85 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
              <div class="min-w-0">
                <div class="text-[10px] font-semibold tracking-wide text-slate-400 uppercase">本地排期</div>
                <div class="mt-0.5 truncate font-mono text-xs font-semibold text-slate-800 dark:text-slate-100">
                  {{ scheduleSummaryText }}
                </div>
              </div>

              <!-- High-frequency 3 quick actions -->
              <div class="mt-2 grid grid-cols-3 gap-1.5">
                <Button
                  variant="secondary"
                  size="sm"
                  class="!h-7 !rounded-lg !px-1.5 !text-[11px]"
                  @click="emit('plan', selectedDate)"
                >
                  {{ selectedDate === todayStr ? '排今天' : `排${selectedDate.slice(5)}` }}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  class="!h-7 !rounded-lg !px-1.5 !text-[11px]"
                  @click="emit('plan', tomorrowStr)"
                >
                  排明天
                </Button>
                <Button
                  v-if="entry"
                  variant="ghost"
                  size="sm"
                  class="!h-7 !rounded-lg border border-slate-200/80 !px-1.5 !text-[11px] text-rose-600 hover:bg-rose-500/10 dark:border-white/[0.08] dark:text-rose-400"
                  @click="emit('unplan')"
                >
                  移出
                </Button>
                <Button
                  v-else
                  variant="outline"
                  size="sm"
                  class="!h-7 !rounded-lg !px-1.5 !text-[11px]"
                  :disabled="!canInterrupt"
                  @click="emit('interrupt')"
                >
                  插单
                </Button>
              </div>

              <!-- Direct Schedule Controls (No Collapse) -->
              <div class="mt-3 space-y-2.5 border-t border-slate-200/70 pt-2.5 dark:border-white/[0.07]">
                <template v-if="entry">
                  <div class="space-y-1.5">
                    <div class="flex items-center justify-between gap-2">
                      <span class="shrink-0 text-[11px] opacity-60">开始日</span>
                      <div class="w-[156px]">
                        <Select
                          :model-value="entry.date"
                          :options="DATE_SELECT_OPTIONS"
                          trigger-class="!h-7 !text-[11px]"
                          @update:model-value="(v) => v && handleStartDateSelect(String(v))"
                        />
                      </div>
                    </div>
                    <div class="flex items-center justify-between gap-2">
                      <span class="shrink-0 text-[11px] opacity-60">结束日</span>
                      <div class="w-[156px]">
                        <Select
                          :model-value="entryEnd"
                          :options="DATE_SELECT_OPTIONS"
                          trigger-class="!h-7 !text-[11px]"
                          @update:model-value="(v) => v && handleEndDateSelect(String(v))"
                        />
                      </div>
                    </div>
                  </div>

                  <div>
                    <div class="mb-1 text-[10px] opacity-55">快捷跨度</div>
                    <SegmentedControl
                      :model-value="currentSpanValue"
                      :options="SPAN_OPTIONS"
                      class="w-full"
                      @update:model-value="(v) => v && setSpanDays(Number(v))"
                    />
                  </div>

                  <div>
                    <div class="mb-1 text-[10px] opacity-55">区间总工时</div>
                    <SegmentedControl
                      :model-value="currentAppetiteValue"
                      :options="APPETITE_OPTIONS"
                      class="w-full"
                      @update:model-value="(v) => v && emit('appetite', Number(v))"
                    />
                  </div>

                  <Button
                    variant="secondary"
                    size="sm"
                    icon="i-lucide-cloud-upload"
                    class="w-full !h-7 !rounded-lg !text-[11px]"
                    :disabled="savingPlanHours"
                    @click="emit('writeSchedule', { startDate: entry.date, endDate: entryEnd, hours: entry.appetite })"
                  >
                    {{ savingPlanHours ? '写回中…' : '将此排期同步写回 AITOP' }}
                  </Button>
                </template>

                <div class="grid grid-cols-2 gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    icon="i-lucide-zap"
                    class="!h-7 !rounded-lg !text-[11px]"
                    :disabled="!canInterrupt"
                    @click="emit('interrupt')"
                  >
                    插单顶掉
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    :icon="snoozed ? 'i-lucide-sun' : 'i-lucide-moon-star'"
                    class="!h-7 !rounded-lg border border-slate-200/75 !text-[11px] dark:border-white/[0.08]"
                    @click="emit('toggleSnooze')"
                  >
                    {{ snoozed ? '恢复活跃' : '本地挂起' }}
                  </Button>
                </div>
              </div>
            </div>
          </aside>
        </div>
      </template>

      <!-- Empty State + Keyboard Cheat Sheet -->
      <div v-else class="flex h-full flex-col items-center justify-center p-6 text-center">
        <div class="flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 dark:bg-white/[0.06]">
          <i class="i-lucide-mouse-pointer-click h-5 w-5" />
        </div>
        <p class="mt-3 text-sm font-medium opacity-75">点选左侧队列中的任意事项</p>
        <p class="mt-1 text-xs opacity-50">此处将完整展开原单描述、计划/实际时间、工时登记与评论</p>

        <div class="mt-5 w-full max-w-[260px] space-y-1.5 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 text-left text-xs dark:border-white/[0.07] dark:bg-white/[0.03]">
          <div class="mb-1.5 font-semibold opacity-70">键盘快捷键</div>
          <div class="flex items-center justify-between"><span class="opacity-65">搜索事项</span><Kbd>/</Kbd></div>
          <div class="flex items-center justify-between"><span class="opacity-65">上下切换事项</span><div class="flex gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd></div></div>
          <div class="flex items-center justify-between"><span class="opacity-65">排到今天 / 明天</span><div class="flex gap-1"><Kbd>T</Kbd><Kbd>M</Kbd></div></div>
          <div class="flex items-center justify-between"><span class="opacity-65">工时 ±0.5h</span><div class="flex gap-1"><Kbd>+</Kbd><Kbd>-</Kbd></div></div>
          <div class="flex items-center justify-between"><span class="opacity-65">扭转状态</span><Kbd>S</Kbd></div>
          <div class="flex items-center justify-between"><span class="opacity-65">手动同步数据</span><Kbd>R</Kbd></div>
        </div>
      </div>
    </div>

    <!-- Built-in Image Lightbox Preview -->
    <div
      v-if="lightboxImage"
      class="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/80 p-6 backdrop-blur-xs"
      @click.self="lightboxImage = null"
    >
      <div class="mb-3 flex w-full max-w-5xl items-center justify-between gap-3 text-white">
        <span class="truncate text-sm font-medium">{{ lightboxImage.name }}</span>
        <div class="flex shrink-0 items-center gap-2">
          <a
            :href="lightboxImage.url"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex h-7 items-center gap-1 rounded-lg bg-white/15 px-2.5 text-xs text-white transition-colors hover:bg-white/25"
          >
            <i class="i-lucide-external-link h-3.5 w-3.5" />
            新标签打开原图
          </a>
          <button
            type="button"
            class="flex h-7 w-7 items-center justify-center rounded-lg bg-white/15 text-white hover:bg-white/25"
            @click="lightboxImage = null"
          >
            <i class="i-lucide-x h-4 w-4" />
          </button>
        </div>
      </div>
      <img
        :src="lightboxImage.url"
        :alt="lightboxImage.name"
        class="max-h-[82vh] max-w-[92vw] rounded-xl object-contain shadow-2xl"
      />
    </div>
  </section>
</template>
