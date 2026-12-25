<script lang="ts" setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { browser } from 'wxt/browser';
import { useDark, useEventListener, useToggle } from '@vueuse/core';
import { Button, Toast, TooltipProvider } from '@/components/ui';
import type { AitopItem, BoardState, Handoff, Priority, TriageAnswers } from '@/types/aitop';
import { savePinnedIds } from '@/services/aitop/goal';
import { isDefect, loadState, saveState, setLocalLog } from '@/services/aitop/plan';
import { effectiveTotalHours } from '@/services/aitop/hours';
import {
  DEFAULT_WEBDAV_CONFIG,
  loadWebDavConfig,
  mergeBackupPayloads,
  saveWebDavConfig,
  uploadBackupToWebDav,
  type WebDavBackupPayload,
  type WebDavConfig,
} from '@/services/aitop/webdav';
import { computeCalibrationProfile } from '@/services/aitop/flowMetrics';
import { itemDetailPageUrl } from '@/services/aitop/source';
import { requiredStatus } from '@/services/aitop/writable';
import type { TransitionOption } from '@/services/aitop/transition';
import { TOAST_ICONS, useToast } from './composables/useToast';
import { useAitopData } from './composables/useAitopData';
import { useBoardPlan, type BoardEntry } from './composables/useBoardPlan';
import { useBoardActions } from './composables/useBoardActions';
import { useCockedStrips } from './composables/useCockedStrips';
import { useFocusTimer } from './composables/useFocusTimer';
import TopNav, { type MainTab } from './components/TopNav.vue';
import SidebarRail from './components/SidebarRail.vue';
import CommandPalette, { type MnemonicCommand } from './components/CommandPalette.vue';
import ReconcileWorkbench, { type WorkbenchCockedItem } from './components/ReconcileWorkbench.vue';
import BatchTransitionDialog from './components/BatchTransitionDialog.vue';
import BatchActionDialog from './components/BatchActionDialog.vue';
import type { BatchActionMode } from './composables/useBoardActions';
import TelemetryBar from './components/TelemetryBar.vue';
import {
  formatAiVerifyPrompt,
  formatDailyReport,
  formatItemsByMode,
  formatKeysList,
  getCopyFormatMeta,
  type CopyFormat,
} from './utils/exportText';
import type { InspectorTab } from './components/TaskInspector.vue';
import SettingsDialog from './components/SettingsDialog.vue';
import InterruptDialog from './components/InterruptDialog.vue';
import TransitionDialog from './components/TransitionDialog.vue';
import ScheduleReviewDialog from './components/ScheduleReviewDialog.vue';
import InsertForecastDialog from './components/InsertForecastDialog.vue';
import UnifiedWorkbenchView from './views/UnifiedWorkbenchView.vue';
import DeskWorkbenchView from './views/DeskWorkbenchView.vue';
import type { WorkbenchLayout, WorkbenchPreset } from './composables/useWorkbenchQuery';
import PlanningBlueprintView from './views/PlanningBlueprintView.vue';
import PriorityMapView from './views/PriorityMapView.vue';
import CalendarView from './views/CalendarView.vue';
import InsightsView from './views/InsightsView.vue';

const props = defineProps<{ popup?: boolean }>();

const cockedStrips = useCockedStrips();
const focusTimer = useFocusTimer();
const loadedState = loadState();
const initialCockedIds = cockedStrips.cockedIds.value;
if (initialCockedIds.length && JSON.stringify(loadedState.cockedIds ?? []) !== JSON.stringify(initialCockedIds)) {
  loadedState.cockedIds = [...initialCockedIds];
}
const state = reactive<BoardState>(loadedState);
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
      if (res.mergedPayload) {
        applyWebDavPayload(res.mergedPayload, 'overwrite', true);
      }
      const next: WebDavConfig = {
        ...webdavConfig.value,
        lastSyncAt: res.at,
        lastSyncStatus: 'ok',
        lastSyncMessage: res.retried ? '自动合并并备份成功' : '自动备份成功',
        lastEtag: res.etag,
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

function applyWebDavPayload(
  remotePayload: WebDavBackupPayload,
  mode: 'merge' | 'overwrite',
  silent = false,
) {
  suppressAutoSync = true;
  const resolved =
    mode === 'merge'
      ? mergeBackupPayloads(
          {
            version: state._sync ? 2 : 1,
            exportedAt: new Date().toISOString(),
            boardState: state,
            pinnedIds: plan.pinnedIds.value,
            cockedIds: cockedStrips.cockedIds.value,
            syncMeta: state._sync,
          },
          remotePayload,
        )
      : remotePayload;

  const nextState = resolved.boardState;
  const nextPins = resolved.pinnedIds ?? [];
  const nextCocked = resolved.cockedIds ?? nextState.cockedIds ?? [];

  state.plan = nextState.plan;
  state.logs = nextState.logs;
  state.interrupts = nextState.interrupts;
  state.restDays = nextState.restDays;
  state.snoozed = nextState.snoozed ?? [];
  state.cockedIds = [...nextCocked];
  state._sync = resolved.syncMeta ?? nextState._sync;
  saveState(state);
  savePinnedIds(nextPins);
  cockedStrips.replaceCockedIds(nextCocked);

  setTimeout(() => {
    suppressAutoSync = false;
  }, 500);
  if (!silent) {
    showToast(mode === 'merge' ? '已合并云端数据到本地' : '已用云端备份覆盖本地数据');
  }
}

function handleRestoreWebdav(payload: { data: WebDavBackupPayload; mode: 'merge' | 'overwrite' }) {
  applyWebDavPayload(payload.data, payload.mode, false);
}

const isDark = useDark({ initialValue: 'light' });
const toggleDark = useToggle(isDark);

const { toast, showToast, triggerToastAction } = useToast();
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
  getLogs: () => state.logs,
  setLocalHours: (date, objectId, hours) => setLocalLog(state, date, objectId, hours),
});

const activeTab = ref<MainTab>('workspace');
const inspectorTab = ref<InspectorTab>('detail');
const requestedLayout = ref<WorkbenchLayout | undefined>(undefined);
const requestedPreset = ref<WorkbenchPreset>('today');
const openDrawerTick = ref(0);

const sidebarPresetCounts = computed<Record<WorkbenchPreset, number>>(() => {
  const seen = new Set<string>();
  let allCount = 0;
  let blockedCount = 0;
  let readyCount = 0;
  const todayItems = [...plan.selectedDefects.value, ...plan.selectedTasks.value];
  const backlogItems = plan.backlogAll.value;

  const inspect = (item: AitopItem) => {
    if (seen.has(item.objectId)) return;
    seen.add(item.objectId);
    allCount++;
    if (plan.needsTransition(item)) blockedCount++;
    const sum = (item.manHours ?? []).reduce((a, r) => a + (r.hours || 0), 0);
    if (Math.max(sum, item.doneHours ?? 0, plan.localHours(item.objectId)) > 0) readyCount++;
  };

  for (const e of todayItems) inspect(e.item);
  for (const e of backlogItems) inspect(e.item);

  return {
    today: todayItems.length,
    backlog: backlogItems.length,
    all: allCount,
    blocked: blockedCount,
    'ready-close': readyCount,
    bumped: backlogItems.filter((e) => e.entry?.lane === 'resume').length,
    snoozed: plan.snoozedItems.value.length,
  };
});
const settingsOpen = ref(false);
const paletteOpen = ref(false);
const shutdownOpen = ref(false);
const scheduleReviewOpen = ref(false);
const insertForecastOpen = ref(false);
const batchTransitionItems = ref<AitopItem[] | null>(null);
const batchWorkflowState = ref<{ items: AitopItem[]; mode: BatchActionMode } | null>(null);

function openBatchWorkflow(objectIds: readonly string[], mode: BatchActionMode) {
  const items = objectIds
    .map((id) => plan.byId.value.get(id))
    .filter((i): i is AitopItem => Boolean(i));
  if (!items.length) {
    showToast('没有找到选中的事项', 'info');
    return;
  }
  batchWorkflowState.value = { items, mode };
}

const calibrationProfile = computed(() =>
  computeCalibrationProfile(data.items.value, plan.todayStr),
);
const agingMap = computed(() => plan.agingMap.value);

watch(
  cockedStrips.cockedIds,
  (nextIds) => {
    const prevIds = state.cockedIds ?? [];
    if (prevIds.length === nextIds.length && prevIds.every((id, idx) => id === nextIds[idx])) return;
    state.cockedIds = [...nextIds];
  },
  { flush: 'sync' },
);

const cockedShutdownItems = computed<WorkbenchCockedItem[]>(() =>
  cockedStrips.cockedIds.value.map((objectId) => ({
    objectId,
    item: plan.byId.value.get(objectId),
    nextAction: cockedStrips.getCockedNote(objectId)?.nextAction || undefined,
  })),
);

const allBlockedItems = computed(() =>
  plan.openItems.value.filter((i) => plan.needsTransition(i)),
);

function uncockItem(objectId: string) {
  if (!cockedStrips.isCocked(objectId)) return;
  cockedStrips.uncock(objectId);
  const item = plan.byId.value.get(objectId);
  showToast(`已取消断点 ${item?.key ?? ''}`, 'info');
}

function uncockAllItems() {
  cockedStrips.clearAllCocked();
  showToast('已全部取消待续断点', 'success');
}

const repairBoardUrl = computed(() => {
  const ws = encodeURIComponent(data.settings.value.workspaceKey.trim() || 'application-148');
  const owner = data.settings.value.jobNum.trim() || 'W2025051497';
  const iql = encodeURIComponent(`'修复人' in ["${owner}"]`);
  return `https://aitop.anta.com/ANTA/${ws}/proxima/boards/9dc3a2c1-3f0a-4d92-be2d-482e07441a76?component=Default&iql=${iql}&pageIndex=1&view=d89og5R7Dz`;
});

const ownerBoardUrl = computed(() => {
  const ws = encodeURIComponent(data.settings.value.workspaceKey.trim() || 'application-148');
  const owner = data.settings.value.jobNum.trim() || 'W2025051497';
  const iql = encodeURIComponent(`'开发负责人' in ["${owner}"] order by 状态 asc`);
  return `https://aitop.anta.com/ANTA/${ws}/proxima/boards/08ec7614-0e33-460c-9b58-c3e8b3390fa3?board=08ec7614-0e33-460c-9b58-c3e8b3390fa3&component=Hierarchy&iql=${iql}&pageIndex=1&tenant=ANTA&view=7OH2TdmRoj&workspace=${ws}`;
});

const interruptTarget = ref<AitopItem | null>(null);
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
  requestedPreset.value = filter;
  plan.backlogFilter.value = filter;
  const first = plan.backlogFiltered.value[0];
  if (first) selectItem(first.item.objectId);
}

function openReconcile() {
  shutdownOpen.value = true;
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

const transitionExternalHours = computed<number>(() => {
  const item = transitionTarget.value;
  return item ? effectiveTotalHours(item, state.logs) : 0;
});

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

async function copySelectedItems(objectIds: string[], mode: CopyFormat) {
  const targetItems = objectIds
    .map((id) => plan.byId.value.get(id))
    .filter((i): i is AitopItem => Boolean(i));
  if (!targetItems.length) return;
  const targetDate = plan.selected.value;
  const text = formatItemsByMode(targetItems, mode, {
    date: targetDate,
    workspaceKey: data.settings.value.workspaceKey,
    localHoursOf: (id: string) => state.logs[targetDate]?.[id] ?? 0,
  });
  await navigator.clipboard.writeText(text);
  const meta = getCopyFormatMeta(mode);
  showToast(`已复制 ${targetItems.length} 条事项（${meta.label}）`, 'success');
}

async function copyItemKey(item: AitopItem, withTitle = false) {
  const text = withTitle ? `${item.key} ${item.name}` : item.key;
  try {
    await navigator.clipboard.writeText(text);
    showToast(`已复制 ${withTitle ? '单号与标题' : item.key}`, 'info');
  } catch {}
}

async function handleStartWorking(item: AitopItem) {
  plan.planTo(item.objectId, plan.todayStr, undefined, { silent: true });
  let transitioned = false;
  if (plan.needsTransition(item)) {
    const res = await actions.transitionSingleToActive(item);
    if (res.ok) transitioned = true;
    else showToast(`${item.key} 自动扭转受阻：${res.reason ?? '请手动扭转'}`, 'warning');
  }
  focusTimer.start(item.objectId);
  showToast(
    `已开干 ${item.key}：排入今天${transitioned ? ' + 已扭转处理中' : ''} + 专注计时已启动`,
    'success',
  );
}

function handlePaletteCommand(cmd: string) {
  if (cmd === 'copy-keys') void copyDayItems('keys', true);
  else if (cmd === 'copy-ai-prompt') void copyDayItems('ai', true);
  else if (cmd === 'open-shutdown') shutdownOpen.value = true;
  else if (cmd === 'open-insert-forecast' && !props.popup) insertForecastOpen.value = true;
  else if (cmd === 'plan-fcs') scheduleReviewOpen.value = true;
  else if (cmd === 'fill-today') plan.fillToday();
  else if (cmd === 'clear-plans') plan.clearAllPlans();
  else if (cmd === 'refresh') void data.refresh();
  else if (cmd === 'tab-workspace') {
    activeTab.value = 'workspace';
    inspectorTab.value = 'detail';
  } else if (cmd === 'tab-table') activeTab.value = 'table';
  else if (cmd === 'tab-blueprint' && !props.popup) activeTab.value = 'blueprint';
  else if (cmd === 'tab-priority' && !props.popup) activeTab.value = 'priority';
  else if (cmd === 'tab-calendar') activeTab.value = 'calendar';
  else if (cmd === 'tab-insights') activeTab.value = 'insights';
  else if (cmd === 'open-reconcile') openReconcile();
  else if (cmd === 'toggle-dark') toggleDark();
  else if (cmd === 'open-settings') settingsOpen.value = true;
}

function handleMnemonicCommand(cmd: MnemonicCommand) {
  if (cmd.type === 'shutdown') {
    shutdownOpen.value = true;
    return;
  }
  const entry = plan.selectedEntry.value;
  if (!entry) {
    showToast('请先在工作台选中一个事项', 'info');
    return;
  }
  const { item } = entry;
  if (cmd.type === 'log') {
    const prev = plan.localHours(item.objectId);
    const next =
      cmd.mode === 'delta'
        ? Math.max(0, Math.round((prev + cmd.hours) * 10) / 10)
        : Math.max(0, Math.round(cmd.hours * 10) / 10);
    setLocalLog(state, plan.selected.value, item.objectId, next);
    showToast(`已记录 ${item.key}：${next}h（${plan.selected.value}）`, 'success');
    return;
  }
  if (cmd.type === 'bump') {
    if (cmd.hours > 0) {
      const currentAppetite = entry.entry?.appetite ?? 0;
      const nextHours = Math.round((currentAppetite + cmd.hours) * 10) / 10;
      if (!entry.entry) plan.planTo(item.objectId, plan.todayStr);
      plan.setAppetite(item.objectId, nextHours);
      showToast(`已为 ${item.key} 追加工时 +${cmd.hours}h（现 ${nextHours}h）`, 'info');
    } else {
      plan.planTo(item.objectId, plan.tomorrowStr);
      showToast(`已将 ${item.key} 排期顺延至明天`, 'info');
    }
    return;
  }
  if (cmd.type === 'cock' && !props.popup) {
    const res = cmd.note
      ? cockedStrips.cock(item.objectId, { nextAction: cmd.note })
      : cockedStrips.toggleCock(item.objectId, entry.entry?.nextStep);
    if (res.warning) {
      showToast(res.warning, 'warning');
    } else {
      showToast(
        res.cocked
          ? `已将 ${item.key} 标为待续断点${cmd.note ? `（${cmd.note}）` : ''}`
          : `已取消 ${item.key} 待续断点`,
        'info',
      );
    }
  }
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
    scheduleReviewOpen.value ||
    insertForecastOpen.value ||
    interruptTarget.value ||
    transitionTarget.value
  ) {
    return;
  }

  if (e.altKey && !e.ctrlKey && !e.metaKey) {
    const tabMap: Record<string, MainTab> = props.popup
      ? { '1': 'workspace', '2': 'table', '3': 'calendar', '4': 'insights' }
      : { '1': 'workspace', '2': 'table', '3': 'blueprint', '4': 'priority', '5': 'calendar', '6': 'insights', '7': 'desk' };
    const nextTab = tabMap[e.key];
    if (nextTab) {
      e.preventDefault();
      activeTab.value = nextTab;
      if (nextTab === 'workspace' && inspectorTab.value === 'reconcile') {
        inspectorTab.value = 'detail';
      }
      return;
    }
  }

  if (e.key === 'r' || e.key === 'R') {
    e.preventDefault();
    void data.refresh();
    return;
  }

  if (activeTab.value !== 'workspace' && activeTab.value !== 'table') return;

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
  } else if (e.key === 'c' || e.key === 'C') {
    e.preventDefault();
    void copyItemKey(entry.item, e.shiftKey);
  } else if (e.key === 'w' || e.key === 'W') {
    e.preventDefault();
    const h = plan.localHours(entry.item.objectId);
    if (h > 0) void actions.writeHours(entry.item.objectId, plan.selected.value, h);
  }
});

let badgeSyncTimer: ReturnType<typeof setTimeout> | null = null;
watch(
  () => ({
    ready: data.items.value.length > 0 || data.syncedAt.value > 0,
    gapCount: actions.gapCount.value,
    todoCount: plan.todayEntries.value.length,
    defectCount: plan.todayEntries.value.filter((e) => isDefect(e.item)).length,
  }),
  (snap) => {
    if (!snap.ready || !browser.storage?.local) return;
    if (badgeSyncTimer) clearTimeout(badgeSyncTimer);
    badgeSyncTimer = setTimeout(() => {
      void browser.storage.local
        .set({
          aitop_badge_snapshot: {
            gapCount: snap.gapCount,
            todoCount: snap.todoCount,
            defectCount: snap.defectCount,
            updatedAt: Date.now(),
          },
        })
        .catch(() => {});
    }, 300);
  },
  { immediate: true },
);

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
      <!-- Desktop Unified Collapsible Sidebar (>=1024px) -->
      <SidebarRail
        :active-tab="activeTab"
        :active-preset="requestedPreset"
        :preset-counts="sidebarPresetCounts"
        :reconcile-active="shutdownOpen"
        :gap-count="actions.gapCount.value"
        :loading="data.loading.value"
        :is-dark="isDark"
        :is-cache-stale="data.isCacheStale.value"
        :has-error="!!data.error.value"
        :source="data.source.value"
        :cache-age-label="data.cacheAgeLabel.value"
        @update:active-tab="
          (v) => {
            activeTab = v;
            if (v === 'table') requestedLayout = 'table';
            else if (v === 'workspace') requestedLayout = 'split';
            if (v === 'workspace' && inspectorTab === 'reconcile') inspectorTab = 'detail';
          }
        "
        @select-preset="
          (preset) => {
            activeTab = 'workspace';
            requestedPreset = preset;
            if (inspectorTab === 'reconcile') inspectorTab = 'detail';
          }
        "
        @open-reconcile="openReconcile"
        @open-shutdown="shutdownOpen = true"
        @open-palette="paletteOpen = true"
        @refresh="data.refresh()"
        @toggle-dark="toggleDark()"
        @open-settings="settingsOpen = true"
        @open-board="openBoard(repairBoardUrl)"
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
          @open-board="openBoard(repairBoardUrl)"
          @open-full-page="openFullPage"
          @open-reconcile="openReconcile"
        />

        <!-- Clean Telemetry Bar (hidden on workbench views to avoid stacking/duplication) -->
        <TelemetryBar
          v-if="activeTab !== 'workspace' && activeTab !== 'table'"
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
          :write-failed-count="actions.writeFailedCount.value"
          @focus-next="focusNextUp"
          @filter-blocked="batchTransitionItems = allBlockedItems"
          @filter-bumped="filterAndFocus('bumped')"
          @filter-kind="
            (kind) => {
              activeTab = 'workspace';
              requestedPreset = 'backlog';
              plan.backlogKind.value = plan.backlogKind.value === kind ? 'all' : kind;
            }
          "
          @go-today="
            activeTab = 'workspace';
            requestedPreset = 'today';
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
            <Button variant="secondary" size="sm" icon="i-lucide-bug" class="!h-6 !text-[11px]" @click="openBoard(repairBoardUrl)">
              缺陷看板
            </Button>
            <Button variant="secondary" size="sm" icon="i-lucide-list-checks" class="!h-6 !text-[11px]" @click="openBoard(ownerBoardUrl)">
              负责事项
            </Button>
          </div>
        </div>

        <!-- Main Views -->
        <UnifiedWorkbenchView
          v-if="activeTab === 'workspace' || activeTab === 'table'"
          :popup="popup"
          v-model:search-query="plan.searchQuery.value"
          :requested-layout="activeTab === 'table' ? 'table' : requestedLayout"
          :requested-preset="requestedPreset"
          @update:preset="(p) => (requestedPreset = p)"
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
          :backlog-all="plan.backlogAll.value"
          :snoozed-items="plan.snoozedItems.value"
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
          :gap-count="actions.gapCount.value"
          :batch-running="actions.batchRunning.value"
          :saving-plan-hours="actions.savingPlanHours.value"
          :saving-solution="actions.savingSolution.value"
          :is-snoozed="plan.isItemSnoozed"
          :needs-transition="plan.needsTransition"
          :local-hours="plan.localHours"
          :local-hours-of-date="(id, date) => state.logs[date]?.[id] ?? 0"
          :remote-hours="plan.remoteHours"
          :write-check="actions.writeCheck"
          :is-writing="actions.isWriting"
          :by-id="plan.byId.value"
          @update:inspector-tab="(v) => (inspectorTab = v)"
          @select-item="selectItem"
          @select-date="(d) => plan.selectDate(d)"
          @shift-week="(n) => plan.shiftPeriod(n, 'week')"
          @go-today="plan.goToday"
          @toggle-rest="plan.toggleRest()"
          @fill-today="plan.fillToday"
          @plan-by-schedule="scheduleReviewOpen = true"
          @open-insert-forecast="insertForecastOpen = true"
          @postpone-undone="plan.postponeUndoneToTomorrow()"
          @clear-plans="plan.clearAllPlans"
          @write-schedule="
            async (payload) => {
              const res = await actions.writeItemSchedule(payload);
              if (res.ok) showToast(res.message ?? '已将排期同步写回 AITOP');
              else showToast(`写回排期失败：${res.error ?? '未知错误'}`, 'warning');
            }
          "
          @plan-to="({ objectId, date }) => plan.planTo(objectId, date)"
          @plan-range="({ objectId, startDate, endDate }) => plan.setPlanRange(objectId, startDate, endDate)"
          @unplan="plan.unplan"
          @toggle-snooze="plan.toggleItemSnooze"
          @appetite="({ objectId, hours }) => plan.setAppetite(objectId, hours)"
          @log="({ objectId, delta }) => plan.logHours(objectId, delta)"
          @set-local-hours="
            ({ objectId, date, hours }) => {
              if (date > plan.todayStr) {
                showToast('不能登记超过今天的工时', 'warning');
                return;
              }
              setLocalLog(state, date, objectId, hours);
            }
          "
          @write="(objectId) => actions.writeHours(objectId, plan.selected.value, plan.localHours(objectId))"
          @write-date-hours="({ objectId, date, hours }) => actions.writeHours(objectId, date, hours)"
          @clear-hours="handleClearHours"
          @clear-date-hours="({ objectId, date }) => actions.clearHours(objectId, date, () => setLocalLog(state, date, objectId, 0))"
          @save-dates="({ objectId, data }) => actions.updateItemDates(objectId, data)"
          @update-plan-hours="({ objectId, hours }) => actions.updatePlanHours(objectId, hours)"
          @update-solution="({ objectId, solution }) => actions.updateSolution(objectId, solution)"
          @reason="({ objectId, text }) => plan.setReason(objectId, text)"
          @transition="(item) => (transitionTarget = item)"
          @interrupt="(item) => (interruptTarget = item)"
          @open-external="openItemDetail"
          @copy-day="(mode) => copyDayItems(mode, false)"
          @open-shutdown="shutdownOpen = true"
          @write-all="actions.writeAllPending"
          @start-working="handleStartWorking"
          @copy-key="({ item, withTitle }) => copyItemKey(item, withTitle)"
          @open-batch-transition="(items) => (batchTransitionItems = items)"
          @batch-plan-date="({ objectIds, date }) => plan.batchPlanTo(objectIds, date)"
          @batch-unplan="(ids) => plan.batchUnplan(ids)"
          @batch-snooze="({ objectIds, snooze }) => plan.batchSnooze(objectIds, snooze)"
          @batch-transition="(ids) => actions.batchTransitionToActive(ids)"
          @batch-workflow="({ objectIds, mode }) => openBatchWorkflow(objectIds, mode)"
          @batch-log="({ objectIds, delta }) => plan.batchLogHours(objectIds, delta)"
          @batch-write="(ids) => actions.batchWriteHours(ids, plan.selected.value, plan.localHours)"
          @batch-copy="({ objectIds, mode }) => copySelectedItems(objectIds, mode)"
        />

        <DeskWorkbenchView
          v-else-if="activeTab === 'desk'"
          :popup="popup"
          :loading="data.loading.value"
          :workspace-key="data.settings.value.workspaceKey"
          :days="plan.days.value"
          :week-loads="plan.weekLoads.value"
          :gap-by-date="plan.gapByDate.value"
          :rest-days="state.restDays"
          :selected-date="plan.selected.value"
          :today-str="plan.todayStr"
          :tomorrow-str="plan.tomorrowStr"
          :selected-load="plan.selectedLoad.value"
          :backlog-all="plan.backlogAll.value"
          :selected-defects="plan.selectedDefects.value"
          :selected-tasks="plan.selectedTasks.value"
          :done-items="plan.doneItems.value"
          :planned-ids="Object.keys(state.plan)"
          :plan-map="state.plan"
          :selected-item-id="plan.selectedItemId.value"
          :writing-all="actions.writingAll.value"
          :gap-count="actions.gapCount.value"
          :batch-running="actions.batchRunning.value"
          :needs-transition="plan.needsTransition"
          :local-hours="plan.localHours"
          :local-hours-of-date="(id, date) => state.logs[date]?.[id] ?? 0"
          :remote-hours="plan.remoteHours"
          :write-check="actions.writeCheck"
          :is-writing="actions.isWriting"
          :by-id="plan.byId.value"
          @select-item="selectItem"
          @select-date="(d) => plan.selectDate(d)"
          @shift-week="(n) => plan.shiftPeriod(n, 'week')"
          @go-today="plan.goToday"
          @plan-to="({ objectId, date }) => plan.planTo(objectId, date)"
          @unplan="plan.unplan"
          @log="({ objectId, delta }) => plan.logHours(objectId, delta)"
          @set-local-hours="
            ({ objectId, date, hours }) => {
              if (date > plan.todayStr) {
                showToast('不能登记超过今天的工时', 'warning');
                return;
              }
              setLocalLog(state, date, objectId, hours);
            }
          "
          @write="(objectId) => actions.writeHours(objectId, plan.selected.value, plan.localHours(objectId))"
          @write-date-hours="({ objectId, date, hours }) => actions.writeHours(objectId, date, hours)"
          @clear-date-hours="({ objectId, date }) => actions.clearHours(objectId, date, () => setLocalLog(state, date, objectId, 0))"
          @transition="(item) => (transitionTarget = item)"
          @open-external="openItemDetail"
          @copy-key="({ item, withTitle }) => copyItemKey(item, withTitle)"
          @write-all="actions.writeAllPending"
          @refresh="data.refresh()"
          @open-batch-transition="(items) => (batchTransitionItems = items)"
          @batch-plan-date="({ objectIds, date }) => plan.batchPlanTo(objectIds, date)"
          @batch-log="({ objectIds, delta }) => plan.batchLogHours(objectIds, delta)"
          @batch-write="(ids) => actions.batchWriteHours(ids, plan.selected.value, plan.localHours)"
          @batch-copy="({ objectIds, mode }) => copySelectedItems(objectIds, mode)"
        />

        <PlanningBlueprintView
          v-else-if="activeTab === 'blueprint' && !popup"
          :open-items="plan.openItems.value"
          :done-items="plan.doneItems.value"
          :plan-map="state.plan"
          :today-str="plan.todayStr"
          :tomorrow-str="plan.tomorrowStr"
          @plan-to="({ objectId, date }) => plan.planTo(objectId, date)"
          @batch-plan-to="
            ({ objectIds, date, label }) => {
              plan.batchPlanTo(objectIds, date);
              if (label) showToast(`已排期：${label}`);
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
          @navigate-tab="(t) => (activeTab = t)"
          @open-shutdown="shutdownOpen = true"
        />

        <PriorityMapView
          v-else-if="activeTab === 'priority' && !popup"
          :items="plan.openItems.value"
          :plan-map="state.plan"
          :today-str="plan.todayStr"
          :tomorrow-str="plan.tomorrowStr"
          :aging-map="agingMap"
          :selected-item-id="plan.selectedItemId.value"
          @plan-to="({ objectId, date }) => plan.planTo(objectId, date)"
          @batch-plan-today="(ids) => plan.batchPlanTo(ids, plan.todayStr)"
          @batch-snooze="(ids) => plan.batchSnooze(ids, true)"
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
          :popup="popup"
          :anchor="plan.anchor.value"
          :selected="plan.selected.value"
          :today-str="plan.todayStr"
          :tomorrow-str="plan.tomorrowStr"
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
          :by-id="plan.byId.value"
          :needs-transition="plan.needsTransition"
          :local-hours="plan.localHours"
          :remote-hours="plan.remoteHours"
          :write-check="actions.writeCheck"
          :batch-running="actions.batchRunning.value"
          @select="(date, syncMonth) => plan.selectDate(date, syncMonth)"
          @shift="(delta, unit) => plan.shiftPeriod(delta, unit)"
          @go-today="plan.goToday"
          @toggle-rest="plan.toggleRest()"
          @plan-by-schedule="scheduleReviewOpen = true"
          @postpone-undone="plan.postponeUndoneToTomorrow()"
          @clear-plans="plan.clearAllPlans"
          @drop-item="({ objectId, date }) => plan.planTo(objectId, date)"
          @unplan="plan.unplan"
          @log="({ objectId, delta }) => plan.logHours(objectId, delta)"
          @transition="(item) => (transitionTarget = item)"
          @shift-interval="({ objectId, startDelta, endDelta }) => plan.shiftInterval(objectId, startDelta, endDelta)"
          @adjust-span="({ objectId, delta }) => plan.adjustSpan(objectId, delta)"
          @open-in-workspace="
            (date, itemId) => {
              plan.selectDate(date);
              activeTab = 'workspace';
              requestedPreset = 'today';
              if (itemId) {
                selectItem(itemId);
                openDrawerTick++;
              }
            }
          "
          @open-external="openItemDetail"
          @open-insert-forecast="insertForecastOpen = true"
          @batch-plan-date="({ objectIds, date }) => plan.batchPlanTo(objectIds, date)"
          @batch-unplan="(ids) => plan.batchUnplan(ids)"
          @batch-snooze="({ objectIds, snooze }) => plan.batchSnooze(objectIds, snooze)"
          @batch-transition="(ids) => actions.batchTransitionToActive(ids)"
          @batch-workflow="({ objectIds, mode }) => openBatchWorkflow(objectIds, mode)"
          @batch-log="({ objectIds, delta }) => plan.batchLogHours(objectIds, delta)"
          @batch-write="(ids) => actions.batchWriteHours(ids, plan.selected.value, plan.localHours)"
          @batch-copy="({ objectIds, mode }) => copySelectedItems(objectIds, mode)"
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
          :popup="popup"
          :items="[...plan.openItems.value, ...plan.snoozedItems.value]"
          :selected-item="plan.selectedEntry.value?.item ?? null"
          :selected-local-hours="plan.selectedEntry.value ? plan.localHours(plan.selectedEntry.value.item.objectId) : 0"
          :selected-is-cocked="plan.selectedEntry.value ? cockedStrips.isCocked(plan.selectedEntry.value.item.objectId) : false"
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
          @mnemonic="handleMnemonicCommand"
        />

        <ReconcileWorkbench
          :open="shutdownOpen"
          :today-str="plan.todayStr"
          :today-load="plan.todayLoad.value"
          :today-items="plan.todayEntries.value.map((e) => e.item)"
          :all-items="data.items.value"
          :reconcile-rows="actions.reconcileRows.value"
          :hours-available="data.hoursAvailable.value"
          :writing-all="actions.writingAll.value"
          :batch-running="actions.batchRunning.value"
          :copied="actions.copied.value"
          :local-hours-of="(id) => state.logs[plan.todayStr]?.[id] ?? 0"
          :cocked-items="popup ? [] : cockedShutdownItems"
          @update:open="(v) => (shutdownOpen = v)"
          @log="({ objectId, delta }) => setLocalLog(state, plan.todayStr, objectId, Math.max(0, (state.logs[plan.todayStr]?.[objectId] ?? 0) + delta))"
          @plan-today="(id) => plan.planTo(id, plan.todayStr)"
          @plan-tomorrow="(id) => plan.planTo(id, plan.tomorrowStr)"
          @postpone-all-unlogged="(ids) => plan.batchPlanTo(ids, plan.tomorrowStr)"
          @write-row="(row) => actions.writeHours(row.objectId, row.date, row.local)"
          @transition-and-write-row="(row) => actions.transitionAndWriteRow(row)"
          @batch-transition-and-write="(rows) => actions.batchTransitionAndWrite(rows)"
          @dismiss-row="dismissReconcileRow"
          @write-all="actions.writeAllPending"
          @uncock="uncockItem"
          @uncock-all="uncockAllItems"
          @open-external="openItemDetail"
          @select-item="
            (id) => {
              activeTab = 'workspace';
              selectItem(id);
              openDrawerTick++;
            }
          "
          @copy-pending="actions.copyPending"
          @copy-keys="copyDayItems('keys', true)"
          @copy-ai-prompt="copyDayItems('ai', true)"
          @copy-report="copyDayItems('report', true)"
        />

        <BatchTransitionDialog
          :open="batchTransitionItems !== null"
          :items="batchTransitionItems ?? []"
          :run-transition="actions.transitionSingleToActive"
          @update:open="(v) => !v && (batchTransitionItems = null)"
          @open-external="openItemDetail"
          @select-item="
            (id) => {
              activeTab = 'workspace';
              selectItem(id);
              openDrawerTick++;
            }
          "
          @notify="(msg, type) => showToast(msg, type)"
        />

        <BatchActionDialog
          :open="batchWorkflowState !== null"
          :initial-mode="batchWorkflowState?.mode ?? 'pipeline'"
          :items="batchWorkflowState?.items ?? []"
          :default-date="plan.selected.value"
          :today-str="plan.todayStr"
          :local-hours-of="(id, date) => state.logs[date]?.[id] ?? 0"
          :run-item="actions.runBatchWorkflowItem"
          @update:open="(v) => !v && (batchWorkflowState = null)"
          @open-external="openItemDetail"
          @select-item="
            (id) => {
              activeTab = 'workspace';
              selectItem(id);
              openDrawerTick++;
            }
          "
          @notify="(msg, type) => showToast(msg, type)"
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

        <TransitionDialog
          :open="!!transitionTarget"
          :item="transitionTarget"
          :external-hours="transitionExternalHours"
          :required-status="transitionTarget ? requiredStatus(transitionTarget) : undefined"
          :running="actions.transitioning.value"
          @update:open="(v) => !v && (transitionTarget = null)"
          @confirm="handleConfirmTransition"
          @open-aitop="transitionTarget ? openItemDetail(transitionTarget.key) : openBoard(repairBoardUrl)"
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
          v-if="!popup"
          :open="insertForecastOpen"
          :items="data.items.value"
          :existing-planned-hours="plan.activePlannedHours.value"
          :rest-days="state.restDays"
          :today-str="plan.todayStr"
          @update:open="(v) => (insertForecastOpen = v)"
          @notify="(msg, type) => showToast(msg, type)"
        />

        <Toast
          :show="toast.show"
          :message="toast.message"
          :type="toast.type"
          :icon="TOAST_ICONS[toast.type]"
          :action-label="toast.actionLabel"
          @action="triggerToastAction"
        />
      </div>
    </div>
  </TooltipProvider>
</template>
