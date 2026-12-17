<script lang="ts" setup>
import { computed, reactive, ref, watch } from 'vue';
import dayjs from 'dayjs';
import { Badge, Button, DropdownMenu, Empty, Input, SegmentedControl, Select, Skeleton, Tooltip } from '@/components/ui';
import type { AitopItem, DayItem } from '@/types/aitop';
import type { DayLoad } from '@/services/aitop/plan';
import { isDefect, itemLoggedOn } from '@/services/aitop/plan';
import type { AgingInfo } from '@/services/aitop/flowMetrics';
import type { ReconcileItem, WriteCheck } from '@/services/aitop/writable';
import { requiredStatus } from '@/services/aitop/writable';
import { useFocusTimer } from '../composables/useFocusTimer';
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
  (e: 'clearPlans'): void;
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

const showDone = ref(false);
const dropActive = ref(false);
const drawerOpen = ref(false);
const collapsedGroups = reactive<Record<string, boolean>>({});
const plannedSet = computed(() => new Set(props.plannedIds));

const activeMobilePane = computed<MobilePane>({
  get: () => props.mobilePane ?? 'today',
  set: (v) => emit('update:mobilePane', v),
});

const gapCount = computed(() => props.reconcileRows.filter((r) => r.gap > 0).length);

const MOBILE_PANE_OPTIONS = computed(() => [
  { value: 'today', label: `今日执行 (${props.selectedEntries.length})`, icon: 'i-lucide-play' },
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

// === 中间主区：此刻正在做（Now Focus Card） + 持久化心流计时器 ===
const focusTimer = useFocusTimer();

const nowFocusEntry = computed<PlannedBoardEntry | null>(() => {
  if (!props.selectedEntries.length) return null;
  if (props.selectedItemId) {
    const matched = props.selectedEntries.find((e) => e.item.objectId === props.selectedItemId);
    if (matched) return matched;
  }
  const inProgress = props.selectedEntries.find(
    (e) => e.item.statusType === 'InProgress' || /进行中|处理中|修复中/.test(e.item.status),
  );
  return inProgress ?? props.selectedEntries[0] ?? null;
});

const nowFocusAging = computed<AgingInfo | null>(() => {
  const id = nowFocusEntry.value?.item.objectId;
  if (!id || !props.agingMap) return null;
  return props.agingMap.get(id) ?? null;
});

const isTimerOnFocus = computed(
  () =>
    !!nowFocusEntry.value &&
    focusTimer.activeObjectId.value === nowFocusEntry.value.item.objectId,
);

function handleToggleFocusTimer() {
  if (!nowFocusEntry.value) return;
  const id = nowFocusEntry.value.item.objectId;
  if (focusTimer.activeObjectId.value === id && focusTimer.isRunning.value) {
    focusTimer.pause();
  } else {
    focusTimer.start(id);
  }
}

function handleFinishFocusTimer() {
  const collected = focusTimer.stopAndCollect();
  if (!collected) return;
  emit('log', { objectId: collected.objectId, delta: collected.hours });
}

const defectsPlannedHours = computed(
  () => Math.round(props.selectedDefects.reduce((s, e) => s + e.entry.appetite, 0) * 10) / 10,
);
const tasksPlannedHours = computed(
  () => Math.round(props.selectedTasks.reduce((s, e) => s + e.entry.appetite, 0) * 10) / 10,
);

function isGroupCollapsed(g: BacklogGroup): boolean {
  if (g.key in collapsedGroups) return !!collapsedGroups[g.key];
  return !!g.defaultCollapsed;
}

function toggleGroup(g: BacklogGroup) {
  collapsedGroups[g.key] = !isGroupCollapsed(g);
}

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
    <!-- Narrow / Popup Mode (<1024px): Fantastical-style Single-Pane Switcher -->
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

    <div
      class="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[320px_minmax(0,1fr)_330px] xl:grid-cols-[360px_minmax(0,1fr)_360px]"
    >
      <!-- LEFT COLUMN: Cleanly Grouped & Separated Backlog Triage Inbox -->
      <section
        class="min-h-0 flex-col border-r border-slate-200/80 bg-slate-50/50 lg:flex dark:border-white/[0.07] dark:bg-[#0f0c22]/60"
        :class="activeMobilePane === 'backlog' ? 'flex' : 'hidden'"
      >
        <div class="shrink-0 space-y-2 border-b border-slate-200/75 px-3 py-2 dark:border-white/[0.07]">
          <!-- Row 1: Title + Sort + Plan Actions -->
          <div class="flex flex-wrap items-center justify-between gap-1.5">
            <div class="flex items-center gap-1.5">
              <i class="i-lucide-inbox h-3.5 w-3.5 text-indigo-500 dark:text-indigo-400" />
              <h2 class="text-xs font-semibold tracking-tight">待排期</h2>
              <span class="font-mono text-[10px] opacity-50 tabular-nums">{{ backlogHours }}h</span>
            </div>
            <div class="flex items-center gap-1">
              <Select
                :model-value="backlogSort"
                :options="SORT_OPTIONS"
                class="!h-6 !w-[88px] !text-[10px]"
                @update:model-value="(v) => v && emit('update:backlogSort', v as BacklogSort)"
              />
              <Tooltip content="有限产能平准排期（2 周滚动）：每天严格 ≤8h（缺陷 2h + 研发 6h），其余留在待排期不堆积">
                <Button
                  variant="secondary"
                  size="sm"
                  icon="i-lucide-calendar-check"
                  class="shrink-0 whitespace-nowrap !h-6 !rounded-md !px-1.5 !text-[10px]"
                  :disabled="!backlogAllCount"
                  @click="emit('planBySchedule')"
                >
                  平准排2周
                </Button>
              </Tooltip>
              <Button
                variant="secondary"
                size="sm"
                icon="i-lucide-sparkles"
                class="shrink-0 whitespace-nowrap !h-6 !rounded-md !px-1.5 !text-[10px]"
                :disabled="restToday || !backlogAllCount"
                @click="emit('fillToday')"
              >
                补满今日
              </Button>
            </div>
          </div>

        <!-- Row 2: Defect vs Task Segmented Switcher -->
        <SegmentedControl
          :model-value="backlogKind"
          class="w-full"
          :options="KIND_OPTIONS"
          @update:model-value="(v) => v && emit('update:backlogKind', v as BacklogKind)"
        />

        <!-- Row 3: State Filter Pills -->
        <div class="flex flex-wrap items-center gap-1">
          <button
            v-for="f in FILTERS"
            :key="f.key"
            type="button"
            class="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] transition-colors"
            :class="
              backlogFilter === f.key
                ? 'bg-indigo-500 font-medium text-white'
                : f.warn
                  ? 'bg-amber-500/12 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300'
                  : 'bg-slate-200/60 text-slate-600 hover:bg-slate-200 dark:bg-white/[0.06] dark:text-slate-300 dark:hover:bg-white/[0.12]'
            "
            @click="emit('update:backlogFilter', f.key)"
          >
            <span>{{ f.label }}</span>
            <span class="font-mono opacity-75 tabular-nums">{{ f.count }}</span>
          </button>
        </div>
      </div>

      <!-- Scrollable Grouped Backlog List -->
      <div class="flex-1 space-y-2.5 overflow-y-auto p-2">
        <div v-for="g in backlogGroups" :key="g.key" class="space-y-1">
          <button
            type="button"
            class="sticky top-0 z-10 flex w-full items-center justify-between rounded-lg bg-slate-100/95 px-2 py-1 text-[11px] font-semibold backdrop-blur-xs transition-colors hover:bg-slate-200/70 dark:bg-[#161330]/95 dark:hover:bg-white/[0.08]"
            @click="toggleGroup(g)"
          >
            <span class="flex items-center gap-1.5" :class="GROUP_STYLE[g.tone].text">
              <i
                :class="isGroupCollapsed(g) ? 'i-lucide-chevron-right' : 'i-lucide-chevron-down'"
                class="h-3 w-3 opacity-70"
              />
              <span class="h-1.5 w-1.5 rounded-full" :class="GROUP_STYLE[g.tone].dot" />
              <span>{{ g.label }}</span>
              <span class="font-mono text-[10px] opacity-70 tabular-nums">{{ g.items.length }}</span>
            </span>
            <span class="font-mono text-[10px] font-normal opacity-55 tabular-nums">{{ g.hours }}h</span>
          </button>

          <div v-if="!isGroupCollapsed(g)" class="space-y-1">
            <TaskRow
              v-for="e in g.items.slice(0, 40)"
              :key="e.item.objectId"
              :item="e.item"
              :entry="e.entry"
              mode="backlog"
              :selected="selectedItemId === e.item.objectId"
              :plan-note="backlogNote(e)"
              :status-blocked="needsTransition(e.item)"
              :target-date-label="targetDateLabel"
              @select="handleSelectItem(e.item.objectId)"
              @plan="emit('planTo', { objectId: e.item.objectId, date: selectedDate })"
              @open-external="emit('openExternal', e.item.key)"
            />
          </div>
        </div>

        <div v-if="loading && !backlogAllCount" class="space-y-2 p-1">
          <Skeleton v-for="i in 6" :key="i" class="h-12 w-full rounded-xl" />
        </div>

        <Empty
          v-else-if="!backlogFilteredCount"
          icon="i-lucide-inbox"
          title="没有匹配的待排期事项"
          description="尝试切换缺陷/任务分类或清空搜索词"
        />
      </div>
    </section>

    <!-- CENTER COLUMN: Week Strip + Defect/Task Separated Day Execution -->
    <main
      class="min-h-0 flex-col bg-white/40 lg:flex dark:bg-[#110e26]/40"
      :class="activeMobilePane === 'today' ? 'flex' : 'hidden'"
    >
      <WeekStrip
        :days="days"
        :loads="weekLoads"
        :day-items="dayItems"
        :gaps="gapByDate"
        :interrupts="interruptByDate"
        :rest-days="restDays"
        :selected="selectedDate"
        :today-str="todayStr"
        @select="emit('selectDate', $event)"
        @shift-week="emit('shiftWeek', $event)"
        @go-today="emit('goToday')"
        @toggle-rest="emit('toggleRest')"
        @drop-item="emit('planTo', $event)"
      />

      <!-- Day Execution Header -->
      <div class="flex shrink-0 flex-wrap items-center justify-between gap-2 px-4 pt-3 pb-2">
        <div class="flex items-center gap-2">
          <h2 class="text-sm font-semibold tracking-tight">
            {{ selectedDate === todayStr ? '今日专注执行' : `${dayjs(selectedDate).format('M 月 D 日')} 排期` }}
          </h2>
          <Badge variant="secondary" class="font-mono !text-[10px]">{{ selectedEntries.length }} 条</Badge>
          <Badge v-if="selectedRest" variant="warning" class="!text-[10px]">休息日</Badge>
        </div>

        <div class="flex items-center gap-2">
          <div class="hidden items-center gap-2.5 font-mono text-[11px] opacity-65 tabular-nums sm:flex">
            <span>排 {{ selectedLoad.planned }}h</span>
            <span>实 {{ selectedLoad.aitopLogged }}h</span>
          </div>

          <div class="flex items-center gap-0.5">
            <Tooltip content="一键复制当天所有事项 Key + 标题（application-148-xxxx 标题），方便发给 AI 核实">
              <Button
                variant="secondary"
                size="sm"
                icon="i-lucide-copy"
                class="shrink-0 whitespace-nowrap !h-6 !rounded-r-none !rounded-l-md !px-2 !text-[10px]"
                :disabled="!selectedEntries.length && !selectedUnplanned.length"
                @click="emit('copyDay', 'keys')"
              >
                复制 Key
              </Button>
            </Tooltip>
            <DropdownMenu align="end">
              <template #trigger>
                <Button
                  variant="secondary"
                  size="icon-sm"
                  icon="i-lucide-chevron-down"
                  class="!h-6 !w-5 !rounded-l-none !rounded-r-md !border-l-0"
                />
              </template>
              <button
                type="button"
                class="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-xs hover:bg-slate-100 dark:hover:bg-white/[0.06]"
                @click="emit('copyDay', 'keys')"
              >
                <i class="i-lucide-copy h-3.5 w-3.5 opacity-70" />
                <span>复制 Key + 标题清单</span>
              </button>
              <button
                type="button"
                class="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-xs hover:bg-slate-100 dark:hover:bg-white/[0.06]"
                @click="emit('copyDay', 'ai')"
              >
                <i class="i-lucide-sparkles h-3.5 w-3.5 text-indigo-500" />
                <span>复制 AI 核查 Prompt（含链接）</span>
              </button>
              <button
                type="button"
                class="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-xs hover:bg-slate-100 dark:hover:bg-white/[0.06]"
                @click="emit('copyDay', 'report')"
              >
                <i class="i-lucide-file-text h-3.5 w-3.5 opacity-70" />
                <span>复制今日日报 / 站会汇报</span>
              </button>
              <div class="my-1 border-t border-slate-200/70 dark:border-white/[0.08]" />
              <button
                type="button"
                class="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-xs font-medium text-indigo-600 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-500/15"
                @click="emit('openShutdown')"
              >
                <i class="i-lucide-sunset h-3.5 w-3.5" />
                <span>晚间 10 秒收工 & Git 辅助</span>
              </button>
            </DropdownMenu>
          </div>
        </div>
      </div>

      <!-- Scrollable Day Execution List (Separated by Defect vs Task, Drop Zone) -->
      <div
        class="flex-1 overflow-y-auto px-3.5 pb-4 transition-colors"
        :class="dropActive ? 'bg-indigo-500/[0.06] ring-2 ring-inset ring-indigo-500/40' : ''"
        @dragover.prevent="dropActive = true"
        @dragleave.self="dropActive = false"
        @drop="onDropToSelected"
      >
        <div v-if="selectedEntries.length" class="space-y-4">
          <!-- Now Focus Card（此刻唯一主线：把执行、状态流转、快速记时合二为一） -->
          <div
            v-if="nowFocusEntry"
            class="rounded-2xl border border-indigo-300/80 bg-gradient-to-br from-indigo-50/90 via-white to-white p-3.5 shadow-[0_6px_20px_rgba(79,70,229,0.08)] dark:border-indigo-500/35 dark:from-indigo-500/15 dark:via-[#161333] dark:to-[#13102b]"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="inline-flex items-center gap-1 rounded-full bg-indigo-500 px-2 py-0.5 text-[10px] font-semibold text-white">
                  <i class="i-lucide-crosshair h-3 w-3" />
                  此刻正在做
                </span>
                <span class="font-mono text-[11px] opacity-65">{{ nowFocusEntry.item.key }}</span>
                <Badge :variant="isDefect(nowFocusEntry.item) ? 'destructive' : 'secondary'" class="!px-1.5 !py-0 !text-[10px]">
                  {{ nowFocusEntry.item.status }}
                </Badge>
                <Tooltip
                  v-if="nowFocusAging?.isAging"
                  :content="`在制老化雷达：该事项已持续推进 ${nowFocusAging.agingDays} 天，超过你的历史 P85 完成周期（${nowFocusAging.p85Threshold} 天），建议拆分或同步阻塞`"
                >
                  <Badge variant="warning" class="!px-1.5 !py-0 !text-[10px]">
                    <i class="i-lucide-hourglass mr-0.5 h-2.5 w-2.5" />
                    滞留 {{ nowFocusAging.agingDays }}d (P85 {{ nowFocusAging.p85Threshold }}d)
                  </Badge>
                </Tooltip>
                <span class="font-mono text-[11px] opacity-65">
                  已记 {{ localHours(nowFocusEntry.item.objectId) }}h / 计划 {{ nowFocusEntry.entry.appetite }}h
                </span>
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                icon="i-lucide-external-link"
                class="!h-6 !w-6 opacity-60 hover:!opacity-100"
                title="在 AITOP 打开原详情页"
                @click="emit('openExternal', nowFocusEntry.item.key)"
              />
            </div>

            <h3 class="mt-2 text-sm font-semibold leading-snug text-slate-900 dark:text-white">
              {{ nowFocusEntry.item.name }}
            </h3>

            <p
              v-if="nowFocusEntry.entry.nextStep || nowFocusEntry.entry.handoff?.recommendation"
              class="mt-1.5 flex items-center gap-1.5 rounded-lg bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-800 dark:text-amber-200"
            >
              <i class="i-lucide-bookmark h-3.5 w-3.5 shrink-0" />
              <span class="truncate">
                断点：{{ nowFocusEntry.entry.nextStep || nowFocusEntry.entry.handoff?.recommendation }}
              </span>
            </p>

            <!-- Context-Aware Primary Action Bar + Persistent Focus Timer -->
            <div class="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div class="flex flex-wrap items-center gap-1.5">
                <Button
                  v-if="needsTransition(nowFocusEntry.item)"
                  variant="primary"
                  size="sm"
                  icon="i-lucide-play"
                  class="!h-7 !rounded-lg !text-[11px]"
                  @click="emit('transition', nowFocusEntry.item)"
                >
                  开始处理（流转进行中）
                </Button>

                <!-- 轻量持久化心流计时器 -->
                <Button
                  :variant="isTimerOnFocus && focusTimer.isRunning.value ? 'destructive' : 'secondary'"
                  size="sm"
                  :icon="isTimerOnFocus && focusTimer.isRunning.value ? 'i-lucide-pause' : 'i-lucide-timer'"
                  class="!h-7 !rounded-lg !px-2.5 !font-mono !text-[11px]"
                  title="持久化专注计时（刷新不丢失），结束后自动按 0.5h 步进计入今日工时"
                  @click="handleToggleFocusTimer"
                >
                  {{
                    isTimerOnFocus
                      ? `${focusTimer.isRunning.value ? '计时中' : '已暂停'} ${focusTimer.formattedElapsed.value}`
                      : '开始计时'
                  }}
                </Button>
                <Button
                  v-if="isTimerOnFocus && focusTimer.elapsedSec.value > 0"
                  variant="primary"
                  size="sm"
                  icon="i-lucide-check"
                  class="!h-7 !rounded-lg !px-2 !text-[11px]"
                  title="结束计时并按 0.5h 步进自动记入今日工时"
                  @click="handleFinishFocusTimer"
                >
                  结束并记 +{{ focusTimer.suggestedHours.value || 0.5 }}h
                </Button>

                <Button
                  variant="secondary"
                  size="sm"
                  class="!h-7 !rounded-lg !px-2 !font-mono !text-[11px]"
                  @click="emit('log', { objectId: nowFocusEntry.item.objectId, delta: 0.5 })"
                >
                  +0.5h
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  class="!h-7 !rounded-lg !px-2 !font-mono !text-[11px]"
                  @click="emit('log', { objectId: nowFocusEntry.item.objectId, delta: 1 })"
                >
                  +1h
                </Button>
                <Button
                  v-if="
                    localHours(nowFocusEntry.item.objectId) > 0 &&
                    localHours(nowFocusEntry.item.objectId) !== remoteHours(nowFocusEntry.item)
                  "
                  variant="primary"
                  size="sm"
                  icon="i-lucide-cloud-upload"
                  class="!h-7 !rounded-lg !text-[11px]"
                  :disabled="
                    isWriting(nowFocusEntry.item.objectId, selectedDate) ||
                    !writeCheck(nowFocusEntry.item, selectedDate, localHours(nowFocusEntry.item.objectId)).ok
                  "
                  @click="emit('write', nowFocusEntry.item.objectId)"
                >
                  写回 AITOP
                </Button>
              </div>

              <div class="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  icon="i-lucide-pause-circle"
                  class="!h-7 !rounded-lg !px-2 !text-[11px]"
                  title="记录当前断点，方便被插单打断后 10 秒恢复"
                  @click="emit('handoff', nowFocusEntry)"
                >
                  记断点
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  icon="i-lucide-git-branch"
                  class="!h-7 !rounded-lg !px-2 !text-[11px]"
                  @click="emit('transition', nowFocusEntry.item)"
                >
                  流转状态
                </Button>
              </div>
            </div>
          </div>

          <!-- Defects Section -->
          <div v-if="selectedDefects.length" class="space-y-1.5">
            <div class="flex items-center justify-between px-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
              <span class="flex items-center gap-1.5">
                <i class="i-lucide-bug h-3.5 w-3.5" />
                <span>缺陷修复</span>
                <span class="font-mono text-[10px] opacity-70">{{ selectedDefects.length }} 条</span>
              </span>
              <span class="font-mono text-[10px] opacity-70 tabular-nums">计划 {{ defectsPlannedHours }}h</span>
            </div>
            <TaskRow
              v-for="e in selectedDefects"
              :key="e.item.objectId"
              :item="e.item"
              :entry="e.entry"
              mode="active"
              :selected="selectedItemId === e.item.objectId"
              :status-blocked="needsTransition(e.item)"
              :local-hours="localHours(e.item.objectId)"
              :remote-hours="remoteHours(e.item)"
              :write-check="writeCheck(e.item, selectedDate, localHours(e.item.objectId))"
              :writing="isWriting(e.item.objectId, selectedDate)"
              @select="handleSelectItem(e.item.objectId)"
              @log="(d) => emit('log', { objectId: e.item.objectId, delta: d })"
              @write="emit('write', e.item.objectId)"
              @transition="emit('transition', e.item)"
              @unplan="emit('unplan', e.item.objectId)"
              @open-external="emit('openExternal', e.item.key)"
            />
          </div>

          <!-- Tasks Section -->
          <div v-if="selectedTasks.length" class="space-y-1.5">
            <div class="flex items-center justify-between px-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-300">
              <span class="flex items-center gap-1.5">
                <i class="i-lucide-check-square h-3.5 w-3.5" />
                <span>研发任务</span>
                <span class="font-mono text-[10px] opacity-70">{{ selectedTasks.length }} 条</span>
              </span>
              <span class="font-mono text-[10px] opacity-70 tabular-nums">计划 {{ tasksPlannedHours }}h</span>
            </div>
            <TaskRow
              v-for="e in selectedTasks"
              :key="e.item.objectId"
              :item="e.item"
              :entry="e.entry"
              mode="active"
              :selected="selectedItemId === e.item.objectId"
              :status-blocked="needsTransition(e.item)"
              :local-hours="localHours(e.item.objectId)"
              :remote-hours="remoteHours(e.item)"
              :write-check="writeCheck(e.item, selectedDate, localHours(e.item.objectId))"
              :writing="isWriting(e.item.objectId, selectedDate)"
              @select="handleSelectItem(e.item.objectId)"
              @log="(d) => emit('log', { objectId: e.item.objectId, delta: d })"
              @write="emit('write', e.item.objectId)"
              @transition="emit('transition', e.item)"
              @unplan="emit('unplan', e.item.objectId)"
              @open-external="emit('openExternal', e.item.key)"
            />
          </div>
        </div>

        <div
          v-else
          class="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300/80 py-10 text-center dark:border-white/[0.12]"
        >
          <i class="i-lucide-sun h-6 w-6 text-slate-400" />
          <p class="mt-2 text-xs font-medium opacity-75">
            {{ selectedDate === todayStr ? '今天还没有排入事项' : '这一天还没有排入事项' }}
          </p>
          <p class="mt-1 text-[11px] opacity-50">
            从左侧「待排期」点击 + 号，或直接拖拽到这里排期
          </p>
          <Button
            v-if="selectedDate === todayStr && !restToday && backlogAllCount > 0"
            variant="secondary"
            size="sm"
            icon="i-lucide-sparkles"
            class="mt-3 !h-7 !rounded-lg !text-xs"
            @click="emit('fillToday')"
          >
            按优先级自动补满今日 8h
          </Button>
        </div>

        <!-- Unplanned items that have hours logged on selected date -->
        <div v-if="selectedUnplanned.length" class="mt-4">
          <div class="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium opacity-60">
            <i class="i-lucide-clock h-3.5 w-3.5" />
            <span>当天有工时记录但未排期 ({{ selectedUnplanned.length }})</span>
          </div>
          <div class="space-y-1.5">
            <TaskRow
              v-for="item in selectedUnplanned"
              :key="item.objectId"
              :item="item"
              mode="active"
              :selected="selectedItemId === item.objectId"
              :status-blocked="needsTransition(item)"
              :local-hours="localHours(item.objectId)"
              :remote-hours="remoteHours(item)"
              :write-check="writeCheck(item, selectedDate, localHours(item.objectId))"
              :writing="isWriting(item.objectId, selectedDate)"
              @select="handleSelectItem(item.objectId)"
              @log="(d) => emit('log', { objectId: item.objectId, delta: d })"
              @write="emit('write', item.objectId)"
              @transition="emit('transition', item)"
              @open-external="emit('openExternal', item.key)"
            />
          </div>
        </div>

        <!-- Collapsible Done Drawer -->
        <div class="mt-5 border-t border-slate-200/75 pt-3 dark:border-white/[0.07]">
          <button
            type="button"
            class="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs font-medium opacity-70 transition-colors hover:bg-slate-100/80 hover:opacity-100 dark:hover:bg-white/[0.05]"
            @click="showDone = !showDone"
          >
            <span class="flex items-center gap-1.5">
              <i
                :class="showDone ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
                class="h-3.5 w-3.5"
              />
              <span>已完成归档（近 14 天）</span>
              <span class="font-mono text-[11px] opacity-60">{{ doneItems.length }}</span>
            </span>
            <span class="text-[11px] opacity-50">{{ showDone ? '收起' : '展开查看' }}</span>
          </button>

          <div v-if="showDone" class="mt-2 space-y-1">
            <div
              v-for="item in doneItems"
              :key="item.objectId"
              class="flex items-center justify-between gap-2 rounded-lg border border-slate-200/60 bg-slate-50/70 px-2.5 py-1.5 text-xs dark:border-white/[0.06] dark:bg-white/[0.02]"
            >
              <div class="flex min-w-0 items-center gap-2">
                <i class="i-lucide-check-circle-2 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                <span class="font-mono text-[10px] opacity-55">{{ item.key }}</span>
                <Badge :variant="isDefect(item) ? 'destructive' : 'secondary'" class="!px-1 !py-0 !text-[9px]">
                  {{ item.itemType }}
                </Badge>
                <span class="truncate opacity-80">{{ item.name || item.key }}</span>
              </div>
              <div class="flex shrink-0 items-center gap-1.5 font-mono text-[10px] opacity-55">
                <span>{{ selectedDate.slice(5) }} 记 {{ itemLoggedOn(item, selectedDate) }}h</span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  icon="i-lucide-external-link"
                  class="!h-5 !w-5"
                  @click="emit('openExternal', item.key)"
                />
                <Button
                  v-if="plannedSet.has(item.objectId)"
                  variant="ghost"
                  size="sm"
                  icon="i-lucide-x"
                  class="!h-5 !px-1 !text-[10px]"
                  @click="emit('unplan', item.objectId)"
                >
                  清排期
                </Button>
              </div>
            </div>
            <p v-if="!doneItems.length" class="px-2 py-3 text-center text-[11px] opacity-50">
              近 14 天暂无已收尾事项
            </p>
          </div>
        </div>
      </div>
    </main>

    <!-- RIGHT COLUMN: Desktop Fixed Inspector (>=1024px) OR Narrow Reconcile Pane -->
    <div
      class="min-h-0 flex-col lg:flex"
      :class="activeMobilePane === 'reconcile' ? 'flex' : 'hidden'"
    >
      <TaskInspector
        :tab="activeMobilePane === 'reconcile' ? 'reconcile' : inspectorTab"
        :workspace-key="workspaceKey"
        :item="selectedEntry?.item ?? null"
        :entry="selectedEntry?.entry"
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
        :reconcile-rows="reconcileRows"
        :hours-available="hoursAvailable"
        :copied="copied"
        :writing-all="writingAll"
        @update:tab="handleInspectorTab"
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
        @copy-pending="emit('copyPending')"
        @write-row="emit('writeRow', $event)"
        @dismiss-row="emit('dismissRow', $event)"
        @write-all="emit('writeAll')"
      />
    </div>
    </div>

    <!-- Narrow / Popup Slide-Over Detail Drawer (<1024px) -->
    <div
      v-if="drawerOpen && selectedEntry"
      class="fixed inset-0 z-40 flex justify-end bg-black/25 backdrop-blur-[1px] lg:hidden"
      @click.self="drawerOpen = false"
    >
      <div class="relative flex h-full w-[min(420px,92vw)] flex-col bg-white shadow-2xl dark:bg-[#120f29]">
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
            :remote-hours="remoteHours(selectedEntry.item)"
            :write-check="writeCheck(selectedEntry.item, selectedDate, localHours(selectedEntry.item.objectId))"
            :writing="isWriting(selectedEntry.item.objectId, selectedDate)"
            :saving-plan-hours="savingPlanHours"
            :saving-solution="savingSolution"
            :snoozed="isSnoozed(selectedEntry.item.objectId)"
            :status-blocked="needsTransition(selectedEntry.item)"
            :required-status="requiredStatus(selectedEntry.item)"
            :can-interrupt="canInterrupt"
            :reconcile-rows="reconcileRows"
            :hours-available="hoursAvailable"
            :copied="copied"
            :writing-all="writingAll"
            @plan="(date) => selectedEntry && emit('planTo', { objectId: selectedEntry.item.objectId, date })"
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
