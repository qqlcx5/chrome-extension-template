import { computed, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import dayjs from 'dayjs';
import { browser } from 'wxt/browser';
import { getRangeBounds } from '@/services/qoder';
import { queryQoderHistories } from '@/services/qoderDb';
import type { RateBaselineBasis } from '@/services/qoderRate';
import { sendToBackground } from '@/utils/messaging';
import type {
  ChartTabKey,
  DayOffsetKey,
  DisplayCurrency,
  QoderAccountSnapshot,
  QoderAlertState,
  QoderDashboardData,
  QoderSettings,
  QoderUsageHistoryItem,
  TimeRangeKey,
} from '@/types/qoder';

export type GlobalScopeKey = '24h' | 'today' | TimeRangeKey;

const QODER_CACHE_KEY = 'qoder_dashboard_cache';
const QODER_SETTINGS_KEY = 'qoder_settings';
const QODER_ACCOUNTS_KEY = 'qoder_account_snapshots';
const QODER_ALERT_KEY = 'qoder_active_alert';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function getHistoryTimestamp(item: QoderUsageHistoryItem): number {
  return item.begin_at || item.time || 0;
}

function getHistoryDedupKey(item: QoderUsageHistoryItem): string {
  if (item.business_id) return item.business_id;
  return `${item.session_id || ''}_${getHistoryTimestamp(item)}_${item.credits}_${item.total_tokens}`;
}

/**
 * 根据全局时间作用域与逻辑日界线，计算对应的 [startMs, endMs] 毫秒区间。
 */
export function getScopeBounds(scope: GlobalScopeKey, dayStartHour = 0): { startMs: number; endMs: number } {
  const safeStartHour = Math.max(0, Math.min(6, Number(dayStartHour) || 0));

  if (scope === '24h') {
    const endMs = Date.now();
    return { startMs: endMs - DAY_MS, endMs };
  }

  if (scope === 'today') {
    const logicalNow = dayjs().subtract(safeStartHour, 'hour');
    const startMs = logicalNow.startOf('day').add(safeStartHour, 'hour').valueOf();
    const endMs = logicalNow.endOf('day').add(safeStartHour, 'hour').valueOf();
    return { startMs, endMs };
  }

  const { startTime, endTime } = getRangeBounds(scope, safeStartHour);
  return { startMs: startTime, endMs: endTime };
}

export const useQoderStore = defineStore('qoder', () => {
  // 核心数据与请求状态
  const dashboard = ref<QoderDashboardData | null>(null);
  const savedAccounts = ref<QoderAccountSnapshot[]>([]);
  const activeAlert = ref<QoderAlertState | null>(null);
  const loading = ref(false);
  const switchingAccount = ref(false);
  const errorMsg = ref('');
  const isAuthError = ref(false);

  // 全局时间源与视图状态
  const globalScope = ref<GlobalScopeKey>('24h');
  const activeRange = ref<TimeRangeKey>('7d');
  const activeTab = ref<ChartTabKey>('observability');
  const obsWindow = ref<'24h' | DayOffsetKey>('24h');
  const selectedDay = ref<DayOffsetKey>('today');

  // 偏好设置与展示状态
  const displayCurrency = ref<DisplayCurrency>('credits');
  const numberUnit = ref<'en' | 'zh'>('en');
  const autoRefreshStr = ref('15');
  const alertMultiplier = ref(3);
  const safeSpendBasis = ref<'workday' | 'calendar'>('workday');
  const rateBaselineBasis = ref<RateBaselineBasis>('hour');
  const budgetPaceMode = ref<'eco' | 'balanced' | 'sprint'>('balanced');
  const customDailyBudget = ref(0);
  const visibleTabs = ref<ChartTabKey[]>([]);
  const privacyMode = ref(false);
  const dayStartHour = ref(0);

  // IndexedDB 增量明细缓存
  const localHistories = ref<QoderUsageHistoryItem[]>([]);

  let listenerRefCount = 0;
  let initPromise: Promise<void> | null = null;
  let historyQuerySeq = 0;
  let syncingFromScope = false;

  const currentUserId = computed(() => dashboard.value?.user?.id ?? '');

  const scopedBounds = computed(() => getScopeBounds(globalScope.value, dayStartHour.value));

  /**
   * 合并 IndexedDB 本地历史明细与内存 daySnapshots 明细，按 business_id 去重并限定到当前 globalScope 区间。
   */
  const scopedHistories = computed<QoderUsageHistoryItem[]>(() => {
    const { startMs, endMs } = scopedBounds.value;
    const merged = new Map<string, QoderUsageHistoryItem>();

    for (const item of localHistories.value) {
      const ts = getHistoryTimestamp(item);
      if (ts < startMs || ts > endMs) continue;
      merged.set(getHistoryDedupKey(item), item);
    }

    const snaps = dashboard.value?.daySnapshots;
    const memoryItems: QoderUsageHistoryItem[] = [
      ...(dashboard.value?.rangeHistories ?? []),
      ...(snaps
        ? [
            ...(snaps['day-before']?.histories ?? []),
            ...(snaps.yesterday?.histories ?? []),
            ...(snaps.today?.histories ?? []),
          ]
        : (dashboard.value?.todayHistories ?? [])),
    ];

    for (const item of memoryItems) {
      const ts = getHistoryTimestamp(item);
      if (ts < startMs || ts > endMs) continue;
      merged.set(getHistoryDedupKey(item), item);
    }

    return Array.from(merged.values()).sort((a, b) => getHistoryTimestamp(b) - getHistoryTimestamp(a));
  });

  function applySettings(saved?: Partial<QoderSettings> | null) {
    if (!saved) return;
    if (saved.currency) displayCurrency.value = saved.currency;
    if (saved.numberUnit) numberUnit.value = saved.numberUnit;
    if (saved.autoRefreshMinutes !== undefined) {
      autoRefreshStr.value = String(saved.autoRefreshMinutes);
    }
    if (saved.burnRateAlertMultiplier !== undefined) {
      alertMultiplier.value = Number(saved.burnRateAlertMultiplier) || 3;
    }
    if (saved.safeSpendBasis) safeSpendBasis.value = saved.safeSpendBasis;
    if (saved.rateBaselineBasis) rateBaselineBasis.value = saved.rateBaselineBasis;
    if (saved.budgetPaceMode) budgetPaceMode.value = saved.budgetPaceMode;
    if (saved.customDailyBudget !== undefined) {
      customDailyBudget.value = Number(saved.customDailyBudget) || 0;
    }
    if (Array.isArray(saved.visibleTabs)) {
      visibleTabs.value = saved.visibleTabs as ChartTabKey[];
    }
    if (saved.dayStartHour !== undefined) {
      dayStartHour.value = Math.max(0, Math.min(6, Number(saved.dayStartHour) || 0));
    }
  }

  async function refreshLocalHistories(): Promise<QoderUsageHistoryItem[]> {
    const userId = dashboard.value?.user?.id;
    if (!userId) {
      localHistories.value = [];
      return [];
    }

    const seq = ++historyQuerySeq;
    const { startMs, endMs } = getScopeBounds(globalScope.value, dayStartHour.value);

    try {
      const items = await queryQoderHistories(userId, startMs, endMs);
      if (seq === historyQuerySeq && dashboard.value?.user?.id === userId) {
        localHistories.value = items;
      }
      return items;
    } catch (err) {
      console.warn('[QoderStore] refreshLocalHistories failed:', err);
      return localHistories.value;
    }
  }

  async function loadData(range: TimeRangeKey = activeRange.value, forceFetch = true): Promise<boolean> {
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
          applySettings(cached.settings);
        }
        if (cached?.accounts) {
          savedAccounts.value = cached.accounts;
        }
        if (dashboard.value?.user?.id) {
          await refreshLocalHistories();
        }
      }

      if (!forceFetch) {
        return Boolean(dashboard.value);
      }

      const res = await sendToBackground('qoder-fetch-dashboard', {
        range,
        includeHeatmap: true,
      });

      if (res?.success && res.data) {
        dashboard.value = res.data;
        await refreshLocalHistories();
        return true;
      }

      errorMsg.value = res?.error || '抓取数据失败';
      isAuthError.value = Boolean(res?.isAuthError);
      return false;
    } catch (err: any) {
      errorMsg.value = err?.message || '请求扩展后台失败';
      return false;
    } finally {
      loading.value = false;
    }
  }

  async function switchAccountById(
    userId: string,
  ): Promise<{ success: boolean; data?: QoderDashboardData; error?: string; needsRelogin?: boolean }> {
    if (!userId || userId === dashboard.value?.user?.id || switchingAccount.value) {
      return { success: false };
    }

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
        await refreshLocalHistories();
        return { success: true, data: res.data };
      }
      return {
        success: false,
        error: res?.error || '切换失败，请重新登录该账号',
        needsRelogin: res?.needsRelogin,
      };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || '切换账号失败',
      };
    } finally {
      switchingAccount.value = false;
    }
  }

  async function dismissAlert() {
    if (!activeAlert.value) return;
    const next: QoderAlertState = { ...activeAlert.value, dismissedAt: Date.now() };
    activeAlert.value = next;
    await browser.storage.local.set({ [QODER_ALERT_KEY]: next });
  }

  async function updateSetting(patch: Partial<QoderSettings>): Promise<QoderSettings | null> {
    const prevSnapshot: Partial<QoderSettings> = {
      currency: displayCurrency.value,
      numberUnit: numberUnit.value,
      autoRefreshMinutes: Number(autoRefreshStr.value) || 15,
      burnRateAlertMultiplier: alertMultiplier.value,
      safeSpendBasis: safeSpendBasis.value,
      rateBaselineBasis: rateBaselineBasis.value,
      budgetPaceMode: budgetPaceMode.value,
      customDailyBudget: customDailyBudget.value,
      visibleTabs: [...visibleTabs.value],
      dayStartHour: dayStartHour.value,
    };

    applySettings(patch);
    try {
      const res = await sendToBackground('qoder-update-settings', patch);
      if (res?.success && res.settings) {
        applySettings(res.settings);
        return res.settings;
      }
      applySettings(prevSnapshot);
      throw new Error('保存设置失败');
    } catch (err) {
      applySettings(prevSnapshot);
      throw err;
    }
  }

  function handleStorageChanged(changes: Record<string, { oldValue?: any; newValue?: any }>, areaName: string) {
    if (areaName !== 'local') return;

    if (changes[QODER_ALERT_KEY]) {
      activeAlert.value = (changes[QODER_ALERT_KEY].newValue as QoderAlertState | undefined) ?? null;
    }

    if (changes[QODER_ACCOUNTS_KEY]?.newValue) {
      const map = changes[QODER_ACCOUNTS_KEY].newValue as Record<string, QoderAccountSnapshot>;
      savedAccounts.value = Object.values(map).sort((a, b) => b.updatedAt - a.updatedAt);
    }

    if (changes[QODER_CACHE_KEY]?.newValue) {
      const cacheMap = changes[QODER_CACHE_KEY].newValue as Record<string, QoderDashboardData>;
      const nextData = cacheMap[activeRange.value] || cacheMap._latest;
      if (
        nextData &&
        (!dashboard.value ||
          nextData.user?.id !== dashboard.value.user?.id ||
          nextData.fetchedAt > (dashboard.value.fetchedAt ?? 0))
      ) {
        dashboard.value = nextData;
      }
    }

    if (changes[QODER_SETTINGS_KEY]?.newValue) {
      const next = changes[QODER_SETTINGS_KEY].newValue as Partial<QoderSettings>;
      const old = changes[QODER_SETTINGS_KEY].oldValue as Partial<QoderSettings> | undefined;
      applySettings(next);
      if (next.dayStartHour !== undefined && next.dayStartHour !== old?.dayStartHour) {
        void loadData(activeRange.value, true);
      }
    }
  }

  async function hydrateFromStorage() {
    try {
      const res = await browser.storage.local.get([
        QODER_CACHE_KEY,
        QODER_ALERT_KEY,
        QODER_SETTINGS_KEY,
        QODER_ACCOUNTS_KEY,
      ]);

      if (res[QODER_ALERT_KEY] !== undefined) {
        activeAlert.value = (res[QODER_ALERT_KEY] as QoderAlertState | undefined) ?? null;
      }
      if (res[QODER_ACCOUNTS_KEY]) {
        const map = res[QODER_ACCOUNTS_KEY] as Record<string, QoderAccountSnapshot>;
        savedAccounts.value = Object.values(map).sort((a, b) => b.updatedAt - a.updatedAt);
      }
      if (res[QODER_SETTINGS_KEY]) {
        applySettings(res[QODER_SETTINGS_KEY] as Partial<QoderSettings>);
      }
      if (res[QODER_CACHE_KEY] && !dashboard.value) {
        const cacheMap = res[QODER_CACHE_KEY] as Record<string, QoderDashboardData>;
        const cached = cacheMap[activeRange.value] || cacheMap._latest;
        if (cached) {
          dashboard.value = cached;
        }
      }
      if (dashboard.value?.user?.id) {
        await refreshLocalHistories();
      }
    } catch (err) {
      console.warn('[QoderStore] hydrateFromStorage failed:', err);
    }
  }

  async function init() {
    listenerRefCount += 1;
    if (listenerRefCount === 1) {
      browser.storage.onChanged.addListener(handleStorageChanged);
      initPromise = hydrateFromStorage();
    }
    if (initPromise) {
      await initPromise;
    }
  }

  function dispose() {
    if (listenerRefCount <= 0) return;
    listenerRefCount -= 1;
    if (listenerRefCount === 0) {
      browser.storage.onChanged.removeListener(handleStorageChanged);
      initPromise = null;
    }
  }

  // 全局时间源联动：obsWindow / selectedDay / activeRange
  watch(globalScope, (next) => {
    syncingFromScope = true;
    try {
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
    } finally {
      syncingFromScope = false;
    }
  });

  watch(activeRange, (next) => {
    if (!syncingFromScope) {
      if (next === 'yesterday' || next === 'day-before') {
        selectedDay.value = next;
      } else {
        selectedDay.value = 'today';
      }
    }
    void loadData(next, true);
  });

  watch(
    [globalScope, () => dashboard.value?.user?.id, () => dashboard.value?.fetchedAt, dayStartHour],
    () => {
      void refreshLocalHistories();
    },
  );

  return {
    // state
    dashboard,
    savedAccounts,
    activeAlert,
    loading,
    switchingAccount,
    errorMsg,
    isAuthError,
    globalScope,
    activeRange,
    activeTab,
    obsWindow,
    selectedDay,
    displayCurrency,
    numberUnit,
    autoRefreshStr,
    alertMultiplier,
    safeSpendBasis,
    rateBaselineBasis,
    budgetPaceMode,
    customDailyBudget,
    visibleTabs,
    privacyMode,
    dayStartHour,
    localHistories,

    // getters
    currentUserId,
    scopedBounds,
    scopedHistories,

    // actions
    init,
    dispose,
    loadData,
    switchAccountById,
    dismissAlert,
    updateSetting,
    refreshLocalHistories,
  };
});
