<script lang="ts" setup>
import { computed, onMounted, ref, watch } from 'vue';
import dayjs from 'dayjs';
import { useEventListener } from '@vueuse/core';
import { Badge, Button, Empty, Input, Progress, SegmentedControl, Tooltip } from '@/components/ui';
import { lunarLabel } from '@/utils/lunar';
import type { AitopItem, DayItem, PlanEntry } from '@/types/aitop';
import { isDefect, type DayLoad } from '@/services/aitop/plan';
import { GOAL } from '@/services/aitop/goal';
import { fetchCollaboratorLoads, type CollaboratorLoadRow } from '@/services/aitop/collaborators';
import WeekView from '../components/WeekView.vue';
import MonthView from '../components/MonthView.vue';
import BatchActionBar from '../components/BatchActionBar.vue';
import type { CopyFormat } from '../utils/exportText';
import { useBatchSelection } from '../composables/useBatchSelection';
import type { WriteCheck } from '@/services/aitop/writable';

const COLLAB_STORAGE_KEY = 'aitop_calendar_overlay_collabs';
const HEALTHY_DAILY_BUDGET = 6.5; // 60/40 buffer rule: 6.5h deep execution budget inside an 8h workday

const props = defineProps<{
  popup?: boolean;
  anchor: string;
  selected: string;
  todayStr: string;
  tomorrowStr: string;
  days: string[];
  weekLoads: Record<string, DayLoad>;
  entriesByDay: Record<string, Array<{ item: AitopItem; entry: PlanEntry }>>;
  weekSpanEntries: Array<{ item: AitopItem; entry: PlanEntry }>;
  monthSpanEntries: Array<{ item: AitopItem; entry: PlanEntry }>;
  monthCells: Array<{ date: string; inMonth: boolean }>;
  monthLoads: Record<string, DayLoad>;
  planCounts: Record<string, number>;
  monthTotals: { planned: number; aitop: number; local: number; gap: number; interrupts: number };
  dayItems: Record<string, DayItem[]>;
  gapByDate: Record<string, number>;
  interruptByDate: Record<string, number>;
  restDays: string[];
  selectedRest: boolean;
  openItems?: AitopItem[];
  plannedIds?: string[];
  byId: Map<string, AitopItem>;
  needsTransition: (item: AitopItem) => boolean;
  localHours: (objectId: string) => number;
  remoteHours: (item: AitopItem) => number;
  writeCheck: (item: AitopItem, date: string, hours: number) => WriteCheck;
  batchRunning?: boolean;
}>();

const emit = defineEmits<{
  (e: 'select', date: string, syncMonth: boolean): void;
  (e: 'shift', delta: number, unit: 'week' | 'month'): void;
  (e: 'goToday'): void;
  (e: 'toggleRest'): void;
  (e: 'planBySchedule'): void;
  (e: 'postponeUndone'): void;
  (e: 'clearPlans'): void;
  (e: 'dropItem', payload: { objectId: string; date: string }): void;
  (e: 'unplan', objectId: string): void;
  (e: 'log', payload: { objectId: string; delta: number }): void;
  (e: 'transition', item: AitopItem): void;
  (e: 'shiftInterval', payload: { objectId: string; startDelta: number; endDelta: number }): void;
  (e: 'adjustSpan', payload: { objectId: string; delta: number }): void;
  (e: 'openInWorkspace', date: string, itemId?: string): void;
  (e: 'openExternal', key: string): void;
  (e: 'openInsertForecast'): void;
  (e: 'batchPlanDate', payload: { objectIds: string[]; date: string }): void;
  (e: 'batchUnplan', objectIds: string[]): void;
  (e: 'batchSnooze', payload: { objectIds: string[]; snooze: boolean }): void;
  (e: 'batchTransition', objectIds: string[]): void;
  (e: 'batchWorkflow', payload: { objectIds: string[]; mode: 'active' | 'log' | 'complete' | 'pipeline' }): void;
  (e: 'batchLog', payload: { objectIds: string[]; delta: number }): void;
  (e: 'batchWrite', objectIds: string[]): void;
  (e: 'batchCopy', payload: { objectIds: string[]; mode: CopyFormat }): void;
}>();

const batch = useBatchSelection();

watch(
  () => props.byId,
  (map) => {
    batch.prune(new Set(map.keys()));
  },
);

useEventListener(window, 'keydown', (e: KeyboardEvent) => {
  if (e.key === 'Escape' && batch.count.value > 0) {
    batch.clear();
  }
});

const view = ref<'week' | 'month'>('week');
const kindFilter = ref<'all' | 'defect' | 'task'>('all');
const agendaDrawerOpen = ref(false);
const agendaSearch = ref('');
const VIEW_OPTIONS = [
  { value: 'week', label: '周视图', icon: 'i-lucide-calendar-days' },
  { value: 'month', label: '月视图', icon: 'i-lucide-calendar-range' },
];
const KIND_OPTIONS = [
  { value: 'all', label: '全部' },
  { value: 'defect', label: '缺陷', icon: 'i-lucide-bug' },
  { value: 'task', label: '任务', icon: 'i-lucide-check-square' },
];

const WEEKDAY_OF = ['日', '一', '二', '三', '四', '五', '六'];
const confirmingClear = ref(false);
let clearTimer: ReturnType<typeof setTimeout> | null = null;

function handleClearPlansClick() {
  if (!confirmingClear.value) {
    confirmingClear.value = true;
    if (clearTimer) clearTimeout(clearTimer);
    clearTimer = setTimeout(() => {
      confirmingClear.value = false;
    }, 3000);
    return;
  }
  confirmingClear.value = false;
  if (clearTimer) clearTimeout(clearTimer);
  emit('clearPlans');
}

const periodLabel = computed(() =>
  view.value === 'week'
    ? `${dayjs(props.days[0]).format('YYYY/MM/DD')} – ${dayjs(props.days[6]).format('MM/DD')}`
    : dayjs(props.anchor).format('YYYY 年 M 月'),
);

const periodSummary = computed(() => {
  if (view.value === 'month') return props.monthTotals;
  const sum = (pick: (d: string) => number) =>
    Math.round(props.days.reduce((a, d) => a + pick(d), 0) * 10) / 10;
  return {
    planned: sum((d) => props.weekLoads[d]?.planned ?? 0),
    aitop: sum((d) => props.weekLoads[d]?.aitopLogged ?? 0),
    local: sum((d) => props.weekLoads[d]?.localLogged ?? 0),
    gap: sum((d) => props.gapByDate[d] ?? 0),
    interrupts: sum((d) => props.interruptByDate[d] ?? 0),
  };
});

const selectedLoad = computed<DayLoad>(() => {
  return (
    props.weekLoads[props.selected] ??
    props.monthLoads[props.selected] ?? {
      date: props.selected,
      planned: 0,
      plannable: 0,
      buffer: 0,
      aitopLogged: 0,
      localLogged: 0,
      over: false,
      stretch: false,
      rest: props.selectedRest,
    }
  );
});

const selectedAgenda = computed(() => {
  const list = props.dayItems[props.selected] ?? [];
  const q = agendaSearch.value.trim().toLowerCase();
  if (!q) return list;
  return list.filter((i) => `${i.key} ${i.name} ${i.status}`.toLowerCase().includes(q));
});
const selectedAgendaTotal = computed(() => (props.dayItems[props.selected] ?? []).length);
const agendaDefects = computed(() => selectedAgenda.value.filter((i) => i.planned && i.defect));
const agendaTasks = computed(() => selectedAgenda.value.filter((i) => i.planned && !i.defect));
const agendaUnplanned = computed(() => selectedAgenda.value.filter((i) => !i.planned));

const agendaOrderedIds = computed(() => [
  ...agendaDefects.value.map((i) => i.objectId),
  ...agendaTasks.value.map((i) => i.objectId),
  ...agendaUnplanned.value.map((i) => i.objectId),
]);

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
    if (local > 0 && local !== remote && props.writeCheck(item, props.selected, local).ok) n++;
  }
  return n;
});

function itemNeedsTransition(objectId: string): boolean {
  const item = props.byId.get(objectId);
  return Boolean(item && props.needsTransition(item));
}

function triggerItemTransition(objectId: string) {
  const item = props.byId.get(objectId);
  if (item) emit('transition', item);
}

const selectedPct = computed(() =>
  props.selectedRest ? 0 : Math.min(100, (selectedLoad.value.planned / GOAL.dailyMax) * 100),
);
const selectedAccent = computed(() =>
  selectedLoad.value.over ? 'rose' : selectedLoad.value.stretch ? 'orange' : 'indigo',
);

// === 1. 暗舱预警 + 6.5h 健康预算 + 待排期隐形炸弹池 ===
const rightRailTab = ref<'agenda' | 'inbox'>('agenda');
const inboxSearch = ref('');
const inboxScope = ref<'active' | 'all' | 'stale'>('active');

const plannedIdSet = computed(() => new Set(props.plannedIds ?? []));

interface RiskInboxItem {
  item: AitopItem;
  defect: boolean;
  /** 逾期超过 14 天的历史遗留/旧规划任务，不作为当前紧急警报刷屏 */
  stale: boolean;
  /** 近 14 天内逾期（真正需要处理的近期逾期） */
  recentOverdue: boolean;
  dueSoon: boolean;
  daysLeft: number | null;
}

const unscheduledInbox = computed<RiskInboxItem[]>(() => {
  const today = dayjs(props.todayStr);
  const list = (props.openItems ?? [])
    .filter((item) => !plannedIdSet.value.has(item.objectId))
    .map((item) => {
      const due = item.planEnd ? dayjs(item.planEnd) : null;
      const daysLeft = due && due.isValid() ? due.diff(today, 'day') : null;
      const stale = daysLeft !== null && daysLeft < -14;
      const recentOverdue = daysLeft !== null && daysLeft < 0 && daysLeft >= -14;
      const dueSoon = daysLeft !== null && daysLeft >= 0 && daysLeft <= 2;
      return {
        item,
        defect: isDefect(item),
        stale,
        recentOverdue,
        dueSoon,
        daysLeft,
      };
    });

  list.sort((a, b) => {
    if (a.stale !== b.stale) return a.stale ? 1 : -1;
    if (a.recentOverdue !== b.recentOverdue) return a.recentOverdue ? -1 : 1;
    if (a.dueSoon !== b.dueSoon) return a.dueSoon ? -1 : 1;
    if (a.defect !== b.defect) return a.defect ? -1 : 1;
    return (a.daysLeft ?? 999) - (b.daysLeft ?? 999);
  });
  return list;
});

const activeInbox = computed(() => unscheduledInbox.value.filter((x) => !x.stale));
const staleInbox = computed(() => unscheduledInbox.value.filter((x) => x.stale));

const inboxScopeOptions = computed(() => [
  { value: 'active', label: `近期有效 (${activeInbox.value.length})` },
  { value: 'stale', label: `历史逾期 (${staleInbox.value.length})` },
  { value: 'all', label: `全部` },
]);

const filteredInbox = computed(() => {
  const pool =
    inboxScope.value === 'active'
      ? activeInbox.value
      : inboxScope.value === 'stale'
        ? staleInbox.value
        : unscheduledInbox.value;
  const q = inboxSearch.value.trim().toLowerCase();
  if (!q) return pool;
  return pool.filter((x) =>
    `${x.item.key} ${x.item.name} ${x.item.status}`.toLowerCase().includes(q),
  );
});

const urgentDueCount = computed(
  () => activeInbox.value.filter((x) => x.recentOverdue || x.dueSoon).length,
);

const restDaySet = computed(() => new Set(props.restDays));

const overloadedWeekDays = computed(() =>
  props.days
    .filter((d) => {
      const load = props.weekLoads[d];
      return load && !restDaySet.value.has(d) && load.planned > GOAL.dailyHours;
    })
    .map((d) => ({ date: d, planned: props.weekLoads[d]?.planned ?? 0 })),
);

const weekHealthyHeadroom = computed(() => {
  const workdays = props.days.filter((d) => {
    const dow = dayjs(d).day();
    return !restDaySet.value.has(d) && dow !== 0 && dow !== 6;
  });
  const budget = workdays.length * HEALTHY_DAILY_BUDGET;
  const used = workdays.reduce((s, d) => s + (props.weekLoads[d]?.planned ?? 0), 0);
  return Math.round((budget - used) * 10) / 10;
});

const hasDarkCockpitAlerts = computed(
  () =>
    overloadedWeekDays.value.length > 0 ||
    urgentDueCount.value > 0 ||
    activeInbox.value.length > 0,
);

const rightRailOptions = computed(() => [
  { value: 'agenda', label: `当日 (${selectedAgendaTotal.value})` },
  { value: 'inbox', label: `待排期 (${activeInbox.value.length})` },
]);

// === 2. 按需扩展层：叠加同事负载 ===
const collabPickerOpen = ref(false);
const collabLoading = ref(false);
const collabError = ref('');
const collabSearch = ref('');
const allCollaborators = ref<CollaboratorLoadRow[]>([]);
const selectedCollabNames = ref<string[]>([]);

const selectedCollaborators = computed(() =>
  allCollaborators.value.filter((c) => selectedCollabNames.value.includes(c.name)),
);

const filteredCollaborators = computed(() => {
  const q = collabSearch.value.trim().toLowerCase();
  if (!q) return allCollaborators.value;
  return allCollaborators.value.filter((c) => c.name.toLowerCase().includes(q));
});

async function loadCollaboratorsIfNeeded(force = false) {
  if (collabLoading.value) return;
  if (!force && allCollaborators.value.length > 0) return;
  collabLoading.value = true;
  collabError.value = '';
  try {
    allCollaborators.value = await fetchCollaboratorLoads();
  } catch (err) {
    collabError.value = err instanceof Error ? err.message : String(err);
  } finally {
    collabLoading.value = false;
  }
}

function toggleCollabPicker() {
  collabPickerOpen.value = !collabPickerOpen.value;
  if (collabPickerOpen.value) {
    void loadCollaboratorsIfNeeded(false);
  }
}

function toggleCollaborator(name: string) {
  const exists = selectedCollabNames.value.includes(name);
  if (exists) {
    selectedCollabNames.value = selectedCollabNames.value.filter((n) => n !== name);
  } else {
    if (selectedCollabNames.value.length >= 4) return;
    selectedCollabNames.value = [...selectedCollabNames.value, name];
  }
  try {
    localStorage.setItem(COLLAB_STORAGE_KEY, JSON.stringify(selectedCollabNames.value));
  } catch {}
}

function clearCollaborators() {
  selectedCollabNames.value = [];
  collabPickerOpen.value = false;
  try {
    localStorage.removeItem(COLLAB_STORAGE_KEY);
  } catch {}
}

onMounted(() => {
  try {
    const saved = localStorage.getItem(COLLAB_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        selectedCollabNames.value = parsed.slice(0, 4).map(String);
        void loadCollaboratorsIfNeeded(false);
      }
    }
  } catch {}
});

function onSelect(date: string, openDrawer = false) {
  emit('select', date, view.value === 'month');
  if (openDrawer) {
    rightRailTab.value = 'agenda';
    agendaDrawerOpen.value = true;
  }
}
</script>

<template>
  <div class="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[minmax(0,1fr)_330px]">
    <!-- Left: Full Calendar Canvas -->
    <section class="flex min-h-0 min-w-0 flex-col p-3.5">
      <!-- Unified Calendar Toolbar -->
      <div class="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-1.5">
          <Button variant="ghost" size="icon-sm" icon="i-lucide-chevron-left" @click="emit('shift', -1, view)" />
          <span class="min-w-[140px] text-center font-mono text-sm font-semibold tabular-nums">
            {{ periodLabel }}
          </span>
          <Button variant="ghost" size="icon-sm" icon="i-lucide-chevron-right" @click="emit('shift', 1, view)" />
          <Button variant="secondary" size="sm" class="!h-7 !rounded-lg !text-[11px]" @click="emit('goToday')">
            今天
          </Button>
          <SegmentedControl
            :model-value="view"
            class="!w-auto"
            :options="VIEW_OPTIONS"
            @update:model-value="(v) => (view = v === 'month' ? 'month' : 'week')"
          />
          <SegmentedControl
            :model-value="kindFilter"
            class="!w-auto"
            :options="KIND_OPTIONS"
            @update:model-value="(v) => v && (kindFilter = v as 'all' | 'defect' | 'task')"
          />
          <Tooltip content="有限产能 2 周均衡排期：每天严格 ≤8h（缺陷 2h + 研发 6h），自动生成不重叠跨天区间">
            <Button
              variant="secondary"
              size="sm"
              icon="i-lucide-calendar-check"
              class="shrink-0 whitespace-nowrap !h-7 !rounded-lg !text-[11px]"
              @click="emit('planBySchedule')"
            >
              2 周均衡排期
            </Button>
          </Tooltip>
          <Tooltip content="清空当前所有排期（保留工时记录）">
            <Button
              :variant="confirmingClear ? 'destructive' : 'ghost'"
              size="sm"
              icon="i-lucide-trash-2"
              class="shrink-0 whitespace-nowrap !h-7 !rounded-lg !px-2 !text-[11px] opacity-75 hover:!opacity-100"
              @click="handleClearPlansClick"
            >
              {{ confirmingClear ? '确认清空?' : '清空' }}
            </Button>
          </Tooltip>
          <Tooltip v-if="!popup" content="基于历史完成节奏模拟：评估再接一个新插单大概哪天能交，并生成答复文案">
            <Button
              variant="secondary"
              size="sm"
              icon="i-lucide-dice-5"
              class="shrink-0 whitespace-nowrap !h-7 !rounded-lg !text-[11px]"
              @click="emit('openInsertForecast')"
            >
              交付预测
            </Button>
          </Tooltip>
          <Tooltip content="按需叠加 1~4 位协作者的本周计划负载（默认收起，零噪音）">
            <Button
              :variant="selectedCollabNames.length > 0 || collabPickerOpen ? 'primary' : 'secondary'"
              size="sm"
              icon="i-lucide-users"
              class="shrink-0 whitespace-nowrap !h-7 !rounded-lg !text-[11px]"
              @click="toggleCollabPicker"
            >
              {{ selectedCollabNames.length > 0 ? `叠加同事 (${selectedCollabNames.length})` : '+ 叠加同事' }}
            </Button>
          </Tooltip>
          <Button
            variant="secondary"
            size="sm"
            icon="i-lucide-panel-right-open"
            class="shrink-0 whitespace-nowrap !h-7 !rounded-lg !text-[11px] lg:hidden"
            @click="agendaDrawerOpen = true"
          >
            当日 {{ selectedAgendaTotal }} 条
          </Button>
        </div>

        <!-- Period Summary + Healthy Buffer Budget -->
        <div class="flex flex-wrap items-center gap-3 text-[11px]">
          <div class="flex items-center gap-2 font-mono opacity-80 tabular-nums">
            <span>{{ view === 'week' ? '本周' : '本月' }} 排 {{ periodSummary.planned }}h</span>
            <span>· 实 {{ periodSummary.aitop }}h</span>
            <span
              v-if="view === 'week'"
              :class="weekHealthyHeadroom < 0 ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-emerald-600 dark:text-emerald-400'"
              title="按 60/40 缓冲法则（每天 6.5h 深度执行安全线）计算的本周可用余量"
            >
              · {{ weekHealthyHeadroom >= 0 ? `健康余 +${weekHealthyHeadroom}h` : `超健康线 ${Math.abs(weekHealthyHeadroom)}h` }}
            </span>
            <span v-if="periodSummary.gap > 0" class="text-amber-600 dark:text-amber-400">
              · 待写回 {{ periodSummary.gap }}h
            </span>
          </div>
          <div class="hidden items-center gap-2.5 opacity-65 xl:flex">
            <span class="flex items-center gap-1"><span class="h-2 w-2 rounded-full bg-rose-500" />缺陷</span>
            <span class="flex items-center gap-1"><span class="h-2 w-2 rounded-full bg-indigo-500" />任务</span>
          </div>
        </div>
      </div>

      <!-- 风险预警提示条（仅在存在超载/临期/未排期事项时亮起） -->
      <div
        v-if="hasDarkCockpitAlerts"
        class="mb-2.5 flex shrink-0 flex-wrap items-center gap-2 rounded-xl border border-amber-300/60 bg-amber-50/75 px-3 py-1.5 text-[11px] text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
      >
        <i class="i-lucide-shield-alert h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
        <button
          v-for="ov in overloadedWeekDays"
          :key="ov.date"
          type="button"
          class="inline-flex cursor-pointer items-center gap-1 rounded-full border-0 bg-rose-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-rose-700 hover:bg-rose-500/25 dark:text-rose-300"
          @click="onSelect(ov.date, true)"
        >
          {{ dayjs(ov.date).format('M/D') }} 超载 {{ ov.planned }}h
        </button>
        <button
          v-if="urgentDueCount > 0"
          type="button"
          class="inline-flex cursor-pointer items-center gap-1 rounded-full border-0 bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-800 hover:bg-amber-500/30 dark:text-amber-200"
          @click="rightRailTab = 'inbox'; inboxScope = 'active'; agendaDrawerOpen = true"
        >
          {{ urgentDueCount }} 项近期临期 / 轻度逾期
        </button>
        <button
          v-if="activeInbox.length > 0"
          type="button"
          class="inline-flex cursor-pointer items-center gap-1 rounded-full border-0 bg-slate-900/[0.07] px-2 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-900/[0.12] dark:bg-white/10 dark:text-slate-200"
          @click="rightRailTab = 'inbox'; inboxScope = 'active'; agendaDrawerOpen = true"
        >
          {{ activeInbox.length }} 项近期有效待排期
        </button>
        <span v-if="staleInbox.length > 0" class="text-[10px] opacity-60">
          （已自动折叠 {{ staleInbox.length }} 项历史逾期旧单）
        </span>
      </div>

      <!-- 按需协作者选择器（展开时才显示） -->
      <div
        v-if="collabPickerOpen"
        class="mb-2.5 shrink-0 rounded-xl border border-indigo-200/80 bg-indigo-50/50 p-2.5 text-xs dark:border-indigo-500/25 dark:bg-indigo-500/10"
      >
        <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <span class="font-semibold text-indigo-700 dark:text-indigo-300">选择要叠加对比的同事（最多 4 人）</span>
            <Input
              v-model="collabSearch"
              icon="i-lucide-search"
              placeholder="搜索姓名…"
              clearable
              class="!h-7 !w-36 !rounded-lg !text-[11px]"
            />
          </div>
          <div class="flex items-center gap-1.5">
            <Button size="sm" variant="ghost" class="!h-6 !text-[11px]" :disabled="collabLoading" @click="loadCollaboratorsIfNeeded(true)">
              刷新
            </Button>
            <Button v-if="selectedCollabNames.length > 0" size="sm" variant="ghost" class="!h-6 !text-[11px]" @click="clearCollaborators">
              清空
            </Button>
            <Button size="icon-sm" variant="ghost" icon="i-lucide-x" @click="collabPickerOpen = false" />
          </div>
        </div>
        <div v-if="collabLoading" class="py-2 text-[11px] opacity-65">正在拉取空间协作者排期…</div>
        <div v-else-if="collabError" class="py-1 text-[11px] text-rose-600 dark:text-rose-400">{{ collabError }}</div>
        <div v-else class="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
          <button
            v-for="c in filteredCollaborators"
            :key="c.name"
            type="button"
            class="cursor-pointer rounded-full border px-2.5 py-0.5 text-[11px] transition-colors"
            :class="
              selectedCollabNames.includes(c.name)
                ? 'border-indigo-500 bg-indigo-500 text-white font-semibold'
                : 'border-slate-300/80 bg-white text-slate-700 hover:border-indigo-400 dark:border-white/15 dark:bg-white/5 dark:text-slate-200'
            "
            @click="toggleCollaborator(c.name)"
          >
            {{ c.name }}
          </button>
          <span v-if="filteredCollaborators.length === 0" class="text-[11px] opacity-60">暂无匹配成员</span>
        </div>
      </div>

      <!-- Main Grid -->
      <div class="min-h-0 flex-1 overflow-y-auto">
        <WeekView
          v-if="view === 'week'"
          :days="days"
          :loads="weekLoads"
          :entries="entriesByDay"
          :span-entries="weekSpanEntries"
          :day-items="dayItems"
          :gaps="gapByDate"
          :interrupts="interruptByDate"
          :rest-days="restDays"
          :selected="selected"
          :today-str="todayStr"
          :kind-filter="kindFilter"
          @select="(d) => onSelect(d, true)"
          @shift-interval="emit('shiftInterval', $event)"
          @adjust-span="emit('adjustSpan', $event)"
          @open-item="(id) => emit('openInWorkspace', selected, id)"
        />
        <MonthView
          v-else
          :cells="monthCells"
          :loads="monthLoads"
          :counts="planCounts"
          :gaps="gapByDate"
          :interrupts="interruptByDate"
          :totals="monthTotals"
          :day-items="dayItems"
          :span-entries="monthSpanEntries"
          :rest-days="restDays"
          :selected="selected"
          :today-str="todayStr"
          :kind-filter="kindFilter"
          @select="(d) => onSelect(d, false)"
          @open-day="(d) => onSelect(d, true)"
          @shift-interval="emit('shiftInterval', $event)"
          @open-item="(id) => emit('openInWorkspace', selected, id)"
        />

        <!-- 按需叠加的协作者本周负载对比条（与周视图 7 列严格对齐） -->
        <div
          v-if="view === 'week' && selectedCollaborators.length > 0"
          class="mt-3 rounded-xl border border-indigo-200/70 bg-white/85 p-2.5 dark:border-indigo-500/20 dark:bg-[#141130]/80"
        >
          <div class="mb-2 flex items-center justify-between text-[11px]">
            <span class="flex items-center gap-1.5 font-semibold text-indigo-700 dark:text-indigo-300">
              <i class="i-lucide-users h-3.5 w-3.5" />
              协作者本周计划负载对比（按需叠加）
            </span>
            <button
              type="button"
              class="cursor-pointer border-0 bg-transparent text-[11px] opacity-65 hover:opacity-100"
              @click="clearCollaborators"
            >
              收起叠加
            </button>
          </div>
          <div class="space-y-1.5">
            <div
              v-for="c in selectedCollaborators"
              :key="c.name"
              class="grid grid-cols-7 gap-1.5"
            >
              <div
                v-for="(d, idx) in days"
                :key="d"
                class="rounded-lg border px-2 py-1 text-[10px]"
                :class="
                  (c.dailyHours[d] ?? 0) > 8.5
                    ? 'border-rose-300/70 bg-rose-50/70 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300'
                    : (c.dailyHours[d] ?? 0) > 6.5
                      ? 'border-amber-300/70 bg-amber-50/70 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300'
                      : (c.dailyHours[d] ?? 0) > 0
                        ? 'border-indigo-200/70 bg-indigo-50/50 text-indigo-700 dark:border-indigo-500/25 dark:bg-indigo-500/10 dark:text-indigo-300'
                        : 'border-slate-200/70 bg-slate-50/60 text-slate-500 dark:border-white/[0.06] dark:bg-white/[0.02] dark:text-slate-400'
                "
                :title="`${c.name} ${d}：${(c.dailyTitles[d] ?? []).join(' / ') || '暂无排期事项'}`"
              >
                <div class="flex items-center justify-between gap-1 font-mono">
                  <span v-if="idx === 0" class="truncate font-sans font-semibold">{{ c.name }}</span>
                  <span v-else class="opacity-55">{{ dayjs(d).format('M/D') }}</span>
                  <span class="font-semibold">{{ (c.dailyHours[d] ?? 0) > 0 ? `${c.dailyHours[d]}h` : '空' }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- Right: Day Agenda Rail (Desktop >=1024px) OR Slide-Over Drawer (<1024px Popup) -->
    <div
      v-if="agendaDrawerOpen"
      class="fixed inset-0 z-30 bg-black/25 backdrop-blur-[1px] lg:hidden"
      @click="agendaDrawerOpen = false"
    />
    <aside
      class="min-h-0 min-w-0 flex-col overflow-hidden border-l border-slate-200/80 bg-white dark:border-white/[0.07] dark:bg-[#120f29] lg:static lg:z-auto lg:flex lg:w-full lg:bg-white/75 lg:shadow-none lg:dark:bg-[#120f29]/80"
      :class="agendaDrawerOpen ? 'fixed inset-y-0 right-0 z-40 flex w-[min(360px,90vw)] shadow-2xl lg:w-full lg:shadow-none' : 'hidden'"
    >
      <div class="shrink-0 border-b border-slate-200/75 p-3 dark:border-white/[0.07]">
        <!-- 右侧双 Tab：当日清单 / 待排期 -->
        <SegmentedControl
          :model-value="rightRailTab"
          class="mb-2.5"
          :options="rightRailOptions"
          @update:model-value="(v) => { if (v === 'agenda' || v === 'inbox') rightRailTab = v }"
        />

        <template v-if="rightRailTab === 'agenda'">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5">
                <h3 class="text-sm font-semibold">
                  {{ dayjs(selected).format('M 月 D 日') }} 周{{ WEEKDAY_OF[dayjs(selected).day()] }}
                </h3>
                <Badge v-if="selected === todayStr" variant="indigo" class="!px-1.5 !py-0 !text-[10px]">今天</Badge>
                <Badge v-if="selectedRest" variant="secondary" class="!px-1.5 !py-0 !text-[10px]">休息日</Badge>
              </div>
              <p class="mt-0.5 text-[11px] opacity-55">{{ lunarLabel(selected) }} · 共 {{ selectedAgendaTotal }} 条</p>
            </div>
            <div class="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                :icon="selectedRest ? 'i-lucide-sun' : 'i-lucide-moon'"
                class="shrink-0 whitespace-nowrap !h-7 !rounded-lg !px-2 !text-[11px]"
                @click="emit('toggleRest')"
              >
                {{ selectedRest ? '取消休息' : '设休息' }}
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                icon="i-lucide-x"
                class="lg:hidden"
                @click="agendaDrawerOpen = false"
              />
            </div>
          </div>

          <div v-if="selectedAgendaTotal > 6" class="mt-2">
            <Input
              v-model="agendaSearch"
              icon="i-lucide-search"
              placeholder="筛选当天事项…"
              clearable
              class="!h-7 !rounded-lg !text-xs"
            />
          </div>

          <!-- Day Capacity Summary -->
          <div class="mt-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5 dark:border-white/[0.08] dark:bg-white/[0.03]">
            <div class="flex items-center justify-between font-mono text-[11px] tabular-nums">
              <span>已排 {{ selectedLoad.planned }} / {{ selectedRest ? 0 : GOAL.dailyHours }}h</span>
              <span class="opacity-65">AITOP {{ selectedLoad.aitopLogged }}h · 本地 {{ selectedLoad.localLogged }}h</span>
            </div>
            <div class="relative mt-1.5">
              <Progress :model-value="selectedPct" :accent="selectedAccent" class="!h-1.5" />
              <span v-if="!selectedRest" class="absolute inset-y-0 w-px bg-slate-400/70 dark:bg-white/50" style="left: 80%" />
            </div>
          </div>

          <div class="mt-2.5 grid grid-cols-2 gap-1.5">
            <Button
              variant="primary"
              size="sm"
              icon="i-lucide-arrow-right"
              class="!h-8 !rounded-lg !text-xs"
              @click="emit('openInWorkspace', selected)"
            >
              去工作台处理
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon="i-lucide-calendar-arrow-up"
              class="!h-8 !rounded-lg !text-xs"
              :disabled="agendaOrderedIds.length === 0"
              @click="emit('postponeUndone')"
            >
              未完顺延明天
            </Button>
          </div>
        </template>

        <template v-else>
          <div class="flex items-center justify-between gap-2">
            <div>
              <h3 class="text-sm font-semibold">未排期事项</h3>
              <p class="mt-0.5 text-[11px] opacity-55">
                名下未完成且未排入日历 · 点右侧一键排入 {{ dayjs(selected).format('M/D') }}
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              icon="i-lucide-x"
              class="lg:hidden"
              @click="agendaDrawerOpen = false"
            />
          </div>
          <div class="mt-2 space-y-2">
            <SegmentedControl
              :model-value="inboxScope"
              :options="inboxScopeOptions"
              @update:model-value="(v) => { if (v === 'active' || v === 'stale' || v === 'all') inboxScope = v }"
            />
            <Input
              v-model="inboxSearch"
              icon="i-lucide-search"
              placeholder="搜索编号或标题…"
              clearable
              class="!h-7 !rounded-lg !text-xs"
            />
          </div>
        </template>
      </div>

      <!-- 右侧内容：待排期池模式 -->
      <div v-if="rightRailTab === 'inbox'" class="flex-1 space-y-2 overflow-y-auto p-3.5 pb-20">
        <div v-if="filteredInbox.length > 0" class="flex items-center justify-between px-0.5 text-[11px]">
          <button
            type="button"
            class="inline-flex items-center gap-1.5 text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-300"
            @click="batch.toggleGroup(filteredInbox.map((r) => r.item.objectId))"
          >
            <span
              class="flex h-3.5 w-3.5 items-center justify-center rounded border"
              :class="
                batch.isGroupAllSelected(filteredInbox.map((r) => r.item.objectId))
                  ? 'border-indigo-500 bg-indigo-500 text-white'
                  : 'border-slate-300 text-transparent dark:border-white/25'
              "
            >
              <i class="i-lucide-check h-2.5 w-2.5" />
            </span>
            <span>全选当前 {{ filteredInbox.length }} 条</span>
          </button>
        </div>
        <div
          v-for="row in filteredInbox"
          :key="row.item.objectId"
          class="rounded-xl border px-2.5 py-2 transition-colors"
          :class="
            batch.isSelected(row.item.objectId)
              ? 'border-indigo-400/80 bg-indigo-500/[0.08] dark:border-indigo-400/60 dark:bg-indigo-500/[0.16]'
              : row.recentOverdue
                ? 'border-rose-300/80 bg-rose-50/70 dark:border-rose-500/30 dark:bg-rose-500/10'
                : row.dueSoon
                  ? 'border-amber-300/80 bg-amber-50/70 dark:border-amber-500/30 dark:bg-amber-500/10'
                  : row.stale
                    ? 'border-slate-200/70 bg-slate-50/60 opacity-80 dark:border-white/[0.06] dark:bg-white/[0.02]'
                    : 'border-slate-200/80 bg-white dark:border-white/[0.08] dark:bg-white/[0.03]'
          "
        >
          <div class="flex items-start justify-between gap-2">
            <button
              type="button"
              role="checkbox"
              :aria-checked="batch.isSelected(row.item.objectId)"
              class="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors"
              :class="
                batch.isSelected(row.item.objectId)
                  ? 'border-indigo-500 bg-indigo-500 text-white'
                  : 'border-slate-300 bg-white/80 text-transparent hover:border-indigo-400 dark:border-white/25 dark:bg-white/[0.05]'
              "
              @click.stop="(e) => batch.toggle(row.item.objectId, { shiftKey: e.shiftKey, orderedIds: filteredInbox.map((r) => r.item.objectId) })"
            >
              <i class="i-lucide-check h-3 w-3" />
            </button>
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-1 font-mono text-[10px]">
                <span class="opacity-65">{{ row.item.key }}</span>
                <Badge v-if="row.recentOverdue" variant="destructive" class="!px-1 !py-0 !text-[9px]">近期逾期</Badge>
                <Badge v-else-if="row.dueSoon" variant="warning" class="!px-1 !py-0 !text-[9px]">48H到期</Badge>
                <Badge v-else-if="row.stale" variant="secondary" class="!px-1 !py-0 !text-[9px]">历史逾期</Badge>
                <Badge v-else-if="row.defect" variant="destructive" class="!px-1 !py-0 !text-[9px]">缺陷</Badge>
                <span v-if="row.item.planEnd" class="opacity-55">截止 {{ row.item.planEnd.slice(5) }}</span>
              </div>
              <p class="mt-1 truncate text-xs font-medium" :title="row.item.name">{{ row.item.name }}</p>
            </div>
            <div class="flex shrink-0 items-center gap-1">
              <Tooltip :content="`一键排入 ${dayjs(selected).format('M月D日')}`">
                <Button
                  size="sm"
                  variant="primary"
                  class="!h-6 !rounded-lg !px-2 !text-[10px]"
                  @click="emit('dropItem', { objectId: row.item.objectId, date: selected })"
                >
                  + 排入
                </Button>
              </Tooltip>
              <Button
                variant="ghost"
                size="icon-sm"
                icon="i-lucide-external-link"
                class="!h-6 !w-6 opacity-50 hover:!opacity-100"
                @click="emit('openExternal', row.item.key)"
              />
            </div>
          </div>
        </div>
        <Empty
          v-if="filteredInbox.length === 0"
          icon="i-lucide-check-circle-2"
          title="没有未排期事项"
          description="你名下所有进行中的任务都已经落位到日历中了。"
          class="py-8"
        />
      </div>

      <!-- Agenda Items (Defects vs Tasks Separated, with Inline Actions & Multi-Select) -->
      <div v-else class="flex-1 space-y-3.5 overflow-y-auto p-3.5 pb-20">
        <div v-if="agendaDefects.length">
          <div class="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-rose-600 dark:text-rose-400">
            <span class="flex items-center gap-1.5">
              <button
                type="button"
                class="flex h-3.5 w-3.5 items-center justify-center rounded border"
                :class="
                  batch.isGroupAllSelected(agendaDefects.map((d) => d.objectId))
                    ? 'border-rose-500 bg-rose-500 text-white'
                    : 'border-rose-300 text-transparent dark:border-rose-400/40'
                "
                title="全选当日缺陷"
                @click="batch.toggleGroup(agendaDefects.map((d) => d.objectId))"
              >
                <i class="i-lucide-check h-2.5 w-2.5" />
              </button>
              <i class="i-lucide-bug h-3.5 w-3.5" />
              缺陷修复
            </span>
            <span class="font-mono opacity-75">{{ agendaDefects.length }} 条</span>
          </div>
          <div class="space-y-1.5">
            <div
              v-for="d in agendaDefects"
              :key="d.objectId"
              class="group flex cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-2 transition-colors"
              :class="
                batch.isSelected(d.objectId)
                  ? 'border-indigo-400/80 bg-indigo-500/[0.08] dark:border-indigo-400/60 dark:bg-indigo-500/[0.16]'
                  : 'border-rose-200/70 bg-rose-50/60 hover:bg-rose-50 dark:border-rose-500/25 dark:bg-rose-500/10'
              "
              @click="emit('openInWorkspace', selected, d.objectId)"
            >
              <button
                type="button"
                role="checkbox"
                :aria-checked="batch.isSelected(d.objectId)"
                class="flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors"
                :class="
                  batch.isSelected(d.objectId)
                    ? 'border-indigo-500 bg-indigo-500 text-white'
                    : 'border-slate-300 bg-white/80 text-transparent hover:border-indigo-400 dark:border-white/25 dark:bg-white/[0.05]'
                "
                @click.stop="(e) => batch.toggle(d.objectId, { shiftKey: e.shiftKey, orderedIds: agendaOrderedIds })"
              >
                <i class="i-lucide-check h-3 w-3" />
              </button>
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5 font-mono text-[10px] opacity-65">
                  <span>{{ d.key }}</span>
                  <span>· {{ d.status }}</span>
                  <span v-if="localHours(d.objectId) > 0" class="text-indigo-600 dark:text-indigo-300">
                    · 记 {{ localHours(d.objectId) }}h
                  </span>
                </div>
                <p class="mt-0.5 truncate text-xs font-medium">{{ d.name }}</p>
              </div>
              <div class="flex shrink-0 items-center gap-0.5" @click.stop>
                <span class="mr-1 font-mono text-[11px] font-semibold opacity-75">{{ d.appetite }}h</span>
                <Tooltip v-if="itemNeedsTransition(d.objectId)" content="扭转状态">
                  <Button
                    variant="secondary"
                    size="sm"
                    class="!h-6 !px-1.5 !text-[10px] !text-amber-700 dark:!text-amber-300"
                    @click="triggerItemTransition(d.objectId)"
                  >
                    扭转
                  </Button>
                </Tooltip>
                <Tooltip content="记 +0.5h">
                  <Button
                    variant="ghost"
                    size="sm"
                    class="!h-6 !px-1 font-mono !text-[10px] opacity-70 hover:opacity-100"
                    @click="emit('log', { objectId: d.objectId, delta: 0.5 })"
                  >
                    +0.5
                  </Button>
                </Tooltip>
                <Tooltip content="顺延明天">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    icon="i-lucide-calendar-arrow-up"
                    class="!h-6 !w-6 opacity-0 group-hover:opacity-75 hover:!opacity-100"
                    @click="emit('dropItem', { objectId: d.objectId, date: tomorrowStr })"
                  />
                </Tooltip>
                <Tooltip content="移出排期">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    icon="i-lucide-x"
                    class="!h-6 !w-6 opacity-0 group-hover:opacity-75 hover:!text-rose-500 hover:!opacity-100"
                    @click="emit('unplan', d.objectId)"
                  />
                </Tooltip>
              </div>
            </div>
          </div>
        </div>

        <div v-if="agendaTasks.length">
          <div class="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-indigo-600 dark:text-indigo-300">
            <span class="flex items-center gap-1.5">
              <button
                type="button"
                class="flex h-3.5 w-3.5 items-center justify-center rounded border"
                :class="
                  batch.isGroupAllSelected(agendaTasks.map((t) => t.objectId))
                    ? 'border-indigo-500 bg-indigo-500 text-white'
                    : 'border-indigo-300 text-transparent dark:border-indigo-400/40'
                "
                title="全选当日任务"
                @click="batch.toggleGroup(agendaTasks.map((t) => t.objectId))"
              >
                <i class="i-lucide-check h-2.5 w-2.5" />
              </button>
              <i class="i-lucide-check-square h-3.5 w-3.5" />
              研发任务
            </span>
            <span class="font-mono opacity-75">{{ agendaTasks.length }} 条</span>
          </div>
          <div class="space-y-1.5">
            <div
              v-for="t in agendaTasks"
              :key="t.objectId"
              class="group flex cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-2 transition-colors"
              :class="
                batch.isSelected(t.objectId)
                  ? 'border-indigo-400/80 bg-indigo-500/[0.08] dark:border-indigo-400/60 dark:bg-indigo-500/[0.16]'
                  : 'border-indigo-200/70 bg-indigo-50/60 hover:bg-indigo-50 dark:border-indigo-500/25 dark:bg-indigo-500/10'
              "
              @click="emit('openInWorkspace', selected, t.objectId)"
            >
              <button
                type="button"
                role="checkbox"
                :aria-checked="batch.isSelected(t.objectId)"
                class="flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors"
                :class="
                  batch.isSelected(t.objectId)
                    ? 'border-indigo-500 bg-indigo-500 text-white'
                    : 'border-slate-300 bg-white/80 text-transparent hover:border-indigo-400 dark:border-white/25 dark:bg-white/[0.05]'
                "
                @click.stop="(e) => batch.toggle(t.objectId, { shiftKey: e.shiftKey, orderedIds: agendaOrderedIds })"
              >
                <i class="i-lucide-check h-3 w-3" />
              </button>
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5 font-mono text-[10px] opacity-65">
                  <span>{{ t.key }}</span>
                  <span>· {{ t.status }}</span>
                  <span v-if="localHours(t.objectId) > 0" class="text-indigo-600 dark:text-indigo-300">
                    · 记 {{ localHours(t.objectId) }}h
                  </span>
                </div>
                <p class="mt-0.5 truncate text-xs font-medium">{{ t.name }}</p>
              </div>
              <div class="flex shrink-0 items-center gap-0.5" @click.stop>
                <span class="mr-1 font-mono text-[11px] font-semibold opacity-75">{{ t.appetite }}h</span>
                <Tooltip v-if="itemNeedsTransition(t.objectId)" content="扭转状态">
                  <Button
                    variant="secondary"
                    size="sm"
                    class="!h-6 !px-1.5 !text-[10px] !text-amber-700 dark:!text-amber-300"
                    @click="triggerItemTransition(t.objectId)"
                  >
                    扭转
                  </Button>
                </Tooltip>
                <Tooltip content="记 +0.5h">
                  <Button
                    variant="ghost"
                    size="sm"
                    class="!h-6 !px-1 font-mono !text-[10px] opacity-70 hover:opacity-100"
                    @click="emit('log', { objectId: t.objectId, delta: 0.5 })"
                  >
                    +0.5
                  </Button>
                </Tooltip>
                <Tooltip content="顺延明天">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    icon="i-lucide-calendar-arrow-up"
                    class="!h-6 !w-6 opacity-0 group-hover:opacity-75 hover:!opacity-100"
                    @click="emit('dropItem', { objectId: t.objectId, date: tomorrowStr })"
                  />
                </Tooltip>
                <Tooltip content="移出排期">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    icon="i-lucide-x"
                    class="!h-6 !w-6 opacity-0 group-hover:opacity-75 hover:!text-rose-500 hover:!opacity-100"
                    @click="emit('unplan', t.objectId)"
                  />
                </Tooltip>
              </div>
            </div>
          </div>
        </div>

        <div v-if="agendaUnplanned.length">
          <div class="mb-1.5 flex items-center justify-between gap-2 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
            <span class="flex items-center gap-1.5">
              <button
                type="button"
                class="flex h-3.5 w-3.5 items-center justify-center rounded border"
                :class="
                  batch.isGroupAllSelected(agendaUnplanned.map((u) => u.objectId))
                    ? 'border-amber-500 bg-amber-500 text-white'
                    : 'border-amber-300 text-transparent dark:border-amber-400/40'
                "
                title="全选有工时未排期"
                @click="batch.toggleGroup(agendaUnplanned.map((u) => u.objectId))"
              >
                <i class="i-lucide-check h-2.5 w-2.5" />
              </button>
              <i class="i-lucide-clock h-3.5 w-3.5" />
              <span>有工时未排期</span>
              <span class="font-mono opacity-75">{{ agendaUnplanned.length }} 条</span>
            </span>
            <Tooltip :content="`将这 ${agendaUnplanned.length} 条按当日工时批量排入 ${dayjs(selected).format('M月D日')}`">
              <Button
                variant="secondary"
                size="sm"
                icon="i-lucide-calendar-check-2"
                class="!h-6 !rounded-lg !border-amber-300/80 !bg-amber-50 !px-2 !text-[10px] !text-amber-700 hover:!bg-amber-100 dark:!border-amber-500/40 dark:!bg-amber-500/15 dark:!text-amber-300"
                @click="emit('batchPlanDate', { objectIds: agendaUnplanned.map((u) => u.objectId), date: selected })"
              >
                批量排入
              </Button>
            </Tooltip>
          </div>
          <div class="space-y-1.5">
            <div
              v-for="u in agendaUnplanned"
              :key="u.objectId"
              class="group flex cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-2 transition-colors"
              :class="
                batch.isSelected(u.objectId)
                  ? 'border-indigo-400/80 bg-indigo-500/[0.08] dark:border-indigo-400/60 dark:bg-indigo-500/[0.16]'
                  : 'border-dashed border-amber-300/80 bg-amber-50/50 hover:bg-amber-50 dark:border-amber-500/35 dark:bg-amber-500/10'
              "
              @click="emit('openInWorkspace', selected, u.objectId)"
            >
              <button
                type="button"
                role="checkbox"
                :aria-checked="batch.isSelected(u.objectId)"
                class="flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors"
                :class="
                  batch.isSelected(u.objectId)
                    ? 'border-indigo-500 bg-indigo-500 text-white'
                    : 'border-amber-300 bg-white/80 text-transparent hover:border-indigo-400 dark:border-amber-400/40 dark:bg-white/[0.05]'
                "
                @click.stop="(e) => batch.toggle(u.objectId, { shiftKey: e.shiftKey, orderedIds: agendaOrderedIds })"
              >
                <i class="i-lucide-check h-3 w-3" />
              </button>
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5 font-mono text-[10px] opacity-60">
                  <span>{{ u.key }}</span>
                  <span v-if="u.status">· {{ u.status }}</span>
                </div>
                <p class="mt-0.5 truncate text-xs font-medium">{{ u.name }}</p>
              </div>
              <div class="flex shrink-0 items-center gap-1" @click.stop>
                <span class="font-mono text-[11px] font-semibold text-amber-700 dark:text-amber-300">{{ u.logged }}h</span>
                <Tooltip :content="`补排入 ${dayjs(selected).format('M月D日')}`">
                  <Button
                    variant="secondary"
                    size="sm"
                    class="!h-6 !rounded-lg !px-1.5 !text-[10px] opacity-0 group-hover:opacity-100 focus:opacity-100"
                    @click="emit('dropItem', { objectId: u.objectId, date: selected })"
                  >
                    + 排入
                  </Button>
                </Tooltip>
                <Tooltip content="在 AITOP 打开原详情页">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    icon="i-lucide-external-link"
                    class="!h-6 !w-6 opacity-50 hover:!opacity-100"
                    @click="emit('openExternal', u.key)"
                  />
                </Tooltip>
              </div>
            </div>
          </div>
        </div>

        <Empty
          v-if="!selectedAgenda.length"
          icon="i-lucide-calendar-check"
          title="当天暂无事项"
          description="可拖动其他日期卡片到此日，或点上方按钮去工作台排期"
        />
      </div>
    </aside>

    <!-- Floating Batch Action Bar -->
    <BatchActionBar
      :count="batch.count.value"
      :selected-date="selected"
      :today-str="todayStr"
      :tomorrow-str="tomorrowStr"
      :blocked-count="batchBlockedCount"
      :writable-count="batchWritableCount"
      :running="batchRunning"
      @clear="batch.clear()"
      @plan-date="
        (date) => {
          emit('batchPlanDate', { objectIds: batch.idsList.value, date });
          batch.clear();
        }
      "
      @unplan="
        () => {
          emit('batchUnplan', batch.idsList.value);
          batch.clear();
        }
      "
      @snooze="
        (snooze) => {
          emit('batchSnooze', { objectIds: batch.idsList.value, snooze });
          batch.clear();
        }
      "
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
