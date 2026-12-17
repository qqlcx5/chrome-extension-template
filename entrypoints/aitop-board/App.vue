<script lang="ts" setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { browser } from 'wxt/browser';
import { useDark, useEventListener, useToggle } from '@vueuse/core';
import { Button, Toast, TooltipProvider } from '@/components/ui';
import type { AitopItem, BoardState, Handoff, Priority, TriageAnswers } from '@/types/aitop';
import { isDefect, loadState, saveState, setLocalLog } from '@/services/aitop/plan';
import {
  DEFAULT_WEBDAV_CONFIG,
  loadLocalPinnedIds,
  loadWebDavConfig,
  mergeBoardStates,
  saveLocalPinnedIds,
  saveWebDavConfig,
  uploadBackupToWebDav,
  type WebDavBackupPayload,
  type WebDavConfig,
} from '@/services/aitop/webdav';
import { computeAgingMap, computeCalibrationProfile } from '@/services/aitop/flowMetrics';
import { itemDetailPageUrl } from '@/services/aitop/source';
import { requiredStatus } from '@/services/aitop/writable';
import type { TransitionOption } from '@/services/aitop/transition';
import { TOAST_ICONS, useToast } from './composables/useToast';
import { useAitopData } from './composables/useAitopData';
import { useBoardPlan, type BoardEntry } from './composables/useBoardPlan';
import { useBoardActions } from './composables/useBoardActions';
import TopNav, { type MainTab } from './components/TopNav.vue';
import SidebarRail from './components/SidebarRail.vue';
import CommandPalette from './components/CommandPalette.vue';
import ShutdownDialog from './components/ShutdownDialog.vue';
import TelemetryBar from './components/TelemetryBar.vue';
import { formatAiVerifyPrompt, formatDailyReport, formatKeysList } from './utils/exportText';
import type { InspectorTab } from './components/TaskInspector.vue';
import SettingsDialog from './components/SettingsDialog.vue';
import InterruptDialog from './components/InterruptDialog.vue';
import HandoffDialog from './components/HandoffDialog.vue';
import TransitionDialog from './components/TransitionDialog.vue';
import ScheduleReviewDialog from './components/ScheduleReviewDialog.vue';
import InsertForecastDialog from './components/InsertForecastDialog.vue';
import WorkspaceView, { type MobilePane } from './views/WorkspaceView.vue';
import PlanningBlueprintView from './views/PlanningBlueprintView.vue';
import PriorityMapView from './views/PriorityMapView.vue';
import CalendarView from './views/CalendarView.vue';
import InsightsView from './views/InsightsView.vue';

defineProps<{ popup?: boolean }>();

const REPAIR_BOARD =
  'https://aitop.anta.com/ANTA/application-148/proxima/boards/9dc3a2c1-3f0a-4d92-be2d-482e07441a76?component=Default&iql=%27%E4%BF%AE%E5%A4%8D%E4%BA%BA%27%20in%20%5B%22W2025051497%22%5D&pageIndex=1&view=d89og5R7Dz';
const OWNER_BOARD =
  'https://aitop.anta.com/ANTA/application-148/proxima/boards/08ec7614-0e33-460c-9b58-c3e8b3390fa3?board=08ec7614-0e33-460c-9b58-c3e8b3390fa3&component=Hierarchy&iql=%27%E5%BC%80%E5%8F%91%E8%B4%9F%E8%B4%A3%E4%BA%BA%27%20in%20%5B%22W2025051497%22%5D%20order%20by%20%E7%8A%B6%E6%80%81%20asc&pageIndex=1&tenant=ANTA&view=7OH2TdmRoj&workspace=application-148';

const state = reactive<BoardState>(loadState());
const webdavConfig = ref<WebDavConfig>({ ...DEFAULT_WEBDAV_CONFIG });
let autoSyncTimer: ReturnType<typeof setTimeout> | null = null;
let suppressAutoSync = false;

function scheduleWebDavAutoSync() {
  if (suppressAutoSync) return;
  const cfg = webdavConfig.value;
  if (!cfg.enabled || !cfg.autoSync || !cfg.url.trim()) return;
  if (autoSyncTimer) clearTimeout(autoSyncTimer);
  autoSyncTimer = setTimeout(async () => {
    const res = await uploadBackupToWebDav(webdavConfig.value, state, false);
    if (res.ok) {
      const next: WebDavConfig = {
        ...webdavConfig.value,
        lastSyncAt: res.at,
        lastSyncStatus: 'ok',
        lastSyncMessage: '自动备份成功',
      };
      webdavConfig.value = next;
      await saveWebDavConfig(next);
    }
  }, 15_000);
}

watch(
  state,
  () => {
    saveState(state);
    scheduleWebDavAutoSync();
  },
  { deep: true },
);

function handleRestoreWebdav(payload: { data: WebDavBackupPayload; mode: 'merge' | 'overwrite' }) {
  suppressAutoSync = true;
  const nextState =
    payload.mode === 'merge' ? mergeBoardStates(state, payload.data.boardState) : payload.data.boardState;
  state.plan = nextState.plan;
  state.logs = nextState.logs;
  state.interrupts = nextState.interrupts;
  state.restDays = nextState.restDays;
  state.snoozed = nextState.snoozed ?? [];
  saveState(state);

  const nextPins =
    payload.mode === 'merge'
      ? [...new Set([...loadLocalPinnedIds(), ...(payload.data.pinnedIds ?? [])])]
      : (payload.data.pinnedIds ?? []);
  saveLocalPinnedIds(nextPins);

  setTimeout(() => {
    suppressAutoSync = false;
  }, 500);
  showToast(payload.mode === 'merge' ? '已合并云端数据到本地' : '已用云端备份覆盖本地数据');
}

const isDark = useDark({ initialValue: 'light' });
const toggleDark = useToggle(isDark);

const { toast, showToast } = useToast();
const data = useAitopData(state, showToast);
const plan = useBoardPlan(state, data.items, showToast);
const actions = useBoardActions({
  items: data.items,
  byId: plan.byId,
  settings: data.settings,
  reconcile: plan.reconcile,
  patchItem: data.patchItem,
  persist: data.persist,
  showToast,
});

const activeTab = ref<MainTab>('workspace');
const inspectorTab = ref<InspectorTab>('detail');
const mobilePane = ref<MobilePane>('today');
const openDrawerTick = ref(0);
const settingsOpen = ref(false);
const paletteOpen = ref(false);
const shutdownOpen = ref(false);
const scheduleReviewOpen = ref(false);
const insertForecastOpen = ref(false);

const calibrationProfile = computed(() =>
  computeCalibrationProfile(data.items.value, plan.todayStr),
);
const agingMap = computed(() =>
  computeAgingMap(data.items.value, plan.todayStr),
);
const activePlannedHours = computed(() =>
  Math.round(
    Object.values(state.plan).reduce((s, e) => s + (e.appetite || 0), 0) * 10,
  ) / 10,
);
const interruptTarget = ref<AitopItem | null>(null);
const handoffTarget = ref<BoardEntry | null>(null);
const transitionTarget = ref<AitopItem | null>(null);
const topNavRef = ref<InstanceType<typeof TopNav> | null>(null);

const openDefectCount = computed(() => plan.openItems.value.filter(isDefect).length);
const openTaskCount = computed(() => plan.openItems.value.length - openDefectCount.value);

const interruptCandidates = computed(() =>
  plan.todayEntries.value.filter((e) => e.item.objectId !== interruptTarget.value?.objectId),
);

const canInterruptSelected = computed(() => {
  const id = plan.selectedItemId.value;
  return plan.todayEntries.value.some((e) => e.item.objectId !== id);
});

/** 当前工作台可见事项 ID 列表，供 ↑/↓ 快捷键无缝切换 */
const navigableIds = computed(() => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const e of [...plan.selectedEntries.value, ...plan.backlogFiltered.value.slice(0, 80)]) {
    if (!seen.has(e.item.objectId)) {
      seen.add(e.item.objectId);
      out.push(e.item.objectId);
    }
  }
  return out;
});

function selectItem(id: string) {
  plan.selectedItemId.value = id;
  inspectorTab.value = 'detail';
}

function focusNextUp() {
  const item = plan.nextUp.value.item;
  if (!item) return;
  activeTab.value = 'workspace';
  selectItem(item.objectId);
}

function filterAndFocus(filter: 'blocked' | 'bumped') {
  activeTab.value = 'workspace';
  mobilePane.value = 'backlog';
  plan.backlogFilter.value = filter;
  const first = plan.backlogFiltered.value[0];
  if (first) selectItem(first.item.objectId);
}

function openReconcile() {
  activeTab.value = 'workspace';
  inspectorTab.value = 'reconcile';
  mobilePane.value = 'reconcile';
}

function dismissReconcileRow(row: { objectId: string; date: string; key: string; remote: number }) {
  setLocalLog(state, row.date, row.objectId, row.remote);
  showToast(`已忽略 ${row.key} 在 ${row.date} 的本地工时差额`, 'info');
}

function openFullPage() {
  void browser.tabs.create({ url: browser.runtime.getURL('/aitop-board.html') });
}

function handleConfirmInterrupt(payload: {
  priority: Priority;
  bumpedObjectId: string;
  nextStep: string;
  appetite: number;
  triage: TriageAnswers;
  score: number;
  handoff?: Handoff;
}) {
  if (!interruptTarget.value) return;
  plan.applyInterrupt(interruptTarget.value.objectId, payload);
  interruptTarget.value = null;
}

function handleSaveHandoff(handoff: Handoff) {
  if (!handoffTarget.value) return;
  plan.saveHandoff(handoffTarget.value.item.objectId, handoff);
  handoffTarget.value = null;
}

async function handleConfirmTransition(payload: {
  workflowId: string;
  option: TransitionOption;
  extraFields?: Record<string, number | string | string[]>;
}) {
  const ok = await actions.confirmTransition(transitionTarget.value, payload);
  if (ok) transitionTarget.value = null;
}

async function handleClearHours(objectId: string) {
  await actions.clearHours(objectId, plan.selected.value, () => {
    setLocalLog(state, plan.selected.value, objectId, 0);
  });
}

function openBoard(url: string) {
  window.open(url, '_blank', 'noopener');
}

function openItemDetail(key: string) {
  openBoard(itemDetailPageUrl(data.settings.value.workspaceKey, { key }));
}

async function copyDayItems(mode: 'keys' | 'ai' | 'report', useToday = false) {
  const targetDate = useToday ? plan.todayStr : plan.selected.value;
  const targetItems = useToday
    ? plan.todayEntries.value.map((e) => e.item)
    : [...plan.selectedEntries.value.map((e) => e.item), ...plan.selectedUnplanned.value];

  if (!targetItems.length) {
    showToast(`${targetDate} 暂无可复制的事项`, 'info');
    return;
  }

  const ctx = {
    date: targetDate,
    workspaceKey: data.settings.value.workspaceKey,
    localHoursOf: (id: string) => state.logs[targetDate]?.[id] ?? 0,
  };

  const text =
    mode === 'keys'
      ? formatKeysList(targetItems)
      : mode === 'ai'
        ? formatAiVerifyPrompt(targetItems, ctx)
        : formatDailyReport(targetItems, ctx);

  await navigator.clipboard.writeText(text);
  const label = mode === 'keys' ? 'Key + 标题清单' : mode === 'ai' ? 'AI 核查 Prompt' : '今日日报';
  showToast(`已复制 ${targetItems.length} 条事项的「${label}」`);
}

function handlePaletteCommand(cmd: string) {
  if (cmd === 'copy-keys') void copyDayItems('keys', true);
  else if (cmd === 'copy-ai-prompt') void copyDayItems('ai', true);
  else if (cmd === 'open-shutdown') shutdownOpen.value = true;
  else if (cmd === 'plan-fcs') plan.planBySchedule();
  else if (cmd === 'fill-today') plan.fillToday();
  else if (cmd === 'clear-plans') plan.clearAllPlans();
  else if (cmd === 'refresh') void data.refresh();
  else if (cmd === 'tab-workspace') {
    activeTab.value = 'workspace';
    inspectorTab.value = 'detail';
  } else if (cmd === 'tab-calendar') activeTab.value = 'calendar';
  else if (cmd === 'tab-insights') activeTab.value = 'insights';
  else if (cmd === 'open-reconcile') openReconcile();
  else if (cmd === 'toggle-dark') toggleDark();
  else if (cmd === 'open-settings') settingsOpen.value = true;
}

useEventListener(window, 'keydown', (e: KeyboardEvent) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    paletteOpen.value = !paletteOpen.value;
    return;
  }

  const target = e.target as HTMLElement | null;
  const inInput =
    target?.tagName === 'INPUT' ||
    target?.tagName === 'TEXTAREA' ||
    target?.isContentEditable;

  if (e.key === '/' && !inInput && activeTab.value === 'workspace') {
    e.preventDefault();
    paletteOpen.value = true;
    return;
  }

  if (
    inInput ||
    paletteOpen.value ||
    shutdownOpen.value ||
    settingsOpen.value ||
    interruptTarget.value ||
    handoffTarget.value ||
    transitionTarget.value
  ) {
    return;
  }

  if (e.key === 'r' || e.key === 'R') {
    e.preventDefault();
    void data.refresh();
    return;
  }

  if (activeTab.value !== 'workspace') return;

  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const list = navigableIds.value;
    if (!list.length) return;
    e.preventDefault();
    const idx = plan.selectedItemId.value ? list.indexOf(plan.selectedItemId.value) : -1;
    const nextIdx =
      e.key === 'ArrowDown'
        ? idx < 0
          ? 0
          : (idx + 1) % list.length
        : idx <= 0
          ? list.length - 1
          : idx - 1;
    selectItem(list[nextIdx]!);
    return;
  }

  const entry = plan.selectedEntry.value;
  if (!entry) return;

  if (e.key === 't' || e.key === 'T') {
    e.preventDefault();
    plan.planTo(entry.item.objectId, plan.todayStr);
  } else if (e.key === 'm' || e.key === 'M') {
    e.preventDefault();
    plan.planTo(entry.item.objectId, plan.tomorrowStr);
  } else if (e.key === 's' || e.key === 'S') {
    e.preventDefault();
    transitionTarget.value = entry.item;
  } else if (e.key === '+' || e.key === '=') {
    e.preventDefault();
    plan.logHours(entry.item.objectId, 0.5);
  } else if (e.key === '-') {
    e.preventDefault();
    plan.logHours(entry.item.objectId, -0.5);
  }
});

onMounted(async () => {
  void loadWebDavConfig().then((cfg) => {
    webdavConfig.value = cfg;
  });
  await data.initData();
  if (!plan.selectedItemId.value) {
    const first = plan.selectedEntries.value[0] ?? plan.backlogFiltered.value[0];
    if (first) plan.selectedItemId.value = first.item.objectId;
  }
});
</script>

<template>
  <TooltipProvider :delay-duration="150">
    <div class="qoder-shell flex h-screen overflow-hidden transition-colors duration-200">
      <!-- Desktop Left Icon Navigation Rail (>=1024px) -->
      <SidebarRail
        :active-tab="activeTab"
        :reconcile-active="activeTab === 'workspace' && inspectorTab === 'reconcile'"
        :gap-count="actions.gapCount.value"
        :loading="data.loading.value"
        :is-dark="isDark"
        :is-cache-stale="data.isCacheStale.value"
        :has-error="!!data.error.value"
        :source="data.source.value"
        @update:active-tab="
          (v) => {
            activeTab = v;
            if (v === 'workspace' && inspectorTab === 'reconcile') inspectorTab = 'detail';
          }
        "
        @open-reconcile="openReconcile"
        @open-shutdown="shutdownOpen = true"
        @open-palette="paletteOpen = true"
        @refresh="data.refresh()"
        @toggle-dark="toggleDark()"
        @open-settings="settingsOpen = true"
        @open-board="openBoard(REPAIR_BOARD)"
      />

      <!-- Main Column -->
      <div class="flex min-w-0 flex-1 flex-col overflow-hidden">
        <!-- Narrow / Popup Top Navigation (<1024px) -->
        <TopNav
          ref="topNavRef"
          :popup="popup"
          v-model:active-tab="activeTab"
          v-model:search-query="plan.searchQuery.value"
          :source="data.source.value"
          :source-label="data.sourceLabel.value"
          :synced-at="data.syncedAt.value"
          :cache-age-label="data.cacheAgeLabel.value"
          :is-cache-stale="data.isCacheStale.value"
          :has-error="!!data.error.value"
          :loading="data.loading.value"
          :is-dark="isDark"
          :gap-count="actions.gapCount.value"
          @refresh="data.refresh()"
          @toggle-dark="toggleDark()"
          @open-settings="settingsOpen = true"
          @open-board="openBoard(REPAIR_BOARD)"
          @open-full-page="openFullPage"
          @open-reconcile="openReconcile"
        />

        <!-- Single Unified Telemetry + Command Bar -->
        <TelemetryBar
          :progress="plan.progress.value"
          :clearance="plan.clearance.value"
          :wip="plan.wip.value"
          :rest-today="plan.restToday.value"
          :next-up="plan.nextUp.value"
          :blocked-count="plan.backlogKinds.value.blocked"
          :defect-count="openDefectCount"
          :task-count="openTaskCount"
          :bumped="plan.bumped.value"
          :unlogged="plan.unlogged.value"
          :gap-count="actions.gapCount.value"
          :total-gap-hours="actions.totalGapHours.value"
          :cache-age-label="data.cacheAgeLabel.value"
          :is-cache-stale="data.isCacheStale.value"
          :loading="data.loading.value"
          @focus-next="focusNextUp"
          @filter-blocked="filterAndFocus('blocked')"
          @filter-bumped="filterAndFocus('bumped')"
          @filter-kind="
            (kind) => {
              activeTab = 'workspace';
              mobilePane = 'backlog';
              plan.backlogKind.value = plan.backlogKind.value === kind ? 'all' : kind;
            }
          "
          @go-today="
            activeTab = 'workspace';
            mobilePane = 'today';
            plan.goToday();
          "
          @open-reconcile="openReconcile"
          @open-palette="paletteOpen = true"
          @refresh="data.refresh()"
        />

      <!-- Slim Error Banner -->
      <div
        v-if="data.error.value"
        class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/12 dark:text-rose-200"
      >
        <div class="flex items-center gap-2">
          <i class="i-lucide-triangle-alert h-4 w-4 shrink-0 text-rose-500" />
          <span class="font-medium">
            {{ data.items.value.length ? '登录态已失效（当前继续展示本地缓存快照）' : `取数失败：${data.error.value}` }}
          </span>
          <span class="hidden opacity-75 md:inline">打开任一 AITOP 页面激活登录态后点右上角同步即可</span>
        </div>
        <div class="flex items-center gap-1.5">
          <Button variant="secondary" size="sm" icon="i-lucide-bug" class="!h-6 !text-[11px]" @click="openBoard(REPAIR_BOARD)">
            缺陷看板
          </Button>
          <Button variant="secondary" size="sm" icon="i-lucide-list-checks" class="!h-6 !text-[11px]" @click="openBoard(OWNER_BOARD)">
            负责事项
          </Button>
        </div>
      </div>

      <!-- Main Views -->
      <WorkspaceView
        v-if="activeTab === 'workspace'"
        v-model:mobile-pane="mobilePane"
        v-model:search-query="plan.searchQuery.value"
        :open-drawer-tick="openDrawerTick"
        :workspace-key="data.settings.value.workspaceKey"
        :loading="data.loading.value"
        :days="plan.days.value"
        :week-loads="plan.weekLoads.value"
        :day-items="plan.dayItems.value"
        :gap-by-date="plan.gapByDate.value"
        :interrupt-by-date="plan.interruptByDate.value"
        :rest-days="state.restDays"
        :selected-date="plan.selected.value"
        :today-str="plan.todayStr"
        :tomorrow-str="plan.tomorrowStr"
        :rest-today="plan.restToday.value"
        :selected-rest="plan.selectedRest.value"
        :selected-load="plan.selectedLoad.value"
        :backlog-filter="plan.backlogFilter.value"
        :backlog-kind="plan.backlogKind.value"
        :backlog-sort="plan.backlogSort.value"
        :backlog-counts-by-kind="plan.backlogCountsByKind.value"
        :backlog-groups="plan.backlogGroups.value"
        :backlog-filtered-count="plan.backlogFiltered.value.length"
        :backlog-all-count="plan.backlogAll.value.length"
        :backlog-kinds="plan.backlogKinds.value"
        :backlog-hours="plan.backlogHours.value"
        :backlog-no-estimate="plan.backlogNoEstimate.value"
        :backlog-note="plan.backlogNote"
        :selected-entries="plan.selectedEntries.value"
        :selected-defects="plan.selectedDefects.value"
        :selected-tasks="plan.selectedTasks.value"
        :selected-unplanned="plan.selectedUnplanned.value"
        :done-items="plan.doneItems.value"
        :planned-ids="Object.keys(state.plan)"
        :selected-item-id="plan.selectedItemId.value"
        :selected-entry="plan.selectedEntry.value"
        :inspector-tab="inspectorTab"
        :can-interrupt="canInterruptSelected"
        :reconcile-rows="actions.reconcileRows.value"
        :hours-available="data.hoursAvailable.value"
        :copied="actions.copied.value"
        :writing-all="actions.writingAll.value"
        :saving-plan-hours="actions.savingPlanHours.value"
        :saving-solution="actions.savingSolution.value"
        :is-snoozed="plan.isItemSnoozed"
        :needs-transition="plan.needsTransition"
        :local-hours="plan.localHours"
        :remote-hours="plan.remoteHours"
        :write-check="actions.writeCheck"
        :is-writing="actions.isWriting"
        :aging-map="agingMap"
        @update:backlog-filter="(v) => (plan.backlogFilter.value = v)"
        @update:backlog-kind="(v) => (plan.backlogKind.value = v)"
        @update:backlog-sort="(v) => (plan.backlogSort.value = v)"
        @update:inspector-tab="(v) => (inspectorTab = v)"
        @select-item="selectItem"
        @select-date="(d) => plan.selectDate(d)"
        @shift-week="(n) => plan.shiftPeriod(n, 'week')"
        @go-today="plan.goToday"
        @toggle-rest="plan.toggleRest()"
        @fill-today="plan.fillToday"
        @plan-by-schedule="scheduleReviewOpen = true"
        @open-insert-forecast="insertForecastOpen = true"
        @clear-plans="plan.clearAllPlans"
        @write-schedule="(payload) => actions.writeItemSchedule(payload)"
        @plan-to="({ objectId, date }) => plan.planTo(objectId, date)"
        @plan-range="({ objectId, startDate, endDate }) => plan.setPlanRange(objectId, startDate, endDate)"
        @unplan="plan.unplan"
        @toggle-snooze="plan.toggleItemSnooze"
        @appetite="({ objectId, hours }) => plan.setAppetite(objectId, hours)"
        @log="({ objectId, delta }) => plan.logHours(objectId, delta)"
        @write="(objectId) => actions.writeHours(objectId, plan.selected.value, plan.localHours(objectId))"
        @clear-hours="handleClearHours"
        @update-plan-hours="({ objectId, hours }) => actions.updatePlanHours(objectId, hours)"
        @update-solution="({ objectId, solution }) => actions.updateSolution(objectId, solution)"
        @reason="({ objectId, text }) => plan.setReason(objectId, text)"
        @transition="(item) => (transitionTarget = item)"
        @interrupt="(item) => (interruptTarget = item)"
        @handoff="(entry) => (handoffTarget = entry)"
        @open-external="openItemDetail"
        @copy-day="(mode) => copyDayItems(mode, false)"
        @open-shutdown="shutdownOpen = true"
        @copy-pending="actions.copyPending"
        @write-row="(row) => actions.writeHours(row.objectId, row.date, row.local)"
        @dismiss-row="dismissReconcileRow"
        @write-all="actions.writeAllPending"
      />

      <PlanningBlueprintView
        v-else-if="activeTab === 'blueprint'"
        :open-items="plan.openItems.value"
        :done-items="plan.doneItems.value"
        :plan-map="state.plan"
        :today-str="plan.todayStr"
        :tomorrow-str="plan.tomorrowStr"
        @plan-to="({ objectId, date }) => plan.planTo(objectId, date)"
        @batch-plan-to="
          ({ objectIds, date, label }) => {
            objectIds.forEach((id) => plan.planTo(id, date));
            showToast(`已排期：${label}`);
          }
        "
        @unplan="plan.unplan"
        @transition="(item) => (transitionTarget = item)"
        @open-in-workspace="
          (id) => {
            activeTab = 'workspace';
            selectItem(id);
            openDrawerTick++;
          }
        "
        @open-external="openItemDetail"
        @plan-by-schedule="scheduleReviewOpen = true"
      />

      <PriorityMapView
        v-else-if="activeTab === 'priority'"
        :items="plan.openItems.value"
        :plan-map="state.plan"
        :today-str="plan.todayStr"
        :tomorrow-str="plan.tomorrowStr"
        :aging-map="agingMap"
        :selected-item-id="plan.selectedItemId.value"
        @plan-to="({ objectId, date }) => plan.planTo(objectId, date)"
        @batch-plan-today="
          (ids) => {
            ids.forEach((id) => plan.planTo(id, plan.todayStr));
            showToast(`已按排序图将前 ${ids.length} 条排入今日`);
          }
        "
        @batch-snooze="
          (ids) => {
            ids.forEach((id) => plan.toggleItemSnooze(id));
            showToast(`已批量挂起 ${ids.length} 条 Q4 低紧迫大单`);
          }
        "
        @open-in-workspace="
          (id) => {
            activeTab = 'workspace';
            selectItem(id);
            openDrawerTick++;
          }
        "
        @toggle-snooze="plan.toggleItemSnooze"
        @open-external="openItemDetail"
        @plan-by-schedule="scheduleReviewOpen = true"
      />

      <CalendarView
        v-else-if="activeTab === 'calendar'"
        :anchor="plan.anchor.value"
        :selected="plan.selected.value"
        :today-str="plan.todayStr"
        :days="plan.days.value"
        :week-loads="plan.weekLoads.value"
        :entries-by-day="plan.entriesByDay.value"
        :week-span-entries="plan.weekSpanEntries.value"
        :month-span-entries="plan.monthSpanEntries.value"
        :month-cells="plan.monthCells.value"
        :month-loads="plan.monthLoads.value"
        :plan-counts="plan.planCounts.value"
        :month-totals="plan.monthTotals.value"
        :day-items="plan.dayItems.value"
        :gap-by-date="plan.gapByDate.value"
        :interrupt-by-date="plan.interruptByDate.value"
        :rest-days="state.restDays"
        :selected-rest="plan.selectedRest.value"
        :open-items="plan.openItems.value"
        :planned-ids="Object.keys(state.plan)"
        @select="(date, syncMonth) => plan.selectDate(date, syncMonth)"
        @shift="(delta, unit) => plan.shiftPeriod(delta, unit)"
        @go-today="plan.goToday"
        @toggle-rest="plan.toggleRest()"
        @plan-by-schedule="scheduleReviewOpen = true"
        @clear-plans="plan.clearAllPlans"
        @drop-item="({ objectId, date }) => plan.planTo(objectId, date)"
        @shift-interval="({ objectId, startDelta, endDelta }) => plan.shiftInterval(objectId, startDelta, endDelta)"
        @adjust-span="({ objectId, delta }) => plan.adjustSpan(objectId, delta)"
        @open-in-workspace="
          (date, itemId) => {
            plan.selectDate(date);
            activeTab = 'workspace';
            mobilePane = 'today';
            if (itemId) {
              selectItem(itemId);
              openDrawerTick++;
            }
          }
        "
        @open-external="openItemDetail"
        @open-insert-forecast="insertForecastOpen = true"
      />

      <InsightsView
        v-else
        :items="data.items.value"
        :anchor="plan.anchor.value"
        :rings="plan.rings.value"
        :week-points="plan.weekPoints.value"
        :baseline="plan.baseline.value"
        :heat-cells="plan.heatCells.value"
        :type-slices="plan.typeSlices.value"
        :review="plan.review.value"
        :week-bars-mean="plan.weekBarsMean.value"
      />

      <!-- Modals & Feedback -->
      <CommandPalette
        :open="paletteOpen"
        :items="[...plan.openItems.value, ...plan.snoozedItems.value]"
        @update:open="(v) => (paletteOpen = v)"
        @select-item="
          (id) => {
            activeTab = 'workspace';
            selectItem(id);
            openDrawerTick++;
          }
        "
        @plan-today="(id) => plan.planTo(id, plan.todayStr)"
        @transition="(item) => (transitionTarget = item)"
        @open-external="openItemDetail"
        @command="handlePaletteCommand"
      />

      <ShutdownDialog
        :open="shutdownOpen"
        :today-str="plan.todayStr"
        :today-load="plan.todayLoad.value"
        :today-items="plan.todayEntries.value.map((e) => e.item)"
        :all-items="data.items.value"
        :reconcile-rows="actions.reconcileRows.value"
        :writing-all="actions.writingAll.value"
        :local-hours-of="(id) => state.logs[plan.todayStr]?.[id] ?? 0"
        @update:open="(v) => (shutdownOpen = v)"
        @log="({ objectId, delta }) => setLocalLog(state, plan.todayStr, objectId, Math.max(0, (state.logs[plan.todayStr]?.[objectId] ?? 0) + delta))"
        @plan-today="(id) => plan.planTo(id, plan.todayStr)"
        @transition="(item) => (transitionTarget = item)"
        @write-row="(row) => actions.writeHours(row.objectId, row.date, row.local)"
        @dismiss-row="dismissReconcileRow"
        @write-all="actions.writeAllPending"
        @copy-keys="copyDayItems('keys', true)"
        @copy-ai-prompt="copyDayItems('ai', true)"
        @copy-report="copyDayItems('report', true)"
      />

      <SettingsDialog
        :open="settingsOpen"
        :settings="data.settings.value"
        :board-state="state"
        :webdav-config="webdavConfig"
        @update:open="(v) => (settingsOpen = v)"
        @save="data.saveSetting"
        @update:webdav-config="(v) => (webdavConfig = v)"
        @restore-webdav="handleRestoreWebdav"
        @notify="(msg, type) => showToast(msg, type)"
      />

      <InterruptDialog
        :open="!!interruptTarget"
        :incoming="interruptTarget"
        :candidates="interruptCandidates"
        :today-planned="plan.todayLoad.value.planned"
        @update:open="(v) => !v && (interruptTarget = null)"
        @confirm="handleConfirmInterrupt"
      />

      <HandoffDialog
        :open="!!handoffTarget"
        :item="handoffTarget?.item ?? null"
        :entry="handoffTarget?.entry ?? null"
        @update:open="(v) => !v && (handoffTarget = null)"
        @save="handleSaveHandoff"
      />

      <TransitionDialog
        :open="!!transitionTarget"
        :item="transitionTarget"
        :required-status="transitionTarget ? requiredStatus(transitionTarget) : undefined"
        :running="actions.transitioning.value"
        @update:open="(v) => !v && (transitionTarget = null)"
        @confirm="handleConfirmTransition"
        @open-aitop="transitionTarget ? openItemDetail(transitionTarget.key) : openBoard(REPAIR_BOARD)"
      />

      <ScheduleReviewDialog
        :open="scheduleReviewOpen"
        :calibration="calibrationProfile"
        :generate-draft="plan.generateScheduleDraft"
        :write-item-schedule="actions.writeItemSchedule"
        @update:open="(v) => (scheduleReviewOpen = v)"
        @apply-local="(d) => plan.applyDraftItem(d)"
        @apply-all-local="(list) => list.forEach((d) => plan.applyDraftItem(d))"
        @snooze-item="(id) => plan.toggleItemSnooze(id)"
        @open-external="openItemDetail"
        @notify="(msg, type) => showToast(msg, type)"
      />

      <InsertForecastDialog
        :open="insertForecastOpen"
        :items="data.items.value"
        :existing-planned-hours="activePlannedHours"
        :rest-days="state.restDays"
        :today-str="plan.todayStr"
        @update:open="(v) => (insertForecastOpen = v)"
        @notify="(msg, type) => showToast(msg, type)"
      />

      <Toast :show="toast.show" :message="toast.message" :type="toast.type" :icon="TOAST_ICONS[toast.type]" />
      </div>
    </div>
  </TooltipProvider>
</template>
