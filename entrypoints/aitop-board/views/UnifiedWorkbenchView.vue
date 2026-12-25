<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import dayjs from 'dayjs';
import { useEventListener } from '@vueuse/core';
import { Badge, Button, DropdownMenu, Empty, HoursInput, Skeleton, Tooltip, type DropdownGroup } from '@/components/ui';
import type { AitopItem, DayItem } from '@/types/aitop';
import type { DayLoad } from '@/services/aitop/plan';
import { entryEndDate, isClosed, isDefect, itemAgeDays, itemLoggedOn } from '@/services/aitop/plan';
import { remainingHours } from '@/services/aitop/goal';
import { roundHours, sumManHours } from '@/services/aitop/hours';
import type { ReconcileItem, WriteCheck } from '@/services/aitop/writable';
import { requiredStatus } from '@/services/aitop/writable';
import { useFocusTimer } from '../composables/useFocusTimer';
import { useBatchSelection } from '../composables/useBatchSelection';
import { useCockedStrips } from '../composables/useCockedStrips';
import {
  useWorkbenchQuery,
  type UnifiedGroup,
  type WorkbenchLayout,
  type WorkbenchPreset,
} from '../composables/useWorkbenchQuery';
import type { BoardEntry, PlannedBoardEntry } from '../composables/useBoardPlan';
import type { CopyFormat } from '../utils/exportText';
import WeekStrip from '../components/WeekStrip.vue';
import UnifiedFilterBar from '../components/UnifiedFilterBar.vue';
import TaskRow from '../components/TaskRow.vue';
import TaskInspector, { type InspectorTab } from '../components/TaskInspector.vue';
import BatchActionBar from '../components/BatchActionBar.vue';
import CohortBatchDialog, { type CohortBatchRequest } from '../components/CohortBatchDialog.vue';

const props = defineProps<{
  popup?: boolean;
  loading?: boolean;
  workspaceKey?: string;
  searchQuery?: string;
  requestedLayout?: WorkbenchLayout;
  requestedPreset?: WorkbenchPreset;
  openDrawerTick?: number;
  days: string[];
  weekLoads: Record<string, DayLoad>;
  dayItems: Record<string, DayItem[]>;
  gapByDate: Record<string, number>;
  interruptByDate: Record<string, number>;
  restDays: string[];
  selectedDate: string;
  todayStr: string;
  tomorrowStr: string;
  restToday: boolean;
  selectedRest: boolean;
  selectedLoad: DayLoad;
  backlogAll: BoardEntry[];
  snoozedItems: AitopItem[];
  backlogNote: (e: BoardEntry) => { text: string; warn?: boolean } | undefined;
  selectedEntries: PlannedBoardEntry[];
  selectedDefects: PlannedBoardEntry[];
  selectedTasks: PlannedBoardEntry[];
  selectedUnplanned: AitopItem[];
  doneItems: AitopItem[];
  plannedIds: string[];
  selectedItemId: string | null;
  selectedEntry: BoardEntry | null;
  inspectorTab: InspectorTab;
  canInterrupt: boolean;
  reconcileRows: ReconcileItem[];
  hoursAvailable: boolean;
  copied: boolean;
  writingAll: boolean;
  gapCount?: number;
  batchRunning?: boolean;
  savingPlanHours: boolean;
  savingSolution: boolean;
  isSnoozed: (objectId: string) => boolean;
  needsTransition: (item: AitopItem) => boolean;
  localHours: (objectId: string) => number;
  localHoursOfDate: (objectId: string, date: string) => number;
  remoteHours: (item: AitopItem) => number;
  writeCheck: (item: AitopItem, date: string, hours: number) => WriteCheck;
  isWriting: (objectId: string, date: string) => boolean;
  byId: Map<string, AitopItem>;
}>();

const emit = defineEmits<{
  (e: 'update:inspectorTab', v: InspectorTab): void;
  (e: 'update:searchQuery', v: string): void;
  (e: 'update:preset', v: WorkbenchPreset): void;
  (e: 'selectItem', id: string): void;
  (e: 'selectDate', date: string): void;
  (e: 'shiftWeek', delta: number): void;
  (e: 'goToday'): void;
  (e: 'toggleRest'): void;
  (e: 'fillToday'): void;
  (e: 'planBySchedule'): void;
  (e: 'openInsertForecast'): void;
  (e: 'postponeUndone'): void;
  (e: 'clearPlans'): void;
  (e: 'writeSchedule', payload: { objectId: string; startDate: string; endDate: string; hours: number }): void;
  (e: 'planTo', payload: { objectId: string; date: string }): void;
  (e: 'planRange', payload: { objectId: string; startDate: string; endDate: string }): void;
  (e: 'unplan', objectId: string): void;
  (e: 'toggleSnooze', objectId: string): void;
  (e: 'appetite', payload: { objectId: string; hours: number }): void;
  (e: 'log', payload: { objectId: string; delta: number }): void;
  (e: 'setLocalHours', payload: { objectId: string; date: string; hours: number }): void;
  (e: 'write', objectId: string): void;
  (e: 'writeDateHours', payload: { objectId: string; date: string; hours: number }): void;
  (e: 'clearHours', objectId: string): void;
  (e: 'clearDateHours', payload: { objectId: string; date: string }): void;
  (e: 'saveDates', payload: { objectId: string; data: { planStart?: string; planEnd?: string; planHours?: number | null; actualStart?: string; actualEnd?: string } }): void;
  (e: 'updatePlanHours', payload: { objectId: string; hours: number }): void;
  (e: 'updateSolution', payload: { objectId: string; solution: string }): void;
  (e: 'reason', payload: { objectId: string; text: string }): void;
  (e: 'transition', item: AitopItem): void;
  (e: 'interrupt', item: AitopItem): void;
  (e: 'handoff', entry: BoardEntry): void;
  (e: 'openExternal', key: string): void;
  (e: 'copyDay', mode: 'keys' | 'ai' | 'report'): void;
  (e: 'openShutdown'): void;
  (e: 'writeAll'): void;
  (e: 'startWorking', item: AitopItem): void;
  (e: 'copyKey', payload: { item: AitopItem; withTitle?: boolean }): void;
  (e: 'openBatchTransition', items: AitopItem[]): void;
  (e: 'batchPlanDate', payload: { objectIds: string[]; date: string }): void;
  (e: 'batchUnplan', objectIds: string[]): void;
  (e: 'batchSnooze', payload: { objectIds: string[]; snooze: boolean }): void;
  (e: 'batchTransition', objectIds: string[]): void;
  (e: 'batchWorkflow', payload: { objectIds: string[]; mode: 'active' | 'log' | 'complete' | 'pipeline' }): void;
  (e: 'batchLog', payload: { objectIds: string[]; delta: number }): void;
  (e: 'batchWrite', objectIds: string[]): void;
  (e: 'batchCopy', payload: { objectIds: string[]; mode: CopyFormat }): void;
}>();

const targetDateLabel = computed(() =>
  props.selectedDate === props.todayStr ? '今天' : dayjs(props.selectedDate).format('M/D'),
);

const nextWorkdayAfterSelected = computed(() => {
  let cursor = dayjs(props.selectedDate).add(1, 'day');
  for (let i = 0; i < 14; i++) {
    const ds = cursor.format('YYYY-MM-DD');
    const dow = cursor.day();
    if (dow !== 0 && dow !== 6 && !props.restDays.includes(ds)) return ds;
    cursor = cursor.add(1, 'day');
  }
  return props.tomorrowStr;
});

const nextMondayStr = computed(() => {
  const d = dayjs(props.todayStr);
  const offset = (8 - d.day()) % 7 || 7;
  return d.add(offset, 'day').format('YYYY-MM-DD');
});

const snoozedEntries = computed<BoardEntry[]>(() =>
  props.snoozedItems.map((item) => ({ item, entry: undefined })),
);

// Unified Query Pipeline (Single Source of Truth for both Split & Table)
const query = useWorkbenchQuery({
  selectedDefects: () => props.selectedDefects,
  selectedTasks: () => props.selectedTasks,
  backlogAllEntries: () => props.backlogAll,
  snoozedEntries: () => snoozedEntries.value,
  needsTransition: (item) => props.needsTransition(item),
  localHours: (id) => props.localHours(id),
  targetDateLabel: () => targetDateLabel.value,
  backlogNote: props.backlogNote,
});

// Sync external search query / layout / preset requests if driven by parent
watch(
  () => props.searchQuery,
  (val) => {
    if (val !== undefined && val !== query.state.text) {
      query.state.text = val;
    }
  },
  { immediate: true },
);

watch(
  () => query.state.text,
  (val) => {
    if (val !== props.searchQuery) emit('update:searchQuery', val);
  },
);

watch(
  () => props.requestedLayout,
  (layout) => {
    if (layout) query.setLayout(layout);
  },
  { immediate: true },
);

watch(
  () => props.requestedPreset,
  (preset) => {
    if (preset && preset !== query.state.preset) query.applyPreset(preset);
  },
  { immediate: true },
);

watch(
  () => query.state.preset,
  (preset) => {
    if (preset !== props.requestedPreset) emit('update:preset', preset);
  },
);

// Zero-mode batch selection: checkboxes appear on hover, and stay visible once >=1 item is selected
const batch = useBatchSelection();
const hasSelection = computed(() => batch.count.value > 0);
const drawerOpen = ref(false);
const dropActive = ref(false);
const cohortRequest = ref<CohortBatchRequest | null>(null);
const { isCocked, toggleCock, getCockedNote } = useCockedStrips();

const plannedSet = computed(() => new Set(props.plannedIds));
const donePlannedIds = computed(() =>
  props.doneItems.filter((d) => plannedSet.value.has(d.objectId)).map((d) => d.objectId),
);

watch(
  () => props.byId,
  (map) => batch.prune(new Set(map.keys())),
);

watch(
  () => props.openDrawerTick,
  (tick) => {
    if (tick && props.selectedEntry) drawerOpen.value = true;
  },
);

const allVisibleIds = computed(() => query.visibleOrderedIds.value);
const allVisibleSelected = computed(() => batch.isGroupAllSelected(allVisibleIds.value));

const batchBlockedCount = computed(() => {
  let n = 0;
  for (const id of batch.idsList.value) {
    const item = props.byId.get(id);
    if (item && props.needsTransition(item)) n++;
  }
  return n;
});

const batchWritableCount = computed(() => {
  let n = 0;
  for (const id of batch.idsList.value) {
    const item = props.byId.get(id);
    if (!item) continue;
    const local = props.localHours(id);
    const remote = props.remoteHours(item);
    if (local > 0 && local !== remote && props.writeCheck(item, props.selectedDate, local).ok) n++;
  }
  return n;
});

function clearSelection() {
  batch.clear();
}

function selectAllVisible() {
  if (!allVisibleIds.value.length) return;
  batch.selectAll(allVisibleIds.value);
}

function invertVisibleSelection() {
  if (!allVisibleIds.value.length) return;
  batch.invert(allVisibleIds.value);
}

function toggleGroupSelection(ids: readonly string[]) {
  if (!ids.length) return;
  batch.toggleGroup(ids);
}

function handleToggleRowCheck(objectId: string, shiftKey: boolean) {
  batch.toggle(objectId, { shiftKey, orderedIds: allVisibleIds.value });
}

function handleSelectItem(objectId: string) {
  emit('selectItem', objectId);
  drawerOpen.value = true;
}

function onTableRowClick(objectId: string, e: MouseEvent) {
  if (hasSelection.value || e.ctrlKey || e.metaKey) {
    handleToggleRowCheck(objectId, e.shiftKey);
    return;
  }
  handleSelectItem(objectId);
}

function stepPeek(delta: -1 | 1) {
  const list = allVisibleIds.value;
  if (!list.length) return;
  const idx = props.selectedItemId ? list.indexOf(props.selectedItemId) : -1;
  const next =
    delta > 0
      ? idx < 0
        ? 0
        : (idx + 1) % list.length
      : idx <= 0
        ? list.length - 1
        : idx - 1;
  emit('selectItem', list[next]!);
}

useEventListener(window, 'keydown', (e: KeyboardEvent) => {
  const target = e.target as HTMLElement | null;
  const inInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable;
  if (e.key === 'Escape') {
    if (query.state.layout === 'table' && drawerOpen.value) {
      drawerOpen.value = false;
      return;
    }
    if (hasSelection.value) {
      clearSelection();
      return;
    }
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !inInput && allVisibleIds.value.length > 0) {
    e.preventDefault();
    selectAllVisible();
    return;
  }
  if (e.key === ' ' && !inInput && query.state.layout === 'table' && props.selectedEntry) {
    e.preventDefault();
    drawerOpen.value = !drawerOpen.value;
  }
});

// Helpers for table / row rendering
const GROUP_STYLE: Record<UnifiedGroup['tone'], { text: string; dot: string }> = {
  amber: { text: 'text-amber-600 dark:text-amber-400', dot: 'bg-amber-500' },
  rose: { text: 'text-rose-600 dark:text-rose-400', dot: 'bg-rose-500' },
  indigo: { text: 'text-indigo-600 dark:text-indigo-300', dot: 'bg-indigo-500' },
  emerald: { text: 'text-emerald-600 dark:text-emerald-400', dot: 'bg-emerald-500' },
  slate: { text: 'text-slate-500 dark:text-slate-400', dot: 'bg-slate-400' },
};

function totalLoggedOf(item: AitopItem): number {
  return roundHours(Math.max(sumManHours(item.manHours), item.doneHours ?? 0, props.localHours(item.objectId)));
}

function isLooksDone(item: AitopItem): boolean {
  if (isClosed(item)) return false;
  const logged = totalLoggedOf(item);
  if (logged <= 0) return false;
  const est = item.planHours ?? item.aiHours ?? 0;
  return est <= 0 || logged >= est;
}

function onInlineHoursChange(objectId: string, raw: string) {
  const v = Number(raw);
  if (!Number.isFinite(v)) return;
  const clamped = Math.max(0, Math.min(12, Math.round(v * 10) / 10));
  emit('setLocalHours', { objectId, date: props.selectedDate, hours: clamped });
}

function scheduleLabelOf(e: BoardEntry): { text: string; tone: 'indigo' | 'amber' | 'slate' } {
  if (!e.entry) return { text: '未排期', tone: 'slate' };
  if (e.entry.lane === 'resume') return { text: `被顶 ×${e.entry.bumpedCount}`, tone: 'amber' };
  const start = e.entry.date;
  const end = entryEndDate(e.entry);
  const startText = start === props.todayStr ? '今天' : start === props.tomorrowStr ? '明天' : start.slice(5);
  const rangeText = end > start ? `${startText}~${end.slice(5)}` : startText;
  return {
    text: `${rangeText} · ${e.entry.appetite}h`,
    tone: start === props.selectedDate || (start <= props.selectedDate && end >= props.selectedDate) ? 'indigo' : 'slate',
  };
}

function rowScheduleMenu(e: BoardEntry): DropdownGroup[] {
  return [
    {
      actions: [
        { label: '排到今天', icon: 'i-lucide-calendar-check', onSelect: () => emit('planTo', { objectId: e.item.objectId, date: props.todayStr }) },
        { label: '排到明天', icon: 'i-lucide-calendar-arrow-up', onSelect: () => emit('planTo', { objectId: e.item.objectId, date: props.tomorrowStr }) },
        { label: `顺延下一工作日 (${nextWorkdayAfterSelected.value.slice(5)})`, icon: 'i-lucide-fast-forward', onSelect: () => emit('planTo', { objectId: e.item.objectId, date: nextWorkdayAfterSelected.value }) },
        { label: `排到下周一 (${nextMondayStr.value.slice(5)})`, icon: 'i-lucide-calendar', onSelect: () => emit('planTo', { objectId: e.item.objectId, date: nextMondayStr.value }) },
      ],
    },
    ...(e.entry
      ? [{ actions: [{ label: '移出排期', icon: 'i-lucide-calendar-x', destructive: true, onSelect: () => emit('unplan', e.item.objectId) }] }]
      : []),
  ];
}

function groupMenu(g: UnifiedGroup): DropdownGroup[] {
  const items = g.items.slice(0, 100).map((e) => e.item);
  const ids = items.map((i) => i.objectId);
  const blocked = items.filter((i) => props.needsTransition(i));
  const isSnoozedGroup = query.state.preset === 'snoozed';

  const primaryActions = g.isTodayGroup
    ? [
        {
          label: `整组顺延到 ${nextWorkdayAfterSelected.value.slice(5)}`,
          icon: 'i-lucide-calendar-arrow-up',
          onSelect: () => {
            cohortRequest.value = {
              title: `整组顺延「${g.label}」`,
              description: `将本组排期顺延至下一工作日（${nextWorkdayAfterSelected.value}）`,
              actionLabel: '确认顺延',
              actionType: 'postpone',
              targetDate: nextWorkdayAfterSelected.value,
              items,
            };
          },
        },
        ...(blocked.length > 0
          ? [{ label: `整组扭状态 (${blocked.length} 条待扭转)`, icon: 'i-lucide-git-branch', onSelect: () => emit('openBatchTransition', blocked) }]
          : []),
        {
          label: '整组记 +0.5h',
          icon: 'i-lucide-clock',
          onSelect: () => {
            cohortRequest.value = {
              title: `整组记工时「${g.label}」`,
              description: `为本组在 ${props.selectedDate} 统一登记 +0.5h`,
              actionLabel: '确认记 +0.5h',
              actionType: 'log',
              logDelta: 0.5,
              items,
            };
          },
        },
        {
          label: '整组移出排期',
          icon: 'i-lucide-calendar-x',
          destructive: true,
          onSelect: () => {
            cohortRequest.value = {
              title: `整组移出「${g.label}」`,
              description: '将本组事项移回待排期池',
              actionLabel: '确认移出',
              actionType: 'unplan',
              items,
            };
          },
        },
      ]
    : [
        {
          label: `整组排入${targetDateLabel.value}`,
          icon: 'i-lucide-calendar-plus',
          onSelect: () => {
            cohortRequest.value = {
              title: `整组排入「${g.label}」`,
              description: `将本组事项排入 ${targetDateLabel.value}（${props.selectedDate}）`,
              actionLabel: `确认排入${targetDateLabel.value}`,
              actionType: 'plan',
              targetDate: props.selectedDate,
              items,
            };
          },
        },
        ...(blocked.length > 0
          ? [{ label: `整组扭状态 (${blocked.length} 条待扭转)`, icon: 'i-lucide-git-branch', onSelect: () => emit('openBatchTransition', blocked) }]
          : []),
        {
          label: isSnoozedGroup ? '整组恢复活跃' : '整组本地挂起',
          icon: isSnoozedGroup ? 'i-lucide-sun' : 'i-lucide-moon-star',
          onSelect: () => {
            cohortRequest.value = {
              title: `${isSnoozedGroup ? '整组恢复' : '整组挂起'}「${g.label}」`,
              description: isSnoozedGroup ? '恢复到活跃待排期' : '移出活跃待排期列表',
              actionLabel: isSnoozedGroup ? '确认恢复' : '确认挂起',
              actionType: isSnoozedGroup ? 'unsnooze' : 'snooze',
              items,
            };
          },
        },
      ];

  return [
    { actions: primaryActions },
    {
      actions: [
        { label: '勾选本组到批量栏', icon: 'i-lucide-check-square', onSelect: () => toggleGroupSelection(ids) },
        { label: '复制本组纯 Key', icon: 'i-lucide-copy', onSelect: () => emit('batchCopy', { objectIds: ids, mode: 'keys' }) },
        { label: '复制本组 Key + 标题', icon: 'i-lucide-align-left', onSelect: () => emit('batchCopy', { objectIds: ids, mode: 'keys-title' }) },
        { label: '复制本组 AI 核查', icon: 'i-lucide-sparkles', onSelect: () => emit('batchCopy', { objectIds: ids, mode: 'ai' }) },
      ],
    },
  ];
}

function handleConfirmCohort(payload: { request: CohortBatchRequest; objectIds: string[] }) {
  const { request, objectIds } = payload;
  if (request.actionType === 'plan' || request.actionType === 'postpone') {
    emit('batchPlanDate', { objectIds, date: request.targetDate ?? props.selectedDate });
  } else if (request.actionType === 'unplan') {
    emit('batchUnplan', objectIds);
  } else if (request.actionType === 'snooze') {
    emit('batchSnooze', { objectIds, snooze: true });
  } else if (request.actionType === 'unsnooze') {
    emit('batchSnooze', { objectIds, snooze: false });
  } else if (request.actionType === 'log') {
    emit('batchLog', { objectIds, delta: request.logDelta ?? 0.5 });
  }
}

// Focus timer
const focusTimer = useFocusTimer();
const isTimerOnSelected = computed(
  () => !!props.selectedEntry && focusTimer.activeObjectId.value === props.selectedEntry.item.objectId,
);

function handleToggleFocusTimer() {
  if (!props.selectedEntry) return;
  const id = props.selectedEntry.item.objectId;
  if (focusTimer.activeObjectId.value === id && focusTimer.isRunning.value) focusTimer.pause();
  else focusTimer.start(id);
}

function handleFinishFocusTimer() {
  if (!props.selectedEntry) return;
  const collected = focusTimer.stopAndCollect();
  if (collected && collected.hours > 0) emit('log', { objectId: collected.objectId, delta: collected.hours });
}

const activeTimerItem = computed(() =>
  focusTimer.activeObjectId.value ? props.byId.get(focusTimer.activeObjectId.value) ?? null : null,
);

function onDropToSelected(e: DragEvent) {
  dropActive.value = false;
  const objectId = e.dataTransfer?.getData('text/plain');
  if (objectId) emit('planTo', { objectId, date: props.selectedDate });
}
</script>

<template>
  <div class="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-slate-50/45 dark:bg-[#0d0a1f]">
    <!-- Top Slim 48px Unified Workbench Header -->
    <UnifiedFilterBar
      :state="query.state"
      :preset-counts="query.presetCounts.value"
      :facet-options="query.facetOptions.value"
      :active-filter-count="query.activeFilterCount.value"
      :has-active-filters="query.hasActiveFilters.value"
      :result-count="query.filteredEntries.value.length"
      :planned-hours="selectedLoad.planned"
      :logged-hours="Math.max(selectedLoad.aitopLogged, selectedLoad.localLogged)"
      :gap-count="gapCount"
      :writing-all="writingAll"
      @apply-preset="query.applyPreset"
      @set-layout="query.setLayout"
      @update-text="(v) => (query.state.text = v)"
      @toggle-kind="(k) => query.toggleArrayFacet('kinds', k)"
      @toggle-status="(s) => query.toggleArrayFacet('statuses', s)"
      @toggle-version="(v) => query.toggleArrayFacet('versions', v)"
      @toggle-severity="(sev) => query.toggleArrayFacet('severities', sev)"
      @toggle-blocked="query.state.facets.onlyBlocked = !query.state.facets.onlyBlocked"
      @toggle-ready-to-close="query.state.facets.onlyReadyToClose = !query.state.facets.onlyReadyToClose"
      @update-sort="(s) => (query.state.sort = s)"
      @update-group-by="(g) => (query.state.groupBy = g)"
      @reset-filters="query.resetFilters"
      @write-all="emit('writeAll')"
      @copy-day="(mode) => emit('copyDay', mode)"
      @open-shutdown="emit('openShutdown')"
    />

    <!-- Ultra-Slim Single-Line 7-Day Capacity Strip -->
    <WeekStrip
      :popup="popup"
      :days="days"
      :loads="weekLoads"
      :day-items="dayItems"
      :gaps="gapByDate"
      :interrupts="interruptByDate"
      :rest-days="restDays"
      :selected="selectedDate"
      :today-str="todayStr"
      :rest-today="restToday"
      :has-selected-entries="selectedEntries.length > 0"
      @select="emit('selectDate', $event)"
      @shift-week="emit('shiftWeek', $event)"
      @go-today="emit('goToday')"
      @toggle-rest="emit('toggleRest')"
      @plan-by-schedule="emit('planBySchedule')"
      @fill-today="emit('fillToday')"
      @postpone-undone="emit('postponeUndone')"
      @open-insert-forecast="emit('openInsertForecast')"
      @drop-item="emit('planTo', $event)"
    />

    <!-- Active Focus Timer Banner -->
    <div
      v-if="activeTimerItem"
      class="flex shrink-0 items-center justify-between gap-2 border-b border-indigo-200/80 bg-indigo-50/80 px-4 py-1.5 text-xs dark:border-indigo-500/25 dark:bg-indigo-500/12"
    >
      <div class="flex min-w-0 items-center gap-2">
        <span class="h-2 w-2 rounded-full bg-indigo-500" :class="focusTimer.isRunning.value ? 'animate-pulse' : ''" />
        <span class="font-mono font-semibold text-indigo-700 dark:text-indigo-300">{{ focusTimer.formattedElapsed.value }}</span>
        <button
          type="button"
          class="truncate font-medium text-slate-800 hover:underline dark:text-slate-100"
          @click="handleSelectItem(activeTimerItem.objectId)"
        >
          {{ activeTimerItem.key }} · {{ activeTimerItem.name }}
        </button>
      </div>
      <div class="flex shrink-0 items-center gap-1.5">
        <Button
          variant="secondary"
          size="sm"
          :icon="focusTimer.isRunning.value ? 'i-lucide-pause' : 'i-lucide-play'"
          class="!h-6 !px-2 !text-[10.5px]"
          @click="focusTimer.isRunning.value ? focusTimer.pause() : focusTimer.start(activeTimerItem.objectId)"
        >
          {{ focusTimer.isRunning.value ? '暂停' : '继续' }}
        </Button>
        <Button
          variant="primary"
          size="sm"
          icon="i-lucide-check-circle-2"
          class="!h-6 !px-2 !text-[10.5px]"
          @click="
            () => {
              const res = focusTimer.stopAndCollect();
              if (res && res.hours > 0) emit('log', { objectId: res.objectId, delta: res.hours });
            }
          "
        >
          结束并记工时
        </Button>
      </div>
    </div>

    <!-- ======================== LAYOUT A: SPLIT VIEW (List + Right Inspector) ======================== -->
    <div
      v-if="query.state.layout === 'split'"
      class="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[420px_minmax(0,1fr)] xl:grid-cols-[460px_minmax(0,1fr)]"
    >
      <aside class="flex min-h-0 flex-col border-r border-slate-200/80 bg-slate-50/55 dark:border-white/[0.07] dark:bg-[#0f0c22]/65">
        <div
          class="min-h-0 flex-1 overflow-y-auto p-2.5 pb-20 transition-colors"
          :class="dropActive ? 'bg-indigo-500/8 ring-2 ring-inset ring-indigo-500/40' : ''"
          @dragover.prevent="dropActive = true"
          @dragleave="dropActive = false"
          @drop="onDropToSelected"
        >
          <div v-if="selectedRest && query.state.preset === 'today'" class="mb-2 flex items-center px-1">
            <Badge variant="warning" class="!px-1.5 !py-0 !text-[9.5px]">今日标记为休息日</Badge>
          </div>

          <div v-if="loading && !query.filteredEntries.value.length" class="space-y-1.5">
            <Skeleton v-for="i in 6" :key="i" class="h-12 w-full rounded-lg" />
          </div>

          <div v-else-if="query.groupedEntries.value.length" class="space-y-3">
            <div v-for="g in query.groupedEntries.value" :key="g.key">
              <div class="group/hdr mb-1.5 flex items-center justify-between gap-2 px-1">
                <div class="flex items-center gap-1.5 text-[11px] font-semibold" :class="GROUP_STYLE[g.tone].text">
                  <button
                    type="button"
                    class="flex h-3.5 w-3.5 items-center justify-center rounded border transition-opacity"
                    :class="
                      batch.isGroupAllSelected(g.items.slice(0, 100).map((e) => e.item.objectId))
                        ? 'border-indigo-500 bg-indigo-500 text-white opacity-100'
                        : batch.isGroupPartialSelected(g.items.slice(0, 100).map((e) => e.item.objectId))
                          ? 'border-indigo-500 bg-indigo-500/20 text-indigo-600 opacity-100 dark:text-indigo-300'
                          : hasSelection
                            ? 'border-slate-300 text-transparent opacity-100 hover:border-indigo-400 dark:border-white/30'
                            : 'border-slate-300 text-transparent opacity-0 group-hover/hdr:opacity-100 hover:border-indigo-400 dark:border-white/30'
                    "
                    title="全选/取消本组"
                    @click="toggleGroupSelection(g.items.slice(0, 100).map((e) => e.item.objectId))"
                  >
                    <i
                      :class="batch.isGroupPartialSelected(g.items.slice(0, 100).map((e) => e.item.objectId)) ? 'i-lucide-minus' : 'i-lucide-check'"
                      class="h-2.5 w-2.5"
                    />
                  </button>
                  <span class="h-1.5 w-1.5 rounded-full" :class="GROUP_STYLE[g.tone].dot" />
                  <span>{{ g.label }}</span>
                  <span class="font-mono text-[10px] opacity-75">{{ g.items.length }}</span>
                </div>
                <div class="flex items-center gap-1.5">
                  <span v-if="g.hours > 0" class="font-mono text-[10px] opacity-60 tabular-nums">{{ g.hours }}h</span>
                  <DropdownMenu :groups="groupMenu(g)" align="end">
                    <template #trigger>
                      <Button variant="ghost" size="sm" class="!h-5 !rounded !px-1.5 !text-[10px] opacity-70 hover:opacity-100">
                        整组 ▾
                      </Button>
                    </template>
                  </DropdownMenu>
                </div>
              </div>

              <div class="space-y-1">
                <TaskRow
                  v-for="e in g.items.slice(0, 100)"
                  :key="e.item.objectId"
                  :mode="g.isTodayGroup ? 'active' : 'backlog'"
                  :item="e.item"
                  :entry="e.entry"
                  :selected="selectedItemId === e.item.objectId"
                  :select-mode="hasSelection"
                  :checked="batch.isSelected(e.item.objectId)"
                  :show-cock="!popup"
                  :snoozed="isSnoozed(e.item.objectId)"
                  :status-blocked="needsTransition(e.item)"
                  :plan-note="g.isTodayGroup ? undefined : backlogNote(e)"
                  :target-date-label="targetDateLabel"
                  :local-hours="localHours(e.item.objectId)"
                  :remote-hours="remoteHours(e.item)"
                  :write-check="writeCheck(e.item, selectedDate, localHours(e.item.objectId))"
                  :writing="isWriting(e.item.objectId, selectedDate)"
                  @select="handleSelectItem(e.item.objectId)"
                  @toggle-check="(shiftKey) => handleToggleRowCheck(e.item.objectId, shiftKey)"
                  @plan="emit('planTo', { objectId: e.item.objectId, date: selectedDate })"
                  @snooze="emit('toggleSnooze', e.item.objectId)"
                  @log="(delta) => emit('log', { objectId: e.item.objectId, delta })"
                  @set-hours="(hours) => emit('setLocalHours', { objectId: e.item.objectId, date: selectedDate, hours })"
                  @write="emit('write', e.item.objectId)"
                  @transition="emit('transition', e.item)"
                  @postpone="emit('planTo', { objectId: e.item.objectId, date: nextWorkdayAfterSelected })"
                  @unplan="emit('unplan', e.item.objectId)"
                  @open-external="emit('openExternal', e.item.key)"
                />
                <p v-if="g.items.length > 100" class="py-1 text-center text-[10px] opacity-50">
                  还有 {{ g.items.length - 100 }} 条，按 / 搜索精确定位
                </p>
              </div>
            </div>
          </div>

          <Empty
            v-else
            :icon="query.hasActiveFilters.value ? 'i-lucide-search-x' : 'i-lucide-calendar-plus'"
            :title="query.hasActiveFilters.value ? '没有匹配的事项' : (selectedRest && query.state.preset === 'today' ? '这一天是休息日' : '当前视图暂无事项')"
            :description="query.hasActiveFilters.value ? '试试调整筛选条件或清空搜索' : '切换到「待排期」排入，或点击自动补满今日'"
            class="py-8"
          >
            <template #action>
              <Button v-if="query.hasActiveFilters.value" variant="secondary" size="sm" @click="query.resetFilters">
                清空筛选
              </Button>
              <Button
                v-else-if="query.state.preset === 'today' && selectedDate === todayStr && !restToday && backlogAll.length > 0"
                variant="primary"
                size="sm"
                icon="i-lucide-wand-2"
                @click="emit('fillToday')"
              >
                按优先级补满今日 8h
              </Button>
            </template>
          </Empty>

          <!-- Unplanned Items with Hours (visible on today preset) -->
          <div
            v-if="query.state.preset === 'today' && selectedUnplanned.length"
            class="mt-4 border-t border-slate-200/70 pt-3 dark:border-white/[0.07]"
          >
            <div class="mb-1.5 flex items-center justify-between gap-2 px-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
              <span class="flex items-center gap-1.5">
                <i class="i-lucide-clock h-3.5 w-3.5" />
                <span>有工时但未排期 ({{ selectedUnplanned.length }})</span>
              </span>
              <Button
                variant="secondary"
                size="sm"
                icon="i-lucide-calendar-check-2"
                class="!h-5 !rounded-md !border-amber-300/80 !bg-amber-50 !px-1.5 !text-[10px] !text-amber-700 hover:!bg-amber-100 dark:!border-amber-500/40 dark:!bg-amber-500/15 dark:!text-amber-300"
                @click="emit('batchPlanDate', { objectIds: selectedUnplanned.map((u) => u.objectId), date: selectedDate })"
              >
                一键补排
              </Button>
            </div>
            <div class="space-y-1">
              <div
                v-for="u in selectedUnplanned"
                :key="u.objectId"
                class="group flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-dashed border-amber-300/80 bg-amber-50/45 px-2.5 py-1.5 text-xs hover:bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10"
                @click="handleSelectItem(u.objectId)"
              >
                <div class="min-w-0 flex-1">
                  <span class="font-mono text-[10px] opacity-65">{{ u.key }} · {{ u.status }}</span>
                  <p class="truncate font-medium">{{ u.name }}</p>
                </div>
                <span class="font-mono text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                  {{ Math.max(localHours(u.objectId), itemLoggedOn(u, selectedDate)) }}h
                </span>
              </div>
            </div>
          </div>

          <!-- Done Items (visible on today preset) -->
          <div
            v-if="query.state.preset === 'today' && doneItems.length"
            class="mt-4 border-t border-slate-200/70 pt-2.5 dark:border-white/[0.07]"
          >
            <div class="flex items-center justify-between gap-2 px-1">
              <span class="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                <i class="i-lucide-check-circle-2 h-3.5 w-3.5" />
                <span>已完成归档 ({{ doneItems.length }})</span>
              </span>
              <Button
                v-if="donePlannedIds.length > 0"
                variant="ghost"
                size="sm"
                class="!h-5 !px-1.5 !text-[10px] text-slate-500 hover:text-rose-600"
                @click="emit('batchUnplan', donePlannedIds)"
              >
                清残留 ({{ donePlannedIds.length }})
              </Button>
            </div>
            <div class="mt-1.5 space-y-1">
              <div
                v-for="d in doneItems.slice(0, 12)"
                :key="d.objectId"
                class="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-slate-200/60 bg-white/60 px-2.5 py-1.5 text-xs opacity-75 hover:opacity-100 dark:border-white/[0.06] dark:bg-white/[0.02]"
                @click="handleSelectItem(d.objectId)"
              >
                <div class="min-w-0 flex-1">
                  <span class="font-mono text-[10px] opacity-60">{{ d.key }} · {{ d.status }}</span>
                  <p class="truncate">{{ d.name }}</p>
                </div>
                <Button variant="ghost" size="icon-sm" icon="i-lucide-external-link" class="!h-5 !w-5 opacity-60" @click.stop="emit('openExternal', d.key)" />
              </div>
            </div>
          </div>
        </div>
      </aside>

      <!-- Desktop Right Main Inspector -->
      <main class="hidden min-h-0 flex-col overflow-hidden lg:flex">
        <TaskInspector
          tab="detail"
          hide-tab-bar
          :workspace-key="workspaceKey"
          :item="selectedEntry?.item ?? null"
          :entry="selectedEntry?.entry"
          :selected-date="selectedDate"
          :today-str="todayStr"
          :tomorrow-str="tomorrowStr"
          :local-hours="selectedEntry ? localHours(selectedEntry.item.objectId) : 0"
          :local-hours-of-date="(d) => selectedEntry ? localHoursOfDate(selectedEntry.item.objectId, d) : 0"
          :remote-hours="selectedEntry ? remoteHours(selectedEntry.item) : 0"
          :write-check="selectedEntry ? writeCheck(selectedEntry.item, selectedDate, localHours(selectedEntry.item.objectId)) : undefined"
          :write-check-of-date="(d, h) => selectedEntry ? writeCheck(selectedEntry.item, d, h) : { ok: false, reason: '未选中事项' }"
          :writing="selectedEntry ? isWriting(selectedEntry.item.objectId, selectedDate) : false"
          :is-writing-date="(d) => selectedEntry ? isWriting(selectedEntry.item.objectId, d) : false"
          :saving-plan-hours="savingPlanHours"
          :saving-solution="savingSolution"
          :snoozed="selectedEntry ? isSnoozed(selectedEntry.item.objectId) : false"
          :status-blocked="selectedEntry ? needsTransition(selectedEntry.item) : false"
          :required-status="selectedEntry ? requiredStatus(selectedEntry.item) : undefined"
          :can-interrupt="canInterrupt"
          :timer-active="isTimerOnSelected"
          :timer-running="isTimerOnSelected && focusTimer.isRunning.value"
          :timer-text="focusTimer.formattedElapsed.value"
          :reconcile-rows="reconcileRows"
          :hours-available="hoursAvailable"
          :copied="copied"
          :writing-all="writingAll"
          @plan="(date) => selectedEntry && emit('planTo', { objectId: selectedEntry.item.objectId, date })"
          @plan-range="({ startDate, endDate }) => selectedEntry && emit('planRange', { objectId: selectedEntry.item.objectId, startDate, endDate })"
          @write-schedule="({ startDate, endDate, hours }) => selectedEntry && emit('writeSchedule', { objectId: selectedEntry.item.objectId, startDate, endDate, hours })"
          @unplan="selectedEntry && emit('unplan', selectedEntry.item.objectId)"
          @toggle-snooze="selectedEntry && emit('toggleSnooze', selectedEntry.item.objectId)"
          @appetite="(hours) => selectedEntry && emit('appetite', { objectId: selectedEntry.item.objectId, hours })"
          @log="(delta) => selectedEntry && emit('log', { objectId: selectedEntry.item.objectId, delta })"
          @set-local-hours="({ date, hours }) => selectedEntry && emit('setLocalHours', { objectId: selectedEntry.item.objectId, date, hours })"
          @write="selectedEntry && emit('write', selectedEntry.item.objectId)"
          @write-date-hours="({ date, hours }) => selectedEntry && emit('writeDateHours', { objectId: selectedEntry.item.objectId, date, hours })"
          @clear-hours="selectedEntry && emit('clearHours', selectedEntry.item.objectId)"
          @clear-date-hours="(date) => selectedEntry && emit('clearDateHours', { objectId: selectedEntry.item.objectId, date })"
          @save-dates="(data) => selectedEntry && emit('saveDates', { objectId: selectedEntry.item.objectId, data })"
          @update-plan-hours="(hours) => selectedEntry && emit('updatePlanHours', { objectId: selectedEntry.item.objectId, hours })"
          @update-solution="(solution) => selectedEntry && emit('updateSolution', { objectId: selectedEntry.item.objectId, solution })"
          @reason="(text) => selectedEntry && emit('reason', { objectId: selectedEntry.item.objectId, text })"
          @transition="selectedEntry && emit('transition', selectedEntry.item)"
          @interrupt="selectedEntry && emit('interrupt', selectedEntry.item)"
          @handoff="selectedEntry && emit('handoff', selectedEntry)"
          @open-external="selectedEntry && emit('openExternal', selectedEntry.item.key)"
          @toggle-timer="handleToggleFocusTimer"
          @finish-timer="handleFinishFocusTimer"
          @start-working="selectedEntry && emit('startWorking', selectedEntry.item)"
        />
      </main>
    </div>

    <!-- ======================== LAYOUT B: FULL-WIDTH TABLE VIEW ======================== -->
    <div v-else class="min-h-0 flex-1 overflow-y-auto px-4 py-3 pb-20">
      <div
        v-if="query.groupedEntries.value.length"
        class="mb-2 hidden items-center gap-3 rounded-lg border border-slate-200/70 bg-white/80 px-3 py-1.5 text-[10.5px] font-semibold tracking-wide text-slate-500 uppercase lg:flex dark:border-white/[0.06] dark:bg-[#14112c]/80 dark:text-slate-400"
      >
        <span class="flex w-[210px] shrink-0 items-center gap-2">
          <button
            type="button"
            class="flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors"
            :class="
              allVisibleSelected
                ? 'border-indigo-500 bg-indigo-500 text-white'
                : batch.isGroupPartialSelected(allVisibleIds)
                  ? 'border-indigo-500 bg-indigo-500/20 text-indigo-600 dark:text-indigo-300'
                  : 'border-slate-300 bg-white text-transparent hover:border-indigo-400 dark:border-white/30 dark:bg-white/[0.05]'
            "
            title="全选 / 取消全选当前列表 (Ctrl/Cmd+A)"
            @click="allVisibleSelected ? batch.setMany(allVisibleIds, false) : selectAllVisible()"
          >
            <i :class="batch.isGroupPartialSelected(allVisibleIds) ? 'i-lucide-minus' : 'i-lucide-check'" class="h-3 w-3" />
          </button>
          <span>单号 / 类型</span>
        </span>
        <span class="min-w-0 flex-1">事项标题与关键标签</span>
        <span class="w-[100px] shrink-0">状态</span>
        <span class="hidden w-[96px] shrink-0 xl:block">版本 / 积压</span>
        <span class="w-[128px] shrink-0">排期</span>
        <span class="w-[162px] shrink-0">工时登记与写回</span>
        <span class="w-[56px] shrink-0 text-right">操作</span>
      </div>

      <div v-if="loading && !query.filteredEntries.value.length" class="space-y-2">
        <Skeleton v-for="i in 6" :key="i" class="h-12 w-full rounded-xl" />
      </div>

      <div v-else-if="query.groupedEntries.value.length" class="space-y-4">
        <section v-for="g in query.groupedEntries.value" :key="g.key">
          <div class="group/ghdr mb-1.5 flex items-center justify-between gap-2 px-1">
            <div class="flex items-center gap-2 text-xs font-semibold" :class="GROUP_STYLE[g.tone].text">
              <button
                type="button"
                class="flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-opacity"
                :class="
                  batch.isGroupAllSelected(g.items.slice(0, 100).map((e) => e.item.objectId))
                    ? 'border-indigo-500 bg-indigo-500 text-white opacity-100'
                    : batch.isGroupPartialSelected(g.items.slice(0, 100).map((e) => e.item.objectId))
                      ? 'border-indigo-500 bg-indigo-500/20 text-indigo-600 opacity-100 dark:text-indigo-300'
                      : hasSelection
                        ? 'border-slate-300 text-transparent opacity-100 hover:border-indigo-400 dark:border-white/30'
                        : 'border-slate-300 text-transparent opacity-0 group-hover/ghdr:opacity-100 hover:border-indigo-400 dark:border-white/30'
                "
                title="全选/取消本组"
                @click="toggleGroupSelection(g.items.slice(0, 100).map((e) => e.item.objectId))"
              >
                <i :class="batch.isGroupPartialSelected(g.items.slice(0, 100).map((e) => e.item.objectId)) ? 'i-lucide-minus' : 'i-lucide-check'" class="h-3 w-3" />
              </button>
              <span class="h-2 w-2 rounded-full" :class="GROUP_STYLE[g.tone].dot" />
              <span>{{ g.label }}</span>
              <Badge variant="secondary" class="font-mono !px-1.5 !py-0 !text-[10px]">{{ g.items.length }}</Badge>
              <span v-if="g.hours > 0" class="font-mono text-[11px] font-normal opacity-65 tabular-nums">合计 {{ g.hours }}h</span>
            </div>
            <DropdownMenu :groups="groupMenu(g)" align="end">
              <template #trigger>
                <Button variant="secondary" size="sm" class="!h-6 !rounded-md !px-2 !text-[10.5px]">
                  整组批量 ▾
                </Button>
              </template>
            </DropdownMenu>
          </div>

          <div class="divide-y divide-slate-200/65 overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-2xs dark:divide-white/[0.06] dark:border-white/[0.08] dark:bg-[#151230]">
            <div
              v-for="e in g.items.slice(0, 100)"
              :key="e.item.objectId"
              class="group relative flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 transition-colors hover:bg-slate-50/90 lg:flex-nowrap dark:hover:bg-white/[0.03]"
              :class="[
                batch.isSelected(e.item.objectId)
                  ? 'bg-indigo-500/[0.08] dark:bg-indigo-500/[0.16]'
                  : selectedItemId === e.item.objectId && drawerOpen
                    ? 'bg-indigo-500/[0.05] dark:bg-indigo-500/[0.1]'
                    : !popup && isCocked(e.item.objectId)
                      ? 'bg-amber-50/45 dark:bg-amber-500/[0.06]'
                      : '',
              ]"
              @click="onTableRowClick(e.item.objectId, $event)"
            >
              <span v-if="!popup && isCocked(e.item.objectId)" class="pointer-events-none absolute bottom-1 left-0 top-1 w-[3px] rounded-r-full bg-amber-500" />
              <span v-else-if="selectedItemId === e.item.objectId && drawerOpen" class="pointer-events-none absolute bottom-1 left-0 top-1 w-[3px] rounded-r-full bg-indigo-500" />

              <!-- Col 1: Hover Checkbox + Full Key -->
              <div class="flex w-[210px] shrink-0 items-center gap-2" @click.stop>
                <button
                  type="button"
                  role="checkbox"
                  :aria-checked="batch.isSelected(e.item.objectId)"
                  class="flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-all"
                  :class="
                    batch.isSelected(e.item.objectId)
                      ? 'border-indigo-500 bg-indigo-500 text-white opacity-100'
                      : hasSelection
                        ? 'border-slate-300 bg-white text-transparent opacity-100 hover:border-indigo-400 dark:border-white/30 dark:bg-white/[0.05]'
                        : 'border-slate-300 bg-white text-transparent opacity-0 group-hover:opacity-100 hover:border-indigo-400 dark:border-white/30 dark:bg-white/[0.05]'
                  "
                  :title="batch.isSelected(e.item.objectId) ? '取消勾选' : '勾选以批量操作（Shift 连选）'"
                  @click="handleToggleRowCheck(e.item.objectId, $event.shiftKey)"
                >
                  <i class="i-lucide-check h-3 w-3" />
                </button>
                <span
                  class="h-2 w-2 shrink-0 rounded-full"
                  :class="needsTransition(e.item) ? 'border-2 border-amber-500 bg-transparent' : isDefect(e.item) ? 'bg-rose-500' : 'bg-indigo-500'"
                />
                <button
                  type="button"
                  class="whitespace-nowrap rounded px-1 py-0.5 font-mono text-[11.5px] font-semibold tracking-[-0.01em] text-slate-600 transition-colors hover:bg-indigo-500/10 hover:text-indigo-600 dark:text-slate-300 dark:hover:text-indigo-300"
                  title="点击复制单号（Shift+点击 复制单号+标题）"
                  @click="emit('copyKey', { item: e.item, withTitle: $event.shiftKey })"
                >
                  {{ e.item.key }}
                </button>
              </div>

              <!-- Col 2: Title & Badges -->
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5">
                  <span class="truncate text-[13px] font-medium text-slate-900 dark:text-slate-100">
                    {{ e.item.name || e.item.key }}
                  </span>
                  <Badge v-if="e.item.severity === '致命'" variant="destructive" class="shrink-0 !px-1 !py-0 !text-[9.5px]">致命</Badge>
                  <Badge v-else-if="e.item.severity === '严重'" variant="warning" class="shrink-0 !px-1 !py-0 !text-[9.5px]">严重</Badge>
                  <Badge v-if="isLooksDone(e.item)" variant="success" class="shrink-0 !px-1.5 !py-0 !text-[9.5px]">
                    已登 {{ totalLoggedOf(e.item) }}h · 可收尾
                  </Badge>
                </div>
                <div v-if="getCockedNote(e.item.objectId)?.nextAction" class="mt-0.5 truncate text-[11px] text-amber-600 dark:text-amber-400">
                  ↳ 回来先做：{{ getCockedNote(e.item.objectId)?.nextAction }}
                </div>
              </div>

              <!-- Col 3: Status -->
              <div class="flex w-[100px] shrink-0 items-center" @click.stop>
                <button
                  type="button"
                  class="inline-flex max-w-full items-center gap-1 truncate rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors"
                  :class="
                    needsTransition(e.item)
                      ? 'border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300'
                      : 'border-slate-200/80 bg-slate-50 text-slate-700 hover:border-indigo-300 hover:text-indigo-600 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300'
                  "
                  :title="needsTransition(e.item) ? '待扭转：点击推进到可开工状态' : '点击扭转工作流状态'"
                  @click="emit('transition', e.item)"
                >
                  <i :class="needsTransition(e.item) ? 'i-lucide-zap' : 'i-lucide-git-branch'" class="h-3 w-3 shrink-0" />
                  <span class="truncate">{{ e.item.status }}</span>
                </button>
              </div>

              <!-- Col 4: Version / Age -->
              <div class="hidden w-[96px] shrink-0 flex-col font-mono text-[10.5px] text-slate-500 xl:flex dark:text-slate-400">
                <span v-if="e.item.version" class="truncate">{{ e.item.version }}</span>
                <span v-else class="opacity-45">-</span>
                <span v-if="(itemAgeDays(e.item) ?? 0) > 0" :class="(itemAgeDays(e.item) ?? 0) >= 7 ? 'text-amber-600 dark:text-amber-400' : 'opacity-65'">
                  已开 {{ itemAgeDays(e.item) }}d
                </span>
              </div>

              <!-- Col 5: Schedule -->
              <div class="flex w-[128px] shrink-0 items-center gap-1" @click.stop>
                <DropdownMenu :groups="rowScheduleMenu(e)" align="start">
                  <template #trigger>
                    <button
                      type="button"
                      class="truncate rounded-md px-1.5 py-0.5 font-mono text-[10.5px] transition-colors hover:ring-1 hover:ring-indigo-400/50 tabular-nums"
                      :class="
                        scheduleLabelOf(e).tone === 'indigo'
                          ? 'bg-indigo-500/10 font-medium text-indigo-700 dark:text-indigo-300'
                          : scheduleLabelOf(e).tone === 'amber'
                            ? 'bg-amber-500/12 font-medium text-amber-700 dark:text-amber-300'
                            : 'bg-slate-100 text-slate-500 hover:text-slate-800 dark:bg-white/[0.06] dark:text-slate-400'
                      "
                    >
                      {{ scheduleLabelOf(e).text }} ▾
                    </button>
                  </template>
                </DropdownMenu>
                <Tooltip v-if="!g.isTodayGroup" :content="`排入${targetDateLabel}`">
                  <Button variant="secondary" size="icon-sm" icon="i-lucide-plus" class="!h-5 !w-5 !rounded" @click="emit('planTo', { objectId: e.item.objectId, date: selectedDate })" />
                </Tooltip>
              </div>

              <!-- Col 6: Hours & Writeback -->
              <div class="flex w-[162px] shrink-0 items-center gap-1.5" @click.stop>
                <HoursInput
                  :model-value="localHours(e.item.objectId)"
                  size="sm"
                  :step="0.1"
                  :max="12"
                  :show-unit="false"
                  aria-label="当日工时"
                  @update:model-value="(h) => emit('setLocalHours', { objectId: e.item.objectId, date: selectedDate, hours: h })"
                />
                <span class="font-mono text-[10px] opacity-55 tabular-nums">
                  /{{ remainingHours(e.item) ?? '-' }}h
                </span>
                <Button
                  v-if="localHours(e.item.objectId) > 0 && localHours(e.item.objectId) !== remoteHours(e.item)"
                  variant="primary"
                  size="sm"
                  class="!h-6 !rounded-md !px-1.5 !text-[10px]"
                  :disabled="!writeCheck(e.item, selectedDate, localHours(e.item.objectId)).ok || isWriting(e.item.objectId, selectedDate)"
                  @click="emit('write', e.item.objectId)"
                >
                  {{ isWriting(e.item.objectId, selectedDate) ? '…' : '写回' }}
                </Button>
              </div>

              <!-- Col 7: Quick Actions -->
              <div class="flex w-[56px] shrink-0 items-center justify-end gap-0.5" @click.stop>
                <Tooltip v-if="!popup" :content="isCocked(e.item.objectId) ? '取消待续断点' : '标为待续断点'">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    :icon="isCocked(e.item.objectId) ? 'i-lucide-bookmark-check' : 'i-lucide-corner-up-right'"
                    class="!h-6 !w-6"
                    :class="isCocked(e.item.objectId) ? '!text-amber-600 dark:!text-amber-400' : 'opacity-0 group-hover:opacity-65 hover:!opacity-100'"
                    @click="toggleCock(e.item.objectId, e.entry?.nextStep)"
                  />
                </Tooltip>
                <Tooltip content="在 AITOP 打开原单">
                  <Button variant="ghost" size="icon-sm" icon="i-lucide-external-link" class="!h-6 !w-6 opacity-55 hover:opacity-100" @click="emit('openExternal', e.item.key)" />
                </Tooltip>
              </div>
            </div>
          </div>
        </section>
      </div>

      <Empty
        v-else
        icon="i-lucide-search-x"
        title="没有匹配的事项"
        description="试试切换上方预设视图或清空筛选条件"
        class="py-12"
      >
        <template #action>
          <Button v-if="query.hasActiveFilters.value" variant="secondary" size="sm" @click="query.resetFilters">
            清空筛选
          </Button>
        </template>
      </Empty>
    </div>

    <!-- Unified Slide-Over Detail Peek Drawer (always used in Table; <1024px in Split) -->
    <Transition name="peek-drawer">
      <div
        v-if="drawerOpen && selectedEntry"
        class="fixed inset-0 z-40 flex justify-end bg-black/25 backdrop-blur-[1px]"
        :class="query.state.layout === 'split' ? 'lg:hidden' : ''"
        @click.self="drawerOpen = false"
      >
        <div class="flex h-full w-[min(940px,92vw)] flex-col border-l border-slate-200/80 bg-white shadow-2xl dark:border-white/[0.1] dark:bg-[#100d24]">
          <div class="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/80 px-4 py-2 dark:border-white/[0.08] dark:bg-white/[0.03]">
            <div class="flex items-center gap-1.5">
              <Tooltip content="上一条">
                <Button variant="ghost" size="icon-sm" icon="i-lucide-chevron-up" class="!h-6 !w-6" @click="stepPeek(-1)" />
              </Tooltip>
              <Tooltip content="下一条">
                <Button variant="ghost" size="icon-sm" icon="i-lucide-chevron-down" class="!h-6 !w-6" @click="stepPeek(1)" />
              </Tooltip>
              <span class="ml-1 font-mono text-xs font-semibold text-indigo-600 dark:text-indigo-300">
                {{ selectedEntry.item.key }}
              </span>
              <span class="hidden truncate text-xs opacity-60 sm:inline">· 事项详情（Esc 关闭）</span>
            </div>
            <Button variant="ghost" size="icon-sm" icon="i-lucide-x" @click="drawerOpen = false" />
          </div>
          <div class="min-h-0 flex-1 overflow-hidden">
            <TaskInspector
              tab="detail"
              hide-tab-bar
              :workspace-key="workspaceKey"
              :item="selectedEntry.item"
              :entry="selectedEntry.entry"
              :selected-date="selectedDate"
              :today-str="todayStr"
              :tomorrow-str="tomorrowStr"
              :local-hours="localHours(selectedEntry.item.objectId)"
              :local-hours-of-date="(d) => selectedEntry ? localHoursOfDate(selectedEntry.item.objectId, d) : 0"
              :remote-hours="remoteHours(selectedEntry.item)"
              :write-check="writeCheck(selectedEntry.item, selectedDate, localHours(selectedEntry.item.objectId))"
              :write-check-of-date="(d, h) => selectedEntry ? writeCheck(selectedEntry.item, d, h) : { ok: false, reason: '未选中事项' }"
              :writing="isWriting(selectedEntry.item.objectId, selectedDate)"
              :is-writing-date="(d) => selectedEntry ? isWriting(selectedEntry.item.objectId, d) : false"
              :saving-plan-hours="savingPlanHours"
              :saving-solution="savingSolution"
              :snoozed="isSnoozed(selectedEntry.item.objectId)"
              :status-blocked="needsTransition(selectedEntry.item)"
              :required-status="requiredStatus(selectedEntry.item)"
              :can-interrupt="canInterrupt"
              :timer-active="isTimerOnSelected"
              :timer-running="isTimerOnSelected && focusTimer.isRunning.value"
              :timer-text="focusTimer.formattedElapsed.value"
              :reconcile-rows="reconcileRows"
              :hours-available="hoursAvailable"
              :copied="copied"
              :writing-all="writingAll"
              @plan="(date) => selectedEntry && emit('planTo', { objectId: selectedEntry.item.objectId, date })"
              @plan-range="({ startDate, endDate }) => selectedEntry && emit('planRange', { objectId: selectedEntry.item.objectId, startDate, endDate })"
              @write-schedule="({ startDate, endDate, hours }) => selectedEntry && emit('writeSchedule', { objectId: selectedEntry.item.objectId, startDate, endDate, hours })"
              @unplan="selectedEntry && emit('unplan', selectedEntry.item.objectId)"
              @toggle-snooze="selectedEntry && emit('toggleSnooze', selectedEntry.item.objectId)"
              @appetite="(hours) => selectedEntry && emit('appetite', { objectId: selectedEntry.item.objectId, hours })"
              @log="(delta) => selectedEntry && emit('log', { objectId: selectedEntry.item.objectId, delta })"
              @set-local-hours="({ date, hours }) => selectedEntry && emit('setLocalHours', { objectId: selectedEntry.item.objectId, date, hours })"
              @write="selectedEntry && emit('write', selectedEntry.item.objectId)"
              @write-date-hours="({ date, hours }) => selectedEntry && emit('writeDateHours', { objectId: selectedEntry.item.objectId, date, hours })"
              @clear-hours="selectedEntry && emit('clearHours', selectedEntry.item.objectId)"
              @clear-date-hours="(date) => selectedEntry && emit('clearDateHours', { objectId: selectedEntry.item.objectId, date })"
              @save-dates="(data) => selectedEntry && emit('saveDates', { objectId: selectedEntry.item.objectId, data })"
              @update-plan-hours="(hours) => selectedEntry && emit('updatePlanHours', { objectId: selectedEntry.item.objectId, hours })"
              @update-solution="(solution) => selectedEntry && emit('updateSolution', { objectId: selectedEntry.item.objectId, solution })"
              @reason="(text) => selectedEntry && emit('reason', { objectId: selectedEntry.item.objectId, text })"
              @transition="selectedEntry && emit('transition', selectedEntry.item)"
              @interrupt="selectedEntry && emit('interrupt', selectedEntry.item)"
              @handoff="selectedEntry && emit('handoff', selectedEntry)"
              @open-external="selectedEntry && emit('openExternal', selectedEntry.item.key)"
              @toggle-timer="handleToggleFocusTimer"
              @finish-timer="handleFinishFocusTimer"
              @start-working="selectedEntry && emit('startWorking', selectedEntry.item)"
            />
          </div>
        </div>
      </div>
    </Transition>

    <CohortBatchDialog :request="cohortRequest" @close="cohortRequest = null" @confirm="handleConfirmCohort" />

    <BatchActionBar
      :count="batch.count.value"
      :visible-count="allVisibleIds.length"
      :all-visible-selected="allVisibleSelected"
      :selected-date="selectedDate"
      :today-str="todayStr"
      :tomorrow-str="tomorrowStr"
      :blocked-count="batchBlockedCount"
      :writable-count="batchWritableCount"
      :running="batchRunning"
      @clear="clearSelection"
      @select-all="selectAllVisible"
      @invert="invertVisibleSelection"
      @plan-date="(date) => emit('batchPlanDate', { objectIds: batch.idsList.value, date })"
      @unplan="emit('batchUnplan', batch.idsList.value)"
      @snooze="(snooze) => emit('batchSnooze', { objectIds: batch.idsList.value, snooze })"
      @transition="emit('batchWorkflow', { objectIds: batch.idsList.value, mode: 'active' })"
      @complete="emit('batchWorkflow', { objectIds: batch.idsList.value, mode: 'complete' })"
      @log-custom="emit('batchWorkflow', { objectIds: batch.idsList.value, mode: 'log' })"
      @workflow="emit('batchWorkflow', { objectIds: batch.idsList.value, mode: 'pipeline' })"
      @log="(delta) => emit('batchLog', { objectIds: batch.idsList.value, delta })"
      @write="emit('batchWrite', batch.idsList.value)"
      @copy="(mode) => emit('batchCopy', { objectIds: batch.idsList.value, mode })"
    />
  </div>
</template>

<style scoped>
.peek-drawer-enter-active,
.peek-drawer-leave-active {
  transition: opacity 0.16s ease;
}
.peek-drawer-enter-from,
.peek-drawer-leave-to {
  opacity: 0;
}
</style>
