<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import dayjs from 'dayjs';
import { useEventListener } from '@vueuse/core';
import { Badge, Button, DropdownMenu, Empty, HoursInput, Input, SegmentedControl, Select, Skeleton, Tooltip, type DropdownGroup } from '@/components/ui';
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
import type {
  BacklogFilter,
  BacklogGroup,
  BacklogKind,
  BacklogSort,
  BoardEntry,
  PlannedBoardEntry,
} from '../composables/useBoardPlan';
import WeekStrip from '../components/WeekStrip.vue';
import TaskInspector, { type InspectorTab } from '../components/TaskInspector.vue';
import BatchActionBar from '../components/BatchActionBar.vue';
import CohortBatchDialog, { type CohortBatchRequest } from '../components/CohortBatchDialog.vue';
import type { CopyFormat } from '../utils/exportText';

export type MobilePane = 'today' | 'backlog';
type TableScope = 'today' | 'backlog' | 'all';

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

const scope = ref<TableScope>('today');
const drawerOpen = ref(false);
const readyToCloseOnly = ref(false);
const selectMode = ref(false);

const nextMondayStr = computed(() => {
  const d = dayjs(props.todayStr);
  const offset = (8 - d.day()) % 7 || 7;
  return d.add(offset, 'day').format('YYYY-MM-DD');
});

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
const batch = useBatchSelection();
const { isCocked, toggleCock, getCockedNote } = useCockedStrips();
const cohortRequest = ref<CohortBatchRequest | null>(null);

const plannedSet = computed(() => new Set(props.plannedIds));
const donePlannedIds = computed(() =>
  props.doneItems.filter((d) => plannedSet.value.has(d.objectId)).map((d) => d.objectId),
);

watch(
  () => props.mobilePane,
  (pane) => {
    if (pane === 'today' || pane === 'backlog') scope.value = pane;
  },
);

watch(
  () => props.openDrawerTick,
  (tick) => {
    if (tick && props.selectedEntry) drawerOpen.value = true;
  },
);

watch(
  () => props.byId,
  (map) => {
    batch.prune(new Set(map.keys()));
  },
);

const totalOpenCount = computed(() => props.selectedEntries.length + props.backlogAllCount);

const SCOPE_OPTIONS = computed(() => [
  { value: 'today', label: `当日 (${props.selectedEntries.length})`, icon: 'i-lucide-play' },
  { value: 'backlog', label: `待排期 (${props.backlogAllCount})`, icon: 'i-lucide-inbox' },
  { value: 'all', label: `全部在办 (${totalOpenCount.value})`, icon: 'i-lucide-layers' },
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

interface TableGroup {
  key: string;
  label: string;
  tone: 'amber' | 'rose' | 'indigo' | 'slate';
  isTodayGroup: boolean;
  items: BoardEntry[];
  hours: number;
}

const GROUP_STYLE: Record<TableGroup['tone'], { text: string; dot: string }> = {
  amber: { text: 'text-amber-600 dark:text-amber-400', dot: 'bg-amber-500' },
  rose: { text: 'text-rose-600 dark:text-rose-400', dot: 'bg-rose-500' },
  indigo: { text: 'text-indigo-600 dark:text-indigo-300', dot: 'bg-indigo-500' },
  slate: { text: 'text-slate-500 dark:text-slate-400', dot: 'bg-slate-400' },
};

function matchesSearchAndKind(item: AitopItem): boolean {
  if (readyToCloseOnly.value && totalLoggedOf(item) <= 0) return false;
  if (props.backlogKind === 'defect' && !isDefect(item)) return false;
  if (props.backlogKind === 'task' && isDefect(item)) return false;
  const q = (props.searchQuery ?? '').trim().toLowerCase();
  if (!q) return true;
  return `${item.key} ${item.name} ${item.status} ${item.version ?? ''} ${item.defectType ?? ''}`
    .toLowerCase()
    .includes(q);
}

const readyToCloseCount = computed(() => {
  const seen = new Set<string>();
  let n = 0;
  for (const e of props.selectedEntries) {
    if (seen.has(e.item.objectId)) continue;
    seen.add(e.item.objectId);
    if (totalLoggedOf(e.item) > 0) n++;
  }
  for (const g of props.backlogGroups) {
    for (const e of g.items) {
      if (seen.has(e.item.objectId)) continue;
      seen.add(e.item.objectId);
      if (totalLoggedOf(e.item) > 0) n++;
    }
  }
  return n;
});

const visibleGroups = computed<TableGroup[]>(() => {
  const out: TableGroup[] = [];

  if (scope.value === 'today' || scope.value === 'all') {
    const defects = props.selectedDefects.filter((e) => matchesSearchAndKind(e.item));
    const tasks = props.selectedTasks.filter((e) => matchesSearchAndKind(e.item));
    if (defects.length) {
      out.push({
        key: 'today-defects',
        label: `${targetDateLabel.value}缺陷修复`,
        tone: 'rose',
        isTodayGroup: true,
        items: defects,
        hours: Math.round(defects.reduce((s, e) => s + e.entry.appetite, 0) * 10) / 10,
      });
    }
    if (tasks.length) {
      out.push({
        key: 'today-tasks',
        label: `${targetDateLabel.value}研发任务`,
        tone: 'indigo',
        isTodayGroup: true,
        items: tasks,
        hours: Math.round(tasks.reduce((s, e) => s + e.entry.appetite, 0) * 10) / 10,
      });
    }
  }

  if (scope.value === 'backlog' || scope.value === 'all') {
    for (const g of props.backlogGroups) {
      const filtered = readyToCloseOnly.value ? g.items.filter((e) => totalLoggedOf(e.item) > 0) : g.items;
      if (!filtered.length) continue;
      out.push({
        key: `backlog-${g.key}`,
        label: g.label,
        tone: g.tone,
        isTodayGroup: false,
        items: filtered.slice(0, 80),
        hours: g.hours,
      });
    }
  }

  return out;
});

const visibleOrderedIds = computed(() =>
  visibleGroups.value.flatMap((g) => g.items.map((e) => e.item.objectId)),
);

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

function exitSelectMode() {
  selectMode.value = false;
  batch.clear();
}

function toggleSelectMode() {
  if (selectMode.value) exitSelectMode();
  else selectMode.value = true;
}

function openPeek(objectId: string) {
  emit('selectItem', objectId);
  drawerOpen.value = true;
}

function onRowClick(objectId: string, e: MouseEvent) {
  if (selectMode.value || e.ctrlKey || e.metaKey) {
    if (!selectMode.value) selectMode.value = true;
    batch.toggle(objectId, { shiftKey: e.shiftKey, orderedIds: visibleOrderedIds.value });
    return;
  }
  openPeek(objectId);
}

function stepPeek(delta: -1 | 1) {
  const list = visibleOrderedIds.value;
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

const allVisibleSelected = computed(() => batch.isGroupAllSelected(visibleOrderedIds.value));

function selectAllVisible() {
  if (!visibleOrderedIds.value.length) return;
  if (!selectMode.value) selectMode.value = true;
  batch.selectAll(visibleOrderedIds.value);
}

function invertVisibleSelection() {
  if (!visibleOrderedIds.value.length) return;
  if (!selectMode.value) selectMode.value = true;
  batch.invert(visibleOrderedIds.value);
}

function toggleGroupSelection(ids: readonly string[]) {
  if (!ids.length) return;
  if (!selectMode.value) selectMode.value = true;
  batch.toggleGroup(ids);
}

function handleToggleCheckbox(objectId: string, shiftKey: boolean) {
  if (!selectMode.value) selectMode.value = true;
  batch.toggle(objectId, { shiftKey, orderedIds: visibleOrderedIds.value });
}

useEventListener(window, 'keydown', (e: KeyboardEvent) => {
  const target = e.target as HTMLElement | null;
  const inInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable;
  if (e.key === 'Escape') {
    if (drawerOpen.value) {
      drawerOpen.value = false;
      return;
    }
    if (selectMode.value || batch.count.value > 0) {
      exitSelectMode();
    }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !inInput && visibleOrderedIds.value.length > 0) {
    e.preventDefault();
    selectAllVisible();
    return;
  }
  if (e.key === ' ' && !inInput && props.selectedEntry) {
    e.preventDefault();
    drawerOpen.value = !drawerOpen.value;
  }
});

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

function groupMenu(g: TableGroup): DropdownGroup[] {
  const items = g.items.map((e) => e.item);
  const blocked = items.filter((i) => props.needsTransition(i));
  const isSnoozedGroup = props.backlogFilter === 'snoozed';
  const ids = items.map((i) => i.objectId);

  if (g.isTodayGroup) {
    return [
      {
        actions: [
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
              description: isSnoozedGroup ? '恢复到活跃待排期' : '移出活跃待排期列表',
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

const topMoreMenuGroups = computed<DropdownGroup[]>(() => [
  {
    actions: [
      { label: '复制当日 Key 清单', icon: 'i-lucide-copy', onSelect: () => emit('copyDay', 'keys') },
      { label: '复制当日日报', icon: 'i-lucide-file-text', onSelect: () => emit('copyDay', 'report') },
      { label: '复制 AI 核查 Prompt', icon: 'i-lucide-sparkles', onSelect: () => emit('copyDay', 'ai') },
    ],
  },
  {
    actions: [
      { label: '打开对账与收工台', icon: 'i-lucide-scale', onSelect: () => emit('openShutdown') },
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
</script>

<template>
  <div class="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-slate-50/45 dark:bg-[#0d0a1f]">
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

    <!-- Active Focus Timer Banner (Only visible when timer is running/paused) -->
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
          @click="openPeek(activeTimerItem.objectId)"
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

    <!-- Single-Row Linear Workbench Control Bar -->
    <div class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-white/85 px-4 py-2 dark:border-white/[0.07] dark:bg-[#120f29]/85">
      <!-- Left: View Scope + Search -->
      <div class="flex flex-wrap items-center gap-2">
        <div class="w-auto">
          <SegmentedControl
            :model-value="scope"
            class="!h-8 !w-auto"
            :options="SCOPE_OPTIONS"
            @update:model-value="(v) => v && (scope = v as TableScope)"
          />
        </div>

        <div class="w-[190px] sm:w-[220px]">
          <Input
            :model-value="searchQuery ?? ''"
            icon="i-lucide-search"
            placeholder="搜单号 / 标题 / 版本…"
            clearable
            class="!h-8 !rounded-lg !text-xs"
            @update:model-value="emit('update:searchQuery', String($event ?? ''))"
          />
        </div>

        <!-- Kind Pills -->
        <div class="flex items-center gap-1">
          <button
            type="button"
            class="inline-flex h-7 items-center gap-1 rounded-lg px-2 font-mono text-[11px] font-medium transition-colors"
            :class="
              backlogKind === 'defect'
                ? 'bg-rose-500 text-white'
                : 'bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300'
            "
            @click="emit('update:backlogKind', backlogKind === 'defect' ? 'all' : 'defect')"
          >
            <i class="i-lucide-bug h-3 w-3" />
            缺陷 {{ backlogCountsByKind.defect }}
          </button>
          <button
            type="button"
            class="inline-flex h-7 items-center gap-1 rounded-lg px-2 font-mono text-[11px] font-medium transition-colors"
            :class="
              backlogKind === 'task'
                ? 'bg-indigo-500 text-white'
                : 'bg-indigo-500/10 text-indigo-700 hover:bg-indigo-500/20 dark:text-indigo-300'
            "
            @click="emit('update:backlogKind', backlogKind === 'task' ? 'all' : 'task')"
          >
            <i class="i-lucide-check-square h-3 w-3" />
            任务 {{ backlogCountsByKind.task }}
          </button>
          <button
            v-if="readyToCloseCount > 0"
            type="button"
            class="inline-flex h-7 items-center gap-1 rounded-lg px-2 font-mono text-[11px] font-medium transition-colors"
            :class="
              readyToCloseOnly
                ? 'bg-emerald-600 text-white'
                : 'bg-emerald-500/12 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300'
            "
            title="一键筛出所有已登工时的待收尾事项"
            @click="readyToCloseOnly = !readyToCloseOnly"
          >
            <i class="i-lucide-check-circle-2 h-3 w-3" />
            待收尾 {{ readyToCloseCount }}
          </button>
        </div>

        <!-- State Filter Pills (visible in backlog/all scope) -->
        <div v-if="scope !== 'today'" class="flex flex-wrap items-center gap-1">
          <span class="mx-0.5 hidden h-3.5 w-px bg-slate-200 sm:inline-block dark:bg-white/10" />
          <button
            v-for="f in FILTERS"
            :key="f.key"
            type="button"
            class="inline-flex h-6 items-center gap-1 rounded-full px-2 text-[10.5px] font-medium transition-colors"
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
        </div>
      </div>

      <!-- Right: Quick Writeback + Sort + On-Demand Multi-Select + Export -->
      <div class="flex shrink-0 items-center gap-1.5">
        <Button
          v-if="(gapCount ?? 0) > 0"
          variant="primary"
          size="sm"
          icon="i-lucide-cloud-upload"
          class="!h-7 !rounded-lg !px-2.5 !text-[11px]"
          :disabled="writingAll"
          @click="emit('writeAll')"
        >
          {{ writingAll ? '写回中…' : `一键写回 (${gapCount})` }}
        </Button>
        <div v-if="scope !== 'today'" class="w-[96px]">
          <Select
            :model-value="backlogSort"
            :options="SORT_OPTIONS"
            trigger-class="!h-7 !rounded-lg !px-2 !text-[11px]"
            @update:model-value="(v) => v && emit('update:backlogSort', v as BacklogSort)"
          />
        </div>

        <Tooltip :content="selectMode ? '退出多选模式 (Esc)' : '进入多选模式：点行勾选任意几条批量操作（或按住 Ctrl/Cmd 点行）'">
          <Button
            :variant="selectMode ? 'primary' : 'secondary'"
            size="sm"
            :icon="selectMode ? 'i-lucide-check' : 'i-lucide-list-checks'"
            class="!h-7 !rounded-lg !px-2.5 !text-[11px]"
            @click="toggleSelectMode"
          >
            {{ selectMode ? `完成 (${batch.count.value})` : '多选' }}
          </Button>
        </Tooltip>

        <DropdownMenu :groups="topMoreMenuGroups" align="end">
          <template #trigger>
            <Button variant="ghost" size="icon-sm" icon="i-lucide-more-horizontal" class="!h-7 !w-7 rounded-lg border border-slate-200/80 dark:border-white/10" />
          </template>
        </DropdownMenu>
      </div>
    </div>

    <!-- Inline Multi-Select Action Strip -->
    <div
      v-if="selectMode || batch.count.value > 0"
      class="flex shrink-0 items-center justify-between gap-2 border-b border-indigo-200/80 bg-indigo-50/75 px-4 py-1.5 text-[11px] dark:border-indigo-500/25 dark:bg-indigo-500/12"
    >
      <div class="flex items-center gap-2">
        <button
          type="button"
          class="inline-flex h-5 items-center gap-1 rounded px-1.5 font-medium text-indigo-700 transition-colors hover:bg-indigo-500/15 dark:text-indigo-200"
          @click="allVisibleSelected ? batch.setMany(visibleOrderedIds, false) : selectAllVisible()"
        >
          <i :class="allVisibleSelected ? 'i-lucide-square' : 'i-lucide-check-square'" class="h-3.5 w-3.5" />
          <span>{{ allVisibleSelected ? '取消全选当前' : `全选当前 (${visibleOrderedIds.length})` }}</span>
        </button>
        <button
          type="button"
          class="inline-flex h-5 items-center gap-1 rounded px-1.5 text-slate-600 transition-colors hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-white/10"
          @click="invertVisibleSelection"
        >
          反选
        </button>
        <span class="hidden text-[10.5px] opacity-60 sm:inline">提示：悬停任意行左侧即可勾选，按住 Shift 区间连选，Ctrl/Cmd+A 全选</span>
      </div>
      <div class="flex items-center gap-2">
        <span class="font-mono font-semibold text-indigo-700 tabular-nums dark:text-indigo-300">
          已选 {{ batch.count.value }} 项
        </span>
        <button
          type="button"
          class="rounded px-2 py-0.5 text-[11px] text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
          @click="exitSelectMode"
        >
          完成
        </button>
      </div>
    </div>

    <!-- Full-Width High-Density Linear Table -->
    <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3 pb-20">
      <!-- Sticky Column Header (Desktop) -->
      <div
        v-if="visibleGroups.length"
        class="mb-2 hidden items-center gap-3 rounded-lg border border-slate-200/70 bg-white/80 px-3 py-1.5 text-[10.5px] font-semibold tracking-wide text-slate-500 uppercase lg:flex dark:border-white/[0.06] dark:bg-[#14112c]/80 dark:text-slate-400"
      >
        <span class="flex w-[164px] shrink-0 items-center gap-2">
          <button
            type="button"
            class="flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors"
            :class="
              allVisibleSelected
                ? 'border-indigo-500 bg-indigo-500 text-white'
                : batch.isGroupPartialSelected(visibleOrderedIds)
                  ? 'border-indigo-500 bg-indigo-500/20 text-indigo-600 dark:text-indigo-300'
                  : 'border-slate-300 bg-white text-transparent hover:border-indigo-400 dark:border-white/30 dark:bg-white/[0.05]'
            "
            title="全选 / 取消全选当前列表 (Ctrl/Cmd+A)"
            @click="allVisibleSelected ? batch.setMany(visibleOrderedIds, false) : selectAllVisible()"
          >
            <i :class="batch.isGroupPartialSelected(visibleOrderedIds) ? 'i-lucide-minus' : 'i-lucide-check'" class="h-3 w-3" />
          </button>
          <span>单号 / 类型</span>
        </span>
        <span class="min-w-0 flex-1">事项标题与关键标签</span>
        <span class="w-[116px] shrink-0">状态（点击扭转）</span>
        <span class="hidden w-[112px] shrink-0 xl:block">版本 / 积压</span>
        <span class="w-[152px] shrink-0">排期（原地改期）</span>
        <span class="w-[176px] shrink-0">工时登记与写回</span>
        <span class="w-[74px] shrink-0 text-right">操作</span>
      </div>

      <div v-if="loading && !totalOpenCount" class="space-y-2">
        <Skeleton v-for="i in 6" :key="i" class="h-12 w-full rounded-xl" />
      </div>

      <div v-else-if="visibleGroups.length" class="space-y-4">
        <section v-for="g in visibleGroups" :key="g.key">
          <!-- Group Header + Cohort Batch Menu -->
          <div class="group/ghdr mb-1.5 flex items-center justify-between gap-2 px-1">
            <div class="flex items-center gap-2 text-xs font-semibold" :class="GROUP_STYLE[g.tone].text">
              <button
                type="button"
                class="flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-opacity"
                :class="
                  batch.isGroupAllSelected(g.items.map((e) => e.item.objectId))
                    ? 'border-indigo-500 bg-indigo-500 text-white opacity-100'
                    : batch.isGroupPartialSelected(g.items.map((e) => e.item.objectId))
                      ? 'border-indigo-500 bg-indigo-500/20 text-indigo-600 opacity-100 dark:text-indigo-300'
                      : selectMode
                        ? 'border-slate-300 text-transparent opacity-100 hover:border-indigo-400 dark:border-white/30'
                        : 'border-slate-300 text-transparent opacity-0 group-hover/ghdr:opacity-100 hover:border-indigo-400 dark:border-white/30'
                "
                title="全选/取消本组"
                @click="toggleGroupSelection(g.items.map((e) => e.item.objectId))"
              >
                <i
                  :class="
                    batch.isGroupPartialSelected(g.items.map((e) => e.item.objectId))
                      ? 'i-lucide-minus'
                      : 'i-lucide-check'
                  "
                  class="h-3 w-3"
                />
              </button>
              <span class="h-2 w-2 rounded-full" :class="GROUP_STYLE[g.tone].dot" />
              <span>{{ g.label }}</span>
              <Badge variant="secondary" class="font-mono !px-1.5 !py-0 !text-[10px]">{{ g.items.length }}</Badge>
              <span v-if="g.hours > 0" class="font-mono text-[11px] font-normal opacity-65 tabular-nums">
                合计 {{ g.hours }}h
              </span>
            </div>
            <div class="flex items-center gap-1.5">
              <DropdownMenu :groups="groupMenu(g)" align="end">
                <template #trigger>
                  <Button variant="secondary" size="sm" class="!h-6 !rounded-md !px-2 !text-[10.5px]">
                    整组批量 ▾
                  </Button>
                </template>
              </DropdownMenu>
            </div>
          </div>

          <!-- Table Rows -->
          <div class="divide-y divide-slate-200/65 overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-2xs dark:divide-white/[0.06] dark:border-white/[0.08] dark:bg-[#151230]">
            <div
              v-for="e in g.items"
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
              @click="onRowClick(e.item.objectId, $event)"
            >
              <!-- Cocked / Selected Left Accent -->
              <span
                v-if="!popup && isCocked(e.item.objectId)"
                class="pointer-events-none absolute bottom-1 left-0 top-1 w-[3px] rounded-r-full bg-amber-500"
              />
              <span
                v-else-if="selectedItemId === e.item.objectId && drawerOpen"
                class="pointer-events-none absolute bottom-1 left-0 top-1 w-[3px] rounded-r-full bg-indigo-500"
              />

              <!-- Col 1: Hover Checkbox + Key (click to copy) & Type -->
              <div class="flex w-[164px] shrink-0 items-center gap-2" @click.stop>
                <button
                  type="button"
                  role="checkbox"
                  :aria-checked="batch.isSelected(e.item.objectId)"
                  class="flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-all"
                  :class="
                    batch.isSelected(e.item.objectId)
                      ? 'border-indigo-500 bg-indigo-500 text-white opacity-100'
                      : selectMode
                        ? 'border-slate-300 bg-white text-transparent opacity-100 hover:border-indigo-400 dark:border-white/30 dark:bg-white/[0.05]'
                        : 'border-slate-300 bg-white text-transparent opacity-0 group-hover:opacity-100 hover:border-indigo-400 dark:border-white/30 dark:bg-white/[0.05]'
                  "
                  :title="batch.isSelected(e.item.objectId) ? '取消勾选' : '勾选以批量操作（Shift 连选）'"
                  @click="handleToggleCheckbox(e.item.objectId, $event.shiftKey)"
                >
                  <i class="i-lucide-check h-3 w-3" />
                </button>
                <span
                  class="h-2 w-2 shrink-0 rounded-full"
                  :class="
                    needsTransition(e.item)
                      ? 'border-2 border-amber-500 bg-transparent'
                      : isDefect(e.item)
                        ? 'bg-rose-500'
                        : 'bg-indigo-500'
                  "
                />
                <button
                  type="button"
                  class="truncate rounded px-1 py-0.5 font-mono text-[11.5px] font-semibold text-slate-600 transition-colors hover:bg-indigo-500/10 hover:text-indigo-600 dark:text-slate-300 dark:hover:text-indigo-300"
                  title="点击复制单号（Shift+点击 复制单号+标题）"
                  @click="emit('copyKey', { item: e.item, withTitle: $event.shiftKey })"
                >
                  {{ e.item.key }}
                </button>
              </div>

              <!-- Col 2: Full Title + Rich Badges -->
              <div class="min-w-0 flex-1 cursor-pointer">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="text-[13px] font-medium leading-snug text-slate-900 dark:text-slate-100">
                    {{ e.item.name || e.item.key }}
                  </span>
                  <Badge
                    v-if="e.item.severity === '致命' || e.item.severity === '严重'"
                    :variant="e.item.severity === '致命' ? 'destructive' : 'warning'"
                    class="!px-1.5 !py-0 !text-[9.5px]"
                  >
                    {{ e.item.severity }}
                  </Badge>
                  <Badge
                    v-if="isLooksDone(e.item)"
                    variant="success"
                    class="!px-1.5 !py-0 !text-[9.5px]"
                    title="已有工时记录或已达到预估工时，可直接扭转完成"
                  >
                    已登 {{ totalLoggedOf(e.item) }}h · 可收尾
                  </Badge>
                  <Badge
                    v-else-if="totalLoggedOf(e.item) > 0"
                    variant="indigo"
                    class="font-mono !px-1.5 !py-0 !text-[9.5px]"
                  >
                    已登 {{ totalLoggedOf(e.item) }}h
                  </Badge>
                  <Badge v-if="e.item.defectType" variant="secondary" class="!px-1.5 !py-0 !text-[9.5px]">
                    {{ e.item.defectType }}
                  </Badge>
                  <span
                    v-if="getCockedNote(e.item.objectId)?.nextAction || e.entry?.nextStep"
                    class="truncate text-[11px] text-amber-600 dark:text-amber-400"
                  >
                    ↳ {{ getCockedNote(e.item.objectId)?.nextAction || e.entry?.nextStep }}
                  </span>
                </div>
              </div>

              <!-- Col 3: Status (Inline Transition Trigger) -->
              <div class="w-[116px] shrink-0" @click.stop>
                <button
                  type="button"
                  class="inline-flex max-w-full items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors"
                  :class="
                    needsTransition(e.item)
                      ? 'border border-amber-300/80 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-300'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80 dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.12]'
                  "
                  :title="needsTransition(e.item) ? `点击扭转到「${requiredStatus(e.item) ?? '处理中'}」` : '点击切换状态'"
                  @click="emit('transition', e.item)"
                >
                  <i class="i-lucide-git-branch h-3 w-3 shrink-0 opacity-75" />
                  <span class="truncate">{{ e.item.status }}</span>
                </button>
              </div>

              <!-- Col 4: Version / Age (XL+) -->
              <div class="hidden w-[112px] shrink-0 flex-col font-mono text-[10.5px] leading-tight tabular-nums xl:flex">
                <span class="truncate text-slate-600 dark:text-slate-300" :title="e.item.version">
                  {{ e.item.version || '-' }}
                </span>
                <span
                  v-if="!isClosed(e.item) && itemAgeDays(e.item) !== null"
                  class="mt-0.5 text-[10px]"
                  :class="(itemAgeDays(e.item) ?? 0) >= 7 ? 'text-amber-600 dark:text-amber-400' : 'opacity-50'"
                >
                  已开 {{ itemAgeDays(e.item) }}d
                </span>
              </div>

              <!-- Col 5: Schedule (Clickable Inline Reschedule Menu + Remote Plan Dates) -->
              <div class="flex w-[164px] shrink-0 flex-col gap-0.5" @click.stop>
                <div class="flex items-center gap-1">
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
                        title="点击快速改期（今天/明天/下周一/移出）"
                      >
                        {{ scheduleLabelOf(e).text }} ▾
                      </button>
                    </template>
                  </DropdownMenu>

                  <Tooltip v-if="!g.isTodayGroup" :content="`排入${targetDateLabel}`">
                    <Button
                      variant="secondary"
                      size="icon-sm"
                      icon="i-lucide-plus"
                      class="!h-6 !w-6 shrink-0 !rounded-md"
                      @click="emit('planTo', { objectId: e.item.objectId, date: selectedDate })"
                    />
                  </Tooltip>
                  <template v-else>
                    <Tooltip :content="`顺延到下一工作日 (${nextWorkdayAfterSelected.slice(5)})`">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        icon="i-lucide-calendar-arrow-up"
                        class="!h-6 !w-6 shrink-0 opacity-60 hover:opacity-100"
                        @click="emit('planTo', { objectId: e.item.objectId, date: nextWorkdayAfterSelected })"
                      />
                    </Tooltip>
                    <Tooltip content="移出当日排期">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        icon="i-lucide-x"
                        class="!h-6 !w-6 shrink-0 opacity-60 hover:!text-rose-500 hover:opacity-100"
                        @click="emit('unplan', e.item.objectId)"
                      />
                    </Tooltip>
                  </template>
                </div>
                <span
                  v-if="e.item.planStart || e.item.planEnd"
                  class="cursor-pointer truncate pl-1 font-mono text-[9.5px] opacity-50 hover:opacity-90"
                  title="AITOP 原单计划起止（点击打开详情修改）"
                  @click="openPeek(e.item.objectId)"
                >
                  原排 {{ e.item.planStart?.slice(5) ?? '-' }}~{{ e.item.planEnd?.slice(5) ?? '-' }}
                </span>
              </div>

              <!-- Col 6: Time Log Direct Input + Stepper + Writeback -->
              <div class="flex w-[184px] shrink-0 items-center gap-1.5" @click.stop>
                <HoursInput
                  :model-value="localHours(e.item.objectId)"
                  size="sm"
                  :step="0.1"
                  :max="12"
                  :show-unit="false"
                  :title="`直接输入精确工时（0-12h 一位小数，步长 0.1）；AITOP 已登 ${remoteHours(e.item)}h`"
                  aria-label="当日工时"
                  @update:model-value="(h) => emit('setLocalHours', { objectId: e.item.objectId, date: selectedDate, hours: h })"
                />

                <Tooltip
                  v-if="localHours(e.item.objectId) > 0 && localHours(e.item.objectId) !== remoteHours(e.item)"
                  :content="
                    writeCheck(e.item, selectedDate, localHours(e.item.objectId)).ok
                      ? `写回 ${localHours(e.item.objectId)}h 到 AITOP`
                      : (writeCheck(e.item, selectedDate, localHours(e.item.objectId)).reason ?? '不可写回')
                  "
                >
                  <Button
                    variant="primary"
                    size="sm"
                    class="!h-6 !rounded-md !px-1.5 !text-[10px]"
                    :disabled="!writeCheck(e.item, selectedDate, localHours(e.item.objectId)).ok || isWriting(e.item.objectId, selectedDate)"
                    @click="emit('write', e.item.objectId)"
                  >
                    {{ isWriting(e.item.objectId, selectedDate) ? '…' : '写回' }}
                  </Button>
                </Tooltip>
                <span v-else class="font-mono text-[10.5px] opacity-55 tabular-nums" title="剩余估时">
                  {{ remainingHours(e.item) !== null ? `剩${remainingHours(e.item)}h` : '无估时' }}
                </span>
              </div>

              <!-- Col 7: Quick Utilities (Start Working + Cock + Snooze + External) -->
              <div class="flex w-[96px] shrink-0 items-center justify-end gap-0.5" @click.stop>
                <Tooltip content="一键开干：排今天 + 自动扭转处理中 + 开启计时">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    icon="i-lucide-rocket"
                    class="!h-6 !w-6 opacity-50 hover:!text-indigo-600 hover:opacity-100"
                    @click="emit('startWorking', e.item)"
                  />
                </Tooltip>
                <Tooltip
                  v-if="!popup"
                  :content="isCocked(e.item.objectId) ? '已标记歪斜锚点（点击归位）' : '标记歪斜锚点'"
                >
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    :icon="isCocked(e.item.objectId) ? 'i-lucide-bookmark-check' : 'i-lucide-corner-up-right'"
                    class="!h-6 !w-6"
                    :class="isCocked(e.item.objectId) ? '!text-amber-600 dark:!text-amber-400' : 'opacity-45 hover:opacity-100'"
                    @click="toggleCock(e.item.objectId, e.entry?.nextStep)"
                  />
                </Tooltip>
                <Tooltip :content="isSnoozed(e.item.objectId) ? '恢复活跃' : '挂起'">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    :icon="isSnoozed(e.item.objectId) ? 'i-lucide-sun' : 'i-lucide-moon-star'"
                    class="!h-6 !w-6 opacity-45 hover:opacity-100"
                    @click="emit('toggleSnooze', e.item.objectId)"
                  />
                </Tooltip>
                <Tooltip content="打开 AITOP 原单">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    icon="i-lucide-external-link"
                    class="!h-6 !w-6 opacity-45 hover:opacity-100"
                    @click="emit('openExternal', e.item.key)"
                  />
                </Tooltip>
              </div>
            </div>
          </div>
        </section>
      </div>

      <Empty
        v-else
        icon="i-lucide-calendar-check"
        :title="scope === 'today' ? (selectedRest ? '这一天是休息日' : '当天暂无排期') : '没有匹配的事项'"
        :description="scope === 'today' ? '切换到「待排期 / 全部在办」排入事项，或点右上角「补今日」自动排满 8h' : '试试清空搜索词或切换上方筛选条件'"
        class="py-16"
      >
        <template #action>
          <Button
            v-if="scope === 'today' && selectedDate === todayStr && !restToday && backlogAllCount > 0"
            variant="primary"
            size="sm"
            icon="i-lucide-wand-2"
            @click="emit('fillToday')"
          >
            按优先级补满今日 8h
          </Button>
        </template>
      </Empty>

      <!-- Today Unplanned with Logged Hours -->
      <div v-if="scope === 'today' && selectedUnplanned.length" class="mt-4">
        <div class="mb-1.5 flex items-center gap-1.5 px-1 text-xs font-semibold text-amber-600 dark:text-amber-400">
          <i class="i-lucide-clock h-3.5 w-3.5" />
          <span>当天有工时但未排期 ({{ selectedUnplanned.length }})</span>
        </div>
        <div class="divide-y divide-amber-200/60 overflow-hidden rounded-xl border border-dashed border-amber-300/80 bg-amber-50/45 dark:divide-amber-500/20 dark:border-amber-500/30 dark:bg-amber-500/10">
          <div
            v-for="u in selectedUnplanned"
            :key="u.objectId"
            class="flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-amber-50/90 dark:hover:bg-amber-500/15"
            @click="openPeek(u.objectId)"
          >
            <div class="flex min-w-0 items-center gap-2">
              <span class="font-mono font-semibold opacity-70">{{ u.key }}</span>
              <Badge variant="secondary" class="!px-1.5 !py-0 !text-[10px]">{{ u.status }}</Badge>
              <span class="truncate font-medium">{{ u.name }}</span>
            </div>
            <span class="shrink-0 font-mono font-semibold text-amber-700 dark:text-amber-300">
              {{ Math.max(localHours(u.objectId), itemLoggedOn(u, selectedDate)) }}h
            </span>
          </div>
        </div>
      </div>

      <!-- Done Archive (Always Expanded) -->
      <div v-if="scope === 'today' && doneItems.length" class="mt-4 border-t border-slate-200/70 pt-3 dark:border-white/[0.07]">
        <div class="flex items-center justify-between gap-2 px-1">
          <span class="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
            <i class="i-lucide-check-circle-2 h-3.5 w-3.5" />
            <span>已完成归档 ({{ doneItems.length }})</span>
          </span>
          <Button
            v-if="donePlannedIds.length > 0"
            variant="ghost"
            size="sm"
            class="!h-6 !px-2 !text-[10.5px] text-slate-500 hover:text-rose-600"
            @click="emit('batchUnplan', donePlannedIds)"
          >
            清残留排期 ({{ donePlannedIds.length }})
          </Button>
        </div>
        <div class="mt-2 divide-y divide-slate-200/60 overflow-hidden rounded-xl border border-slate-200/70 bg-white/75 dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-white/[0.02]">
          <div
            v-for="d in doneItems.slice(0, 20)"
            :key="d.objectId"
            class="flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-xs opacity-75 hover:opacity-100"
            @click="openPeek(d.objectId)"
          >
            <div class="flex min-w-0 items-center gap-2">
              <span class="font-mono opacity-65">{{ d.key }}</span>
              <Badge variant="secondary" class="!px-1.5 !py-0 !text-[9.5px]">{{ d.status }}</Badge>
              <span class="truncate">{{ d.name }}</span>
            </div>
            <div class="flex shrink-0 items-center gap-1" @click.stop>
              <Button v-if="plannedSet.has(d.objectId)" variant="ghost" size="sm" class="!h-5 !px-1.5 !text-[10px]" @click="emit('unplan', d.objectId)">
                清排期
              </Button>
              <Button variant="ghost" size="icon-sm" icon="i-lucide-external-link" class="!h-6 !w-6 opacity-60" @click="emit('openExternal', d.key)" />
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Linear Slide-Over Wide Detail Peek Drawer -->
    <Transition name="peek-drawer">
      <div
        v-if="drawerOpen && selectedEntry"
        class="fixed inset-0 z-40 flex justify-end bg-black/25 backdrop-blur-[1px]"
        @click.self="drawerOpen = false"
      >
        <div class="flex h-full w-[min(940px,92vw)] flex-col border-l border-slate-200/80 bg-white shadow-2xl dark:border-white/[0.1] dark:bg-[#100d24]">
          <!-- Slim Peek Navigation Header -->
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

          <!-- Full TaskInspector Inside Wide Peek Drawer -->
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

    <!-- Opt-Out Cohort Batch Confirmation Dialog -->
    <CohortBatchDialog :request="cohortRequest" @close="cohortRequest = null" @confirm="handleConfirmCohort" />

    <!-- On-Demand Multi-Select Floating Batch Action Bar -->
    <BatchActionBar
      :count="batch.count.value"
      :visible-count="visibleOrderedIds.length"
      :all-visible-selected="allVisibleSelected"
      :selected-date="selectedDate"
      :today-str="todayStr"
      :tomorrow-str="tomorrowStr"
      :blocked-count="batchBlockedCount"
      :writable-count="batchWritableCount"
      :running="batchRunning"
      @clear="exitSelectMode"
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
