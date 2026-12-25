<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import dayjs from 'dayjs';
import { useEventListener } from '@vueuse/core';
import { Badge, Button, DropdownMenu, Empty, Input, SegmentedControl, Select, Skeleton, Tooltip, type DropdownGroup } from '@/components/ui';
import type { AitopItem, DayItem } from '@/types/aitop';
import type { DayLoad } from '@/services/aitop/plan';
import { itemLoggedOn } from '@/services/aitop/plan';
import { sumManHours } from '@/services/aitop/hours';
import type { ReconcileItem, WriteCheck } from '@/services/aitop/writable';
import { requiredStatus } from '@/services/aitop/writable';
import { useFocusTimer } from '../composables/useFocusTimer';
import { useBatchSelection } from '../composables/useBatchSelection';
import type {
  BacklogFilter,
  BacklogGroup,
  BacklogKind,
  BacklogSort,
  BoardEntry,
  PlannedBoardEntry,
} from '../composables/useBoardPlan';
import WeekStrip from '../components/WeekStrip.vue';
import TaskRow from '../components/TaskRow.vue';
import TaskInspector, { type InspectorTab } from '../components/TaskInspector.vue';
import BatchActionBar from '../components/BatchActionBar.vue';
import CohortBatchDialog, { type CohortBatchRequest } from '../components/CohortBatchDialog.vue';
import type { CopyFormat } from '../utils/exportText';

export type MobilePane = 'today' | 'backlog';

const props = defineProps<{
  popup?: boolean;
  loading?: boolean;
  workspaceKey?: string;
  searchQuery?: string;
  mobilePane?: MobilePane;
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
  backlogFilter: BacklogFilter;
  backlogKind: BacklogKind;
  backlogSort: BacklogSort;
  backlogCountsByKind: { all: number; defect: number; task: number };
  backlogGroups: BacklogGroup[];
  backlogFilteredCount: number;
  backlogAllCount: number;
  backlogKinds: { unplanned: number; later: number; bumped: number; blocked: number; snoozed: number };
  backlogHours: number;
  backlogNoEstimate: number;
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
  (e: 'update:backlogFilter', v: BacklogFilter): void;
  (e: 'update:backlogKind', v: BacklogKind): void;
  (e: 'update:backlogSort', v: BacklogSort): void;
  (e: 'update:inspectorTab', v: InspectorTab): void;
  (e: 'update:searchQuery', v: string): void;
  (e: 'update:mobilePane', v: MobilePane): void;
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

const dropActive = ref(false);
const drawerOpen = ref(false);
const railTab = ref<'today' | 'backlog'>('today');
const readyToCloseOnly = ref(false);
const selectMode = ref(false);

function itemHasLoggedHours(item: AitopItem): boolean {
  return Math.max(sumManHours(item.manHours), item.doneHours ?? 0, props.localHours(item.objectId)) > 0;
}

const readyToCloseCount = computed(() => {
  const seen = new Set<string>();
  let n = 0;
  for (const e of props.selectedEntries) {
    if (seen.has(e.item.objectId)) continue;
    seen.add(e.item.objectId);
    if (itemHasLoggedHours(e.item)) n++;
  }
  for (const g of props.backlogGroups) {
    for (const e of g.items) {
      if (seen.has(e.item.objectId)) continue;
      seen.add(e.item.objectId);
      if (itemHasLoggedHours(e.item)) n++;
    }
  }
  return n;
});

const displayedBacklogGroups = computed(() => {
  if (!readyToCloseOnly.value) return props.backlogGroups;
  return props.backlogGroups
    .map((g) => ({
      ...g,
      items: g.items.filter((e) => itemHasLoggedHours(e.item)),
    }))
    .filter((g) => g.items.length > 0);
});
const batch = useBatchSelection();
const plannedSet = computed(() => new Set(props.plannedIds));
const donePlannedIds = computed(() =>
  props.doneItems.filter((d) => plannedSet.value.has(d.objectId)).map((d) => d.objectId),
);
const cohortRequest = ref<CohortBatchRequest | null>(null);

watch(
  () => props.byId,
  (map) => {
    batch.prune(new Set(map.keys()));
  },
);

function exitSelectMode() {
  selectMode.value = false;
  batch.clear();
}

function toggleSelectMode() {
  if (selectMode.value) exitSelectMode();
  else selectMode.value = true;
}

function handleToggleRowCheck(objectId: string, shiftKey: boolean, orderedIds: readonly string[]) {
  if (!selectMode.value) selectMode.value = true;
  batch.toggle(objectId, { shiftKey, orderedIds });
}

useEventListener(window, 'keydown', (e: KeyboardEvent) => {
  const target = e.target as HTMLElement | null;
  const inInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable;
  if (e.key === 'Escape' && (selectMode.value || batch.count.value > 0)) {
    exitSelectMode();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !inInput && activeOrderedIds.value.length > 0) {
    e.preventDefault();
    if (!selectMode.value) selectMode.value = true;
    batch.selectAll(activeOrderedIds.value);
  }
});

const todayOrderedIds = computed(() => [
  ...props.selectedDefects.map((e) => e.item.objectId),
  ...props.selectedTasks.map((e) => e.item.objectId),
]);

const backlogOrderedIds = computed(() =>
  displayedBacklogGroups.value.flatMap((g) => g.items.slice(0, 60).map((e) => e.item.objectId)),
);

const activeOrderedIds = computed(() =>
  railTab.value === 'today'
    ? [...todayOrderedIds.value, ...props.selectedUnplanned.map((u) => u.objectId)]
    : backlogOrderedIds.value,
);

const allActiveSelected = computed(() => batch.isGroupAllSelected(activeOrderedIds.value));

function selectAllActive() {
  if (!activeOrderedIds.value.length) return;
  if (!selectMode.value) selectMode.value = true;
  batch.selectAll(activeOrderedIds.value);
}

function invertActiveSelection() {
  if (!activeOrderedIds.value.length) return;
  if (!selectMode.value) selectMode.value = true;
  batch.invert(activeOrderedIds.value);
}

function toggleGroupSelection(ids: readonly string[]) {
  if (!ids.length) return;
  if (!selectMode.value) selectMode.value = true;
  batch.toggleGroup(ids);
}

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

watch(
  () => props.mobilePane,
  (pane) => {
    if (pane === 'today' || pane === 'backlog') railTab.value = pane;
  },
);

const RAIL_TAB_OPTIONS = computed(() => [
  { value: 'today', label: `当日 (${props.selectedEntries.length})`, icon: 'i-lucide-play' },
  { value: 'backlog', label: `待排期 (${props.backlogAllCount})`, icon: 'i-lucide-inbox' },
]);

const SORT_OPTIONS = [
  { value: 'smart', label: '智能优先' },
  { value: 'rem_asc', label: '剩余 ↑' },
  { value: 'rem_desc', label: '剩余 ↓' },
  { value: 'age_desc', label: '积压最久' },
];

const FILTERS = computed<Array<{ key: BacklogFilter; label: string; count: number; warn?: boolean }>>(() => [
  { key: 'all', label: '全部', count: props.backlogKinds.unplanned + props.backlogKinds.later + props.backlogKinds.bumped },
  { key: 'unplanned', label: '未排', count: props.backlogKinds.unplanned },
  { key: 'blocked', label: '待扭转', count: props.backlogKinds.blocked, warn: props.backlogKinds.blocked > 0 },
  { key: 'bumped', label: '被顶', count: props.backlogKinds.bumped, warn: props.backlogKinds.bumped > 0 },
  { key: 'later', label: '已排以后', count: props.backlogKinds.later },
  ...(props.backlogKinds.snoozed > 0
    ? [{ key: 'snoozed' as BacklogFilter, label: '已挂起', count: props.backlogKinds.snoozed }]
    : []),
]);

const GROUP_STYLE: Record<BacklogGroup['tone'], { text: string; dot: string }> = {
  amber: { text: 'text-amber-600 dark:text-amber-400', dot: 'bg-amber-500' },
  rose: { text: 'text-rose-600 dark:text-rose-400', dot: 'bg-rose-500' },
  indigo: { text: 'text-indigo-600 dark:text-indigo-300', dot: 'bg-indigo-500' },
  slate: { text: 'text-slate-500 dark:text-slate-400', dot: 'bg-slate-400' },
};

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

const defectHours = computed(
  () => Math.round(props.selectedDefects.reduce((s, e) => s + e.entry.appetite, 0) * 10) / 10,
);
const taskHours = computed(
  () => Math.round(props.selectedTasks.reduce((s, e) => s + e.entry.appetite, 0) * 10) / 10,
);

function handleSelectItem(id: string) {
  emit('selectItem', id);
  drawerOpen.value = true;
}

watch(
  () => props.openDrawerTick,
  (tick) => {
    if (tick && props.selectedEntry) drawerOpen.value = true;
  },
);

function todayGroupMenu(label: string, entries: PlannedBoardEntry[]): DropdownGroup[] {
  const items = entries.map((e) => e.item);
  const blocked = items.filter((i) => props.needsTransition(i));
  const ids = items.map((i) => i.objectId);
  return [
    {
      actions: [
        {
          label: `整组顺延到 ${nextWorkdayAfterSelected.value.slice(5)}`,
          icon: 'i-lucide-calendar-arrow-up',
          onSelect: () => {
            cohortRequest.value = {
              title: `整组顺延「${label}」`,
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
              title: `整组记工时「${label}」`,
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
              title: `整组移出「${label}」`,
              description: '将本组事项从当前排期移回待排期池',
              actionLabel: '确认移出',
              actionType: 'unplan',
              items,
            };
          },
        },
      ],
    },
    {
      actions: [
        { label: '复制本组纯 Key', icon: 'i-lucide-copy', onSelect: () => emit('batchCopy', { objectIds: ids, mode: 'keys' }) },
        { label: '复制本组 Key + 标题', icon: 'i-lucide-align-left', onSelect: () => emit('batchCopy', { objectIds: ids, mode: 'keys-title' }) },
        { label: '复制本组 AI 核查', icon: 'i-lucide-sparkles', onSelect: () => emit('batchCopy', { objectIds: ids, mode: 'ai' }) },
      ],
    },
  ];
}

function backlogGroupMenu(g: BacklogGroup): DropdownGroup[] {
  const items = g.items.slice(0, 60).map((e) => e.item);
  const blocked = items.filter((i) => props.needsTransition(i));
  const isSnoozedGroup = props.backlogFilter === 'snoozed';
  const ids = items.map((i) => i.objectId);
  return [
    {
      actions: [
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
              description: isSnoozedGroup ? '将本组事项恢复到活跃待排期' : '将本组事项挂起并移出活跃列表',
              actionLabel: isSnoozedGroup ? '确认恢复' : '确认挂起',
              actionType: isSnoozedGroup ? 'unsnooze' : 'snooze',
              items,
            };
          },
        },
      ],
    },
    {
      actions: [
        { label: '复制本组纯 Key', icon: 'i-lucide-copy', onSelect: () => emit('batchCopy', { objectIds: ids, mode: 'keys' }) },
        { label: '复制本组 Key + 标题', icon: 'i-lucide-align-left', onSelect: () => emit('batchCopy', { objectIds: ids, mode: 'keys-title' }) },
        { label: '复制本组 AI 核查', icon: 'i-lucide-sparkles', onSelect: () => emit('batchCopy', { objectIds: ids, mode: 'ai' }) },
      ],
    },
  ];
}

const todayMoreMenuGroups = computed<DropdownGroup[]>(() => [
  {
    actions: [
      { label: '复制当日 Key 清单', icon: 'i-lucide-copy', onSelect: () => emit('copyDay', 'keys') },
      { label: '复制当日日报', icon: 'i-lucide-file-text', onSelect: () => emit('copyDay', 'report') },
      { label: '复制 AI 核查 Prompt', icon: 'i-lucide-sparkles', onSelect: () => emit('copyDay', 'ai') },
    ],
  },
  {
    actions: [
      { label: '打开工时对账与收工', icon: 'i-lucide-scale', onSelect: () => emit('openShutdown') },
    ],
  },
]);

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

function onDropToSelected(e: DragEvent) {
  dropActive.value = false;
  const objectId = e.dataTransfer?.getData('text/plain');
  if (objectId) emit('planTo', { objectId, date: props.selectedDate });
}
</script>

<template>
  <div class="relative flex min-h-0 flex-1 flex-col overflow-hidden">
    <!-- Top Full-Width 7-Day Capacity Strip -->
    <div class="shrink-0">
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
    </div>

    <!-- Main Left Queue Rail + Right Wide Detail Canvas -->
    <div
      class="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[360px_minmax(0,1fr)] xl:grid-cols-[400px_minmax(0,1fr)]"
    >
      <aside class="flex min-h-0 flex-col border-r border-slate-200/80 bg-slate-50/55 dark:border-white/[0.07] dark:bg-[#0f0c22]/65">
        <!-- Row 1: Primary Mode Switcher + On-Demand Multi-Select -->
        <div class="flex shrink-0 items-center gap-2 border-b border-slate-200/75 px-3 py-2 dark:border-white/[0.07]">
          <div class="min-w-0 flex-1">
            <SegmentedControl v-model="railTab" class="!h-8 w-full" :options="RAIL_TAB_OPTIONS" />
          </div>
          <Tooltip :content="selectMode ? '退出多选模式 (Esc)' : '进入多选模式：可勾选任意几条批量操作（也可按住 Ctrl/Cmd 点击行）'">
            <Button
              :variant="selectMode ? 'primary' : 'secondary'"
              size="sm"
              :icon="selectMode ? 'i-lucide-check' : 'i-lucide-list-checks'"
              class="!h-8 shrink-0 !rounded-lg !px-2.5 !text-[11px]"
              @click="toggleSelectMode"
            >
              {{ selectMode ? '完成' : '多选' }}
            </Button>
          </Tooltip>
          <DropdownMenu
            v-if="railTab === 'today'"
            :groups="todayMoreMenuGroups"
            align="end"
          >
            <template #trigger>
              <Button variant="ghost" size="icon-sm" icon="i-lucide-more-horizontal" class="!h-8 !w-8 shrink-0 rounded-lg border border-slate-200/80 dark:border-white/10" />
            </template>
          </DropdownMenu>
        </div>

        <!-- Inline Multi-Select Action Strip (visible in selectMode or when items selected) -->
        <div
          v-if="selectMode || batch.count.value > 0"
          class="flex shrink-0 items-center justify-between gap-2 border-b border-indigo-200/80 bg-indigo-50/75 px-3 py-1.5 text-[11px] dark:border-indigo-500/25 dark:bg-indigo-500/12"
        >
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              class="inline-flex h-5 items-center gap-1 rounded px-1.5 font-medium text-indigo-700 transition-colors hover:bg-indigo-500/15 dark:text-indigo-200"
              @click="allActiveSelected ? batch.setMany(activeOrderedIds, false) : selectAllActive()"
            >
              <i :class="allActiveSelected ? 'i-lucide-square' : 'i-lucide-check-square'" class="h-3 w-3" />
              <span>{{ allActiveSelected ? '取消全选' : `全选 (${activeOrderedIds.length})` }}</span>
            </button>
            <button
              type="button"
              class="inline-flex h-5 items-center gap-1 rounded px-1.5 text-slate-600 transition-colors hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-white/10"
              @click="invertActiveSelection"
            >
              反选
            </button>
          </div>
          <div class="flex items-center gap-1.5">
            <span class="font-mono font-semibold text-indigo-700 tabular-nums dark:text-indigo-300">
              已选 {{ batch.count.value }}
            </span>
            <button
              type="button"
              class="rounded px-1.5 py-0.5 text-[10.5px] text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
              @click="exitSelectMode"
            >
              完成
            </button>
          </div>
        </div>

        <!-- PANE A: Selected Day Execution Queue -->
        <div v-if="railTab === 'today'" class="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div class="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/60 px-3 py-1.5 text-[11px] dark:border-white/[0.06]">
            <div class="flex items-center gap-1.5">
              <span class="font-semibold">
                {{ selectedDate === todayStr ? '今日执行' : `${dayjs(selectedDate).format('M月D日')} 排期` }}
              </span>
              <Badge v-if="selectedRest" variant="warning" class="!px-1.5 !py-0 !text-[9px]">休息</Badge>
            </div>
            <div class="flex items-center gap-1.5">
              <Button
                v-if="(gapCount ?? 0) > 0"
                variant="primary"
                size="sm"
                icon="i-lucide-cloud-upload"
                class="!h-5 !rounded !px-1.5 !text-[10px]"
                :disabled="writingAll"
                @click="emit('writeAll')"
              >
                {{ writingAll ? '写回中…' : `一键写回 (${gapCount})` }}
              </Button>
              <span class="font-mono opacity-65 tabular-nums">
                排 {{ selectedLoad.planned }}h · 实 {{ Math.max(selectedLoad.aitopLogged, selectedLoad.localLogged) }}h
              </span>
            </div>
          </div>

          <div
            class="min-h-0 flex-1 overflow-y-auto p-2.5 transition-colors"
            :class="dropActive ? 'bg-indigo-500/8 ring-2 ring-inset ring-indigo-500/40' : ''"
            @dragover.prevent="dropActive = true"
            @dragleave="dropActive = false"
            @drop="onDropToSelected"
          >
            <div v-if="selectedEntries.length" class="space-y-3">
              <div v-if="selectedDefects.length">
                <div class="group/hdr mb-1.5 flex items-center justify-between px-1">
                  <div class="flex items-center gap-1.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                    <button
                      type="button"
                      class="flex h-3.5 w-3.5 items-center justify-center rounded border transition-opacity"
                      :class="
                        batch.isGroupAllSelected(selectedDefects.map((e) => e.item.objectId))
                          ? 'border-indigo-500 bg-indigo-500 text-white opacity-100'
                          : batch.isGroupPartialSelected(selectedDefects.map((e) => e.item.objectId))
                            ? 'border-indigo-500 bg-indigo-500/20 text-indigo-600 opacity-100 dark:text-indigo-300'
                            : selectMode
                              ? 'border-slate-300 text-transparent opacity-100 hover:border-indigo-400 dark:border-white/30'
                              : 'border-slate-300 text-transparent opacity-0 group-hover/hdr:opacity-100 hover:border-indigo-400 dark:border-white/30'
                      "
                      title="全选/取消本组缺陷"
                      @click="toggleGroupSelection(selectedDefects.map((e) => e.item.objectId))"
                    >
                      <i
                        :class="
                          batch.isGroupPartialSelected(selectedDefects.map((e) => e.item.objectId))
                            ? 'i-lucide-minus'
                            : 'i-lucide-check'
                        "
                        class="h-2.5 w-2.5"
                      />
                    </button>
                    <i class="i-lucide-bug h-3.5 w-3.5" />
                    <span>缺陷修复</span>
                    <span class="font-mono text-[10px] opacity-75">{{ selectedDefects.length }}</span>
                  </div>
                  <div class="flex items-center gap-1.5">
                    <span class="font-mono text-[10px] opacity-60 tabular-nums">{{ defectHours }}h</span>
                    <DropdownMenu :groups="todayGroupMenu('今日缺陷', selectedDefects)" align="end">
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
                    v-for="e in selectedDefects"
                    :key="e.item.objectId"
                    mode="active"
                    :item="e.item"
                    :entry="e.entry"
                    :selected="selectedItemId === e.item.objectId"
                    :select-mode="selectMode"
                    :checked="batch.isSelected(e.item.objectId)"
                    :show-cock="!popup"
                    :status-blocked="needsTransition(e.item)"
                    :local-hours="localHours(e.item.objectId)"
                    :remote-hours="remoteHours(e.item)"
                    :write-check="writeCheck(e.item, selectedDate, localHours(e.item.objectId))"
                    :writing="isWriting(e.item.objectId, selectedDate)"
                    @select="handleSelectItem(e.item.objectId)"
                    @toggle-check="(shiftKey) => handleToggleRowCheck(e.item.objectId, shiftKey, todayOrderedIds)"
                    @log="(delta) => emit('log', { objectId: e.item.objectId, delta })"
                    @write="emit('write', e.item.objectId)"
                    @transition="emit('transition', e.item)"
                    @postpone="emit('planTo', { objectId: e.item.objectId, date: nextWorkdayAfterSelected })"
                    @unplan="emit('unplan', e.item.objectId)"
                    @open-external="emit('openExternal', e.item.key)"
                  />
                </div>
              </div>

              <div v-if="selectedTasks.length">
                <div class="group/hdr mb-1.5 flex items-center justify-between px-1">
                  <div class="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-600 dark:text-indigo-300">
                    <button
                      type="button"
                      class="flex h-3.5 w-3.5 items-center justify-center rounded border transition-opacity"
                      :class="
                        batch.isGroupAllSelected(selectedTasks.map((e) => e.item.objectId))
                          ? 'border-indigo-500 bg-indigo-500 text-white opacity-100'
                          : batch.isGroupPartialSelected(selectedTasks.map((e) => e.item.objectId))
                            ? 'border-indigo-500 bg-indigo-500/20 text-indigo-600 opacity-100 dark:text-indigo-300'
                            : selectMode
                              ? 'border-slate-300 text-transparent opacity-100 hover:border-indigo-400 dark:border-white/30'
                              : 'border-slate-300 text-transparent opacity-0 group-hover/hdr:opacity-100 hover:border-indigo-400 dark:border-white/30'
                      "
                      title="全选/取消本组任务"
                      @click="toggleGroupSelection(selectedTasks.map((e) => e.item.objectId))"
                    >
                      <i
                        :class="
                          batch.isGroupPartialSelected(selectedTasks.map((e) => e.item.objectId))
                            ? 'i-lucide-minus'
                            : 'i-lucide-check'
                        "
                        class="h-2.5 w-2.5"
                      />
                    </button>
                    <i class="i-lucide-check-square h-3.5 w-3.5" />
                    <span>研发任务</span>
                    <span class="font-mono text-[10px] opacity-75">{{ selectedTasks.length }}</span>
                  </div>
                  <div class="flex items-center gap-1.5">
                    <span class="font-mono text-[10px] opacity-60 tabular-nums">{{ taskHours }}h</span>
                    <DropdownMenu :groups="todayGroupMenu('今日任务', selectedTasks)" align="end">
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
                    v-for="e in selectedTasks"
                    :key="e.item.objectId"
                    mode="active"
                    :item="e.item"
                    :entry="e.entry"
                    :selected="selectedItemId === e.item.objectId"
                    :select-mode="selectMode"
                    :checked="batch.isSelected(e.item.objectId)"
                    :show-cock="!popup"
                    :status-blocked="needsTransition(e.item)"
                    :local-hours="localHours(e.item.objectId)"
                    :remote-hours="remoteHours(e.item)"
                    :write-check="writeCheck(e.item, selectedDate, localHours(e.item.objectId))"
                    :writing="isWriting(e.item.objectId, selectedDate)"
                    @select="handleSelectItem(e.item.objectId)"
                    @toggle-check="(shiftKey) => handleToggleRowCheck(e.item.objectId, shiftKey, todayOrderedIds)"
                    @log="(delta) => emit('log', { objectId: e.item.objectId, delta })"
                    @write="emit('write', e.item.objectId)"
                    @transition="emit('transition', e.item)"
                    @postpone="emit('planTo', { objectId: e.item.objectId, date: nextWorkdayAfterSelected })"
                    @unplan="emit('unplan', e.item.objectId)"
                    @open-external="emit('openExternal', e.item.key)"
                  />
                </div>
              </div>
            </div>

            <Empty
              v-else
              icon="i-lucide-calendar-plus"
              :title="selectedRest ? '这一天是休息日' : '这一天还没有排期'"
              description="切到「待排期」按组或单条排入，或点顶部「补今日」自动排满"
              class="py-8"
            >
              <template #action>
                <Button
                  v-if="selectedDate === todayStr && !restToday && backlogAllCount > 0"
                  variant="primary"
                  size="sm"
                  icon="i-lucide-wand-2"
                  @click="emit('fillToday')"
                >
                  按优先级补满今日 8h
                </Button>
              </template>
            </Empty>

            <div v-if="selectedUnplanned.length" class="mt-4 border-t border-slate-200/70 pt-3 dark:border-white/[0.07]">
              <div class="mb-1.5 flex items-center justify-between gap-2 px-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                <span class="flex items-center gap-1.5">
                  <button
                    type="button"
                    class="flex h-3.5 w-3.5 items-center justify-center rounded border"
                    :class="
                      batch.isGroupAllSelected(selectedUnplanned.map((u) => u.objectId))
                        ? 'border-amber-500 bg-amber-500 text-white'
                        : 'border-amber-300 text-transparent dark:border-amber-400/40'
                    "
                    title="全选有工时未排期"
                    @click="
                      () => {
                        selectMode = true;
                        batch.toggleGroup(selectedUnplanned.map((u) => u.objectId));
                      }
                    "
                  >
                    <i class="i-lucide-check h-2.5 w-2.5" />
                  </button>
                  <i class="i-lucide-clock h-3.5 w-3.5" />
                  <span>有工时但未排期 ({{ selectedUnplanned.length }})</span>
                </span>
                <Tooltip :content="`将这 ${selectedUnplanned.length} 条按当日工时一键补排入 ${selectedDate}`">
                  <Button
                    variant="secondary"
                    size="sm"
                    icon="i-lucide-calendar-check-2"
                    class="!h-5 !rounded-md !border-amber-300/80 !bg-amber-50 !px-1.5 !text-[10px] !text-amber-700 hover:!bg-amber-100 dark:!border-amber-500/40 dark:!bg-amber-500/15 dark:!text-amber-300"
                    @click="emit('batchPlanDate', { objectIds: selectedUnplanned.map((u) => u.objectId), date: selectedDate })"
                  >
                    一键补排
                  </Button>
                </Tooltip>
              </div>
              <div class="space-y-1">
                <div
                  v-for="u in selectedUnplanned"
                  :key="u.objectId"
                  class="group flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-xs transition-colors"
                  :class="
                    batch.isSelected(u.objectId)
                      ? 'border-indigo-400/80 bg-indigo-500/[0.08] dark:border-indigo-400/60 dark:bg-indigo-500/[0.16]'
                      : 'border-dashed border-amber-300/80 bg-amber-50/45 hover:bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10'
                  "
                  @click="
                    (e) => {
                      if (selectMode || e.ctrlKey || e.metaKey) {
                        handleToggleRowCheck(
                          u.objectId,
                          e.shiftKey,
                          selectedUnplanned.map((x) => x.objectId),
                        );
                      } else {
                        handleSelectItem(u.objectId);
                      }
                    }
                  "
                >
                  <button
                    v-if="selectMode"
                    type="button"
                    role="checkbox"
                    :aria-checked="batch.isSelected(u.objectId)"
                    class="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border transition-colors"
                    :class="
                      batch.isSelected(u.objectId)
                        ? 'border-indigo-500 bg-indigo-500 text-white'
                        : 'border-amber-300 bg-white/80 text-transparent dark:border-amber-400/40 dark:bg-white/[0.05]'
                    "
                    @click.stop="
                      (e) =>
                        handleToggleRowCheck(
                          u.objectId,
                          e.shiftKey,
                          selectedUnplanned.map((x) => x.objectId),
                        )
                    "
                  >
                    <i class="i-lucide-check h-2.5 w-2.5" />
                  </button>
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1 font-mono text-[10px] opacity-60">
                      <span>{{ u.key }}</span>
                      <span v-if="u.status">· {{ u.status }}</span>
                    </div>
                    <p class="truncate font-medium">{{ u.name }}</p>
                  </div>
                  <div class="flex shrink-0 items-center gap-1" @click.stop>
                    <span class="font-mono text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                      {{ Math.max(localHours(u.objectId), itemLoggedOn(u, selectedDate)) }}h
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      class="!h-5 !rounded-md !px-1.5 !text-[10px] opacity-0 group-hover:opacity-100 focus:opacity-100"
                      @click="emit('planTo', { objectId: u.objectId, date: selectedDate })"
                    >
                      + 排入
                    </Button>
                  </div>
                </div>
              </div>
            </div>

            <div v-if="doneItems.length" class="mt-4 border-t border-slate-200/70 pt-2.5 dark:border-white/[0.07]">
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
                  清残留排期 ({{ donePlannedIds.length }})
                </Button>
              </div>
              <div class="mt-1.5 space-y-1">
                <div
                  v-for="d in doneItems.slice(0, 20)"
                  :key="d.objectId"
                  class="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-slate-200/60 bg-white/60 px-2.5 py-1.5 text-xs opacity-75 hover:opacity-100 dark:border-white/[0.06] dark:bg-white/[0.02]"
                  @click="handleSelectItem(d.objectId)"
                >
                  <div class="min-w-0 flex-1">
                    <span class="font-mono text-[10px] opacity-60">{{ d.key }} · {{ d.status }}</span>
                    <p class="truncate">{{ d.name }}</p>
                  </div>
                  <div class="flex shrink-0 items-center gap-1" @click.stop>
                    <Button v-if="plannedSet.has(d.objectId)" variant="ghost" size="sm" class="!h-5 !px-1.5 !text-[10px]" @click="emit('unplan', d.objectId)">
                      清排期
                    </Button>
                    <Button variant="ghost" size="icon-sm" icon="i-lucide-external-link" class="!h-5 !w-5 opacity-60" @click="emit('openExternal', d.key)" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- PANE B: Backlog Triage Inbox -->
        <div v-else class="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div class="shrink-0 space-y-2 border-b border-slate-200/75 px-3 py-2 dark:border-white/[0.07]">
            <div class="grid grid-cols-[minmax(0,1fr)_96px] items-center gap-1.5">
              <Input
                :model-value="searchQuery ?? ''"
                icon="i-lucide-search"
                placeholder="搜标题 / Key…"
                clearable
                class="!h-7 !rounded-lg !text-[11px]"
                @update:model-value="emit('update:searchQuery', String($event ?? ''))"
              />
              <Select
                :model-value="backlogSort"
                :options="SORT_OPTIONS"
                trigger-class="!h-7 !rounded-lg !px-2 !text-[11px]"
                @update:model-value="(v) => v && emit('update:backlogSort', v as BacklogSort)"
              />
            </div>

            <div class="flex flex-wrap items-center gap-1">
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] font-medium transition-colors"
                :class="
                  backlogKind === 'defect'
                    ? 'bg-rose-500 text-white'
                    : 'bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300'
                "
                @click="emit('update:backlogKind', backlogKind === 'defect' ? 'all' : 'defect')"
              >
                缺陷 {{ backlogCountsByKind.defect }}
              </button>
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] font-medium transition-colors"
                :class="
                  backlogKind === 'task'
                    ? 'bg-indigo-500 text-white'
                    : 'bg-indigo-500/10 text-indigo-700 hover:bg-indigo-500/20 dark:text-indigo-300'
                "
                @click="emit('update:backlogKind', backlogKind === 'task' ? 'all' : 'task')"
              >
                任务 {{ backlogCountsByKind.task }}
              </button>
              <span class="mx-0.5 h-3 w-px bg-slate-200 dark:bg-white/10" />
              <button
                v-for="f in FILTERS"
                :key="f.key"
                type="button"
                class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors"
                :class="
                  backlogFilter === f.key
                    ? 'bg-indigo-500 text-white'
                    : f.warn
                      ? 'bg-amber-500/12 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300'
                      : 'bg-slate-200/70 text-slate-600 hover:bg-slate-200 dark:bg-white/[0.07] dark:text-slate-300'
                "
                @click="emit('update:backlogFilter', f.key)"
              >
                <span>{{ f.label }}</span>
                <span class="font-mono opacity-80">{{ f.count }}</span>
              </button>
              <button
                v-if="readyToCloseCount > 0"
                type="button"
                class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors"
                :class="
                  readyToCloseOnly
                    ? 'bg-emerald-600 text-white'
                    : 'bg-emerald-500/12 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300'
                "
                title="只看已有工时记录的在办项，方便集中流转收尾"
                @click="readyToCloseOnly = !readyToCloseOnly"
              >
                <span>待收尾</span>
                <span class="font-mono opacity-85">{{ readyToCloseCount }}</span>
              </button>
              <span class="ml-auto font-mono text-[10px] opacity-55">剩 {{ backlogHours }}h</span>
            </div>
          </div>

          <div class="min-h-0 flex-1 overflow-y-auto p-2">
            <div v-if="loading && !backlogAllCount" class="space-y-1.5 p-1">
              <Skeleton v-for="i in 6" :key="i" class="h-11 w-full rounded-lg" />
            </div>

            <div v-else-if="displayedBacklogGroups.length" class="space-y-3">
              <div v-for="g in displayedBacklogGroups" :key="g.key">
                <div class="group/hdr mb-1 flex items-center justify-between gap-2 px-1.5 py-0.5 text-[11px] font-semibold">
                  <span class="flex items-center gap-1.5" :class="GROUP_STYLE[g.tone].text">
                    <button
                      type="button"
                      class="flex h-3.5 w-3.5 items-center justify-center rounded border transition-opacity"
                      :class="
                        batch.isGroupAllSelected(g.items.slice(0, 60).map((e) => e.item.objectId))
                          ? 'border-indigo-500 bg-indigo-500 text-white opacity-100'
                          : batch.isGroupPartialSelected(g.items.slice(0, 60).map((e) => e.item.objectId))
                            ? 'border-indigo-500 bg-indigo-500/20 text-indigo-600 opacity-100 dark:text-indigo-300'
                            : selectMode
                              ? 'border-slate-300 text-transparent opacity-100 hover:border-indigo-400 dark:border-white/30'
                              : 'border-slate-300 text-transparent opacity-0 group-hover/hdr:opacity-100 hover:border-indigo-400 dark:border-white/30'
                      "
                      title="全选/取消本组"
                      @click="toggleGroupSelection(g.items.slice(0, 60).map((e) => e.item.objectId))"
                    >
                      <i
                        :class="
                          batch.isGroupPartialSelected(g.items.slice(0, 60).map((e) => e.item.objectId))
                            ? 'i-lucide-minus'
                            : 'i-lucide-check'
                        "
                        class="h-2.5 w-2.5"
                      />
                    </button>
                    <span class="h-1.5 w-1.5 rounded-full" :class="GROUP_STYLE[g.tone].dot" />
                    <span>{{ g.label }}</span>
                    <span class="font-mono text-[10px] opacity-70">{{ g.items.length }}</span>
                  </span>
                  <div class="flex items-center gap-1.5">
                    <span v-if="g.hours > 0" class="font-mono text-[10px] font-normal opacity-55">剩 {{ g.hours }}h</span>
                    <DropdownMenu :groups="backlogGroupMenu(g)" align="end">
                      <template #trigger>
                        <Button variant="ghost" size="sm" class="!h-5 !rounded !px-1.5 !text-[10px] opacity-75 hover:opacity-100">
                          整组 ▾
                        </Button>
                      </template>
                    </DropdownMenu>
                  </div>
                </div>

                <div class="space-y-1">
                  <TaskRow
                    v-for="e in g.items.slice(0, 60)"
                    :key="e.item.objectId"
                    mode="backlog"
                    :item="e.item"
                    :entry="e.entry"
                    :selected="selectedItemId === e.item.objectId"
                    :select-mode="selectMode"
                    :checked="batch.isSelected(e.item.objectId)"
                    :show-cock="!popup"
                    :snoozed="isSnoozed(e.item.objectId)"
                    :status-blocked="needsTransition(e.item)"
                    :plan-note="backlogNote(e)"
                    :target-date-label="targetDateLabel"
                    @select="handleSelectItem(e.item.objectId)"
                    @toggle-check="(shiftKey) => handleToggleRowCheck(e.item.objectId, shiftKey, backlogOrderedIds)"
                    @plan="emit('planTo', { objectId: e.item.objectId, date: selectedDate })"
                    @snooze="emit('toggleSnooze', e.item.objectId)"
                    @transition="emit('transition', e.item)"
                    @open-external="emit('openExternal', e.item.key)"
                  />
                  <p v-if="g.items.length > 60" class="py-1 text-center text-[10px] opacity-50">
                    还有 {{ g.items.length - 60 }} 条，按 / 搜索精确定位
                  </p>
                </div>
              </div>
            </div>

            <Empty
              v-else
              icon="i-lucide-inbox"
              title="没有匹配的事项"
              description="试试切换上方类型或状态过滤"
              class="py-8"
            />
          </div>
        </div>
      </aside>

      <!-- RIGHT MAIN STAGE -->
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
          :write-check="
            selectedEntry
              ? writeCheck(selectedEntry.item, selectedDate, localHours(selectedEntry.item.objectId))
              : undefined
          "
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

    <!-- Narrow / Popup Slide-Over Detail Drawer (<1024px) -->
    <div
      v-if="drawerOpen && selectedEntry"
      class="fixed inset-0 z-40 flex justify-end bg-black/25 backdrop-blur-[1px] lg:hidden"
      @click.self="drawerOpen = false"
    >
      <div class="relative flex h-full w-[min(460px,94vw)] flex-col bg-white shadow-2xl dark:bg-[#120f29]">
        <div class="flex shrink-0 items-center justify-between border-b border-slate-200/80 px-3 py-2 dark:border-white/[0.08]">
          <span class="font-mono text-xs font-semibold opacity-70">{{ selectedEntry.item.key }} · 事项详情</span>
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
          />
        </div>
      </div>
    </div>

    <CohortBatchDialog :request="cohortRequest" @close="cohortRequest = null" @confirm="handleConfirmCohort" />

    <BatchActionBar
      :count="batch.count.value"
      :visible-count="activeOrderedIds.length"
      :all-visible-selected="allActiveSelected"
      :selected-date="selectedDate"
      :today-str="todayStr"
      :tomorrow-str="tomorrowStr"
      :blocked-count="batchBlockedCount"
      :writable-count="batchWritableCount"
      :running="batchRunning"
      @clear="exitSelectMode"
      @select-all="selectAllActive"
      @invert="invertActiveSelection"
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
