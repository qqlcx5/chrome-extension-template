<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import dayjs from 'dayjs';
import { Badge, Button, DropdownMenu, Empty, Input, SegmentedControl, Select, Skeleton, Tooltip } from '@/components/ui';
import type { AitopItem, DayItem } from '@/types/aitop';
import type { DayLoad } from '@/services/aitop/plan';
import { isDefect, itemLoggedOn } from '@/services/aitop/plan';
import { GOAL, remainingHours } from '@/services/aitop/goal';
import type { AgingInfo } from '@/services/aitop/flowMetrics';
import type { ReconcileItem, WriteCheck } from '@/services/aitop/writable';
import { requiredStatus } from '@/services/aitop/writable';
import { useFocusTimer } from '../composables/useFocusTimer';
import { useCockedStrips } from '../composables/useCockedStrips';
import {
  computeContextSwitchTax,
  type BacklogFilter,
  type BacklogGroup,
  type BacklogKind,
  type BacklogSort,
  type BoardEntry,
  type DayContextSwitchInfo,
  type GhostDayProjection,
  type GhostLoadLevel,
  type GhostMutation,
  type GhostProbeResult,
  type PlannedBoardEntry,
} from '../composables/useBoardPlan';
import WeekStrip from '../components/WeekStrip.vue';
import TaskRow from '../components/TaskRow.vue';
import TaskInspector, { type InspectorTab } from '../components/TaskInspector.vue';

export type MobilePane = 'today' | 'backlog' | 'reconcile';

const props = defineProps<{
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
  savingPlanHours: boolean;
  savingSolution: boolean;
  isSnoozed: (objectId: string) => boolean;
  needsTransition: (item: AitopItem) => boolean;
  localHours: (objectId: string) => number;
  remoteHours: (item: AitopItem) => number;
  writeCheck: (item: AitopItem, date: string, hours: number) => WriteCheck;
  isWriting: (objectId: string, date: string) => boolean;
  agingMap?: Map<string, AgingInfo>;
  /** 可选：每日上下文切换税（未传时自动由 dayItems 实时推导） */
  contextSwitchTaxByDay?: Record<string, DayContextSwitchInfo>;
  /** 可选：Wave 1 Ghost 沙盒冲突探针函数（未传时自动基于周视图数据零副作用预演） */
  previewGhost?: (
    mutations: readonly GhostMutation[],
    startDate?: string,
    horizonDays?: number,
  ) => GhostProbeResult;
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
  (e: 'clearPlans'): void;
  (e: 'writeSchedule', payload: { objectId: string; startDate: string; endDate: string; hours: number }): void;
  (e: 'planTo', payload: { objectId: string; date: string }): void;
  (e: 'planRange', payload: { objectId: string; startDate: string; endDate: string }): void;
  (e: 'unplan', objectId: string): void;
  (e: 'toggleSnooze', objectId: string): void;
  (e: 'appetite', payload: { objectId: string; hours: number }): void;
  (e: 'log', payload: { objectId: string; delta: number }): void;
  (e: 'write', objectId: string): void;
  (e: 'clearHours', objectId: string): void;
  (e: 'updatePlanHours', payload: { objectId: string; hours: number }): void;
  (e: 'updateSolution', payload: { objectId: string; solution: string }): void;
  (e: 'reason', payload: { objectId: string; text: string }): void;
  (e: 'transition', item: AitopItem): void;
  (e: 'interrupt', item: AitopItem): void;
  (e: 'handoff', entry: BoardEntry): void;
  (e: 'openExternal', key: string): void;
  (e: 'copyDay', mode: 'keys' | 'ai' | 'report'): void;
  (e: 'openShutdown'): void;
  (e: 'copyPending'): void;
  (e: 'writeRow', row: ReconcileItem): void;
  (e: 'dismissRow', row: ReconcileItem): void;
  (e: 'writeAll'): void;
}>();

const dropActive = ref(false);
const drawerOpen = ref(false);
const railTab = ref<'today' | 'backlog'>('today');
const plannedSet = computed(() => new Set(props.plannedIds));

const activeMobilePane = computed<MobilePane>({
  get: () => props.mobilePane ?? 'today',
  set: (v) => emit('update:mobilePane', v),
});

// 同步左侧轨 Tab 与外部 mobilePane 切换（如点击遥测条缺陷/任务药丸时）
watch(
  () => props.mobilePane,
  (pane) => {
    if (pane === 'today' || pane === 'backlog') railTab.value = pane;
  },
);

const gapCount = computed(() => props.reconcileRows.filter((r) => r.gap > 0).length);

const RAIL_TAB_OPTIONS = computed(() => [
  { value: 'today', label: `今日 (${props.selectedEntries.length})`, icon: 'i-lucide-play' },
  { value: 'backlog', label: `待排期 (${props.backlogAllCount})`, icon: 'i-lucide-inbox' },
]);

const MOBILE_PANE_OPTIONS = computed(() => [
  { value: 'today', label: `今日 (${props.selectedEntries.length})`, icon: 'i-lucide-play' },
  { value: 'backlog', label: `待排期 (${props.backlogAllCount})`, icon: 'i-lucide-inbox' },
  {
    value: 'reconcile',
    label: gapCount.value ? `对账 (${gapCount.value})` : '工时对账',
    icon: 'i-lucide-scale',
  },
]);

function handleSelectItem(id: string) {
  emit('selectItem', id);
  drawerOpen.value = true;
}

function handleInspectorTab(nextTab: InspectorTab) {
  emit('update:inspectorTab', nextTab);
  if (nextTab === 'reconcile') {
    activeMobilePane.value = 'reconcile';
  } else if (activeMobilePane.value === 'reconcile') {
    activeMobilePane.value = 'today';
    if (props.selectedEntry) drawerOpen.value = true;
  }
}

watch(
  () => props.openDrawerTick,
  (tick) => {
    if (tick && props.selectedEntry) {
      drawerOpen.value = true;
    }
  },
);

watch(
  () => props.inspectorTab,
  (tab) => {
    if (tab === 'reconcile') activeMobilePane.value = 'reconcile';
  },
);

const KIND_OPTIONS = computed(() => [
  { value: 'all', label: `全部 ${props.backlogCountsByKind.all}` },
  { value: 'defect', label: `缺陷 ${props.backlogCountsByKind.defect}`, icon: 'i-lucide-bug' },
  { value: 'task', label: `任务 ${props.backlogCountsByKind.task}`, icon: 'i-lucide-check-square' },
]);

const SORT_OPTIONS = [
  { value: 'smart', label: '智能优先' },
  { value: 'rem_asc', label: '剩余工时 ↑' },
  { value: 'rem_desc', label: '剩余工时 ↓' },
  { value: 'age_desc', label: '积压最久' },
];

const FILTERS = computed<Array<{ key: BacklogFilter; label: string; count: number; warn?: boolean }>>(() => [
  { key: 'all', label: '全部', count: props.backlogKinds.unplanned + props.backlogKinds.later + props.backlogKinds.bumped },
  { key: 'unplanned', label: '未排', count: props.backlogKinds.unplanned },
  { key: 'bumped', label: '被顶', count: props.backlogKinds.bumped, warn: props.backlogKinds.bumped > 0 },
  { key: 'blocked', label: '待扭转', count: props.backlogKinds.blocked, warn: props.backlogKinds.blocked > 0 },
  { key: 'later', label: '已排以后', count: props.backlogKinds.later },
  ...(props.backlogKinds.snoozed > 0
    ? [{ key: 'snoozed' as BacklogFilter, label: '已挂起', count: props.backlogKinds.snoozed }]
    : []),
]);

const targetDateLabel = computed(() =>
  props.selectedDate === props.todayStr ? '今天' : dayjs(props.selectedDate).format('M/D'),
);

// === 持久化心流计时器（挂载在当前选中任务的统一操作栏上） ===
const focusTimer = useFocusTimer();

function notifyFocusTimerChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('aitop:focus-timer-changed'));
  }
}

const selectedAging = computed<AgingInfo | null>(() => {
  const id = props.selectedEntry?.item.objectId;
  if (!id || !props.agingMap) return null;
  return props.agingMap.get(id) ?? null;
});

const isTimerOnSelected = computed(
  () =>
    !!props.selectedEntry &&
    focusTimer.activeObjectId.value === props.selectedEntry.item.objectId,
);

function handleToggleFocusTimer() {
  if (!props.selectedEntry) return;
  const id = props.selectedEntry.item.objectId;
  if (focusTimer.activeObjectId.value === id && focusTimer.isRunning.value) {
    focusTimer.pause();
  } else {
    focusTimer.start(id);
  }
  notifyFocusTimerChanged();
}

function handleFinishFocusTimer() {
  const collected = focusTimer.stopAndCollect();
  notifyFocusTimerChanged();
  if (!collected) return;
  emit('log', { objectId: collected.objectId, delta: collected.hours });
}

// === ATC 歪斜锚点（Cocked Strip）+ 微缩 I-PASS ===
const cockedStrips = useCockedStrips();
const editingCockId = ref<string | null>(null);
const draftCockNext = ref('');
const draftCockIfThen = ref('');
const showCockIfThen = ref(false);

function openQueueCockEdit(objectId: string, fallbackNext?: string) {
  const note = cockedStrips.getCockedNote(objectId);
  draftCockNext.value = note?.nextAction || fallbackNext || '';
  draftCockIfThen.value = note?.ifThen || '';
  showCockIfThen.value = Boolean(note?.ifThen);
  editingCockId.value = objectId;
}

function saveQueueCockEdit(objectId: string) {
  cockedStrips.updateCockedNote(objectId, {
    nextAction: draftCockNext.value.trim(),
    ifThen: draftCockIfThen.value.trim(),
  });
  editingCockId.value = null;
}

function handleToggleQueueCock(objectId: string, fallbackNext?: string) {
  if (cockedStrips.isCocked(objectId)) {
    cockedStrips.uncock(objectId);
    if (editingCockId.value === objectId) editingCockId.value = null;
    return;
  }
  cockedStrips.cock(objectId, { nextAction: fallbackNext ?? '' });
  if (!fallbackNext) {
    openQueueCockEdit(objectId, '');
  }
}

// === 上下文切换税（优先消费传入 prop，未传时由 dayItems 实时推导） ===
const effectiveContextSwitchTaxByDay = computed<Record<string, DayContextSwitchInfo>>(() => {
  if (props.contextSwitchTaxByDay) return props.contextSwitchTaxByDay;
  return Object.fromEntries(
    props.days.map((d) => {
      const planned = (props.dayItems[d] ?? []).filter((i) => i.planned);
      return [
        d,
        computeContextSwitchTax(
          planned.map((i) => ({
            name: i.name,
            key: i.key,
            itemType: i.defect ? '缺陷' : '任务',
          })),
          d,
        ),
      ];
    }),
  );
});

// === Factorio Ghost 沙盒冲突探针（拖拽悬停 WeekStrip / 试排预演，零副作用） ===
const draggingItemId = ref<string | null>(null);
const ghostTarget = ref<{ objectId: string; date: string; hours: number; label: string } | null>(null);

function lookupItemById(objectId: string): AitopItem | null {
  if (props.selectedEntry?.item.objectId === objectId) return props.selectedEntry.item;
  const fromToday = props.selectedEntries.find((e) => e.item.objectId === objectId)?.item;
  if (fromToday) return fromToday;
  for (const g of props.backlogGroups) {
    const found = g.items.find((e) => e.item.objectId === objectId)?.item;
    if (found) return found;
  }
  return props.selectedUnplanned.find((i) => i.objectId === objectId) ?? null;
}

function estimateGhostHours(item: AitopItem): number {
  const rem = remainingHours(item);
  const raw = rem !== null && rem > 0 ? rem : isDefect(item) ? 1.5 : 3;
  return Math.max(0.5, Math.min(8, Math.round(raw * 2) / 2));
}

function handleDragStart(objectId: string) {
  draggingItemId.value = objectId;
}

function handleDragEnd() {
  draggingItemId.value = null;
  ghostTarget.value = null;
}

function handleQueueDragStart(objectId: string, e: DragEvent) {
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', objectId);
  }
  draggingItemId.value = objectId;
}

function handleWeekDragHover(payload: { date: string; objectId?: string } | null) {
  if (!payload) {
    if (draggingItemId.value) ghostTarget.value = null;
    return;
  }
  const id = payload.objectId || draggingItemId.value || props.selectedItemId;
  if (!id) return;
  const item = lookupItemById(id);
  const hours = item ? estimateGhostHours(item) : 2;
  const label = item ? `${item.key} ${item.name}` : id;
  ghostTarget.value = { objectId: id, date: payload.date, hours, label };
}

function handleConfirmGhost() {
  const target = ghostTarget.value;
  if (!target) return;
  emit('planTo', { objectId: target.objectId, date: target.date });
  ghostTarget.value = null;
  draggingItemId.value = null;
}

function handleCancelGhost() {
  ghostTarget.value = null;
  draggingItemId.value = null;
}

const activeGhostPreview = computed<GhostProbeResult | null>(() => {
  const target = ghostTarget.value;
  if (!target) return null;

  if (props.previewGhost) {
    return props.previewGhost(
      [{ type: 'upsert', objectId: target.objectId, date: target.date, appetite: target.hours }],
      props.days[0] ?? props.todayStr,
      Math.max(5, props.days.length),
    );
  }

  // 零副作用本地 5~7 日水位形变投影（兼容未透传 previewGhost prop 的宿主）
  const draggedItem = lookupItemById(target.objectId);
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const days: GhostDayProjection[] = [];
  let hasOverflow = false;
  let hasSwitchTax = false;
  let maxEffectiveLoad = 0;

  for (const ds of props.days) {
    const isRest = props.restDays.includes(ds);
    const beforePlanned = round1(props.weekLoads[ds]?.planned ?? 0);
    const plannedItems = (props.dayItems[ds] ?? []).filter((i) => i.planned);
    const alreadyOnDay = plannedItems.find((i) => i.objectId === target.objectId);

    let afterPlanned = beforePlanned;
    const simItems: Array<{ name: string; key: string; itemType: string }> = plannedItems.map((i) => ({
      name: i.name,
      key: i.key,
      itemType: i.defect ? '缺陷' : '任务',
    }));

    if (ds === target.date && !alreadyOnDay) {
      afterPlanned = round1(beforePlanned + target.hours);
      if (draggedItem) {
        simItems.push({
          name: draggedItem.name,
          key: draggedItem.key,
          itemType: draggedItem.itemType,
        });
      }
    }

    const switchInfo = computeContextSwitchTax(simItems, ds);
    const effectiveLoad = round1(afterPlanned + switchInfo.taxHours);

    let level: GhostLoadLevel = 'ok';
    if (isRest && afterPlanned === 0) level = 'rest';
    else if (effectiveLoad > GOAL.dailyMax) level = 'over';
    else if (effectiveLoad > GOAL.dailyHours) level = 'stretch';
    else if (effectiveLoad > GOAL.dailyPlannableHours) level = 'buffer';

    if (level === 'over') hasOverflow = true;
    if (switchInfo.hasTax) hasSwitchTax = true;
    if (effectiveLoad > maxEffectiveLoad) maxEffectiveLoad = effectiveLoad;

    days.push({
      date: ds,
      isRest,
      beforePlanned,
      afterPlanned,
      deltaPlanned: round1(afterPlanned - beforePlanned),
      switchTaxHours: switchInfo.taxHours,
      effectiveLoad,
      level,
      contextCount: switchInfo.contextCount,
    });
  }

  return { days, hasOverflow, hasSwitchTax, maxEffectiveLoad };
});

const defectsPlannedHours = computed(
  () => Math.round(props.selectedDefects.reduce((s, e) => s + e.entry.appetite, 0) * 10) / 10,
);
const tasksPlannedHours = computed(
  () => Math.round(props.selectedTasks.reduce((s, e) => s + e.entry.appetite, 0) * 10) / 10,
);

const GROUP_STYLE: Record<BacklogGroup['tone'], { dot: string; text: string }> = {
  amber: { dot: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-300' },
  rose: { dot: 'bg-rose-500', text: 'text-rose-600 dark:text-rose-400' },
  indigo: { dot: 'bg-indigo-500', text: 'text-indigo-600 dark:text-indigo-300' },
  slate: { dot: 'bg-slate-400', text: 'text-slate-500 dark:text-slate-400' },
};

function onDropToSelected(e: DragEvent) {
  e.preventDefault();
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
        :days="days"
        :loads="weekLoads"
        :day-items="dayItems"
        :gaps="gapByDate"
        :interrupts="interruptByDate"
        :rest-days="restDays"
        :selected="selectedDate"
        :today-str="todayStr"
        :context-switch-tax-by-day="effectiveContextSwitchTaxByDay"
        :ghost-preview="activeGhostPreview"
        :ghost-label="ghostTarget?.label ?? null"
        :ghost-target-date="ghostTarget?.date ?? null"
        @select="emit('selectDate', $event)"
        @shift-week="emit('shiftWeek', $event)"
        @go-today="emit('goToday')"
        @toggle-rest="emit('toggleRest')"
        @drop-item="
          (payload) => {
            handleCancelGhost();
            emit('planTo', payload);
          }
        "
        @drag-hover-date="handleWeekDragHover"
        @confirm-ghost="handleConfirmGhost"
        @cancel-ghost="handleCancelGhost"
      />
    </div>

    <!-- Narrow / Popup Mode (<1024px) Switcher -->
    <div
      class="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white/80 px-3 py-1.5 lg:hidden dark:border-white/[0.07] dark:bg-[#120f29]/85"
    >
      <SegmentedControl
        :model-value="activeMobilePane"
        class="!w-auto"
        :options="MOBILE_PANE_OPTIONS"
        @update:model-value="(v) => v && (activeMobilePane = v as MobilePane)"
      />
      <div v-if="activeMobilePane === 'backlog'" class="w-44 shrink-0">
        <Input
          :model-value="searchQuery ?? ''"
          icon="i-lucide-search"
          placeholder="搜索事项…"
          clearable
          class="!h-7 !rounded-lg !text-xs"
          @update:model-value="emit('update:searchQuery', String($event ?? ''))"
        />
      </div>
    </div>

    <!-- Main 30% Left Queue Rail + 70% Right Wide Task Canvas -->
    <div
      class="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[330px_minmax(0,1fr)] xl:grid-cols-[370px_minmax(0,1fr)]"
    >
      <!-- LEFT QUEUE RAIL (30%): Dual Tab (Today Queue | Backlog Inbox), Zero Collapsibles -->
      <aside
        class="min-h-0 flex-col border-r border-slate-200/80 bg-slate-50/55 lg:flex dark:border-white/[0.07] dark:bg-[#0f0c22]/65"
        :class="activeMobilePane === 'reconcile' ? 'hidden' : 'flex'"
      >
        <!-- Desktop Rail Tab Switcher + Always-Visible Planning Bar -->
        <div
          class="shrink-0 space-y-2 border-b border-slate-200/75 px-3 py-2 dark:border-white/[0.07]"
        >
          <SegmentedControl
            v-model="railTab"
            class="hidden w-full lg:flex"
            :options="RAIL_TAB_OPTIONS"
          />
          <div class="grid grid-cols-3 gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              icon="i-lucide-calendar-range"
              class="!h-7 !rounded-lg !px-1.5 !text-[11px]"
              @click="emit('planBySchedule')"
            >
              排 2 周
            </Button>
            <Button
              variant="primary"
              size="sm"
              icon="i-lucide-wand-2"
              class="!h-7 !rounded-lg !px-1.5 !text-[11px]"
              :disabled="restToday"
              @click="emit('fillToday')"
            >
              补今日
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon="i-lucide-dice-5"
              class="!h-7 !rounded-lg !px-1.5 !text-[11px]"
              @click="emit('openInsertForecast')"
            >
              插单试算
            </Button>
          </div>
        </div>

        <!-- PANE A: Today Execution Queue -->
        <div
          v-show="railTab === 'today' || activeMobilePane === 'today'"
          class="flex min-h-0 flex-1 flex-col overflow-hidden"
          :class="railTab === 'today' ? 'lg:flex' : 'lg:hidden'"
        >
          <!-- Day Summary Subheader + Flat Quick Actions (No ... Dropdown) -->
          <div class="shrink-0 space-y-1.5 border-b border-slate-200/70 px-3 py-2 dark:border-white/[0.06]">
            <div class="flex items-center justify-between gap-2">
              <div class="flex min-w-0 items-center gap-1.5">
                <span class="truncate text-xs font-semibold">
                  {{ selectedDate === todayStr ? '今日执行' : `${dayjs(selectedDate).format('M月D日')} 排期` }}
                </span>
                <Badge v-if="selectedRest" variant="warning" class="!px-1.5 !py-0 !text-[10px]">休息</Badge>
              </div>
              <span class="shrink-0 font-mono text-[11px] opacity-65 tabular-nums">
                排 {{ selectedLoad.planned }}h · 实 {{ Math.max(selectedLoad.aitopLogged, selectedLoad.localLogged) }}h
              </span>
            </div>

            <div class="grid grid-cols-4 gap-1">
              <Button
                variant="ghost"
                size="sm"
                icon="i-lucide-copy"
                class="!h-6 !rounded-md border border-slate-200/70 !px-1 !text-[10px] dark:border-white/[0.08]"
                @click="emit('copyDay', 'keys')"
              >
                Key
              </Button>
              <Button
                variant="ghost"
                size="sm"
                icon="i-lucide-file-text"
                class="!h-6 !rounded-md border border-slate-200/70 !px-1 !text-[10px] dark:border-white/[0.08]"
                @click="emit('copyDay', 'report')"
              >
                日报
              </Button>
              <Button
                variant="ghost"
                size="sm"
                icon="i-lucide-sparkles"
                class="!h-6 !rounded-md border border-slate-200/70 !px-1 !text-[10px] dark:border-white/[0.08]"
                @click="emit('copyDay', 'ai')"
              >
                核查
              </Button>
              <Button
                variant="ghost"
                size="sm"
                icon="i-lucide-sunset"
                class="!h-6 !rounded-md border border-slate-200/70 !px-1 !text-[10px] text-amber-600 dark:border-white/[0.08] dark:text-amber-400"
                @click="emit('openShutdown')"
              >
                收工
              </Button>
            </div>
          </div>

          <!-- Scrollable Today Queue (Drag-drop target) -->
          <div
            class="min-h-0 flex-1 overflow-y-auto p-2.5 transition-colors"
            :class="dropActive ? 'bg-indigo-500/8 ring-2 ring-inset ring-indigo-500/40' : ''"
            @dragover.prevent="dropActive = true"
            @dragleave="dropActive = false"
            @drop="onDropToSelected"
          >
            <!-- Cocked Strip Soft Limit Hint (>3, friendly non-blocking) -->
            <div
              v-if="cockedStrips.softLimitHint.value"
              class="mb-2 flex items-center gap-1.5 rounded-lg border border-amber-300/60 bg-amber-50/75 px-2.5 py-1.5 text-[10px] text-amber-800 dark:border-amber-400/30 dark:bg-amber-500/10 dark:text-amber-200"
            >
              <i class="i-lucide-bookmark-check h-3.5 w-3.5 shrink-0 text-amber-500" />
              <span class="min-w-0 flex-1">{{ cockedStrips.softLimitHint.value }}</span>
            </div>

            <div v-if="selectedEntries.length" class="space-y-3">
              <!-- Defects Section -->
              <div v-if="selectedDefects.length">
                <div class="mb-1.5 flex items-center justify-between px-1">
                  <div class="flex items-center gap-1.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                    <i class="i-lucide-bug h-3.5 w-3.5" />
                    <span>缺陷修复</span>
                    <span class="font-mono text-[10px] tabular-nums opacity-70">{{ selectedDefects.length }}</span>
                  </div>
                  <span class="font-mono text-[10px] tabular-nums opacity-55">{{ defectsPlannedHours }}h</span>
                </div>
                <div class="space-y-1">
                  <div
                    v-for="e in selectedDefects"
                    :key="e.item.objectId"
                    draggable="true"
                    role="button"
                    tabindex="0"
                    class="group relative flex w-full cursor-pointer flex-col gap-1 rounded-xl border px-2.5 py-2 text-left transition-all duration-150 focus:outline-none"
                    :class="[
                      cockedStrips.isCocked(e.item.objectId) ? 'translate-x-1.5' : '',
                      selectedItemId === e.item.objectId
                        ? 'border-indigo-400/80 bg-indigo-50/85 shadow-xs dark:border-indigo-500/50 dark:bg-indigo-500/15'
                        : cockedStrips.isCocked(e.item.objectId)
                          ? 'border-amber-400/75 bg-amber-50/55 shadow-xs dark:border-amber-400/45 dark:bg-amber-500/[0.08]'
                          : 'border-slate-200/75 bg-white/85 hover:border-slate-300 dark:border-white/[0.07] dark:bg-white/[0.03] dark:hover:border-white/[0.14]',
                    ]"
                    @click="handleSelectItem(e.item.objectId)"
                    @keydown.enter.self="handleSelectItem(e.item.objectId)"
                    @dragstart="handleQueueDragStart(e.item.objectId, $event)"
                    @dragend="handleDragEnd"
                  >
                    <template v-if="cockedStrips.isCocked(e.item.objectId)">
                      <span class="pointer-events-none absolute bottom-1.5 left-0 top-1.5 w-[3px] rounded-r-full bg-amber-500 dark:bg-amber-400" />
                      <span
                        class="pointer-events-none absolute left-0 top-0 h-2.5 w-2.5 rounded-tl-xl bg-amber-500/85 dark:bg-amber-400/85"
                        style="clip-path: polygon(0 0, 100% 0, 0 100%)"
                      />
                    </template>
                    <div class="flex items-start justify-between gap-1.5">
                      <div class="flex min-w-0 items-center gap-1.5">
                        <span
                          class="h-2 w-2 shrink-0 rounded-full"
                          :class="needsTransition(e.item) ? 'bg-amber-400' : 'bg-rose-500'"
                        />
                        <span class="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                          {{ e.item.name || e.item.key }}
                        </span>
                      </div>
                      <div class="flex shrink-0 items-center gap-1" @click.stop>
                        <Tooltip :content="cockedStrips.isCocked(e.item.objectId) ? '已错位：点击归位' : '微错位（保留断点）'">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            :icon="cockedStrips.isCocked(e.item.objectId) ? 'i-lucide-bookmark-check' : 'i-lucide-corner-up-right'"
                            class="!h-5 !w-5 transition-opacity"
                            :class="
                              cockedStrips.isCocked(e.item.objectId)
                                ? '!text-amber-600 opacity-100 dark:!text-amber-400'
                                : 'opacity-0 group-hover:opacity-70 hover:!opacity-100'
                            "
                            @click="handleToggleQueueCock(e.item.objectId, e.entry.nextStep)"
                          />
                        </Tooltip>
                        <span
                          v-if="focusTimer.activeObjectId.value === e.item.objectId && focusTimer.isRunning.value"
                          class="shrink-0 rounded-full bg-indigo-500 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-white tabular-nums"
                        >
                          {{ focusTimer.formattedElapsed.value }}
                        </span>
                      </div>
                    </div>
                    <div class="flex items-center justify-between gap-2 pl-3.5 font-mono text-[10px] opacity-65">
                      <span class="truncate">
                        {{ e.item.key }} · {{ e.item.status }}
                      </span>
                      <span class="shrink-0 tabular-nums">
                        {{ localHours(e.item.objectId) }}h / {{ e.entry.appetite }}h
                      </span>
                    </div>

                    <!-- Inline Micro I-PASS for Cocked Defect -->
                    <div
                      v-if="cockedStrips.isCocked(e.item.objectId)"
                      class="mt-0.5 border-t border-amber-300/50 pt-1 pl-3 dark:border-amber-400/20"
                      @click.stop
                    >
                      <div v-if="editingCockId === e.item.objectId" class="space-y-1">
                        <div class="flex items-center gap-1">
                          <Input
                            v-model="draftCockNext"
                            placeholder="回来先做什么（回车保存）"
                            class="!h-6 flex-1 !rounded-md !text-[10px]"
                            @keydown.enter.prevent="saveQueueCockEdit(e.item.objectId)"
                            @keydown.esc.prevent="editingCockId = null"
                          />
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            icon="i-lucide-git-fork"
                            class="!h-6 !w-6 shrink-0"
                            @click="showCockIfThen = !showCockIfThen"
                          />
                          <Button
                            variant="primary"
                            size="sm"
                            icon="i-lucide-check"
                            class="!h-6 shrink-0 !rounded-md !px-1.5 !text-[10px]"
                            @click="saveQueueCockEdit(e.item.objectId)"
                          >
                            存
                          </Button>
                        </div>
                        <Input
                          v-if="showCockIfThen"
                          v-model="draftCockIfThen"
                          placeholder="If-Then（可选）：若遇到阻塞，则先…"
                          class="!h-6 !rounded-md !text-[10px]"
                          @keydown.enter.prevent="saveQueueCockEdit(e.item.objectId)"
                          @keydown.esc.prevent="editingCockId = null"
                        />
                      </div>
                      <div v-else class="flex items-center justify-between gap-1">
                        <button
                          type="button"
                          class="flex min-w-0 flex-1 items-center gap-1 rounded px-1 py-0.5 text-left text-[10px] hover:bg-amber-500/10"
                          @click="openQueueCockEdit(e.item.objectId, e.entry.nextStep)"
                        >
                          <i class="i-lucide-corner-down-right h-3 w-3 shrink-0 text-amber-600 dark:text-amber-400" />
                          <span class="truncate font-medium text-amber-800 dark:text-amber-200">
                            {{ cockedStrips.getCockedNote(e.item.objectId)?.nextAction || e.entry.nextStep || '点击写 1 行回来先做什么…' }}
                          </span>
                        </button>
                        <Button
                          variant="ghost"
                          size="sm"
                          icon="i-lucide-undo-2"
                          class="!h-5 shrink-0 !px-1 !text-[10px] !text-amber-700 dark:!text-amber-300"
                          @click="cockedStrips.uncock(e.item.objectId)"
                        >
                          归位
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Tasks Section -->
              <div v-if="selectedTasks.length">
                <div class="mb-1.5 flex items-center justify-between px-1">
                  <div class="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-600 dark:text-indigo-300">
                    <i class="i-lucide-check-square h-3.5 w-3.5" />
                    <span>研发任务</span>
                    <span class="font-mono text-[10px] tabular-nums opacity-70">{{ selectedTasks.length }}</span>
                  </div>
                  <span class="font-mono text-[10px] tabular-nums opacity-55">{{ tasksPlannedHours }}h</span>
                </div>
                <div class="space-y-1">
                  <div
                    v-for="e in selectedTasks"
                    :key="e.item.objectId"
                    draggable="true"
                    role="button"
                    tabindex="0"
                    class="group relative flex w-full cursor-pointer flex-col gap-1 rounded-xl border px-2.5 py-2 text-left transition-all duration-150 focus:outline-none"
                    :class="[
                      cockedStrips.isCocked(e.item.objectId) ? 'translate-x-1.5' : '',
                      selectedItemId === e.item.objectId
                        ? 'border-indigo-400/80 bg-indigo-50/85 shadow-xs dark:border-indigo-500/50 dark:bg-indigo-500/15'
                        : cockedStrips.isCocked(e.item.objectId)
                          ? 'border-amber-400/75 bg-amber-50/55 shadow-xs dark:border-amber-400/45 dark:bg-amber-500/[0.08]'
                          : 'border-slate-200/75 bg-white/85 hover:border-slate-300 dark:border-white/[0.07] dark:bg-white/[0.03] dark:hover:border-white/[0.14]',
                    ]"
                    @click="handleSelectItem(e.item.objectId)"
                    @keydown.enter.self="handleSelectItem(e.item.objectId)"
                    @dragstart="handleQueueDragStart(e.item.objectId, $event)"
                    @dragend="handleDragEnd"
                  >
                    <template v-if="cockedStrips.isCocked(e.item.objectId)">
                      <span class="pointer-events-none absolute bottom-1.5 left-0 top-1.5 w-[3px] rounded-r-full bg-amber-500 dark:bg-amber-400" />
                      <span
                        class="pointer-events-none absolute left-0 top-0 h-2.5 w-2.5 rounded-tl-xl bg-amber-500/85 dark:bg-amber-400/85"
                        style="clip-path: polygon(0 0, 100% 0, 0 100%)"
                      />
                    </template>
                    <div class="flex items-start justify-between gap-1.5">
                      <div class="flex min-w-0 items-center gap-1.5">
                        <span
                          class="h-2 w-2 shrink-0 rounded-full"
                          :class="needsTransition(e.item) ? 'bg-amber-400' : 'bg-indigo-500'"
                        />
                        <span class="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                          {{ e.item.name || e.item.key }}
                        </span>
                      </div>
                      <div class="flex shrink-0 items-center gap-1" @click.stop>
                        <Tooltip :content="cockedStrips.isCocked(e.item.objectId) ? '已错位：点击归位' : '微错位（保留断点）'">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            :icon="cockedStrips.isCocked(e.item.objectId) ? 'i-lucide-bookmark-check' : 'i-lucide-corner-up-right'"
                            class="!h-5 !w-5 transition-opacity"
                            :class="
                              cockedStrips.isCocked(e.item.objectId)
                                ? '!text-amber-600 opacity-100 dark:!text-amber-400'
                                : 'opacity-0 group-hover:opacity-70 hover:!opacity-100'
                            "
                            @click="handleToggleQueueCock(e.item.objectId, e.entry.nextStep)"
                          />
                        </Tooltip>
                        <span
                          v-if="focusTimer.activeObjectId.value === e.item.objectId && focusTimer.isRunning.value"
                          class="shrink-0 rounded-full bg-indigo-500 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-white tabular-nums"
                        >
                          {{ focusTimer.formattedElapsed.value }}
                        </span>
                      </div>
                    </div>
                    <div class="flex items-center justify-between gap-2 pl-3.5 font-mono text-[10px] opacity-65">
                      <span class="truncate">
                        {{ e.item.key }} · {{ e.item.status }}
                      </span>
                      <span class="shrink-0 tabular-nums">
                        {{ localHours(e.item.objectId) }}h / {{ e.entry.appetite }}h
                      </span>
                    </div>

                    <!-- Inline Micro I-PASS for Cocked Task -->
                    <div
                      v-if="cockedStrips.isCocked(e.item.objectId)"
                      class="mt-0.5 border-t border-amber-300/50 pt-1 pl-3 dark:border-amber-400/20"
                      @click.stop
                    >
                      <div v-if="editingCockId === e.item.objectId" class="space-y-1">
                        <div class="flex items-center gap-1">
                          <Input
                            v-model="draftCockNext"
                            placeholder="回来先做什么（回车保存）"
                            class="!h-6 flex-1 !rounded-md !text-[10px]"
                            @keydown.enter.prevent="saveQueueCockEdit(e.item.objectId)"
                            @keydown.esc.prevent="editingCockId = null"
                          />
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            icon="i-lucide-git-fork"
                            class="!h-6 !w-6 shrink-0"
                            @click="showCockIfThen = !showCockIfThen"
                          />
                          <Button
                            variant="primary"
                            size="sm"
                            icon="i-lucide-check"
                            class="!h-6 shrink-0 !rounded-md !px-1.5 !text-[10px]"
                            @click="saveQueueCockEdit(e.item.objectId)"
                          >
                            存
                          </Button>
                        </div>
                        <Input
                          v-if="showCockIfThen"
                          v-model="draftCockIfThen"
                          placeholder="If-Then（可选）：若遇到阻塞，则先…"
                          class="!h-6 !rounded-md !text-[10px]"
                          @keydown.enter.prevent="saveQueueCockEdit(e.item.objectId)"
                          @keydown.esc.prevent="editingCockId = null"
                        />
                      </div>
                      <div v-else class="flex items-center justify-between gap-1">
                        <button
                          type="button"
                          class="flex min-w-0 flex-1 items-center gap-1 rounded px-1 py-0.5 text-left text-[10px] hover:bg-amber-500/10"
                          @click="openQueueCockEdit(e.item.objectId, e.entry.nextStep)"
                        >
                          <i class="i-lucide-corner-down-right h-3 w-3 shrink-0 text-amber-600 dark:text-amber-400" />
                          <span class="truncate font-medium text-amber-800 dark:text-amber-200">
                            {{ cockedStrips.getCockedNote(e.item.objectId)?.nextAction || e.entry.nextStep || '点击写 1 行回来先做什么…' }}
                          </span>
                        </button>
                        <Button
                          variant="ghost"
                          size="sm"
                          icon="i-lucide-undo-2"
                          class="!h-5 shrink-0 !px-1 !text-[10px] !text-amber-700 dark:!text-amber-300"
                          @click="cockedStrips.uncock(e.item.objectId)"
                        >
                          归位
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- Empty Day State -->
            <div v-else class="py-8">
              <Empty
                icon="i-lucide-calendar-plus"
                :title="selectedRest ? '这一天已标记为休息日' : `${selectedDate === todayStr ? '今天' : dayjs(selectedDate).format('M月D日')} 暂未排期`"
                :description="selectedRest ? '如需排活，可先在右上角取消休息日标记' : '切到「待排期」挑活，或一键自动补满今日'"
              >
                <template v-if="!selectedRest && selectedDate === todayStr && !restToday" #action>
                  <Button variant="primary" size="sm" icon="i-lucide-wand-2" @click="emit('fillToday')">
                    按优先级补满今日 8h
                  </Button>
                </template>
              </Empty>
            </div>

            <!-- Unplanned items with logged hours on selected date -->
            <div v-if="selectedUnplanned.length" class="mt-4 border-t border-slate-200/70 pt-3 dark:border-white/[0.06]">
              <div class="mb-1.5 flex items-center gap-1.5 px-1 text-[11px] font-medium opacity-65">
                <i class="i-lucide-clock h-3.5 w-3.5" />
                <span>当天有工时未排期 ({{ selectedUnplanned.length }})</span>
              </div>
              <div class="space-y-1">
                <button
                  v-for="item in selectedUnplanned"
                  :key="item.objectId"
                  type="button"
                  class="flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left transition-colors"
                  :class="
                    selectedItemId === item.objectId
                      ? 'border-indigo-400/80 bg-indigo-50/85 dark:border-indigo-500/50 dark:bg-indigo-500/15'
                      : 'border-slate-200/70 bg-white/75 hover:border-slate-300 dark:border-white/[0.07] dark:bg-white/[0.02]'
                  "
                  @click="handleSelectItem(item.objectId)"
                >
                  <div class="min-w-0">
                    <div class="truncate text-xs font-medium">{{ item.name || item.key }}</div>
                    <div class="font-mono text-[10px] opacity-55">{{ item.key }} · {{ item.status }}</div>
                  </div>
                  <span class="shrink-0 font-mono text-xs font-semibold tabular-nums">
                    {{ localHours(item.objectId) }}h
                  </span>
                </button>
              </div>
            </div>

            <!-- Done Archive (Always Visible, Zero Collapsibles) -->
            <div v-if="doneItems.length" class="mt-4 border-t border-slate-200/70 pt-3 dark:border-white/[0.06]">
              <div class="mb-1.5 flex items-center justify-between px-1 text-[11px] font-medium opacity-60">
                <span class="flex items-center gap-1.5">
                  <i class="i-lucide-check-circle-2 h-3.5 w-3.5 text-emerald-500" />
                  <span>已完成归档（近 14 天）</span>
                </span>
                <span class="font-mono text-[10px]">{{ doneItems.length }}</span>
              </div>
              <div class="space-y-1">
                <div
                  v-for="item in doneItems"
                  :key="item.objectId"
                  class="flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-colors"
                  :class="
                    selectedItemId === item.objectId
                      ? 'border-indigo-400/80 bg-indigo-50/75 dark:border-indigo-500/40 dark:bg-indigo-500/12'
                      : 'border-slate-200/60 bg-white/60 hover:border-slate-300 dark:border-white/[0.06] dark:bg-white/[0.02]'
                  "
                  @click="handleSelectItem(item.objectId)"
                >
                  <div class="min-w-0 flex-1">
                    <div class="truncate opacity-85">{{ item.name || item.key }}</div>
                    <div class="font-mono text-[10px] opacity-50">
                      {{ item.key }} · {{ selectedDate.slice(5) }} 记 {{ itemLoggedOn(item, selectedDate) }}h
                    </div>
                  </div>
                  <Button
                    v-if="plannedSet.has(item.objectId)"
                    variant="ghost"
                    size="sm"
                    icon="i-lucide-x"
                    class="!h-5 shrink-0 !px-1 !text-[10px]"
                    @click.stop="emit('unplan', item.objectId)"
                  >
                    清排期
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- PANE B: Backlog Triage Inbox (Zero Collapsibles) -->
        <div
          v-show="railTab === 'backlog' || activeMobilePane === 'backlog'"
          class="flex min-h-0 flex-1 flex-col overflow-hidden"
          :class="railTab === 'backlog' ? 'lg:flex' : 'lg:hidden'"
        >
          <div class="shrink-0 space-y-2 border-b border-slate-200/75 px-3 py-2 dark:border-white/[0.07]">
            <!-- Row 1: Inline Search + Sort Select (No Overlap) -->
            <div class="grid grid-cols-[minmax(0,1fr)_104px] items-center gap-1.5">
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
                class="!h-7 w-full !rounded-lg !px-2 !text-[10px]"
                @update:model-value="(v) => v && emit('update:backlogSort', v as BacklogSort)"
              />
            </div>

            <!-- Row 2: Kind Switcher (Dedicated Row, Full Width) -->
            <SegmentedControl
              :model-value="backlogKind"
              class="w-full"
              :options="KIND_OPTIONS"
              @update:model-value="(v) => v && emit('update:backlogKind', v as BacklogKind)"
            />

            <!-- Row 3: State Filter Pills + Remaining Hours -->
            <div class="flex flex-wrap items-center gap-1">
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
              <span class="ml-auto font-mono text-[10px] opacity-55">剩 {{ backlogHours }}h</span>
            </div>
          </div>

          <!-- Scrollable Flat Backlog Groups (All Always Expanded) -->
          <div class="min-h-0 flex-1 overflow-y-auto p-2">
            <div v-if="loading && !backlogAllCount" class="space-y-1.5 p-1">
              <Skeleton v-for="i in 6" :key="i" class="h-11 w-full rounded-lg" />
            </div>

            <div v-else-if="backlogGroups.length" class="space-y-2.5">
              <div v-for="g in backlogGroups" :key="g.key">
                <div class="mb-1 flex items-center justify-between gap-2 px-1.5 py-0.5 text-[11px] font-semibold">
                  <span class="flex items-center gap-1.5" :class="GROUP_STYLE[g.tone].text">
                    <span class="h-1.5 w-1.5 rounded-full" :class="GROUP_STYLE[g.tone].dot" />
                    <span>{{ g.label }}</span>
                    <span class="font-mono text-[10px] opacity-70">{{ g.items.length }}</span>
                  </span>
                  <span v-if="g.hours > 0" class="font-mono text-[10px] font-normal opacity-55">
                    剩 {{ g.hours }}h
                  </span>
                </div>

                <div class="space-y-0.5">
                  <TaskRow
                    v-for="e in g.items.slice(0, 60)"
                    :key="e.item.objectId"
                    mode="backlog"
                    :item="e.item"
                    :entry="e.entry"
                    :selected="selectedItemId === e.item.objectId"
                    :status-blocked="needsTransition(e.item)"
                    :plan-note="backlogNote(e)"
                    :target-date-label="targetDateLabel"
                    @select="handleSelectItem(e.item.objectId)"
                    @plan="emit('planTo', { objectId: e.item.objectId, date: selectedDate })"
                    @transition="emit('transition', e.item)"
                    @open-external="emit('openExternal', e.item.key)"
                    @drag-start="handleDragStart"
                    @drag-end="handleDragEnd"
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

      <!-- RIGHT MAIN STAGE (70%): Wide Linear-Style Command Canvas -->
      <main
        class="min-h-0 flex-col overflow-hidden lg:flex"
        :class="activeMobilePane === 'reconcile' ? 'flex' : 'hidden'"
      >
        <TaskInspector
          :tab="activeMobilePane === 'reconcile' ? 'reconcile' : inspectorTab"
          :workspace-key="workspaceKey"
          :item="selectedEntry?.item ?? null"
          :entry="selectedEntry?.entry"
          :aging="selectedAging"
          :selected-date="selectedDate"
          :today-str="todayStr"
          :tomorrow-str="tomorrowStr"
          :local-hours="selectedEntry ? localHours(selectedEntry.item.objectId) : 0"
          :remote-hours="selectedEntry ? remoteHours(selectedEntry.item) : 0"
          :write-check="
            selectedEntry
              ? writeCheck(selectedEntry.item, selectedDate, localHours(selectedEntry.item.objectId))
              : undefined
          "
          :writing="selectedEntry ? isWriting(selectedEntry.item.objectId, selectedDate) : false"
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
          @update:tab="handleInspectorTab"
          @plan="(date) => selectedEntry && emit('planTo', { objectId: selectedEntry.item.objectId, date })"
          @plan-range="({ startDate, endDate }) => selectedEntry && emit('planRange', { objectId: selectedEntry.item.objectId, startDate, endDate })"
          @write-schedule="({ startDate, endDate, hours }) => selectedEntry && emit('writeSchedule', { objectId: selectedEntry.item.objectId, startDate, endDate, hours })"
          @unplan="selectedEntry && emit('unplan', selectedEntry.item.objectId)"
          @toggle-snooze="selectedEntry && emit('toggleSnooze', selectedEntry.item.objectId)"
          @appetite="(hours) => selectedEntry && emit('appetite', { objectId: selectedEntry.item.objectId, hours })"
          @log="(delta) => selectedEntry && emit('log', { objectId: selectedEntry.item.objectId, delta })"
          @write="selectedEntry && emit('write', selectedEntry.item.objectId)"
          @clear-hours="selectedEntry && emit('clearHours', selectedEntry.item.objectId)"
          @update-plan-hours="(hours) => selectedEntry && emit('updatePlanHours', { objectId: selectedEntry.item.objectId, hours })"
          @update-solution="(solution) => selectedEntry && emit('updateSolution', { objectId: selectedEntry.item.objectId, solution })"
          @reason="(text) => selectedEntry && emit('reason', { objectId: selectedEntry.item.objectId, text })"
          @transition="selectedEntry && emit('transition', selectedEntry.item)"
          @interrupt="selectedEntry && emit('interrupt', selectedEntry.item)"
          @handoff="selectedEntry && emit('handoff', selectedEntry)"
          @open-external="selectedEntry && emit('openExternal', selectedEntry.item.key)"
          @toggle-timer="handleToggleFocusTimer"
          @finish-timer="handleFinishFocusTimer"
          @copy-pending="emit('copyPending')"
          @write-row="emit('writeRow', $event)"
          @dismiss-row="emit('dismissRow', $event)"
          @write-all="emit('writeAll')"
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
            :aging="selectedAging"
            :selected-date="selectedDate"
            :today-str="todayStr"
            :tomorrow-str="tomorrowStr"
            :local-hours="localHours(selectedEntry.item.objectId)"
            :remote-hours="remoteHours(selectedEntry.item)"
            :write-check="writeCheck(selectedEntry.item, selectedDate, localHours(selectedEntry.item.objectId))"
            :writing="isWriting(selectedEntry.item.objectId, selectedDate)"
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
            @unplan="selectedEntry && emit('unplan', selectedEntry.item.objectId)"
            @toggle-snooze="selectedEntry && emit('toggleSnooze', selectedEntry.item.objectId)"
            @appetite="(hours) => selectedEntry && emit('appetite', { objectId: selectedEntry.item.objectId, hours })"
            @log="(delta) => selectedEntry && emit('log', { objectId: selectedEntry.item.objectId, delta })"
            @write="selectedEntry && emit('write', selectedEntry.item.objectId)"
            @clear-hours="selectedEntry && emit('clearHours', selectedEntry.item.objectId)"
            @update-plan-hours="(hours) => selectedEntry && emit('updatePlanHours', { objectId: selectedEntry.item.objectId, hours })"
            @update-solution="(solution) => selectedEntry && emit('updateSolution', { objectId: selectedEntry.item.objectId, solution })"
            @reason="(text) => selectedEntry && emit('reason', { objectId: selectedEntry.item.objectId, text })"
            @transition="selectedEntry && emit('transition', selectedEntry.item)"
            @interrupt="selectedEntry && emit('interrupt', selectedEntry.item)"
            @handoff="selectedEntry && emit('handoff', selectedEntry)"
            @open-external="selectedEntry && emit('openExternal', selectedEntry.item.key)"
            @toggle-timer="handleToggleFocusTimer"
            @finish-timer="handleFinishFocusTimer"
            @copy-pending="emit('copyPending')"
            @write-row="emit('writeRow', $event)"
            @dismiss-row="emit('dismissRow', $event)"
            @write-all="emit('writeAll')"
          />
        </div>
      </div>
    </div>
  </div>
</template>
