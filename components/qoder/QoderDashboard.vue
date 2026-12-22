<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useDark, useToggle } from '@vueuse/core';
import dayjs from 'dayjs';
import { sendToBackground } from '@/utils/messaging';
import { browser } from 'wxt/browser';
import { buildHourlyRateSeries, computeTaskBaseline, extrapolatePartial, type RateBaselineBasis } from '@/services/qoderRate';
import { formatCredits, unitName, unitSymbol } from '@/services/qoderCurrency';
import { prefersReducedMotion } from '@/utils/motion';
import {
  AccordionItem,
  AccordionRoot,
  Badge,
  Button,
  Checkbox,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
  DialogTrigger,
  DropdownMenu,
  type DropdownGroup,
  Empty,
  Input,
  Kbd,
  RollingNumber,
  SegmentedControl,
  Select,
  Skeleton,
  Toast,
  Tooltip,
  TooltipProvider,
  UnderlineTabs,
} from '@/components/ui';
import type {
  ChartTabKey,
  DayOffsetKey,
  DisplayCurrency,
  QoderAccountSnapshot,
  QoderAlertState,
  QoderDashboardData,
  QoderDaySnapshot,
  QoderSettings,
  TimeRangeKey,
} from '@/types/qoder';
import QoderTrendChart, { type ChartPoint } from './QoderTrendChart.vue';
import QoderAttributionPanel from './QoderAttributionPanel.vue';
import QoderRatePanel from './QoderRatePanel.vue';
import QoderBurndownChart from './QoderBurndownChart.vue';
import QoderFinOpsPanel from './QoderFinOpsPanel.vue';
import QoderHeatmap from './QoderHeatmap.vue';
import QoderHourlyModelChart from './QoderHourlyModelChart.vue';
import QoderInsightsPanel from './QoderInsightsPanel.vue';
import QoderModelRings from './QoderModelRings.vue';
import QoderRoiPanel from './QoderRoiPanel.vue';
import QoderObservabilityView from './QoderObservabilityView.vue';
import QoderCommandPalette, { type CommandItem } from './QoderCommandPalette.vue';
import QoderShareCardDialog from './QoderShareCardDialog.vue';

const props = withDefaults(
  defineProps<{
    mode?: 'popup' | 'sidepanel' | 'full';
  }>(),
  {
    mode: 'popup',
  },
);

const isDark = useDark({ initialValue: 'dark' });
const toggleDark = useToggle(isDark);

/**
 * View Transitions API: origin-aware circular clip-path theme reveal.
 * Gracefully degrades to instant toggle when unsupported or prefers-reduced-motion.
 */
function handleThemeToggle(e: MouseEvent) {
  const doc = document as Document & {
    startViewTransition?: (cb: () => void) => { ready: Promise<void> };
  };
  if (prefersReducedMotion() || !doc.startViewTransition) {
    toggleDark();
    return;
  }
  const x = e.clientX;
  const y = e.clientY;
  const endRadius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y),
  );
  const transition = doc.startViewTransition(() => {
    toggleDark();
  });
  transition.ready
    .then(() => {
      document.documentElement.animate(
        {
          clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${endRadius}px at ${x}px ${y}px)`],
        },
        {
          duration: 420,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          pseudoElement: '::view-transition-new(root)',
        },
      );
    })
    .catch(() => {});
}

const activeRange = ref<TimeRangeKey>('7d');
const activeTab = ref<ChartTabKey>('observability');
const obsWindow = ref<'24h' | DayOffsetKey>('24h');
const selectedDay = ref<DayOffsetKey>('today');
const helpDialogOpen = ref(false);
const showExpandedKpi = ref(false);

// 单一全局时间源（Linear Single Global Time Filter：全站所有视图统一听这一条指挥）
type GlobalScopeKey = '24h' | 'today' | TimeRangeKey;
const globalScope = ref<GlobalScopeKey>('24h');

const primaryGlobalScopeOptions: Array<{ value: GlobalScopeKey; label: string }> = [
  { value: '24h', label: '近24h' },
  { value: 'today', label: '今天' },
  { value: 'yesterday', label: '昨天' },
  { value: '7d', label: '近7天' },
  { value: '30d', label: '近30天' },
];
const primaryGlobalScopeSet = new Set<GlobalScopeKey>(primaryGlobalScopeOptions.map((o) => o.value));

const moreGlobalScopeOptions = [
  { value: 'day-before', label: '前天', icon: 'i-lucide-calendar-minus' },
  { value: 'week', label: '本周', icon: 'i-lucide-calendar-range' },
  { value: 'last-week', label: '上周', icon: 'i-lucide-calendar-range' },
  { value: 'month', label: '本月', icon: 'i-lucide-calendar-range' },
  { value: 'last-month', label: '上月', icon: 'i-lucide-calendar-range' },
  { value: '60d', label: '近60天', icon: 'i-lucide-calendar-clock' },
  { value: '90d', label: '近90天', icon: 'i-lucide-calendar-clock' },
];

const primaryGlobalScopeModel = computed<string>({
  get: () => (primaryGlobalScopeSet.has(globalScope.value) ? globalScope.value : ''),
  set: (v) => {
    if (v) globalScope.value = v as GlobalScopeKey;
  },
});

const moreGlobalScopeModel = computed<string>({
  get: () => (primaryGlobalScopeSet.has(globalScope.value) ? '' : globalScope.value),
  set: (v) => {
    if (v) globalScope.value = v as GlobalScopeKey;
  },
});

watch(globalScope, (next) => {
  if (next === '24h') {
    obsWindow.value = '24h';
    selectedDay.value = 'today';
    if (activeRange.value !== '7d') activeRange.value = '7d';
  } else if (next === 'today') {
    obsWindow.value = 'today';
    selectedDay.value = 'today';
    if (activeRange.value !== '7d') activeRange.value = '7d';
  } else if (next === 'yesterday' || next === 'day-before') {
    obsWindow.value = next;
    selectedDay.value = next;
    activeRange.value = next;
  } else {
    obsWindow.value = '24h';
    selectedDay.value = 'today';
    activeRange.value = next;
  }
});

// 顶栏精简「更多 ···」菜单（把低频工具从顶栏收纳，释放呼吸空间）
const moreHeaderMenuGroups = computed<DropdownGroup[]>(() => [
  {
    actions: [
      ...(dashboard.value
        ? [
            {
              label: '导出高清战报图片 (PNG)',
              icon: 'i-lucide-image',
              onSelect: () => {
                shareCardOpen.value = true;
              },
            },
            {
              label: copiedDigest.value ? '已复制 Markdown 战报' : '复制 Markdown 战报',
              icon: copiedDigest.value ? 'i-lucide-check' : 'i-lucide-file-text',
              onSelect: copyWeeklyDigest,
            },
            {
              label: '导出当日 CSV 明细',
              icon: 'i-lucide-download',
              onSelect: exportTodayCsv,
            },
            {
              label: '导出完整 JSON 快照',
              icon: 'i-lucide-file-json',
              onSelect: exportSnapshotJson,
            },
          ]
        : []),
    ],
  },
  {
    actions: [
      {
        label: privacyMode.value ? '关闭隐私脱敏模式' : '开启隐私脱敏模式',
        icon: privacyMode.value ? 'i-lucide-eye' : 'i-lucide-eye-off',
        kbd: 'P',
        onSelect: () => {
          privacyMode.value = !privacyMode.value;
        },
      },
      {
        label: '指标说明与快捷键',
        icon: 'i-lucide-help-circle',
        onSelect: () => {
          helpDialogOpen.value = true;
        },
      },
      ...(props.mode !== 'full'
        ? [
            {
              label: '全屏看板与多账号设置',
              icon: 'i-lucide-maximize-2',
              onSelect: handleOpenFullDashboard,
            },
          ]
        : []),
    ],
  },
]);
const displayCurrency = ref<DisplayCurrency>('credits');
const numberUnit = ref<'en' | 'zh'>('en');
const chartStyle = ref<'line' | 'bar'>('line');
const hourlyViewMode = ref<'total' | 'model'>('total');
const hourlyViewOptions = [
  { value: 'total', label: '总计', icon: 'i-lucide-trending-up' },
  { value: 'model', label: '分模型', icon: 'i-lucide-bar-chart-2' },
];
const autoRefreshStr = ref('15');
const privacyMode = ref(false);
const showPoints = ref(true);
const showLabels = ref(true);
const showRate = ref(true);
const activeAlert = ref<QoderAlertState | null>(null);
const alertMultiplier = ref(3);

const healthTooltip = computed(() => {
  const f = dashboard.value?.finops;
  if (!f) return '';
  const parts = f.healthBreakdown
    .map((p) => `${p.label} ${p.available ? `${p.score}/${p.max}` : '暂无'}`)
    .join(' · ');
  const weakest = f.healthBreakdown.find((p) => p.key === f.weakestHealthKey);
  return `综合健康分 ${f.healthScore}/100（${f.healthLabel}）· ${parts}${weakest ? ` · 短板：${weakest.label}` : ''}`;
});
const savedAccounts = ref<QoderAccountSnapshot[]>([]);
const switchingAccount = ref(false);

async function switchAccountById(userId: string) {
  if (!userId || userId === dashboard.value?.user?.id || switchingAccount.value) return;
  switchingAccount.value = true;
  try {
    const res = await sendToBackground('qoder-switch-account', {
      userId,
      range: activeRange.value,
      reloadTabs: true,
    });
    if (res?.success && res.data) {
      dashboard.value = res.data;
      if (res.accounts) savedAccounts.value = res.accounts;
      triggerToast(`已切换账号：${res.data.user.name || res.data.user.email}`, 'success');
    } else {
      triggerToast(res?.error || '切换失败，请重新登录该账号', 'error');
    }
  } finally {
    switchingAccount.value = false;
  }
}

async function handlePrepareAddAccount() {
  const res = await sendToBackground('qoder-prepare-add-account');
  if (res?.success) {
    triggerToast(
      res.savedPrevious
        ? '已托管原账号登录态，请在打开的页面登录新账号'
        : '已打开登录页，请登录新账号后点击「抓取数据」',
      'success',
    );
  }
}

async function handleRefreshAllAccountsFromHeader() {
  switchingAccount.value = true;
  try {
    const res = await sendToBackground('qoder-refresh-all-accounts');
    if (res?.success) {
      savedAccounts.value = res.accounts;
      triggerToast(`已轮询更新 ${res.refreshedCount} 个账号余额`, 'success');
    }
  } finally {
    switchingAccount.value = false;
  }
}

const accountMenuGroups = computed<DropdownGroup[]>(() => {
  const currentId = dashboard.value?.user?.id;
  const switchable = savedAccounts.value.filter((a) => a.hasSavedSession);
  let bestSwitchId = '';
  let bestRemaining = -1;
  for (const a of switchable) {
    if (a.userId !== currentId && a.effectiveRemainingCredits > bestRemaining) {
      bestRemaining = a.effectiveRemainingCredits;
      bestSwitchId = a.userId;
    }
  }

  const accountActions = switchable.map((a) => ({
    label: `${a.name} · 余 ${fmt(a.effectiveRemainingCredits)}${a.userId === bestSwitchId && switchable.length > 1 ? ' · 推荐' : ''}`,
    icon: a.userId === currentId ? 'i-lucide-check' : a.userId === bestSwitchId ? 'i-lucide-sparkles' : 'i-lucide-user',
    disabled: a.userId === currentId || switchingAccount.value,
    onSelect: () => switchAccountById(a.userId),
  }));

  const manageActions = [
    {
      label: '添加新账号（不退出原号）',
      icon: 'i-lucide-user-plus',
      onSelect: handlePrepareAddAccount,
    },
    ...(savedAccounts.value.filter((a) => a.hasSavedSession).length > 1
      ? [
          {
            label: '轮询全部账号余额',
            icon: 'i-lucide-refresh-cw',
            onSelect: handleRefreshAllAccountsFromHeader,
          },
        ]
      : []),
    {
      label: '多账号管理与设置',
      icon: 'i-lucide-settings-2',
      onSelect: () => sendToBackground('qoder-open-dashboard', { section: 'settings' }),
    },
  ];

  return accountActions.length > 0 ? [{ actions: accountActions }, { actions: manageActions }] : [{ actions: manageActions }];
});

const chartStyleOptions = [
  { value: 'line', label: '', icon: 'i-lucide-trending-up' },
  { value: 'bar', label: '', icon: 'i-lucide-bar-chart-2' },
];

const refreshIntervalOptions = [
  { value: '5', label: '5分', icon: 'i-lucide-zap' },
  { value: '15', label: '15分', icon: 'i-lucide-clock' },
  { value: '30', label: '30分', icon: 'i-lucide-clock' },
  { value: '0', label: '手动', icon: 'i-lucide-hand' },
];

async function handleAutoRefreshChange(val: any) {
  const prev = autoRefreshStr.value;
  const next = String(val ?? '15');
  autoRefreshStr.value = next;
  try {
    await sendToBackground('qoder-update-settings', { autoRefreshMinutes: Number(next) });
    triggerToast(next === '0' ? '已切换为手动抓取' : `已设置每 ${next} 分钟自动同步`, 'info');
  } catch {
    autoRefreshStr.value = prev;
    triggerToast('保存同步间隔失败，已恢复原设置', 'error');
  }
}

const loading = ref(false);
const justFetched = ref(false);
const copiedDigest = ref(false);
const searchPulse = ref(false);
const todayFlash = ref(false);
const remainingFlash = ref(false);
const isScrolled = ref(false);
const commandOpen = ref(false);
const shareCardOpen = ref(false);
const nowTick = ref(Date.now());
const historySortKey = ref<'time' | 'duration' | 'tokens' | 'credits'>('time');
const historySortDir = ref<'desc' | 'asc'>('desc');
const expandedHistoryId = ref<string | null>(null);
const tabTransitionName = ref<'motion-tab' | 'motion-tab-forward' | 'motion-tab-backward'>('motion-tab');
const errorMsg = ref('');
const isAuthError = ref(false);
const dashboard = ref<QoderDashboardData | null>(null);

const freshnessLabel = computed(() => {
  const ts = dashboard.value?.fetchedAt;
  if (!ts) return '';
  const diffSec = Math.max(0, Math.floor((nowTick.value - ts) / 1000));
  if (diffSec < 45) return '刚刚更新';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  return `${diffHour} 小时前`;
});

const isDataStale = computed(() => {
  const ts = dashboard.value?.fetchedAt;
  if (!ts) return false;
  return nowTick.value - ts > 30 * 60 * 1000;
});

// Toast 提示（可打断定时器管理）
const toastVisible = ref(false);
const toastMessage = ref('');
const toastType = ref<'success' | 'info' | 'warning' | 'error'>('success');
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let fetchDoneTimer: ReturnType<typeof setTimeout> | null = null;
let copyDoneTimer: ReturnType<typeof setTimeout> | null = null;
let searchPulseTimer: ReturnType<typeof setTimeout> | null = null;
let todayFlashTimer: ReturnType<typeof setTimeout> | null = null;
let remainingFlashTimer: ReturnType<typeof setTimeout> | null = null;
let freshnessInterval: ReturnType<typeof setInterval> | null = null;

// Live KPI delta flash pulse (TradingView / telemetry pattern)
watch(
  () => dashboard.value?.kpi.todayCredits,
  (next, prev) => {
    if (prev !== undefined && next !== undefined && Math.abs(next - prev) > 0.01) {
      if (todayFlashTimer) clearTimeout(todayFlashTimer);
      todayFlash.value = true;
      todayFlashTimer = setTimeout(() => {
        todayFlash.value = false;
        todayFlashTimer = null;
      }, 540);
    }
  },
);

watch(
  () => dashboard.value?.kpi.effectiveRemainingCredits ?? dashboard.value?.kpi.remainingCredits,
  (next, prev) => {
    if (prev !== undefined && next !== undefined && Math.abs(next - prev) > 0.01) {
      if (remainingFlashTimer) clearTimeout(remainingFlashTimer);
      remainingFlash.value = true;
      remainingFlashTimer = setTimeout(() => {
        remainingFlash.value = false;
        remainingFlashTimer = null;
      }, 540);
    }
  },
);

function triggerToast(msg: string, type: 'success' | 'info' | 'warning' | 'error' = 'success') {
  if (toastTimer) clearTimeout(toastTimer);
  toastMessage.value = msg;
  toastType.value = type;
  toastVisible.value = true;
  toastTimer = setTimeout(() => {
    toastVisible.value = false;
    toastTimer = null;
  }, type === 'error' ? 3200 : 2200);
}

// 当日明细筛选与子视图
const detailViewMode = ref<'list' | 'sessions'>('list');
const searchQuery = ref('');
const sourceFilter = ref<string>('ALL');
const modelFilter = ref<string>('ALL');
const onlyAnomaly = ref(false);

const timeRangeOptions: Array<{ value: TimeRangeKey; label: string }> = [
  { value: 'yesterday', label: '昨天' },
  { value: 'day-before', label: '前天' },
  { value: 'week', label: '本周' },
  { value: 'last-week', label: '上周' },
  { value: 'month', label: '本月' },
  { value: 'last-month', label: '上月' },
  { value: '7d', label: '近7天' },
  { value: '30d', label: '近30天' },
  { value: '60d', label: '近60天' },
  { value: '90d', label: '近90天' },
];

const dayOptions: Array<{ value: DayOffsetKey; label: string }> = [
  { value: 'today', label: '今天' },
  { value: 'yesterday', label: '昨天' },
  { value: 'day-before', label: '前天' },
];

const detailModeOptions = [
  { value: 'list', label: '流水', icon: 'i-lucide-list' },
  { value: 'sessions', label: '会话Top', icon: 'i-lucide-flame' },
];

const obsWindowOptions = [
  { value: '24h', label: '近24h' },
  { value: 'today', label: '今天' },
  { value: 'yesterday', label: '昨天' },
  { value: 'day-before', label: '前天' },
];

const chartTabOptions: Array<{ value: ChartTabKey; label: string }> = [
  { value: 'observability', label: '观测' },
  { value: 'daily', label: '每日' },
  { value: 'burndown', label: '燃尽' },
  { value: 'today-detail', label: '明细' },
  { value: 'today-model', label: '模型' },
  { value: 'today-trend', label: '24h' },
  { value: 'heatmap', label: '热力图' },
  { value: 'insights', label: '洞察' },
  { value: 'attribution', label: '归因' },
  { value: 'rate', label: '速率' },
  { value: 'finops', label: 'FinOps' },
  { value: 'roi', label: '效能ROI' },
];

// 面板自选：未设置或全部取消时视为「全部显示」
const visibleTabs = ref<ChartTabKey[]>([]);

function isTabVisible(key: ChartTabKey): boolean {
  return visibleTabs.value.length === 0 || visibleTabs.value.includes(key);
}

const visibleChartTabOptions = computed(() => chartTabOptions.filter((o) => isTabVisible(o.value)));

async function toggleTabVisibility(key: ChartTabKey) {
  const prev = [...visibleTabs.value];
  const current = visibleTabs.value.length === 0 ? chartTabOptions.map((o) => o.value) : [...visibleTabs.value];
  const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
  if (next.length === 0) {
    triggerToast('至少保留一个面板', 'info');
    return;
  }
  const ordered = chartTabOptions.map((o) => o.value).filter((k) => next.includes(k));
  visibleTabs.value = ordered;
  try {
    await sendToBackground('qoder-update-settings', { visibleTabs: ordered });
  } catch {
    visibleTabs.value = prev;
    triggerToast('保存面板配置失败，已恢复原设置', 'error');
  }
}

const safeSpendBasis = ref<'workday' | 'calendar'>('workday');
const rateBaselineBasis = ref<RateBaselineBasis>('hour');
const budgetPaceMode = ref<'eco' | 'balanced' | 'sprint'>('balanced');
const customDailyBudget = ref(0);

// 单行 5 席极简主导航（默认「观测」24h 一体化总览，告别双层 Tab 嵌套）
type SceneGroupKey = 'obs' | 'trend' | 'rate' | 'gov' | 'roi';
const sceneGroups: Array<{ key: SceneGroupKey; label: string; icon: string; tabs: ChartTabKey[] }> = [
  { key: 'obs', label: '观测', icon: 'i-lucide-activity', tabs: ['observability'] },
  { key: 'trend', label: '趋势', icon: 'i-lucide-trending-up', tabs: ['daily', 'burndown', 'today-trend'] },
  { key: 'rate', label: '速率', icon: 'i-lucide-gauge', tabs: ['rate'] },
  { key: 'gov', label: '治理', icon: 'i-lucide-shield-check', tabs: ['finops', 'attribution'] },
  { key: 'roi', label: '效能', icon: 'i-lucide-sparkles', tabs: ['roi', 'insights', 'heatmap', 'today-model', 'today-detail'] },
];

const visibleSceneOptions = computed(() =>
  sceneGroups
    .filter((g) => g.tabs.some((t) => isTabVisible(t)))
    .map((g) => ({ value: g.key, label: g.label, icon: g.icon })),
);

const activeSceneGroup = computed<SceneGroupKey>({
  get: () => {
    const found = sceneGroups.find((g) => g.tabs.includes(activeTab.value));
    return found?.key ?? 'obs';
  },
  set: (groupKey) => {
    const group = sceneGroups.find((g) => g.key === groupKey);
    if (!group) return;
    if (group.tabs.includes(activeTab.value)) return;
    const firstVisible = group.tabs.find((t) => isTabVisible(t)) ?? group.tabs[0];
    if (firstVisible) activeTab.value = firstVisible;
  },
});

const activeSceneSubTabOptions = computed(() => {
  const group = sceneGroups.find((g) => g.key === activeSceneGroup.value);
  if (!group || group.key === 'obs' || group.key === 'rate') return [];
  return chartTabOptions.filter((o) => group.tabs.includes(o.value) && isTabVisible(o.value));
});

// Copilot Money 式个人日预算包络
const dailyBudgetTarget = computed(() => {
  if (customDailyBudget.value > 0) return customDailyBudget.value;
  const base = dashboard.value?.kpi.remainingDailyAvg ?? 0;
  const factor = budgetPaceMode.value === 'eco' ? 0.7 : budgetPaceMode.value === 'sprint' ? 1.3 : 1;
  return base * factor;
});

const todayBudgetPct = computed(() => {
  const target = dailyBudgetTarget.value;
  if (target <= 0) return 0;
  return Math.round(((dashboard.value?.kpi.todayCredits ?? 0) / target) * 100);
});

const todaySafeRemaining = computed(() => {
  const target = dailyBudgetTarget.value;
  if (target <= 0) return null;
  return target - (dashboard.value?.kpi.todayCredits ?? 0);
});

async function cycleBudgetPace() {
  const order: Array<'balanced' | 'sprint' | 'eco'> = ['balanced', 'sprint', 'eco'];
  const prev = budgetPaceMode.value;
  const next = order[(order.indexOf(prev) + 1) % order.length] ?? 'balanced';
  budgetPaceMode.value = next;
  const label = next === 'eco' ? '省流 0.7x' : next === 'sprint' ? '冲刺 1.3x' : '均衡 1.0x';
  try {
    await sendToBackground('qoder-update-settings', { budgetPaceMode: next });
    triggerToast(`已切换日预算配速：${label}`, 'info');
  } catch {
    budgetPaceMode.value = prev;
    triggerToast('保存配速模式失败，已恢复原设置', 'error');
  }
}

// 暗座舱情境焦点：推荐切换的充裕账号 & 最重膨胀会话
const recommendedSwitchAccount = computed(() => {
  const currentId = dashboard.value?.user?.id;
  let best: QoderAccountSnapshot | null = null;
  for (const a of savedAccounts.value) {
    if (a.hasSavedSession && a.userId !== currentId) {
      if (!best || a.effectiveRemainingCredits > best.effectiveRemainingCredits) {
        best = a;
      }
    }
  }
  return best;
});

const topBloatedSession = computed(() => dashboard.value?.finops?.bloatedSessions?.[0] ?? null);

const needsSwitchNudge = computed(() => {
  const k = dashboard.value?.kpi;
  if (!k || !recommendedSwitchAccount.value) return false;
  return Boolean(k.isPoolConstrained || k.usagePercentage >= 85 || k.burnRate > 1.3);
});

const isTodayElevated = computed(
  () => todayBudgetPct.value >= 100 || (sameTimeVsYesterdayPct.value ?? 0) > 25,
);

async function setRateBaselineBasis(basis: RateBaselineBasis) {
  if (rateBaselineBasis.value === basis) return;
  const prev = rateBaselineBasis.value;
  rateBaselineBasis.value = basis;
  try {
    await sendToBackground('qoder-update-settings', { rateBaselineBasis: basis });
  } catch {
    rateBaselineBasis.value = prev;
    triggerToast('保存口径失败，已恢复原设置', 'error');
  }
}

watch(visibleTabs, () => {
  if (!isTabVisible(activeTab.value)) {
    activeTab.value = visibleChartTabOptions.value[0]?.value ?? 'daily';
  }
});

// 再次点击已选中的 Tab 会被 ToggleGroup 取消选中，这里兜底回首个面板；同时根据左右顺序确定方向过渡
watch(activeTab, (next, prev) => {
  if (!next) {
    activeTab.value = visibleChartTabOptions.value[0]?.value ?? 'daily';
    return;
  }
  const order = visibleChartTabOptions.value.map((o) => o.value);
  const nextIdx = order.indexOf(next);
  const prevIdx = prev ? order.indexOf(prev) : -1;
  if (nextIdx >= 0 && prevIdx >= 0 && nextIdx !== prevIdx) {
    tabTransitionName.value = nextIdx > prevIdx ? 'motion-tab-forward' : 'motion-tab-backward';
  } else {
    tabTransitionName.value = 'motion-tab';
  }
});

async function setSafeSpendBasis(basis: 'workday' | 'calendar') {
  if (safeSpendBasis.value === basis) return;
  const prev = safeSpendBasis.value;
  safeSpendBasis.value = basis;
  try {
    await sendToBackground('qoder-update-settings', { safeSpendBasis: basis });
  } catch {
    safeSpendBasis.value = prev;
    triggerToast('保存口径失败，已恢复原设置', 'error');
  }
}

const activeDaySnapshot = computed<QoderDaySnapshot | null>(() => {
  if (!dashboard.value) return null;
  if (dashboard.value.daySnapshots?.[selectedDay.value]) {
    return dashboard.value.daySnapshots[selectedDay.value];
  }
  if (selectedDay.value === 'today') {
    return {
      key: 'today',
      date: dayjs().format('YYYY-MM-DD'),
      label: '今天',
      credits: dashboard.value.kpi.todayCredits,
      sameTimeCredits: dashboard.value.kpi.todayCredits,
      calls: dashboard.value.kpi.todayCalls,
      tokens: dashboard.value.kpi.todayTokens,
      histories: dashboard.value.todayHistories,
      modelStats: dashboard.value.todayModelStats,
      sourceStats: dashboard.value.todaySourceStats,
      topSessions: dashboard.value.todayTopSessions,
      hourly: dashboard.value.todayHourly,
    };
  }
  return null;
});

const sameTimeVsYesterdayPct = computed<number | null>(() => {
  const snaps = dashboard.value?.daySnapshots;
  if (!snaps) return null;
  const ySame = snaps.yesterday?.sameTimeCredits ?? 0;
  if (ySame <= 0) return null;
  return ((snaps.today.credits - ySame) / ySame) * 100;
});

function buildSparkline(values: number[]): string {
  if (values.length < 2) return '';
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);
  return values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * 100;
      const y = 17 - ((v - min) / span) * 14;
      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');
}

const todaySparklinePath = computed(() => {
  const hrs = dashboard.value?.daySnapshots?.today?.hourly ?? dashboard.value?.todayHourly ?? [];
  const active = hrs.slice(0, dayjs().hour() + 1).map((h) => h.credits);
  return buildSparkline(active);
});

const remainingSparklinePath = computed(() => {
  const pts = (dashboard.value?.burndownSeries ?? [])
    .filter((p) => p.actualRemaining !== undefined)
    .map((p) => p.actualRemaining as number);
  return buildSparkline(pts);
});

const dailySparklinePath = computed(() => {
  const pts = (dashboard.value?.dailySeries ?? []).map((d) => d.credits);
  return buildSparkline(pts);
});

const personalRemainingPct = computed(() => {
  const kpi = dashboard.value?.kpi;
  if (!kpi || kpi.limitCredits <= 0) return 0;
  return Math.max(0, Math.min(100, 100 - kpi.usagePercentage));
});

const orgPoolRemainingPct = computed(() => {
  const pool = dashboard.value?.kpi.orgPool;
  if (!pool) return personalRemainingPct.value;
  return Math.max(0, Math.min(100, 100 - pool.usage_percentage));
});

const currentStreak = computed(() => {
  const items = dashboard.value?.heatmap?.items ?? [];
  if (items.length === 0) return 0;
  let streak = 0;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (!it) continue;
    if (it.value > 0) {
      streak++;
    } else if (i < items.length - 1) {
      break;
    }
  }
  return streak;
});

// 一句话人话诊断摘要（在明细/模型/24h视图下随 今天/昨天/前天 动态闭环）
const plainSummary = computed(() => {
  const d = dashboard.value;
  if (!d) return null;
  const kpi = d.kpi;
  const snaps = d.daySnapshots;
  const isDayDrill = activeTab.value === 'today-detail' || activeTab.value === 'today-model';

  // 若用户正在查看「昨天」或「前天」（无论从顶栏还是子Tab），给出该日的完整闭环账单与差额对比
  if (
    snaps &&
    (activeRange.value === 'yesterday' ||
      activeRange.value === 'day-before' ||
      (isDayDrill && selectedDay.value !== 'today'))
  ) {
    const targetDayKey: DayOffsetKey =
      activeRange.value === 'yesterday'
        ? 'yesterday'
        : activeRange.value === 'day-before'
          ? 'day-before'
          : selectedDay.value;
    const snap = snaps[targetDayKey];
    const tokStr = formatTokens(snap.tokens);
    const topModel = snap.modelStats[0];

    let diffText = '';
    if (targetDayKey === 'yesterday' && snaps['day-before']) {
      const prev = snaps['day-before'];
      const diffCr = snap.credits - prev.credits;
      const diffTok = snap.tokens - prev.tokens;
      const sign = diffCr >= 0 ? '多花' : '少花';
      const pct = prev.credits > 0 ? `（${diffCr >= 0 ? '+' : ''}${Math.round((diffCr / prev.credits) * 100)}%）` : '';
      diffText = `比前天${sign} ${fmt(Math.abs(diffCr))}（Token ${diffTok >= 0 ? '+' : '-'}${formatTokens(Math.abs(diffTok))}${pct}）`;
    } else if (targetDayKey === 'day-before' && snaps.yesterday) {
      const next = snaps.yesterday;
      const diffCr = snap.credits - next.credits;
      const sign = diffCr >= 0 ? '多花' : '少花';
      diffText = `比昨天${sign} ${fmt(Math.abs(diffCr))}`;
    }

    const modelText = topModel ? `主力模型 ${topModel.model}（占 ${topModel.percentage.toFixed(0)}%）。` : '';
    return {
      headline: `${snap.label}（${dayjs(snap.date).format('MM-DD')}）共消耗 ${fmt(snap.credits)}（${tokStr} Token），共 ${snap.calls} 次；`,
      advice: `${diffText}${diffText && modelText ? '，' : ''}${modelText}`,
      tone: 'ok' as const,
    };
  }

  // 若顶栏选择了 上周 / 本周 / 上月 / 本月 等区间，且不在默认近30天时，补充该区间汇总
  if (activeRange.value === 'week' || activeRange.value === 'last-week' || activeRange.value === 'month' || activeRange.value === 'last-month') {
    const labelMap: Record<string, string> = {
      week: '本周',
      'last-week': '上周',
      month: '本月',
      'last-month': '上月',
    };
    const rLabel = labelMap[activeRange.value] || '当前区间';
    const rTotal = kpi.rangeTotalCredits;
    const peakInfo = kpi.peakDate ? `单日峰值 ${fmt(kpi.peakCredits)}（${dayjs(kpi.peakDate).format('MM-DD')}）。` : '';
    return {
      headline: `${rLabel}累计消耗 ${fmt(rTotal)}，活跃日均 ${fmt(kpi.dailyAvg)}；`,
      advice: `${peakInfo}当前剩余可用 ${fmt(kpi.effectiveRemainingCredits)}，${kpi.projectedExhaustDate ? `预计 ${kpi.projectedExhaustDate} 用完。` : `预计周期末结余 ${fmt(Math.max(0, kpi.projectedSurplus))}。`}`,
      tone: kpi.isPoolConstrained ? ('danger' as const) : kpi.projectedExhaustDate ? ('warn' as const) : ('ok' as const),
    };
  }

  const tokStr = formatTokens(kpi.todayTokens);
  const parts: string[] = [`今日已用 ${fmt(kpi.todayCredits)}（处理 ${tokStr} Token）`];

  if (sameTimeVsYesterdayPct.value !== null) {
    const pct = Math.round(sameTimeVsYesterdayPct.value);
    if (pct > 5) parts.push(`比昨天同一时间多花 ${pct}%`);
    else if (pct < -5) parts.push(`比昨天同一时间省了 ${Math.abs(pct)}%`);
    else parts.push(`与昨天同一时间持平`);
  }

  let advice = '';
  let tone: 'ok' | 'warn' | 'danger' = 'ok';

  if (kpi.isPoolConstrained && kpi.orgPool) {
    tone = 'danger';
    advice = `团队共享池已用 ${kpi.orgPool.usage_percentage}%（仅剩 ${fmt(kpi.orgPool.remaining_value)}），当前实际可用受团队池限制。`;
  } else if (kpi.projectedExhaustDate) {
    tone = kpi.burnRate > 1.5 ? 'danger' : 'warn';
    advice = `按近 7 天工作日速度（安全线的 ${kpi.burnRate.toFixed(1)} 倍），预计 ${kpi.projectedExhaustDate} 用完，建议日常改用轻量模型。`;
  } else {
    tone = 'ok';
    advice = `配速健康，预计本周期末还可结余约 ${fmt(Math.max(0, kpi.projectedSurplus))}，可放心使用。`;
  }

  return {
    headline: `${parts.join('，')}。`,
    advice,
    tone,
  };
});

async function loadData(range = activeRange.value, forceFetch = true) {
  loading.value = true;
  errorMsg.value = '';
  isAuthError.value = false;

  try {
    if (!dashboard.value) {
      const cached = await sendToBackground('qoder-get-cached', { range });
      if (cached?.data) {
        dashboard.value = cached.data;
      }
      if (cached?.settings) {
        autoRefreshStr.value = String(cached.settings.autoRefreshMinutes ?? 15);
        displayCurrency.value = cached.settings.currency ?? 'credits';
        numberUnit.value = cached.settings.numberUnit ?? 'en';
      }
    }

    if (!forceFetch) {
      loading.value = false;
      return;
    }

    const res = await sendToBackground('qoder-fetch-dashboard', {
      range,
      includeHeatmap: true,
    });

    if (res?.success && res.data) {
      dashboard.value = res.data;
      if (fetchDoneTimer) clearTimeout(fetchDoneTimer);
      justFetched.value = true;
      fetchDoneTimer = setTimeout(() => {
        justFetched.value = false;
        fetchDoneTimer = null;
      }, 1100);
    } else {
      errorMsg.value = res?.error || '抓取数据失败';
      isAuthError.value = Boolean(res?.isAuthError);
    }
  } catch (err: any) {
    errorMsg.value = err?.message || '请求扩展后台失败';
  } finally {
    loading.value = false;
  }
}

watch(activeRange, (next) => {
  if (next === 'yesterday') {
    selectedDay.value = 'yesterday';
    if (activeTab.value === 'daily' || activeTab.value === 'burndown') {
      activeTab.value = 'today-detail';
    }
  } else if (next === 'day-before') {
    selectedDay.value = 'day-before';
    if (activeTab.value === 'daily' || activeTab.value === 'burndown') {
      activeTab.value = 'today-detail';
    }
  } else {
    selectedDay.value = 'today';
  }
  loadData(next, true);
});

function handleOpenLogin() {
  sendToBackground('qoder-open-login');
}

function handleOpenFullDashboard() {
  browser.tabs.create({ url: browser.runtime.getURL('/options.html') });
}

function formatNum(val: number | undefined, decimals = 0): string {
  if (val === undefined || !Number.isFinite(val)) return '0';
  // KPI 卡片空间紧凑：积分模式只出数字，货币模式带符号
  if (displayCurrency.value === 'credits') {
    return decimals > 0 ? val.toFixed(decimals) : String(Math.round(val));
  }
  return formatCredits(val, displayCurrency.value, decimals > 0 ? decimals : undefined);
}

/** 按当前单位格式化积分（带符号） */
function fmt(credits: number, decimals?: number): string {
  return formatCredits(credits, displayCurrency.value, decimals);
}

async function cycleCurrency() {
  const order: DisplayCurrency[] = ['credits', 'usd', 'cny'];
  const prev = displayCurrency.value;
  const idx = order.indexOf(prev);
  const next = order[(idx + 1) % order.length] ?? 'credits';
  displayCurrency.value = next;
  try {
    await sendToBackground('qoder-update-settings', { currency: next });
  } catch {
    displayCurrency.value = prev;
    triggerToast('切换货币单位失败，已恢复原设置', 'error');
  }
}

function formatTokens(tokens: number): string {
  if (numberUnit.value === 'zh') {
    if (tokens >= 100_000_000) return `${(tokens / 100_000_000).toFixed(2)}亿`;
    if (tokens >= 10_000) return `${(tokens / 10_000).toFixed(1)}万`;
    return String(tokens);
  }
  if (tokens >= 1_000_000_000) return `${(tokens / 1_000_000_000).toFixed(2)}B`;
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`;
  return String(tokens);
}

function formatDuration(beginAt: number, finishAt: number): string {
  const sec = Math.max(0, Math.round((finishAt - beginAt) / 1000));
  if (sec < 60) return '<1min';
  return `${Math.round(sec / 60)}min`;
}

const dailyChartPoints = computed<ChartPoint[]>(() => {
  if (!dashboard.value) return [];
  return dashboard.value.dailySeries.map((d) => ({
    label: d.shortDate,
    subLabel: d.date,
    value: d.credits,
    calls: d.messageCount,
    cost: d.referenceCost,
    isHighlight: d.isToday,
  }));
});

const HOUR_MS = 60 * 60 * 1000;
const ROLLING_HOURS = 24;

// 滚动 24 小时窗口：合并近三日明细，按小时分桶（跨零点连续，不按自然日切分）
const rollingWindowStart = computed(() => dayjs().startOf('hour').valueOf() - (ROLLING_HOURS - 1) * HOUR_MS);

const rollingHistories = computed(() => {
  const snaps = dashboard.value?.daySnapshots;
  if (!snaps) return dashboard.value?.todayHistories ?? [];
  return [...snaps['day-before'].histories, ...snaps.yesterday.histories, ...snaps.today.histories];
});

// 观测视图（默认近 24 小时，支持切换今天 / 昨天 / 前天）
const obsHistories = computed(() => {
  if (obsWindow.value === '24h') {
    const cutoff = Date.now() - 24 * HOUR_MS;
    const in24h = rollingHistories.value.filter((h) => (h.begin_at || h.time || 0) >= cutoff);
    // 若最近 24h 无记录但近 3 天有记录，优雅展示最近 24h 内所有记录或今日记录
    return in24h.length > 0 ? in24h : (dashboard.value?.daySnapshots?.today?.histories ?? []);
  }
  return dashboard.value?.daySnapshots?.[obsWindow.value]?.histories ?? [];
});

const obsWindowLabel = computed(() => {
  const map: Record<string, string> = {
    '24h': '近 24 小时',
    today: '今天',
    yesterday: '昨天',
    'day-before': '前天',
    week: '本周',
    'last-week': '上周',
    month: '本月',
    'last-month': '上月',
    '7d': '近 7 天',
    '30d': '近 30 天',
    '60d': '近 60 天',
    '90d': '近 90 天',
  };
  return map[globalScope.value] ?? '近 24 小时';
});

const isObsMultiDay = computed(
  () => !['24h', 'today', 'yesterday', 'day-before'].includes(globalScope.value),
);

function buildRollingBuckets(startMs: number) {
  const buckets = Array.from({ length: ROLLING_HOURS }, (_, idx) => ({
    startMs: startMs + idx * HOUR_MS,
    credits: 0,
    calls: 0,
  }));
  for (const h of rollingHistories.value) {
    const ts = h.begin_at || h.time;
    const idx = Math.floor((ts - startMs) / HOUR_MS);
    const b = buckets[idx];
    if (!b) continue;
    b.credits += Number(h.credits) || 0;
    b.calls += 1;
  }
  return buckets;
}

const hourlyChartPoints = computed<ChartPoint[]>(() => {
  let cumulative = 0;
  const currentHourStart = dayjs().startOf('hour').valueOf();
  return buildRollingBuckets(rollingWindowStart.value).map((b) => {
    cumulative += b.credits;
    return {
      label: dayjs(b.startMs).format('HH:00'),
      subLabel: `${dayjs(b.startMs).format('MM-DD')} ${dayjs(b.startMs).format('HH:00')}`,
      value: b.credits,
      secondaryValue: cumulative,
      calls: b.calls,
      isHighlight: b.startMs === currentHourStart,
    };
  });
});

const yesterdayHourlyComparePoints = computed<ChartPoint[]>(() => {
  let cumulative = 0;
  return buildRollingBuckets(rollingWindowStart.value - ROLLING_HOURS * HOUR_MS).map((b) => {
    cumulative += b.credits;
    return {
      label: dayjs(b.startMs).format('HH:00'),
      value: b.credits,
      secondaryValue: cumulative,
      calls: b.calls,
    };
  });
});

/** 全局小时基线：无同刻历史时的兜底（按每天 10 个工作小时折算） */
const globalHourBaseline = computed(() => {
  const k = dashboard.value?.kpi;
  if (!k) return 1;
  return Math.max(1, (k.workdayAvg7d || k.dailyAvg || 10) / 10);
});

/** 1 日口径基线：优先近 7 日工作日均值 */
const dayBaseline = computed(() => {
  const k = dashboard.value?.kpi;
  if (!k) return 0;
  return k.workdayAvg7d || k.dailyAvg || 0;
});

/** 任务口径基线：单次调用消耗中位数 */
const taskBaseline = computed(() => computeTaskBaseline(rollingHistories.value));

const rateBaselineCtx = computed(() => ({
  basis: rateBaselineBasis.value,
  globalHourBaseline: globalHourBaseline.value,
  taskBaseline: taskBaseline.value,
  dayBaseline: dayBaseline.value || globalHourBaseline.value * 24,
}));

/** 每日倍率 = 当日消耗 ÷ 近 7 日工作日均值；今日未走完的部分按已过时间外推 */
const dailyRatePoints = computed(() => {
  const k = dashboard.value?.kpi;
  if (!k) return [];
  const base = k.workdayAvg7d || k.dailyAvg || 1;
  const dayElapsed = Math.min(1, (dayjs().hour() * 60 + dayjs().minute()) / 1440);
  return (dashboard.value?.dailySeries ?? []).map((d) => {
    const credits = d.isToday ? extrapolatePartial(d.credits, dayElapsed) : d.credits;
    return { rate: credits / 24, multiplier: credits / base };
  });
});

/** 滚动 24h 逐小时倍率 = 每小时消耗 ÷ 所选口径基线 */
const hourlyRatePoints = computed(() => {
  const series = buildHourlyRateSeries(
    rollingHistories.value,
    rollingWindowStart.value,
    ROLLING_HOURS,
    rateBaselineCtx.value,
  );
  const elapsed = dayjs().minute() / 60;
  return series.map((p, i) => ({
    rate: i === series.length - 1 ? extrapolatePartial(p.rate, elapsed) : p.rate,
    multiplier: i === series.length - 1 ? extrapolatePartial(p.multiplier, elapsed) : p.multiplier,
  }));
});

const availableSources = computed(() => {
  if (!activeDaySnapshot.value) return [];
  return Array.from(new Set(activeDaySnapshot.value.histories.map((h) => h.source || 'Other')));
});

const availableModels = computed(() => {
  if (!activeDaySnapshot.value) return [];
  return Array.from(new Set(activeDaySnapshot.value.histories.map((h) => h.model_category || 'Unknown')));
});

const sourceSelectOptions = computed(() => [
  { value: 'ALL', label: '全部来源', icon: 'i-lucide-layers' },
  ...availableSources.value.map((s) => ({ value: s, label: s, icon: 'i-lucide-terminal' })),
]);

const modelSelectOptions = computed(() => [
  { value: 'ALL', label: '全部模型', icon: 'i-lucide-cpu' },
  ...availableModels.value.map((m) => ({ value: m, label: m, icon: 'i-lucide-sparkles' })),
]);

function toggleHistorySort(key: 'time' | 'duration' | 'tokens' | 'credits') {
  if (historySortKey.value === key) {
    historySortDir.value = historySortDir.value === 'desc' ? 'asc' : 'desc';
  } else {
    historySortKey.value = key;
    historySortDir.value = 'desc';
  }
}

function toggleHistoryRow(businessId: string) {
  expandedHistoryId.value = expandedHistoryId.value === businessId ? null : businessId;
}

async function copyHistoryDetail(item: QoderDashboardData['todayHistories'][number]) {
  const text = [
    `时间: ${dayjs(item.begin_at || item.time).format('YYYY-MM-DD HH:mm:ss')}`,
    `模型: ${item.model_category} (${item.source})`,
    `操作: ${item.operation || item.kind || '—'}`,
    `消耗: ${fmt(item.credits, 2)} · Tokens: ${formatTokens(item.total_tokens || 0)}`,
    `会话: ${item.session_id || '—'}`,
    item.anomalyReason ? `异常: ${item.anomalyReason}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  try {
    await navigator.clipboard.writeText(text);
    triggerToast('已复制该条调用明细', 'success');
  } catch {
    triggerToast('复制失败，请检查剪贴板权限', 'error');
  }
}

const filteredHistories = computed(() => {
  if (!activeDaySnapshot.value) return [];
  const q = searchQuery.value.trim().toLowerCase();
  const list = activeDaySnapshot.value.histories.filter((h) => {
    if (onlyAnomaly.value && !h.isAnomaly) return false;
    if (sourceFilter.value !== 'ALL' && (h.source || 'Other') !== sourceFilter.value) return false;
    if (modelFilter.value !== 'ALL' && (h.model_category || 'Unknown') !== modelFilter.value) return false;
    if (q) {
      const hay = `${h.session_id} ${h.model_category} ${h.source} ${h.operation || ''} ${h.anomalyReason || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const dir = historySortDir.value === 'desc' ? -1 : 1;
  return [...list].sort((a, b) => {
    if (historySortKey.value === 'credits') return ((a.credits || 0) - (b.credits || 0)) * dir;
    if (historySortKey.value === 'tokens') return ((a.total_tokens || 0) - (b.total_tokens || 0)) * dir;
    if (historySortKey.value === 'duration') {
      const da = Math.max(0, (a.finish_at || 0) - (a.begin_at || 0));
      const db = Math.max(0, (b.finish_at || 0) - (b.begin_at || 0));
      return (da - db) * dir;
    }
    return ((a.begin_at || a.time || 0) - (b.begin_at || b.time || 0)) * dir;
  });
});

function drillToSession(sessionId: string) {
  searchQuery.value = sessionId.slice(0, 8);
  activeTab.value = 'today-detail';
  detailViewMode.value = 'list';
  if (searchPulseTimer) clearTimeout(searchPulseTimer);
  searchPulse.value = true;
  searchPulseTimer = setTimeout(() => {
    searchPulse.value = false;
    searchPulseTimer = null;
  }, 700);
}

function drillToModelFilter(modelName: string) {
  modelFilter.value = modelName;
  sourceFilter.value = 'ALL';
  searchQuery.value = '';
  activeTab.value = 'today-detail';
  detailViewMode.value = 'list';
}

function drillToSourceFilter(sourceName: string) {
  sourceFilter.value = sourceName;
  modelFilter.value = 'ALL';
  searchQuery.value = '';
  activeTab.value = 'today-detail';
  detailViewMode.value = 'list';
}

const compareDaySnapshot = computed<QoderDaySnapshot | null>(() => {
  const snaps = dashboard.value?.daySnapshots;
  if (!snaps) return null;
  if (selectedDay.value === 'today') return snaps.yesterday ?? null;
  if (selectedDay.value === 'yesterday') return snaps['day-before'] ?? null;
  return null;
});

const commandItems = computed<CommandItem[]>(() => {
  const items: CommandItem[] = [
    {
      id: 'act-refresh',
      group: '快捷操作',
      label: '立即刷新数据',
      hint: freshnessLabel.value || '抓取最新 Qoder 用量',
      icon: 'i-lucide-refresh-cw',
      kbd: 'R',
      keywords: 'refresh reload sync 抓取 同步',
      onSelect: () => loadData(activeRange.value, true),
    },
    {
      id: 'act-share-card',
      group: '快捷操作',
      label: '导出高清可视化战报图片 (PNG / Markdown)',
      icon: 'i-lucide-image',
      keywords: 'share png image report 战报 截图 周报',
      onSelect: () => {
        shareCardOpen.value = true;
      },
    },
    {
      id: 'act-copy-md',
      group: '快捷操作',
      label: '复制 Markdown 效能战报',
      icon: 'i-lucide-file-text',
      keywords: 'markdown copy digest 战报 周报',
      onSelect: copyWeeklyDigest,
    },
    {
      id: 'act-currency',
      group: '快捷操作',
      label: '切换显示货币单位',
      hint: displayCurrency.value === 'credits' ? '当前 Credits' : displayCurrency.value === 'usd' ? '当前 $ USD' : '当前 ¥ CNY',
      icon: 'i-lucide-coins',
      kbd: 'C',
      keywords: 'currency usd cny credits 货币 单位',
      onSelect: cycleCurrency,
    },
    {
      id: 'act-pace',
      group: '快捷操作',
      label: '切换日预算配速（省流 / 均衡 / 冲刺）',
      hint: budgetPaceMode.value === 'eco' ? '当前 省流 0.7x' : budgetPaceMode.value === 'sprint' ? '当前 冲刺 1.3x' : '当前 均衡 1.0x',
      icon: 'i-lucide-target',
      keywords: 'budget pace eco sprint 预算 配速 省流 冲刺',
      onSelect: cycleBudgetPace,
    },
    {
      id: 'act-privacy',
      group: '快捷操作',
      label: privacyMode.value ? '关闭隐私脱敏模式' : '开启隐私脱敏模式',
      icon: privacyMode.value ? 'i-lucide-eye' : 'i-lucide-eye-off',
      kbd: 'P',
      keywords: 'privacy blur hide 隐私 脱敏',
      onSelect: () => {
        privacyMode.value = !privacyMode.value;
      },
    },
    {
      id: 'act-theme',
      group: '快捷操作',
      label: isDark.value ? '切换至浅色主题' : '切换至深色主题',
      icon: isDark.value ? 'i-lucide-sun' : 'i-lucide-moon',
      keywords: 'theme dark light 主题 深色 浅色',
      onSelect: () => toggleDark(),
    },
    {
      id: 'act-export-csv',
      group: '快捷操作',
      label: '导出当前日期 CSV 明细',
      icon: 'i-lucide-download',
      keywords: 'csv export excel 导出',
      onSelect: exportTodayCsv,
    },
    {
      id: 'act-export-json',
      group: '快捷操作',
      label: '导出完整 JSON 快照',
      icon: 'i-lucide-file-json',
      keywords: 'json export snapshot 快照',
      onSelect: exportSnapshotJson,
    },
    ...(props.mode !== 'full'
      ? [
          {
            id: 'act-full',
            group: '快捷操作',
            label: '打开全屏看板与多账号设置',
            icon: 'i-lucide-maximize-2',
            keywords: 'full options settings 全屏 设置',
            onSelect: handleOpenFullDashboard,
          },
        ]
      : []),
  ];

  // 11 个分析面板
  for (const tab of chartTabOptions) {
    items.push({
      id: `tab-${tab.value}`,
      group: '跳转视图面板',
      label: tab.label,
      hint: activeTab.value === tab.value ? '当前所在' : '切换面板',
      icon: 'i-lucide-layout-dashboard',
      keywords: `tab panel ${tab.value} ${tab.label}`,
      onSelect: () => {
        if (!isTabVisible(tab.value)) toggleTabVisibility(tab.value);
        activeTab.value = tab.value;
      },
    });
  }

  // 时间范围
  for (const r of timeRangeOptions) {
    items.push({
      id: `range-${r.value}`,
      group: '切换时间范围',
      label: r.label,
      hint: activeRange.value === r.value ? '当前区间' : undefined,
      icon: 'i-lucide-calendar-range',
      keywords: `range time ${r.value} ${r.label}`,
      onSelect: () => {
        activeRange.value = r.value;
      },
    });
  }

  // 多账号切换
  const currentId = dashboard.value?.user?.id;
  for (const acc of savedAccounts.value.filter((a) => a.hasSavedSession && a.userId !== currentId)) {
    items.push({
      id: `acc-${acc.userId}`,
      group: '切换托管账号',
      label: acc.name,
      hint: `余 ${fmt(acc.effectiveRemainingCredits)}`,
      icon: 'i-lucide-arrow-left-right',
      keywords: `account switch ${acc.name} ${acc.email}`,
      onSelect: () => switchAccountById(acc.userId),
    });
  }

  // 今日高耗能会话直达
  for (const ses of (activeDaySnapshot.value?.topSessions ?? []).slice(0, 5)) {
    items.push({
      id: `ses-${ses.sessionId}`,
      group: '穿透高耗会话',
      label: `会话 #${ses.shortId}`,
      hint: `${fmt(ses.credits)} · ${ses.calls} 次`,
      icon: 'i-lucide-flame',
      keywords: `session ${ses.sessionId} ${ses.models.join(' ')}`,
      onSelect: () => drillToSession(ses.sessionId),
    });
  }

  return items;
});

function jumpToDay(day: DayOffsetKey) {
  selectedDay.value = day;
  if (activeTab.value === 'daily' || activeTab.value === 'burndown' || activeTab.value === 'heatmap' || activeTab.value === 'insights') {
    activeTab.value = 'today-detail';
  }
}

function exportTodayCsv() {
  if (!activeDaySnapshot.value) return;
  const rows = [
    ['时间', '耗时', '来源', '操作', '模型', '状态', 'Credits', 'Tokens'].join(','),
    ...activeDaySnapshot.value.histories.map((item) =>
      [
        dayjs(item.begin_at || item.time).format('YYYY-MM-DD HH:mm:ss'),
        formatDuration(item.begin_at, item.finish_at),
        item.source,
        item.operation,
        item.model_category,
        item.kind,
        item.credits,
        item.total_tokens,
      ].join(','),
    ),
  ];
  const blob = new Blob(['\uFEFF' + rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `qoder-usage-${activeDaySnapshot.value.date}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  triggerToast(`已导出 ${activeDaySnapshot.value.label} CSV 明细`, 'success');
}

function exportSnapshotJson() {
  if (!dashboard.value) return;
  const blob = new Blob([JSON.stringify(dashboard.value, null, 2)], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `qoder-snapshot-${dayjs().format('YYYY-MM-DD-HHmm')}.json`;
  a.click();
  URL.revokeObjectURL(url);
  triggerToast('已导出 JSON 完整快照', 'success');
}

watch(selectedDay, () => {
  if (modelFilter.value !== 'ALL' && !availableModels.value.includes(modelFilter.value)) {
    modelFilter.value = 'ALL';
  }
  if (sourceFilter.value !== 'ALL' && !availableSources.value.includes(sourceFilter.value)) {
    sourceFilter.value = 'ALL';
  }
});

function handleStorageChanged(changes: Record<string, { oldValue?: any; newValue?: any }>, areaName: string) {
  if (areaName !== 'local') return;
  if (changes.qoder_active_alert) {
    activeAlert.value = changes.qoder_active_alert.newValue ?? null;
  }
  if (changes.qoder_account_snapshots?.newValue) {
    const map = changes.qoder_account_snapshots.newValue as Record<string, QoderAccountSnapshot>;
    savedAccounts.value = Object.values(map).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  if (changes.qoder_dashboard_cache?.newValue?._latest) {
    const latest = changes.qoder_dashboard_cache.newValue._latest as QoderDashboardData;
    if (latest.user?.id && latest.user.id !== dashboard.value?.user?.id) {
      dashboard.value = latest;
    }
  }
  if (!changes.qoder_settings?.newValue) return;
  const next = changes.qoder_settings.newValue;
  const old = changes.qoder_settings.oldValue;
  if (next.currency) displayCurrency.value = next.currency;
  if (next.numberUnit) numberUnit.value = next.numberUnit;
  if (next.burnRateAlertMultiplier !== undefined) alertMultiplier.value = Number(next.burnRateAlertMultiplier) || 3;
  if (next.safeSpendBasis) safeSpendBasis.value = next.safeSpendBasis;
  if (next.rateBaselineBasis) rateBaselineBasis.value = next.rateBaselineBasis;
  if (next.budgetPaceMode) budgetPaceMode.value = next.budgetPaceMode;
  if (next.customDailyBudget !== undefined) customDailyBudget.value = Number(next.customDailyBudget) || 0;
  if (Array.isArray(next.visibleTabs)) visibleTabs.value = next.visibleTabs as ChartTabKey[];
  if (next.autoRefreshMinutes !== undefined) {
    autoRefreshStr.value = String(next.autoRefreshMinutes);
  }
  if (next.dayStartHour !== undefined && next.dayStartHour !== old?.dayStartHour) {
    loadData(activeRange.value, true);
  }
}

async function dismissAlert() {
  if (!activeAlert.value) return;
  const next = { ...activeAlert.value, dismissedAt: Date.now() };
  activeAlert.value = next;
  await browser.storage.local.set({ qoder_active_alert: next });
}

async function copyWeeklyDigest() {
  if (!dashboard.value) return;
  const d = dashboard.value;
  const k = d.kpi;
  const f = d.finops;
  const a = d.analytics;
  const cny = k.rangeTotalCredits * 0.0132 * 7.25;
  const lines = [
    `### Qoder AI 效能战报 (${dayjs().format('YYYY-MM-DD')})`,
    `- **算力消耗**：今日 ${fmt(k.todayCredits)} · 区间累计 ${fmt(k.rangeTotalCredits)}（约 ¥${cny.toFixed(1)}）`,
    `- **有效余量**：${fmt(k.effectiveRemainingCredits)}（日安全线 ${fmt(k.remainingDailyAvg)}/工作日 · 距重置 ${f?.resetCountdownText ?? '—'}）`,
    f
      ? `- **健康与节奏**：综合健康分 **${f.healthScore}/100**（${f.healthLabel} · 短板：${
          f.healthBreakdown.find((p) => p.key === f.weakestHealthKey)?.label ?? '—'
        }） · ACWR **${f.acwr.toFixed(1)}x**`
      : '',
    a
      ? `- **代码产出 ROI**：AI 建议 ${a.suggestedLines} 行 → 采纳 ${a.acceptedLines} 行（**${a.acceptanceRate.toFixed(1)}%**） → Git 落袋 ${a.committedAiLines} 行（提交转化 **${a.commitConversionRate.toFixed(1)}%** · AI 占比 ${a.aiShareRate.toFixed(1)}%）`
      : '',
    a && a.committedAiLines > 0
      ? `- **单位经济性**：每百行有效提交 **¥${a.cnyPer100CommittedLines.toFixed(2)}**（每元产出 ${Math.round(a.committedLinesPerCny)} 行）`
      : '',
  ].filter(Boolean);

  try {
    await navigator.clipboard.writeText(lines.join('\n'));
    if (copyDoneTimer) clearTimeout(copyDoneTimer);
    copiedDigest.value = true;
    copyDoneTimer = setTimeout(() => {
      copiedDigest.value = false;
      copyDoneTimer = null;
    }, 1200);
    triggerToast('已复制 Markdown 效能战报到剪贴板', 'success');
  } catch {
    triggerToast('剪贴板复制失败，请检查页面权限', 'error');
  }
}

function handleScrollCheck() {
  const top = Math.max(window.scrollY || 0, document.body.scrollTop || 0, document.documentElement.scrollTop || 0);
  isScrolled.value = top > 6;
}

function handleKeyboardShortcuts(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    commandOpen.value = !commandOpen.value;
    return;
  }
  if (commandOpen.value) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const target = e.target as HTMLElement | null;
  if (
    target &&
    (target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable)
  ) {
    return;
  }
  if (e.key === '[' || e.key === ']') {
    const list = visibleChartTabOptions.value.map((o) => o.value);
    if (list.length <= 1) return;
    const idx = list.indexOf(activeTab.value);
    const delta = e.key === ']' ? 1 : -1;
    const nextIdx = (idx + delta + list.length) % list.length;
    activeTab.value = list[nextIdx]!;
    e.preventDefault();
  } else if (e.key === 'r' || e.key === 'R') {
    if (!loading.value) loadData(activeRange.value, true);
  } else if (e.key === 'c' || e.key === 'C') {
    cycleCurrency();
  } else if (e.key === 'p' || e.key === 'P') {
    privacyMode.value = !privacyMode.value;
  }
}

onMounted(async () => {
  loadData(activeRange.value, true);
  browser.storage.onChanged.addListener(handleStorageChanged);
  window.addEventListener('scroll', handleScrollCheck, { passive: true });
  document.body.addEventListener('scroll', handleScrollCheck, { passive: true });
  window.addEventListener('keydown', handleKeyboardShortcuts);
  freshnessInterval = setInterval(() => {
    nowTick.value = Date.now();
  }, 30_000);
  const res = await browser.storage.local.get(['qoder_active_alert', 'qoder_settings', 'qoder_account_snapshots']);
  if (res.qoder_active_alert) activeAlert.value = res.qoder_active_alert as QoderAlertState;
  if (res.qoder_account_snapshots) {
    const map = res.qoder_account_snapshots as Record<string, QoderAccountSnapshot>;
    savedAccounts.value = Object.values(map).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  const savedSettings = res.qoder_settings as Partial<QoderSettings> | undefined;
  if (savedSettings?.burnRateAlertMultiplier) {
    alertMultiplier.value = Number(savedSettings.burnRateAlertMultiplier) || 3;
  }
  if (savedSettings?.safeSpendBasis) safeSpendBasis.value = savedSettings.safeSpendBasis;
  if (savedSettings?.rateBaselineBasis) rateBaselineBasis.value = savedSettings.rateBaselineBasis;
  if (savedSettings?.budgetPaceMode) budgetPaceMode.value = savedSettings.budgetPaceMode;
  if (savedSettings?.customDailyBudget !== undefined) customDailyBudget.value = Number(savedSettings.customDailyBudget) || 0;
  if (Array.isArray(savedSettings?.visibleTabs)) visibleTabs.value = savedSettings.visibleTabs;
});

onUnmounted(() => {
  browser.storage.onChanged.removeListener(handleStorageChanged);
  window.removeEventListener('scroll', handleScrollCheck);
  document.body.removeEventListener('scroll', handleScrollCheck);
  window.removeEventListener('keydown', handleKeyboardShortcuts);
  if (toastTimer) clearTimeout(toastTimer);
  if (fetchDoneTimer) clearTimeout(fetchDoneTimer);
  if (copyDoneTimer) clearTimeout(copyDoneTimer);
  if (searchPulseTimer) clearTimeout(searchPulseTimer);
  if (todayFlashTimer) clearTimeout(todayFlashTimer);
  if (remainingFlashTimer) clearTimeout(remainingFlashTimer);
  if (freshnessInterval) clearInterval(freshnessInterval);
});
</script>

<template>
  <TooltipProvider :delay-duration="280" :skip-delay-duration="450">
    <Toast :show="toastVisible" :message="toastMessage" :type="toastType" />
    <div
      class="qoder-shell transition-colors duration-200"
      :class="[
        isDark ? 'bg-[#100e24] text-slate-100' : 'bg-[#f4f5f9] text-slate-900',
        mode === 'popup'
          ? 'w-full p-3'
          : mode === 'sidepanel'
            ? 'w-full min-h-screen p-3'
            : 'w-full max-w-6xl mx-auto p-6',
      ]"
    >
      <!-- 顶部标题栏（滚动感知吸顶毛玻璃） -->
      <header
        class="sticky top-0 z-30 flex items-center justify-between gap-2 mb-2 py-1 -mx-3 px-3 transition-[background-color,border-color,box-shadow] duration-[180ms] ease-[var(--motion-ease-out)] border-b"
        :class="
          isScrolled
            ? isDark
              ? 'bg-[#100e24]/85 backdrop-blur-xl border-white/[0.08] shadow-[0_4px_16px_rgba(0,0,0,0.28)]'
              : 'bg-[#f4f5f9]/85 backdrop-blur-xl border-black/[0.06] shadow-[0_4px_14px_rgba(0,0,0,0.06)]'
            : 'bg-transparent border-transparent'
        "
      >
        <div class="flex items-center gap-2 min-w-0 overflow-hidden">
          <img
            src="/icon/48.png"
            class="w-7 h-7 rounded-lg shrink-0 shadow-sm"
            alt="Qoder"
          />
          <h1 class="text-sm font-bold tracking-tight shrink-0">
            {{ mode === 'full' ? 'Qoder 使用统计' : 'Qoder' }}
          </h1>
          <DropdownMenu
            v-if="dashboard?.user || savedAccounts.length > 0"
            :groups="accountMenuGroups"
            align="start"
          >
            <template #trigger>
              <button
                type="button"
                class="group inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full apple-pressable cursor-pointer border min-w-0"
                :class="[
                  mode === 'full' ? 'max-w-[200px]' : 'max-w-[145px]',
                  isDark
                    ? 'bg-[#1d1a3f] text-indigo-300 border-indigo-500/25 hover:bg-[#25214f]'
                    : 'bg-white text-indigo-700 border-slate-200 hover:bg-slate-50',
                ]"
              >
                <span
                  :class="savedAccounts.filter((a) => a.hasSavedSession).length > 1 ? 'i-lucide-users' : 'i-lucide-user'"
                  class="w-3 h-3 shrink-0"
                />
                <span
                  class="truncate transition-[filter] duration-[220ms] ease-[var(--motion-ease-out)]"
                  :class="privacyMode ? 'blur-[3px] select-none' : ''"
                >
                  {{ dashboard?.user ? (dashboard.user.name || dashboard.user.email) : '账号管理' }}
                  <template v-if="dashboard?.kpi?.orgName"> · {{ dashboard.kpi.orgName }}</template>
                </span>
                <span class="i-lucide-chevron-down w-3 h-3 shrink-0 opacity-70 transition-transform duration-[140ms] ease-[var(--motion-ease-out)] group-data-[state=open]:rotate-180" />
              </button>
            </template>
          </DropdownMenu>
          <Badge v-if="currentStreak > 0" variant="warning" icon="i-lucide-flame" class="shrink-0 font-mono">
            {{ currentStreak }}天
          </Badge>
          <Badge v-if="dashboard?.finops" variant="secondary" icon="i-lucide-timer" class="shrink-0 font-mono hidden md:inline-flex">
            距重置 {{ dashboard.finops.resetCountdownText }}
          </Badge>
        </div>

        <div class="flex items-center gap-1.5 shrink-0">
          <Tooltip content="全局命令面板（⌘K / Ctrl+K）">
            <Button
              variant="secondary"
              size="sm"
              icon="i-lucide-search"
              class="!h-7 !px-2 !rounded-lg !text-[11px] gap-1"
              @click="commandOpen = true"
            >
              <span class="hidden md:inline opacity-70 font-mono text-[10px]">⌘K</span>
            </Button>
          </Tooltip>
          <Tooltip content="切换显示单位：Credits / 美元 / 人民币">
            <Button
              variant="secondary"
              size="sm"
              class="!h-7 !px-2 !rounded-lg font-mono !text-[11px] min-w-[40px]"
              @click="cycleCurrency"
            >
              <Transition name="motion-icon" mode="out-in">
                <span :key="displayCurrency">
                  {{ displayCurrency === 'credits' ? 'CR' : displayCurrency === 'usd' ? '$ USD' : '¥ CNY' }}
                </span>
              </Transition>
            </Button>
          </Tooltip>
          <Tooltip :content="dashboard?.fetchedAt ? `上次同步 ${freshnessLabel}（点击刷新）` : '抓取最新数据'">
            <Button
              :variant="justFetched ? 'success' : 'secondary'"
              size="icon"
              :loading="loading"
              :icon="justFetched ? 'i-lucide-check' : 'i-lucide-refresh-cw'"
              class="!h-7 !w-7 !rounded-lg"
              @click="loadData(activeRange, true)"
            />
          </Tooltip>
          <Tooltip content="切换浅色/深色主题">
            <Button
              variant="secondary"
              size="icon"
              :icon="isDark ? 'i-lucide-sun' : 'i-lucide-moon'"
              class="!h-7 !w-7 !rounded-lg"
              @click="handleThemeToggle"
            />
          </Tooltip>
          <DropdownMenu :groups="moreHeaderMenuGroups" align="end">
            <template #trigger>
              <Button variant="secondary" size="icon" icon="i-lucide-more-horizontal" class="!h-7 !w-7 !rounded-lg" />
            </template>
          </DropdownMenu>

          <DialogRoot v-model:open="helpDialogOpen">
            <DialogContent class="!max-w-lg !p-5 max-h-[85vh] overflow-y-auto">
              <DialogTitle class="text-sm font-bold flex items-center gap-2">
                <span class="i-lucide-book-open-text w-4 h-4 text-indigo-400" />
                指标口径与快捷键说明
              </DialogTitle>
              <DialogDescription class="text-[11px] opacity-70 mt-1">
                所有数据均实时来自 Qoder 账号接口，以下为各数值的具体含义与算法说明。
              </DialogDescription>

              <AccordionRoot
                type="single"
                default-value="token-vs-credits"
                collapsible
                class="w-full rounded-xl border border-black/5 dark:border-white/10 overflow-hidden mt-3 text-xs"
              >
                <AccordionItem value="token-vs-credits" title="1. 为什么 Token 几千万，Credits 只有几十/几千？" icon="i-lucide-cpu">
                  <div class="space-y-1.5 text-[11px] leading-relaxed opacity-85">
                    <p><strong>Token（total_tokens）</strong>：单次请求处理的总上下文长度（系统提示词 + 代码上下文 + 历史对话 + 输出）。Agent 编程每轮都会重传上下文，单次常达 20–30 万 Token，多次累计轻松破千万。</p>
                    <p><strong>Credits（积分）</strong>：Qoder 最终扣费的计价单位。不同模型单价差异很大（如轻量模型约 0.4 cr/次，旗舰模型可达 10–70 cr/次）。</p>
                    <p><strong>汇率折算</strong>：按 1 Credit ≈ $0.0132、1 USD = 7.25 CNY 折算参考金额。</p>
                  </div>
                </AccordionItem>

                <AccordionItem value="kpi-formulas" title="2. 核心指标与安全线怎么算？" icon="i-lucide-layout-grid">
                  <div class="space-y-1.5 text-[11px] leading-relaxed opacity-85">
                    <p><strong>当日消耗 & 同刻环比</strong>：按你设置的「一天从几点开始」累加今日明细 Credits；旁边百分比为「今天截至当前时刻」对比「昨天同一时刻」的公平环比。</p>
                    <p><strong>有效剩余量（同心双环）</strong>：取 min(个人剩余, 团队共享池剩余)。外环为个人剩余%，内环为团队池剩余%，防止个人有余但团队池见底的假象。</p>
                    <p><strong>余下日均 & 燃烧率（Nx）</strong>：安全日均 = 有效剩余 ÷ 周期剩余工作日（跳过周末）。燃烧率 = 近7天活跃工作日日均 ÷ 安全日均，大于 1.0x 表示照当前速度将提前耗尽。</p>
                    <p><strong>资源包子弹图</strong>：青色竖线代表「周期已过时间比例（时序%）」，用于对比消耗是否超前。</p>
                  </div>
                </AccordionItem>

                <AccordionItem value="efficiency-metrics" title="3. 性价比、吞吐速度与异常标红规则" icon="i-lucide-gauge">
                  <div class="space-y-1.5 text-[11px] leading-relaxed opacity-85">
                    <p><strong>tok/cr（性价比）</strong>：模型总 Token ÷ 总 Credits，代表每花 1 积分能买到多少 Token，越高越省钱。</p>
                    <p><strong>tok/s（端到端吞吐）</strong>：总 Token ÷ 接口总耗时（finish_at - begin_at），包含上下文加载与工具调用时间。</p>
                    <p><strong>异常标红</strong>：单次消耗 ≥ 25 Credits，或相邻两次间隔 ≤ 15 秒且均 ≥ 5 Credits（疑似空转连发）时自动标红提醒。</p>
                  </div>
                </AccordionItem>

                <AccordionItem value="shortcuts" title="4. 效率快捷键速查" icon="i-lucide-keyboard">
                  <div class="grid grid-cols-2 gap-2 text-[11px] opacity-85">
                    <div class="flex items-center justify-between gap-2"><span>命令面板</span><Kbd>⌘K / Ctrl+K</Kbd></div>
                    <div class="flex items-center justify-between gap-2"><span>切换上下视图</span><span><Kbd>[</Kbd> <Kbd>]</Kbd></span></div>
                    <div class="flex items-center justify-between gap-2"><span>立即刷新数据</span><Kbd>R</Kbd></div>
                    <div class="flex items-center justify-between gap-2"><span>切换货币单位</span><Kbd>C</Kbd></div>
                    <div class="flex items-center justify-between gap-2"><span>隐私脱敏模式</span><Kbd>P</Kbd></div>
                  </div>
                </AccordionItem>
              </AccordionRoot>

              <div class="flex justify-end mt-4">
                <DialogClose as-child>
                  <Button variant="primary" size="sm">我知道了</Button>
                </DialogClose>
              </div>
            </DialogContent>
          </DialogRoot>
        </div>
      </header>

      <!-- 单一全局时间源 + 自动同步频率（彻底消除两套时间条打架） -->
      <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div class="flex items-center gap-1.5 flex-wrap">
          <SegmentedControl v-model="primaryGlobalScopeModel" :options="primaryGlobalScopeOptions" class="!w-auto !h-[30px]" />
          <Select
            v-model="moreGlobalScopeModel"
            :options="moreGlobalScopeOptions"
            placeholder="更多"
            trigger-class="!h-[30px] !px-2.5 !rounded-[9px] !text-[11px] !w-auto min-w-[68px]"
            :class="!primaryGlobalScopeSet.has(globalScope) ? 'ring-1 ring-indigo-500/50 rounded-[9px]' : ''"
          />
        </div>

        <div class="flex items-center gap-1.5">
          <Select
            :model-value="autoRefreshStr"
            :options="refreshIntervalOptions"
            trigger-class="!h-[30px] !px-2.5 !rounded-full !text-[11px] !w-auto min-w-[66px]"
            @update:model-value="handleAutoRefreshChange"
          />
        </div>
      </div>

      <!-- 未登录或错误提示条 -->
      <Transition name="motion-banner">
        <div v-if="errorMsg" class="mb-3">
          <div class="overflow-hidden">
            <div
              class="motion-error-shake px-3.5 py-2.5 rounded-xl border flex items-center justify-between gap-3 text-xs"
              :class="isDark ? 'bg-amber-500/10 border-amber-500/40 text-amber-200' : 'bg-amber-50 border-amber-200 text-amber-800'"
            >
              <div class="flex items-center gap-2">
                <span class="i-lucide-alert-triangle w-4 h-4 shrink-0 text-amber-400" />
                <span>{{ errorMsg }}</span>
              </div>
              <Button v-if="isAuthError" variant="primary" size="sm" @click="handleOpenLogin">去登录 Qoder</Button>
            </div>
          </div>
        </div>
      </Transition>

      <!-- 首次加载骨架屏 ↔ 6 个核心 KPI 指标卡片（仅非观测页或用户手动展开时显示，避免双层卡片堆叠） -->
      <Transition name="motion-tab" mode="out-in">
        <div
          v-if="loading && !dashboard"
          key="kpi-skeleton"
          class="grid gap-2 mb-3"
          :class="mode === 'sidepanel' ? 'grid-cols-2' : 'grid-cols-3 sm:grid-cols-6'"
        >
          <Skeleton v-for="i in 6" :key="i" class="h-[82px] rounded-xl" />
        </div>

        <div
          v-else
          key="kpi-cards"
          class="grid gap-2 mb-2"
          :class="mode === 'sidepanel' ? 'grid-cols-2' : 'grid-cols-3 sm:grid-cols-6'"
        >
        <!-- 1. 当日消耗（暗座舱降噪：正常态静默，超预算/突增时点亮 + 日预算包络） -->
        <div
          class="relative rounded-xl px-2 py-2 text-center border flex flex-col justify-between cursor-pointer transition-[border-color,background-color] duration-[220ms] hover:border-amber-400/70"
          :class="[
            isTodayElevated
              ? isDark
                ? 'bg-gradient-to-b from-[#2b2019] to-[#171433] border-amber-500/60'
                : 'bg-amber-50/75 border-amber-300'
              : isDark
                ? 'bg-[#171433] border-[#292556]'
                : 'bg-white border-slate-200',
            todayFlash ? 'motion-metric-flash-amber' : '',
          ]"
          @click="activeTab = 'today-trend'"
        >
          <Tooltip content="今日明细 Credits 累加；下方细条为日预算包络进度（点击配速胶囊可切省流/均衡/冲刺）">
            <span class="i-lucide-help-circle w-3 h-3 absolute top-1.5 right-1.5 opacity-45 hover:opacity-100 cursor-help" />
          </Tooltip>
          <div class="flex items-center justify-center gap-1 leading-tight pr-2">
            <span
              class="text-lg font-bold font-mono transition-colors duration-[180ms]"
              :class="todayBudgetPct >= 100 ? 'text-rose-500' : isTodayElevated ? 'text-amber-500' : isDark ? 'text-slate-100' : 'text-slate-900'"
            >
              <RollingNumber :value="formatNum(dashboard?.kpi.todayCredits)" />
            </span>
            <span
              v-if="sameTimeVsYesterdayPct !== null"
              class="text-[10px] font-mono px-1 rounded font-semibold"
              :class="
                sameTimeVsYesterdayPct > 20
                  ? 'bg-amber-500/20 text-amber-600 dark:text-amber-300'
                  : sameTimeVsYesterdayPct < -10
                    ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                    : 'bg-slate-500/15 text-slate-500'
              "
            >
              {{ sameTimeVsYesterdayPct >= 0 ? '+' : '' }}{{ Math.round(sameTimeVsYesterdayPct) }}%
            </span>
          </div>
          <div class="text-[10px] mt-0.5 leading-snug opacity-80 flex items-center justify-center gap-1">
            <span>今日 {{ dashboard?.kpi.todayCalls ?? 0 }} 次</span>
            <button
              v-if="todaySafeRemaining !== null"
              type="button"
              class="apple-pressable px-1 rounded font-mono text-[9px] border-0 cursor-pointer"
              :class="
                todaySafeRemaining < 0
                  ? 'bg-rose-500/18 text-rose-400'
                  : isDark
                    ? 'bg-white/[0.08] text-slate-300 hover:bg-white/[0.14]'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              "
              :title="`当前日预算配速：${budgetPaceMode === 'eco' ? '省流 0.7x' : budgetPaceMode === 'sprint' ? '冲刺 1.3x' : '均衡 1.0x'}（点击切换）`"
              @click.stop="cycleBudgetPace"
            >
              {{ todaySafeRemaining < 0 ? `超${formatNum(Math.abs(todaySafeRemaining))}` : `可烧${formatNum(todaySafeRemaining)}` }}
            </button>
          </div>
          <div v-if="dailyBudgetTarget > 0" class="w-full h-1 rounded-full overflow-hidden my-0.5" :class="isDark ? 'bg-white/[0.08]' : 'bg-slate-200'">
            <div
              class="h-full w-full rounded-full origin-left transition-[transform,background-color] duration-[320ms] ease-[var(--motion-ease-out)]"
              :class="todayBudgetPct >= 100 ? 'bg-rose-500' : todayBudgetPct >= 80 ? 'bg-amber-400' : 'bg-indigo-400'"
              :style="{ transform: `scaleX(${Math.min(100, Math.max(0, todayBudgetPct)) / 100})` }"
            />
          </div>
          <div v-if="dashboard?.daySnapshots" class="text-[10px] opacity-70 font-mono leading-snug">
            <button class="apple-pressable inline-block hover:text-amber-500 underline decoration-dotted cursor-pointer bg-transparent border-0 p-0 text-inherit font-inherit" @click.stop="jumpToDay('yesterday')">
              昨{{ formatNum(dashboard.daySnapshots.yesterday.credits) }}
            </button>
            ·
            <button class="apple-pressable inline-block hover:text-amber-500 underline decoration-dotted cursor-pointer bg-transparent border-0 p-0 text-inherit font-inherit" @click.stop="jumpToDay('day-before')">
              前{{ formatNum(dashboard.daySnapshots['day-before'].credits) }}
            </button>
          </div>
        </div>

        <!-- 2. 有效剩余量（同心双环 + 燃尽 Sparkline） -->
        <div
          class="relative rounded-xl px-2 py-2 text-center border flex flex-col justify-between cursor-pointer transition-[border-color,background-color] duration-[220ms] hover:border-sky-400/70"
          :class="[
            dashboard?.kpi.isPoolConstrained || (dashboard?.kpi.orgPool?.usage_percentage ?? 0) >= 90
              ? isDark
                ? 'bg-[#261626] border-rose-500/50'
                : 'bg-rose-50/70 border-rose-300'
              : isDark
                ? 'bg-[#171433] border-[#292556]'
                : 'bg-white border-slate-200',
            remainingFlash ? 'motion-metric-flash-sky' : '',
          ]"
          @click="activeTab = 'burndown'"
        >
          <Tooltip content="真实有效可用额度 = min(个人剩余, 团队共享池剩余)；外环个人%，内环团队池%">
            <span class="i-lucide-help-circle w-3 h-3 absolute top-1.5 right-1.5 opacity-45 hover:opacity-100 cursor-help" />
          </Tooltip>
          <div class="flex items-center justify-center gap-1 pr-2">
            <svg viewBox="0 0 28 28" class="w-5 h-5 -rotate-90 shrink-0">
              <circle cx="14" cy="14" r="11" fill="none" :stroke="isDark ? '#262152' : '#e0f2fe'" stroke-width="2.5" />
              <circle
                cx="14"
                cy="14"
                r="11"
                fill="none"
                stroke="#3b82f6"
                stroke-width="2.5"
                stroke-linecap="round"
                class="apple-ring-stroke"
                :stroke-dasharray="`${(personalRemainingPct / 100) * 69.1} 69.1`"
              />
              <circle cx="14" cy="14" r="7" fill="none" :stroke="isDark ? '#262152' : '#e0f2fe'" stroke-width="2.5" />
              <circle
                cx="14"
                cy="14"
                r="7"
                fill="none"
                :stroke="orgPoolRemainingPct <= 10 ? '#f43f5e' : '#06b6d4'"
                stroke-width="2.5"
                stroke-linecap="round"
                class="apple-ring-stroke"
                :stroke-dasharray="`${(orgPoolRemainingPct / 100) * 44} 44`"
              />
            </svg>
            <span
              class="text-lg font-bold font-mono leading-tight transition-colors duration-[140ms]"
              :class="dashboard?.kpi.isPoolConstrained ? 'text-rose-500' : isDark ? 'text-sky-300' : 'text-sky-600'"
            >
              <RollingNumber :value="formatNum(dashboard?.kpi.effectiveRemainingCredits ?? dashboard?.kpi.remainingCredits)" />
            </span>
          </div>
          <div class="text-[10px] leading-snug mt-0.5">
            <template v-if="dashboard?.kpi.isPoolConstrained">
              <span class="text-rose-500 font-semibold">受团队池限制 ({{ dashboard.kpi.orgPool?.usage_percentage }}%)</span>
            </template>
            <template v-else>
              <span class="opacity-80">实际可用</span>
              <span v-if="dashboard?.kpi.orgPool" class="block font-mono text-[10px] text-sky-500 dark:text-sky-300">
                团队池已用 {{ dashboard.kpi.orgPool.usage_percentage }}%
              </span>
            </template>
          </div>
          <svg v-if="remainingSparklinePath" viewBox="0 0 100 20" class="w-full h-2.5 mt-0.5 overflow-visible opacity-85">
            <path :d="remainingSparklinePath" fill="none" stroke="#06b6d4" stroke-width="1.8" stroke-linecap="round" />
          </svg>
        </div>

        <!-- 3. 余下日均 + Burn Rate（暗座舱：超速 >1.15x 才点亮边框） -->
        <div
          class="relative rounded-xl px-2 py-2 text-center border flex flex-col justify-center cursor-pointer transition-colors duration-[180ms] hover:border-indigo-400/70"
          :class="
            (dashboard?.kpi.burnRate ?? 0) > 1.3
              ? isDark
                ? 'bg-[#261626]/80 border-rose-500/45'
                : 'bg-rose-50/70 border-rose-300'
              : (dashboard?.kpi.burnRate ?? 0) > 1.15
                ? isDark
                  ? 'bg-[#231c18]/80 border-amber-500/45'
                  : 'bg-amber-50/70 border-amber-300'
                : isDark
                  ? 'bg-[#171433] border-[#292556]'
                  : 'bg-white border-slate-200'
          "
          @click="activeTab = 'rate'"
        >
          <Tooltip content="有效剩余 ÷ 剩余工作日；Nx 为近7天活跃工作日日均 ÷ 安全日均，>1.0x 表示将提前耗尽">
            <span class="i-lucide-help-circle w-3 h-3 absolute top-1.5 right-1.5 opacity-45 hover:opacity-100 cursor-help" />
          </Tooltip>
          <div class="flex items-center justify-center gap-1 leading-tight pr-2">
            <span class="text-lg font-bold font-mono" :class="isDark ? 'text-indigo-200' : 'text-indigo-600'">
              <RollingNumber :value="formatNum(dashboard?.kpi.remainingDailyAvg)" />
            </span>
            <span
              v-if="dashboard?.kpi.burnRate"
              class="text-[10px] font-mono px-1 rounded font-semibold"
              :class="
                dashboard.kpi.burnRate > 1.3
                  ? 'bg-rose-500/20 text-rose-500 dark:text-rose-300'
                  : dashboard.kpi.burnRate > 1.0
                    ? 'bg-amber-500/20 text-amber-600 dark:text-amber-300'
                    : 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'
              "
            >
              {{ dashboard.kpi.burnRate.toFixed(1) }}x
            </span>
          </div>
          <div class="text-[10px] mt-1 opacity-85 leading-snug">
            <template v-if="dashboard?.kpi.projectedExhaustDate">
              每日安全线<br />预计 <strong class="text-rose-500">{{ dashboard.kpi.projectedExhaustDate }}</strong> 用完
            </template>
            <template v-else>
              每日安全线<br />余 {{ dashboard?.kpi.remainingWorkdays ?? 0 }} 工作日
            </template>
          </div>
        </div>

        <!-- 4. 日中位数 -->
        <div
          class="relative rounded-xl px-2 py-2 text-center border flex flex-col justify-center cursor-pointer transition-colors duration-[180ms] hover:border-indigo-400/70"
          :class="isDark ? 'bg-[#171433] border-[#292556]' : 'bg-white border-slate-200'"
          @click="activeTab = 'daily'"
        >
          <Tooltip content="所选时间段内有消耗日期的中位数，排除极端峰值天干扰">
            <span class="i-lucide-help-circle w-3 h-3 absolute top-1.5 right-1.5 opacity-45 hover:opacity-100 cursor-help" />
          </Tooltip>
          <div class="text-lg font-bold font-mono leading-tight" :class="isDark ? 'text-indigo-200' : 'text-indigo-600'">
            <RollingNumber :value="formatNum(dashboard?.kpi.dailyMedian)" />
          </div>
          <div class="text-[10px] mt-1 opacity-80 leading-snug">日常水位<br />(日中位数)</div>
        </div>

        <!-- 5. 日均 + 30天趋势 Sparkline -->
        <div
          class="relative rounded-xl px-2 py-2 text-center border flex flex-col justify-between cursor-pointer transition-colors duration-[180ms] hover:border-indigo-400/70"
          :class="isDark ? 'bg-[#171433] border-[#292556]' : 'bg-white border-slate-200'"
          @click="activeTab = 'daily'"
        >
          <Tooltip content="所选时间段内有消耗日期的日均 Credits，下方微折线为每日走势">
            <span class="i-lucide-help-circle w-3 h-3 absolute top-1.5 right-1.5 opacity-45 hover:opacity-100 cursor-help" />
          </Tooltip>
          <div class="text-lg font-bold font-mono leading-tight" :class="isDark ? 'text-indigo-200' : 'text-indigo-600'">
            <RollingNumber :value="formatNum(dashboard?.kpi.dailyAvg)" />
          </div>
          <div class="text-[10px] opacity-80 leading-snug">活跃日平均</div>
          <svg v-if="dailySparklinePath" viewBox="0 0 100 20" class="w-full h-2.5 mt-0.5 overflow-visible opacity-85">
            <path :d="dailySparklinePath" fill="none" stroke="#8b5cf6" stroke-width="1.8" stroke-linecap="round" />
          </svg>
        </div>

        <!-- 6. 资源包子弹图 -->
        <div
          class="relative rounded-xl px-2 py-2 text-center border flex flex-col justify-between cursor-pointer transition-colors duration-[180ms] hover:border-indigo-400/70"
          :class="isDark ? 'bg-[#171433] border-[#292556]' : 'bg-white border-slate-200'"
          @click="activeTab = 'finops'"
        >
          <Tooltip content="子弹图：色条为实际已用比例，青色竖线为当前周期已过时间比例（时序%）">
            <span class="i-lucide-help-circle w-3 h-3 absolute top-1.5 right-1.5 opacity-45 hover:opacity-100 cursor-help" />
          </Tooltip>
          <div class="text-[11px] font-bold font-mono leading-tight pr-2" :class="isDark ? 'text-indigo-300' : 'text-blue-600'">
            {{ formatNum(dashboard?.kpi.usedCredits) }}/{{ formatNum(dashboard?.kpi.limitCredits) }}
            <span class="block text-[10px]">({{ dashboard?.kpi.usagePercentage ?? 0 }}%)</span>
          </div>
          <div class="relative w-full h-2.5 rounded-sm overflow-visible my-1 flex" :class="isDark ? 'bg-[#211d47]' : 'bg-slate-200/80'">
            <div class="h-full w-[60%] rounded-l-sm" :class="isDark ? 'bg-indigo-950/70' : 'bg-emerald-200/70'" />
            <div class="h-full w-[25%]" :class="isDark ? 'bg-amber-950/40' : 'bg-amber-200/70'" />
            <div class="h-full w-[15%] rounded-r-sm" :class="isDark ? 'bg-rose-950/50' : 'bg-rose-200/80'" />
            <div
              class="absolute inset-x-0 top-0.5 bottom-0.5 rounded-sm origin-left transition-[transform,background-color] duration-[320ms] ease-[var(--motion-ease-out)]"
              :class="
                (dashboard?.kpi.usagePercentage ?? 0) > (dashboard?.kpi.cycleElapsedPercentage ?? 0) + 15
                  ? 'bg-amber-500'
                  : 'bg-indigo-500'
              "
              :style="{ transform: `scaleX(${Math.min(100, Math.max(0, dashboard?.kpi.usagePercentage ?? 0)) / 100})` }"
            />
            <div
              class="absolute -top-0.5 -bottom-0.5 w-[2px] bg-cyan-500 shadow-sm z-10 transition-[left] duration-[320ms] ease-[var(--motion-ease-out)]"
              :style="{ left: `calc(${Math.min(98, dashboard?.kpi.cycleElapsedPercentage ?? 0)}% - 1px)` }"
            />
          </div>
          <div class="text-[10px] opacity-80 leading-snug">
            已用 {{ dashboard?.kpi.usagePercentage ?? 0 }}% · 时间过 {{ dashboard?.kpi.cycleElapsedPercentage ?? 0 }}%
          </div>
        </div>
      </div>
      </Transition>

      <!-- 暗座舱情境焦点条 -->
      <Transition name="motion-banner">
      <div v-if="plainSummary" class="mb-2">
      <div class="overflow-hidden">
      <div
        class="px-3 py-1.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs leading-snug transition-colors duration-[220ms]"
        :class="
          plainSummary.tone === 'danger' || needsSwitchNudge
            ? isDark
              ? 'bg-rose-500/12 border-rose-500/45 text-rose-200'
              : 'bg-rose-50 border-rose-300 text-rose-800'
            : plainSummary.tone === 'warn' || topBloatedSession
              ? isDark
                ? 'bg-amber-500/12 border-amber-500/40 text-amber-200'
                : 'bg-amber-50 border-amber-300 text-amber-800'
              : isDark
                ? 'bg-[#151230]/80 border-white/[0.08] text-slate-300'
                : 'bg-white/90 border-slate-200 text-slate-700'
        "
      >
        <div class="flex items-start gap-2 flex-1 min-w-0">
          <span
            :class="
              plainSummary.tone === 'danger' || needsSwitchNudge
                ? 'i-lucide-alert-octagon text-rose-400'
                : plainSummary.tone === 'warn' || topBloatedSession
                  ? 'i-lucide-alert-triangle text-amber-400'
                  : 'i-lucide-check-circle-2 text-emerald-400/80'
            "
            class="w-4 h-4 shrink-0 mt-0.5"
          />
          <div class="flex-1 min-w-0">
            <span>{{ plainSummary.headline }}</span>
            <span class="opacity-80">{{ plainSummary.advice }}</span>
          </div>
        </div>

        <div class="flex items-center gap-1.5 shrink-0 flex-wrap">
          <Button
            v-if="topBloatedSession"
            variant="secondary"
            size="sm"
            icon="i-lucide-layers"
            class="!h-6 !px-2 !text-[10px]"
            @click="drillToSession(topBloatedSession.sessionId)"
          >
            膨胀会话 #{{ topBloatedSession.shortId }}
          </Button>
          <Button
            v-if="needsSwitchNudge && recommendedSwitchAccount"
            variant="primary"
            size="sm"
            icon="i-lucide-arrow-left-right"
            :loading="switchingAccount"
            class="!h-6 !px-2 !text-[10px]"
            @click="switchAccountById(recommendedSwitchAccount.userId)"
          >
            切至 {{ recommendedSwitchAccount.name }} (余 {{ formatNum(recommendedSwitchAccount.effectiveRemainingCredits) }})
          </Button>
          <template v-if="dashboard?.finops">
            <Tooltip
              :content="`ACWR 急慢性负荷比 = 近7日均值 ÷ 区间基线均值（0.75~1.35 为高效甜区，>1.35 为高负荷透支）`"
            >
              <span
                class="text-[10px] font-mono px-1.5 py-0.5 rounded border cursor-help"
                :class="
                  dashboard.finops.acwrZone === 'overload'
                    ? 'border-rose-500/35 text-rose-400 bg-rose-500/10'
                    : dashboard.finops.acwrZone === 'sweet-spot'
                      ? 'border-emerald-500/35 text-emerald-400 bg-emerald-500/10'
                      : 'border-slate-500/30 opacity-75'
                "
              >
                ACWR {{ dashboard.finops.acwr.toFixed(1) }}x
              </span>
            </Tooltip>
            <Tooltip :content="healthTooltip">
              <span
                class="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded border cursor-help"
                :class="
                  dashboard.finops.healthScore >= 75
                    ? isDark
                      ? 'border-white/15 bg-white/5 text-slate-200'
                      : 'border-slate-300 bg-white text-slate-700'
                    : dashboard.finops.healthScore >= 55
                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-400'
                      : 'border-rose-500/40 bg-rose-500/10 text-rose-400'
                "
              >
                健康 {{ dashboard.finops.healthScore }}
              </span>
            </Tooltip>
          </template>
          <button
            v-if="activeTab === 'observability' && showExpandedKpi"
            type="button"
            class="apple-pressable inline-flex items-center gap-0.5 text-[10px] opacity-65 hover:opacity-100 bg-transparent border-0 cursor-pointer px-1 py-0.5"
            @click="showExpandedKpi = false"
          >
            <span>收起</span>
            <span class="i-lucide-chevron-up w-3 h-3" />
          </button>
        </div>
      </div>
      </div>
      </div>
      </Transition>

      <!-- 主图表与明细卡片 -->
      <div
        class="relative rounded-2xl border overflow-hidden transition-colors duration-[220ms]"
        :class="isDark ? 'bg-[#151230] border-[#292556]' : 'bg-white border-slate-200/90 shadow-sm'"
      >
        <!-- GPU 合成 2px 顶边加载进度细条（替代重绘整张卡片的 conic-gradient 光束） -->
        <Transition name="motion-tab">
          <div v-if="loading" class="apple-progress-strip absolute top-0 left-0 right-0 z-20" />
        </Transition>

        <!-- 一级导航：单行 5 席极简底线滑动 Tab（彻底删除多余的重复时间条和孤儿 sliders 按钮） -->
        <div
          class="flex items-center justify-between gap-2 px-3 pt-1 border-b"
          :class="isDark ? 'border-white/[0.07]' : 'border-slate-200/80'"
        >
          <UnderlineTabs v-model="activeSceneGroup" :options="visibleSceneOptions" />
        </div>

        <!-- 卡片主体：二级无框软胶囊子视图 + 右侧当前图表上下文控件 -->
        <div class="p-3 pt-2.5">
        <div
          v-if="
            activeSceneSubTabOptions.length > 1 ||
            activeTab === 'today-detail' ||
            activeTab === 'today-model' ||
            activeTab === 'today-trend' ||
            activeTab === 'daily'
          "
          class="flex flex-wrap items-center justify-between gap-2 mb-2.5"
        >
          <!-- 二级子视图：极轻软胶囊，彻底告别双层灰底盒子套娃 -->
          <div v-if="activeSceneSubTabOptions.length > 1" class="inline-flex items-center gap-1 flex-wrap">
            <button
              v-for="sub in activeSceneSubTabOptions"
              :key="sub.value"
              type="button"
              class="apple-pressable px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer transition-[background-color,color,border-color] duration-[140ms]"
              :class="
                activeTab === sub.value
                  ? isDark
                    ? 'bg-indigo-500/20 text-indigo-200 border-indigo-400/40 font-semibold'
                    : 'bg-indigo-50 text-indigo-700 border-indigo-200 font-semibold'
                  : isDark
                    ? 'bg-transparent border-transparent text-slate-400 hover:text-slate-200 hover:bg-white/[0.05]'
                    : 'bg-transparent border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100'
              "
              @click="activeTab = sub.value"
            >
              {{ sub.label }}
            </button>
          </div>
          <div v-else />

          <!-- 右侧上下文控件 -->
          <div class="flex items-center gap-2 flex-wrap">
            <SegmentedControl
              v-if="activeTab === 'today-detail' || activeTab === 'today-model'"
              v-model="selectedDay"
              :options="dayOptions"
              class="!w-auto !h-[28px]"
            />

            <SegmentedControl
              v-if="activeTab === 'today-trend'"
              v-model="hourlyViewMode"
              :options="hourlyViewOptions"
              class="!w-auto !h-[28px]"
            />

            <div
              v-if="activeTab === 'daily' || (activeTab === 'today-trend' && hourlyViewMode === 'total')"
              class="flex items-center gap-2 text-[11px]"
            >
              <SegmentedControl v-model="chartStyle" :options="chartStyleOptions" class="!w-auto !h-[28px]" />
              <label class="flex items-center gap-1 cursor-pointer select-none opacity-85 hover:opacity-100">
                <Checkbox v-model="showPoints" />
                <span>点</span>
              </label>
              <label class="flex items-center gap-1 cursor-pointer select-none opacity-85 hover:opacity-100">
                <Checkbox v-model="showLabels" />
                <span>数值</span>
              </label>
              <label class="flex items-center gap-1 cursor-pointer select-none opacity-85 hover:opacity-100">
                <Checkbox v-model="showRate" />
                <span>倍率</span>
              </label>
            </div>
          </div>
        </div>

        <!-- 主视图内容区（刷新期间轻柔降透明，Tab 切换按左右方向感知滑入） -->
        <div class="transition-opacity duration-[140ms]" :class="loading && dashboard ? 'opacity-75' : 'opacity-100'">
        <Transition :name="tabTransitionName" mode="out-in">
        <!-- Tab 0: 一体化观测总览（默认首页，支持近24h/单日小时曲线与近7天/近30天多日趋势自动联动） -->
        <div v-if="activeTab === 'observability'" key="tab-observability">
          <QoderObservabilityView
            :histories="obsHistories"
            :daily-series="dashboard?.dailySeries ?? []"
            :is-multi-day="isObsMultiDay"
            :heatmap="dashboard?.heatmap"
            :window-label="obsWindowLabel"
            :is-dark="isDark"
            :currency="displayCurrency"
            :number-unit="numberUnit"
            :privacy-mode="privacyMode"
          />
        </div>

        <!-- Tab 1: 每日趋势图 -->
        <div v-else-if="activeTab === 'daily'" key="tab-daily">
          <QoderTrendChart
            :points="dailyChartPoints"
            :rate-points="dailyRatePoints"
            :show-rate="showRate"
            rate-label="日倍率"
            :unit="`每日消耗（${unitSymbol(displayCurrency)}）`"
            :show-points="showPoints"
            :show-labels="showLabels"
            :chart-style="chartStyle"
            :height="mode === 'popup' ? 225 : 280"
            :is-dark="isDark"
            :currency="displayCurrency"
            mode="area"
          />
        </div>

        <!-- Tab 2: 配速燃尽图 -->
        <div v-else-if="activeTab === 'burndown'" key="tab-burndown">
          <QoderBurndownChart
            :points="dashboard?.burndownSeries ?? []"
            :limit-credits="dashboard?.kpi.limitCredits ?? 0"
            :burn-rate="dashboard?.kpi.burnRate ?? 0"
            :projected-exhaust-date="dashboard?.kpi.projectedExhaustDate"
            :projected-surplus="dashboard?.kpi.projectedSurplus ?? 0"
            :height="mode === 'popup' ? 220 : 270"
            :is-dark="isDark"
            :currency="displayCurrency"
          />
        </div>

        <!-- Tab 3: 明细与会话 -->
        <div v-else-if="activeTab === 'today-detail'" key="tab-today-detail" class="space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div class="flex items-center gap-2 flex-wrap">
              <SegmentedControl v-model="detailViewMode" :options="detailModeOptions" class="!w-auto" />

              <template v-if="detailViewMode === 'list'">
                <Input
                  v-model="searchQuery"
                  icon="i-lucide-search"
                  placeholder="搜索会话/模型..."
                  clearable
                  class="!w-40 !h-8"
                  :class="searchPulse ? 'motion-focus-pulse !border-indigo-400' : ''"
                />
                <Select
                  v-model="sourceFilter"
                  :options="sourceSelectOptions"
                  trigger-class="!h-8 !px-2.5 !rounded-xl !text-xs !w-auto min-w-[96px]"
                />
                <Select
                  v-model="modelFilter"
                  :options="modelSelectOptions"
                  trigger-class="!h-8 !px-2.5 !rounded-xl !text-xs !w-auto min-w-[104px]"
                />
                <label
                  v-if="activeDaySnapshot?.histories.some((h) => h.isAnomaly)"
                  class="flex items-center gap-1.5 cursor-pointer text-[11px] text-rose-400 select-none"
                >
                  <Checkbox v-model="onlyAnomaly" />
                  <span>仅异常</span>
                </label>
              </template>
            </div>

            <span class="opacity-65 font-mono text-[11px]">
              <template v-if="detailViewMode === 'list'">
                {{ filteredHistories.length }} 条 ·
                <strong class="text-amber-500">
                  {{ fmt(filteredHistories.reduce((s, x) => s + (x.credits || 0), 0), 2) }}
                </strong>
              </template>
              <template v-else>
                {{ activeDaySnapshot?.topSessions.length ?? 0 }} 个活跃会话（点击行穿透流水）
              </template>
            </span>
          </div>

          <!-- 流水列表 ↔ 高耗能会话 Top 排行 -->
          <Transition name="motion-tab" mode="out-in">
          <div
            v-if="detailViewMode === 'list'"
            key="detail-list"
            class="max-h-[200px] overflow-y-auto rounded-xl border"
            :class="isDark ? 'border-[#292556]' : 'border-slate-200'"
          >
            <table class="w-full text-left text-xs">
              <thead
                class="sticky top-0 text-[11px]"
                :class="isDark ? 'bg-[#1d1942] text-indigo-200' : 'bg-slate-100 text-slate-600'"
              >
                <tr>
                  <th class="py-2 px-2.5 font-medium cursor-pointer select-none hover:opacity-100" @click="toggleHistorySort('time')">
                    <span class="inline-flex items-center gap-0.5">
                      时间
                      <span v-if="historySortKey === 'time'" :class="historySortDir === 'desc' ? 'i-lucide-arrow-down' : 'i-lucide-arrow-up'" class="w-3 h-3" />
                    </span>
                  </th>
                  <th class="py-2 px-2 font-medium cursor-pointer select-none hover:opacity-100" @click="toggleHistorySort('duration')">
                    <span class="inline-flex items-center gap-0.5">
                      耗时
                      <span v-if="historySortKey === 'duration'" :class="historySortDir === 'desc' ? 'i-lucide-arrow-down' : 'i-lucide-arrow-up'" class="w-3 h-3" />
                    </span>
                  </th>
                  <th class="py-2 px-2 font-medium">来源</th>
                  <th class="py-2 px-2 font-medium">模型</th>
                  <th class="py-2 px-2 font-medium text-right cursor-pointer select-none hover:opacity-100" @click="toggleHistorySort('tokens')">
                    <span class="inline-flex items-center justify-end gap-0.5">
                      Tokens
                      <span v-if="historySortKey === 'tokens'" :class="historySortDir === 'desc' ? 'i-lucide-arrow-down' : 'i-lucide-arrow-up'" class="w-3 h-3" />
                    </span>
                  </th>
                  <th class="py-2 px-2.5 font-medium text-right cursor-pointer select-none hover:opacity-100" @click="toggleHistorySort('credits')">
                    <span class="inline-flex items-center justify-end gap-0.5">
                      {{ unitName(displayCurrency) }}
                      <span v-if="historySortKey === 'credits'" :class="historySortDir === 'desc' ? 'i-lucide-arrow-down' : 'i-lucide-arrow-up'" class="w-3 h-3" />
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody>
                <template v-for="item in filteredHistories" :key="item.business_id">
                <tr
                  class="border-t transition-colors cursor-pointer"
                  :class="[
                    isDark ? 'border-[#25204d] hover:bg-[#1b173c]' : 'border-slate-100 hover:bg-slate-50',
                    item.isAnomaly ? (isDark ? 'bg-rose-950/25' : 'bg-rose-50/70') : '',
                    expandedHistoryId === item.business_id ? (isDark ? 'bg-[#1f1a46]' : 'bg-indigo-50/50') : '',
                  ]"
                  :title="item.anomalyReason"
                  @click="toggleHistoryRow(item.business_id)"
                >
                  <td class="py-1.5 px-2.5 font-mono whitespace-nowrap">
                    <span>{{ dayjs(item.begin_at || item.time).format('HH:mm:ss') }}</span>
                    <span
                      v-if="item.isAnomaly"
                      class="ml-1 px-1 py-0.2 rounded text-[9px] bg-rose-500/20 text-rose-400 font-sans"
                    >
                      异常
                    </span>
                  </td>
                  <td class="py-1.5 px-2 opacity-75 whitespace-nowrap">
                    {{ formatDuration(item.begin_at, item.finish_at) }}
                  </td>
                  <td class="py-1.5 px-2 whitespace-nowrap">
                    <span
                      class="px-1.5 py-0.5 rounded text-[10px]"
                      :class="isDark ? 'bg-indigo-500/20 text-indigo-300' : 'bg-indigo-50 text-indigo-700'"
                    >
                      {{ item.source }}
                    </span>
                  </td>
                  <td class="py-1.5 px-2 truncate max-w-[140px]">{{ item.model_category }}</td>
                  <td class="py-1.5 px-2 text-right font-mono opacity-80">
                    {{ formatTokens(item.total_tokens || 0) }}
                  </td>
                  <td class="py-1.5 px-2.5 text-right font-mono font-semibold text-amber-500">
                    {{ fmt(item.credits, 2) }}
                  </td>
                </tr>
                <tr v-if="expandedHistoryId === item.business_id" :class="isDark ? 'bg-[#13102c]' : 'bg-slate-50/90'">
                  <td colspan="6" class="px-3 py-2 text-[11px] border-t" :class="isDark ? 'border-white/[0.06]' : 'border-slate-200/80'">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono opacity-80">
                        <span>类型: <strong>{{ item.operation || item.kind || '—' }}</strong></span>
                        <span :class="privacyMode ? 'blur-[3px] select-none' : ''">会话: {{ item.session_id ? item.session_id.slice(0, 14) : '—' }}</span>
                        <span v-if="item.original_credits > item.credits + 0.01" class="text-emerald-400">
                          折扣省 {{ fmt(item.original_credits - item.credits, 2) }}
                        </span>
                        <span v-if="item.anomalyReason" class="text-rose-400 font-sans">{{ item.anomalyReason }}</span>
                      </div>
                      <div class="flex items-center gap-1.5 shrink-0">
                        <Button
                          v-if="item.session_id"
                          variant="secondary"
                          size="sm"
                          icon="i-lucide-filter"
                          class="!h-6 !px-2 !text-[10px]"
                          @click.stop="drillToSession(item.session_id)"
                        >
                          仅看该会话
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          icon="i-lucide-copy"
                          class="!h-6 !px-2 !text-[10px]"
                          @click.stop="copyHistoryDetail(item)"
                        >
                          复制
                        </Button>
                      </div>
                    </div>
                  </td>
                </tr>
                </template>
                <tr v-if="filteredHistories.length === 0">
                  <td colspan="6" class="py-6">
                    <Empty title="暂无匹配的调用记录" description="尝试切换日期或筛选条件" />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div
            v-else
            key="detail-sessions"
            class="max-h-[200px] overflow-y-auto rounded-xl border"
            :class="isDark ? 'border-[#292556]' : 'border-slate-200'"
          >
            <table class="w-full text-left text-xs">
              <thead
                class="sticky top-0 text-[11px]"
                :class="isDark ? 'bg-[#1d1942] text-indigo-200' : 'bg-slate-100 text-slate-600'"
              >
                <tr>
                  <th class="py-2 px-2.5 font-medium">#</th>
                  <th class="py-2 px-2 font-medium">会话 ID / 时段</th>
                  <th class="py-2 px-2 font-medium">主要模型</th>
                  <th class="py-2 px-2 font-medium text-right">次数</th>
                  <th class="py-2 px-2 font-medium text-right">Tokens</th>
                  <th class="py-2 px-2.5 font-medium text-right">{{ unitName(displayCurrency) }} (占比)</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="(ses, idx) in activeDaySnapshot?.topSessions"
                  :key="ses.sessionId"
                  class="border-t transition-colors cursor-pointer"
                  :class="isDark ? 'border-[#25204d] hover:bg-[#1b173c]' : 'border-slate-100 hover:bg-slate-50'"
                  @click="drillToSession(ses.sessionId)"
                >
                  <td class="py-1.5 px-2.5 font-mono">
                    <span
                      class="inline-flex w-4 h-4 items-center justify-center rounded text-[10px] font-bold"
                      :class="idx < 3 ? 'bg-amber-500/20 text-amber-500' : 'opacity-60'"
                    >
                      {{ idx + 1 }}
                    </span>
                  </td>
                  <td class="py-1.5 px-2 whitespace-nowrap">
                    <div class="font-mono text-[11px] transition-[filter] duration-[220ms]" :class="privacyMode ? 'blur-[3px]' : ''">{{ ses.shortId }}</div>
                    <div class="text-[10px] opacity-55">
                      {{ dayjs(ses.firstAt).format('HH:mm') }}–{{ dayjs(ses.lastAt).format('HH:mm') }}
                    </div>
                  </td>
                  <td class="py-1.5 px-2 truncate max-w-[140px]">{{ ses.models.join(', ') }}</td>
                  <td class="py-1.5 px-2 text-right font-mono opacity-80">{{ ses.calls }}</td>
                  <td class="py-1.5 px-2 text-right font-mono opacity-80">{{ formatTokens(ses.tokens) }}</td>
                  <td class="py-1.5 px-2.5 text-right font-mono">
                    <strong class="text-amber-500">{{ fmt(ses.credits) }}</strong>
                    <span class="text-[10px] opacity-60 ml-1">({{ ses.percentage.toFixed(0) }}%)</span>
                  </td>
                </tr>
                <tr v-if="!activeDaySnapshot?.topSessions.length">
                  <td colspan="6" class="py-6">
                    <Empty title="暂无会话记录" description="该日尚无活跃对话" />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          </Transition>
        </div>

        <!-- Tab 4: 模型与来源决策驾驶舱 -->
        <div v-else-if="activeTab === 'today-model'" key="tab-today-model">
          <QoderModelRings
            :models="activeDaySnapshot?.modelStats ?? []"
            :sources="activeDaySnapshot?.sourceStats ?? []"
            :compare-models="compareDaySnapshot?.modelStats ?? []"
            :compare-sources="compareDaySnapshot?.sourceStats ?? []"
            :histories="activeDaySnapshot?.histories ?? []"
            :total-credits="activeDaySnapshot?.credits ?? 0"
            :total-tokens="activeDaySnapshot?.tokens ?? 0"
            :day-label="activeDaySnapshot?.label || '今日'"
            :number-unit="numberUnit"
            :display-currency="displayCurrency"
            :is-dark="isDark"
            @filter-model="drillToModelFilter"
            @filter-source="drillToSourceFilter"
            @drill-session="drillToSession"
          />
        </div>

        <!-- Tab 5: 滚动 24h 总量趋势 / 分模型消耗图 -->
        <div v-else-if="activeTab === 'today-trend'" key="tab-today-trend">
          <Transition name="motion-tab" mode="out-in">
          <QoderTrendChart
            v-if="hourlyViewMode === 'total'"
            key="hourly-total"
            :points="hourlyChartPoints"
            :compare-points="yesterdayHourlyComparePoints"
            compare-label="前 24h"
            :rate-points="hourlyRatePoints"
            :show-rate="showRate"
            rate-label="倍率"
            :unit="`滚动 24 小时累计（${unitSymbol(displayCurrency)}；柱状为每小时增量，青色虚线为前一个 24 小时窗口）`"
            :show-points="showPoints"
            :show-labels="showLabels"
            :chart-style="chartStyle"
            :height="mode === 'popup' ? 225 : 280"
            :is-dark="isDark"
            :currency="displayCurrency"
            mode="cumulative"
          />
          <QoderHourlyModelChart
            v-else
            key="hourly-by-model"
            :histories="rollingHistories"
            :global-hour-baseline="globalHourBaseline"
            :height="mode === 'popup' ? 200 : 255"
            :is-dark="isDark"
            :currency="displayCurrency"
          />
          </Transition>
        </div>

        <!-- Tab 6: 53周年度热力图 -->
        <div v-else-if="activeTab === 'heatmap'" key="tab-heatmap">
          <QoderHeatmap
            v-if="dashboard?.heatmap?.items?.length"
            :items="dashboard.heatmap.items"
            :levels="dashboard.heatmap.levels"
            :is-dark="isDark"
            :currency="displayCurrency"
          />
          <Empty v-else title="暂无年度热力图数据" description="点击右上角「抓取数据」加载" />
        </div>

        <!-- Tab 7: 趣味洞察 -->
        <div v-else-if="activeTab === 'insights' && dashboard" key="tab-insights">
          <QoderInsightsPanel :dashboard="dashboard" :is-dark="isDark" :currency="displayCurrency" />
        </div>

        <!-- Tab 8: 任务归因分解 -->
        <div v-else-if="activeTab === 'attribution'" key="tab-attribution">
          <QoderAttributionPanel
            v-if="dashboard?.attribution"
            :attribution="dashboard.attribution"
            :is-dark="isDark"
            :currency="displayCurrency"
            :number-unit="numberUnit"
            @drill-session="drillToSession"
          />
          <Empty v-else title="暂无归因数据" description="点击右上角「抓取数据」加载" />
        </div>

        <!-- Tab 9: 速率与倍率 -->
        <div v-else-if="activeTab === 'rate'" key="tab-rate">
          <QoderRatePanel
            :histories="rollingHistories"
            :global-hour-baseline="globalHourBaseline"
            :day-baseline="dayBaseline"
            :daily-credits="dashboard?.dailySeries.map((d) => d.credits) ?? []"
            :remaining-credits="dashboard?.kpi.effectiveRemainingCredits ?? 0"
            :next-reset-at="dashboard?.kpi.nextResetAt ?? 0"
            :basis="rateBaselineBasis"
            :is-dark="isDark"
            :currency="displayCurrency"
            @update:basis="setRateBaselineBasis"
          />
        </div>

        <!-- Tab 10: FinOps 智能治理 -->
        <div v-else-if="activeTab === 'finops' && dashboard" key="tab-finops">
          <QoderFinOpsPanel
            :dashboard="dashboard"
            :is-dark="isDark"
            :currency="displayCurrency"
            :number-unit="numberUnit"
            :active-alert="activeAlert"
            :alert-multiplier="alertMultiplier"
            :safe-spend-basis="safeSpendBasis"
            @dismiss-alert="dismissAlert"
            @update:safe-spend-basis="setSafeSpendBasis"
            @drill-session="drillToSession"
          />
        </div>

        <!-- Tab 11: AI 效能与 ROI 漏斗 -->
        <div v-else-if="activeTab === 'roi' && dashboard" key="tab-roi">
          <QoderRoiPanel
            :dashboard="dashboard"
            :is-dark="isDark"
            :currency="displayCurrency"
          />
        </div>
        </Transition>
        </div>
        </div>
      </div>

      <!-- 全屏模式附加：企业池状态 & 年度热力图 -->
      <div v-if="mode === 'full' && dashboard" class="mt-4 grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div
          v-if="dashboard.kpi.orgPool"
          class="rounded-2xl border p-4 space-y-2"
          :class="isDark ? 'bg-[#151230] border-[#292556]' : 'bg-white border-slate-200'"
        >
          <div class="text-xs font-semibold flex items-center justify-between">
            <span>企业共享池总览 ({{ dashboard.kpi.orgName || 'Organization' }})</span>
            <span class="font-mono text-amber-500">{{ dashboard.kpi.orgPool.usage_percentage }}%</span>
          </div>
          <div class="text-lg font-bold font-mono">
            {{ formatNum(dashboard.kpi.orgPool.used_value) }} / {{ formatNum(dashboard.kpi.orgPool.limit_value) }}
          </div>
          <div class="grid grid-cols-20 gap-1 py-1">
            <div
              v-for="dot in 20"
              :key="dot"
              class="h-2.5 rounded-[2px] transition-colors"
              :class="
                dot <= Math.round((dashboard.kpi.orgPool.usage_percentage / 100) * 20)
                  ? dashboard.kpi.orgPool.usage_percentage >= 90
                    ? 'bg-rose-500'
                    : dashboard.kpi.orgPool.usage_percentage >= 75
                      ? 'bg-amber-400'
                      : 'bg-emerald-400'
                  : isDark
                    ? 'bg-[#25204d]'
                    : 'bg-slate-200'
              "
            />
          </div>
          <div class="text-[11px] opacity-65 flex items-center justify-between">
            <span>组织剩余：{{ fmt(dashboard.kpi.orgPool.remaining_value) }}</span>
            <span v-if="dashboard.plan" class="font-mono opacity-80">
              重置 {{ dayjs(dashboard.kpi.nextResetAt).format('MM-DD') }}
            </span>
          </div>
        </div>

        <div
          v-if="dashboard.heatmap?.items?.length"
          class="lg:col-span-2 rounded-2xl border p-4"
          :class="isDark ? 'bg-[#151230] border-[#292556]' : 'bg-white border-slate-200'"
        >
          <QoderHeatmap
            :items="dashboard.heatmap.items"
            :levels="dashboard.heatmap.levels"
            :is-dark="isDark"
            :currency="displayCurrency"
          />
        </div>
      </div>
    </div>

    <!-- 全局命令面板 (⌘K / Ctrl+K) -->
    <QoderCommandPalette
      v-model:open="commandOpen"
      :items="commandItems"
      :is-dark="isDark"
    />

    <!-- 高清可视化战报导出弹窗 -->
    <QoderShareCardDialog
      v-model:open="shareCardOpen"
      :dashboard="dashboard"
      :currency="displayCurrency"
      :is-dark="isDark"
      :privacy-mode="privacyMode"
      @copy-markdown="copyWeeklyDigest"
      @notify="({ msg, type }) => triggerToast(msg, type)"
    />
  </TooltipProvider>
</template>

<style scoped>
/* QoderDashboard-specific styles are powered by shared tokens in assets/motion.css */
</style>
