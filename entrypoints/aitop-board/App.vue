<script lang="ts" setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { browser } from 'wxt/browser';
import { useDark, useEventListener, useToggle } from '@vueuse/core';
import { Button, Toast, Tooltip, TooltipProvider } from '@/components/ui';
import type { AitopItem, BoardState, Handoff, Priority, TriageAnswers } from '@/types/aitop';
import { GOAL } from '@/services/aitop/goal';
import { isDefect, loadState, RULES, saveState, setLocalLog } from '@/services/aitop/plan';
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
import { computeCalibrationProfile } from '@/services/aitop/flowMetrics';
import { itemDetailPageUrl } from '@/services/aitop/source';
import { requiredStatus } from '@/services/aitop/writable';
import type { TransitionOption } from '@/services/aitop/transition';
import { TOAST_ICONS, useToast } from './composables/useToast';
import { useAitopData } from './composables/useAitopData';
import { useBoardPlan, type BoardEntry } from './composables/useBoardPlan';
import { useBoardActions } from './composables/useBoardActions';
import TopNav, { type MainTab } from './components/TopNav.vue';
import SidebarRail from './components/SidebarRail.vue';
import CommandPalette, { type MnemonicCommand } from './components/CommandPalette.vue';
import ShutdownDialog, {
  type ShutdownAgingItem,
  type ShutdownCockedItem,
} from './components/ShutdownDialog.vue';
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

const COCKED_STORAGE_KEY = 'aitop_board_cocked_v1';
const COCKED_EVENT_NAME = 'aitop:cocked-changed';
const SEALED_DATE_KEY = 'aitop_board_sealed_date_v1';

interface CockedRecord {
  nextAction: string;
  ifThen?: string;
  updatedAt: number;
}

function readCockedMap(): Record<string, CockedRecord> {
  try {
    const raw = localStorage.getItem(COCKED_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      const out: Record<string, CockedRecord> = {};
      for (const id of parsed) {
        if (typeof id === 'string' && id) {
          out[id] = { nextAction: '', updatedAt: Date.now() };
        }
      }
      return out;
    }
    if (!parsed || typeof parsed !== 'object') return {};
    const obj = parsed as Record<string, unknown>;
    const container =
      (obj.items && typeof obj.items === 'object' && !Array.isArray(obj.items)
        ? (obj.items as Record<string, unknown>)
        : null) ||
      (obj.strips && typeof obj.strips === 'object' && !Array.isArray(obj.strips)
        ? (obj.strips as Record<string, unknown>)
        : null) ||
      (obj.entries && typeof obj.entries === 'object' && !Array.isArray(obj.entries)
        ? (obj.entries as Record<string, unknown>)
        : null) ||
      obj;

    const out: Record<string, CockedRecord> = {};
    for (const [key, val] of Object.entries(container)) {
      if (key === 'ids' || key === 'version') continue;
      if (val && typeof val === 'object') {
        const rec = val as Record<string, unknown>;
        out[key] = {
          nextAction: typeof rec.nextAction === 'string' ? rec.nextAction : '',
          ifThen: typeof rec.ifThen === 'string' ? rec.ifThen : undefined,
          updatedAt: typeof rec.updatedAt === 'number' ? rec.updatedAt : Date.now(),
        };
      } else if (val === true || typeof val === 'string') {
        out[key] = { nextAction: typeof val === 'string' ? val : '', updatedAt: Date.now() };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeCockedMap(map: Record<string, CockedRecord>) {
  try {
    localStorage.setItem(COCKED_STORAGE_KEY, JSON.stringify(map));
    window.dispatchEvent(new CustomEvent(COCKED_EVENT_NAME, { detail: { ids: Object.keys(map) } }));
  } catch {
    /* ignore storage errors */
  }
}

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
const agingMap = computed(() => plan.agingMap.value);

// 动态生成外部看板链接（读取用户设置的 jobNum 与 workspaceKey，消除硬编码）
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

// === 歪斜锚点（Cocked Strips）跨组件响应式桥接 ===
const cockedMap = ref<Record<string, CockedRecord>>(readCockedMap());
function refreshCockedMap() {
  cockedMap.value = readCockedMap();
}
useEventListener(window, COCKED_EVENT_NAME, refreshCockedMap);
useEventListener(window, 'storage', (e: StorageEvent) => {
  if (e.key === COCKED_STORAGE_KEY) refreshCockedMap();
});

const cockedIds = computed(() => Object.keys(cockedMap.value));
const cockedCount = computed(() => cockedIds.value.length);

const cockedShutdownItems = computed<ShutdownCockedItem[]>(() =>
  cockedIds.value.map((objectId) => {
    const rec = cockedMap.value[objectId];
    return {
      objectId,
      item: plan.byId.value.get(objectId),
      nextAction: rec?.nextAction || undefined,
      ifThen: rec?.ifThen || undefined,
    };
  }),
);

function toggleCockedItem(objectId: string, note?: string): boolean {
  const next = { ...readCockedMap() };
  if (next[objectId] && !note) {
    delete next[objectId];
    writeCockedMap(next);
    cockedMap.value = next;
    return false;
  }
  next[objectId] = {
    nextAction: note ?? next[objectId]?.nextAction ?? '',
    ifThen: next[objectId]?.ifThen,
    updatedAt: Date.now(),
  };
  writeCockedMap(next);
  cockedMap.value = next;
  return true;
}

function uncockItem(objectId: string) {
  const next = { ...readCockedMap() };
  if (!next[objectId]) return;
  delete next[objectId];
  writeCockedMap(next);
  cockedMap.value = next;
  const item = plan.byId.value.get(objectId);
  showToast(`已归位 ${item?.key ?? '歪斜锚点'}`, 'info');
}

function uncockAllItems() {
  writeCockedMap({});
  cockedMap.value = {};
  showToast('已一键归位所有歪斜锚点', 'success');
}

// === P1 #6 定位置两段式 Andon 宽限横幅（永不弹窗硬阻断） ===
const andonSilenced = ref(false);
const todayOverSoftCap = computed(() => plan.todayLoad.value.planned > GOAL.dailyMax);
const wipOverCap = computed(() => plan.wip.value.overTask || plan.wip.value.overDefect);
const andonActive = computed(() => todayOverSoftCap.value || wipOverCap.value);
const showAndonBanner = computed(() => andonActive.value && !andonSilenced.value);

const andonSummaryText = computed(() => {
  const parts: string[] = [];
  if (todayOverSoftCap.value) {
    parts.push(`今日已排 ${plan.todayLoad.value.planned}h (>${GOAL.dailyMax}h)`);
  }
  if (plan.wip.value.overTask) {
    parts.push(`任务 WIP ${plan.wip.value.tasks}/${RULES.wipTask}`);
  }
  if (plan.wip.value.overDefect) {
    parts.push(`缺陷 WIP ${plan.wip.value.defects}/${RULES.wipDefect}`);
  }
  return parts.join(' · ');
});

watch(andonActive, (active) => {
  if (!active) andonSilenced.value = false;
});

// === P1 #6 右下角「今日收口（End-Turn）」蓄水池聚合 ===
const agingShutdownItems = computed<ShutdownAgingItem[]>(() => {
  const out: ShutdownAgingItem[] = [];
  for (const [objectId, info] of agingMap.value.entries()) {
    if (info.severity !== 'today_close' && info.severity !== 'decide_now') continue;
    const item = plan.byId.value.get(objectId);
    if (!item) continue;
    out.push({
      item,
      agingDays: info.agingDays,
      severityLabel: info.severityLabel,
      rootCauseLabel: info.rootCauseLabel,
    });
  }
  return out;
});

const endTurnPendingCount = computed(
  () => actions.gapCount.value + agingShutdownItems.value.length + cockedCount.value,
);

const endTurnBreakdown = computed(() => {
  const parts: string[] = [];
  if (actions.gapCount.value > 0) parts.push(`未平账 ${actions.gapCount.value}`);
  if (agingShutdownItems.value.length > 0) parts.push(`老化收口 ${agingShutdownItems.value.length}`);
  if (cockedCount.value > 0) parts.push(`歪斜锚点 ${cockedCount.value}`);
  return parts.length ? parts.join(' · ') : '全部清零，可随时收工封口';
});

const sealedDate = ref<string>(
  (() => {
    try {
      return localStorage.getItem(SEALED_DATE_KEY) ?? '';
    } catch {
      return '';
    }
  })(),
);
const sealedToday = computed(() => sealedDate.value === plan.todayStr);

function handleSealDay() {
  sealedDate.value = plan.todayStr;
  try {
    localStorage.setItem(SEALED_DATE_KEY, plan.todayStr);
  } catch {
    /* ignore */
  }
  shutdownOpen.value = false;
  showToast('今日已收工封口 · 节奏稳健，安心下班，明早见', 'success');
}

// === 150ms 数值微闪烁反馈（助记词乐观记工时） ===
const flashFeedback = ref<{ id: number; text: string } | null>(null);
let flashTimer: ReturnType<typeof setTimeout> | null = null;
function triggerValueFlash(text: string) {
  if (flashTimer) clearTimeout(flashTimer);
  flashFeedback.value = { id: Date.now(), text };
  flashTimer = setTimeout(() => {
    flashFeedback.value = null;
  }, 1600);
}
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
  } else if (cmd === 'tab-blueprint') activeTab.value = 'blueprint';
  else if (cmd === 'tab-priority') activeTab.value = 'priority';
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
    triggerValueFlash(`${item.key} ${prev}h → ${next}h`);
    showToast(`已乐观记账 ${item.key}：${next}h（${plan.selected.value}）`, 'success');
    return;
  }

  if (cmd.type === 'bump') {
    if (cmd.hours > 0) {
      const currentAppetite = entry.entry?.appetite ?? 0;
      const nextHours = Math.round((currentAppetite + cmd.hours) * 10) / 10;
      if (!entry.entry) {
        plan.planTo(item.objectId, plan.todayStr);
      }
      plan.setAppetite(item.objectId, nextHours);
      triggerValueFlash(`${item.key} 排期 +${cmd.hours}h → ${nextHours}h`);
      showToast(`已为 ${item.key} 追加工时 +${cmd.hours}h（现 ${nextHours}h）`, 'info');
    } else {
      plan.planTo(item.objectId, plan.tomorrowStr);
      showToast(`已将 ${item.key} 排期顺延至明天`, 'info');
    }
    return;
  }

  if (cmd.type === 'cock') {
    const nowCocked = toggleCockedItem(item.objectId, cmd.note);
    showToast(
      nowCocked
        ? `已将 ${item.key} 设为歪斜锚点${cmd.note ? `（${cmd.note}）` : ''}`
        : `已将 ${item.key} 归位`,
      'info',
    );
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
    handoffTarget.value ||
    transitionTarget.value
  ) {
    return;
  }

  // Alt+1..5 快速切换 5 个主视图（边用边教）
  if (e.altKey && !e.ctrlKey && !e.metaKey) {
    const tabMap: Record<string, MainTab> = {
      '1': 'workspace',
      '2': 'blueprint',
      '3': 'priority',
      '4': 'calendar',
      '5': 'insights',
    };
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

      <!-- Two-Stage Fixed-Position Andon Grace Banner (Never Blocks Flow with Modal) -->
      <Transition name="andon-bar">
        <div
          v-if="showAndonBanner"
          class="cockpit-transition flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-300/75 bg-amber-50/90 px-4 py-1.5 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/12 dark:text-amber-200"
        >
          <div class="flex min-w-0 items-center gap-2">
            <i class="i-lucide-shield-alert h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span class="font-semibold">已触达容量/WIP 边界 · 当前节拍宽限中</span>
            <span class="hidden font-mono text-[11px] opacity-80 sm:inline tabular-nums">
              {{ andonSummaryText }}
            </span>
          </div>
          <div class="flex shrink-0 items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              icon="i-lucide-sunset"
              class="!h-6 !border-amber-300/80 !bg-white/80 !px-2 !text-[11px] !text-amber-900 hover:!bg-white dark:!border-amber-500/35 dark:!bg-amber-500/15 dark:!text-amber-200"
              @click="shutdownOpen = true"
            >
              收口处理
            </Button>
            <Button
              variant="ghost"
              size="sm"
              icon="i-lucide-bell-off"
              class="!h-6 !px-2 !text-[11px] opacity-80 hover:opacity-100"
              @click="andonSilenced = true"
            >
              本次静默
            </Button>
          </div>
        </div>
      </Transition>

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
        @navigate-tab="(t) => (activeTab = t)"
        @open-shutdown="shutdownOpen = true"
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
        :selected-item="plan.selectedEntry.value?.item ?? null"
        :selected-local-hours="plan.selectedEntry.value ? plan.localHours(plan.selectedEntry.value.item.objectId) : 0"
        :selected-is-cocked="plan.selectedEntry.value ? !!cockedMap[plan.selectedEntry.value.item.objectId] : false"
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

      <ShutdownDialog
        :open="shutdownOpen"
        :today-str="plan.todayStr"
        :today-load="plan.todayLoad.value"
        :today-items="plan.todayEntries.value.map((e) => e.item)"
        :all-items="data.items.value"
        :reconcile-rows="actions.reconcileRows.value"
        :writing-all="actions.writingAll.value"
        :local-hours-of="(id) => state.logs[plan.todayStr]?.[id] ?? 0"
        :cocked-items="cockedShutdownItems"
        :aging-items="agingShutdownItems"
        :sealed-today="sealedToday"
        @update:open="(v) => (shutdownOpen = v)"
        @log="({ objectId, delta }) => setLocalLog(state, plan.todayStr, objectId, Math.max(0, (state.logs[plan.todayStr]?.[objectId] ?? 0) + delta))"
        @plan-today="(id) => plan.planTo(id, plan.todayStr)"
        @plan-tomorrow="(id) => plan.planTo(id, plan.tomorrowStr)"
        @transition="(item) => (transitionTarget = item)"
        @write-row="(row) => actions.writeHours(row.objectId, row.date, row.local)"
        @dismiss-row="dismissReconcileRow"
        @write-all="actions.writeAllPending"
        @uncock="uncockItem"
        @uncock-all="uncockAllItems"
        @seal-day="handleSealDay"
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
        :open="insertForecastOpen"
        :items="data.items.value"
        :existing-planned-hours="plan.activePlannedHours.value"
        :rest-days="state.restDays"
        :today-str="plan.todayStr"
        @update:open="(v) => (insertForecastOpen = v)"
        @notify="(msg, type) => showToast(msg, type)"
      />

      <!-- Bottom-Right End-Turn Reservoir Capsule (Dark Cockpit Philosophy) -->
      <div class="pointer-events-none fixed bottom-4 right-4 z-30 flex flex-col items-end gap-1.5">
        <div
          v-if="flashFeedback"
          :key="flashFeedback.id"
          class="value-flash pointer-events-auto flex items-center gap-1.5 rounded-full border border-indigo-400/50 bg-white/95 px-2.5 py-1 font-mono text-[11px] font-medium text-indigo-700 shadow-md backdrop-blur-md tabular-nums dark:border-indigo-400/40 dark:bg-[#191538]/95 dark:text-indigo-200"
        >
          <i class="i-lucide-zap h-3 w-3 shrink-0" />
          <span>{{ flashFeedback.text }}</span>
        </div>

        <Tooltip :content="`今日收口（End-Turn）：${endTurnBreakdown}`" side="left">
          <button
            type="button"
            class="cockpit-transition pointer-events-auto flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium shadow-sm backdrop-blur-md"
            :class="
              endTurnPendingCount > 0
                ? 'border-amber-300/85 bg-amber-50/92 text-amber-900 hover:bg-amber-100/95 dark:border-amber-500/40 dark:bg-amber-500/18 dark:text-amber-200 dark:hover:bg-amber-500/25'
                : 'border-slate-200/70 bg-white/70 text-slate-500 opacity-60 hover:opacity-100 dark:border-white/[0.08] dark:bg-[#14112c]/70 dark:text-slate-400'
            "
            @click="shutdownOpen = true"
          >
            <i
              :class="sealedToday && endTurnPendingCount === 0 ? 'i-lucide-shield-check' : 'i-lucide-sunset'"
              class="h-3.5 w-3.5 shrink-0"
            />
            <span>{{ sealedToday && endTurnPendingCount === 0 ? '今日已封口' : '今日收口' }}</span>
            <span
              v-if="endTurnPendingCount > 0"
              class="inline-flex h-4 min-w-[18px] items-center justify-center rounded-full bg-amber-500/20 px-1 font-mono text-[10px] font-bold text-amber-800 tabular-nums dark:bg-amber-400/25 dark:text-amber-200"
            >
              {{ endTurnPendingCount }}
            </span>
          </button>
        </Tooltip>
      </div>

      <Toast :show="toast.show" :message="toast.message" :type="toast.type" :icon="TOAST_ICONS[toast.type]" />
      </div>
    </div>
  </TooltipProvider>
</template>
