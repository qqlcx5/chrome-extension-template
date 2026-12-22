import { browser } from 'wxt/browser';
import { onExtensionMessage } from '@/utils/messaging';
import { db } from '@/services/db';
import { evaluateBurnSeverity, fetchQoderDashboard, QoderAuthError } from '@/services/qoder';
import { buildRuleContext, evaluateAdvice } from '@/services/qoderRules';
import type { AitopBadgeSnapshot, QoderAccountSnapshot, QoderAlertState, QoderDashboardData, QoderSavedCookie, QoderSettings, TimeRangeKey } from '@/types/qoder';

const QODER_CACHE_KEY = 'qoder_dashboard_cache';
const QODER_SETTINGS_KEY = 'qoder_settings';
const QODER_ACCOUNTS_KEY = 'qoder_account_snapshots';
const QODER_COOKIES_KEY = 'qoder_account_cookies';
const QODER_ALERT_KEY = 'qoder_active_alert';
const AITOP_BADGE_KEY = 'aitop_badge_snapshot';
const BADGE_MIGRATED_KEY = 'aitop_badge_migrated_v1';

const BADGE_COLORS = {
  indigo: '#4F46E5',  // 常规待办 / 主品牌色
  amber: '#F59E0B',   // 待写回差异 / 警告
  rose: '#E11D48',    // 超额 / 严重告警
  emerald: '#10B981', // 操作成功瞬时反馈
} as const;

let badgeFlashTimer: ReturnType<typeof setTimeout> | null = null;

const DEFAULT_QODER_SETTINGS: QoderSettings = {
  autoRefreshMinutes: 15,
  badgeMode: 'aitop-smart',
  dailyWarningThreshold: 8000,
  showFloatingOnQoder: true,
  currency: 'credits',
  dayStartHour: 0,
  numberUnit: 'en',
  enableSmartAlerts: true,
  burnRateAlertMultiplier: 3,
};

function formatBadgeText(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '0';
  if (val >= 10000) return `${Math.round(val / 1000)}k`;
  if (val >= 1000) return `${(val / 1000).toFixed(1)}k`;
  return String(Math.round(val));
}

function formatCountBadge(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '';
  return count > 99 ? '99+' : String(Math.round(count));
}

async function applyActionBadge(text: string, color: string, title?: string) {
  await browser.action.setBadgeText({ text });
  if (text) {
    await browser.action.setBadgeBackgroundColor({ color });
    const actionAny = browser.action as unknown as { setBadgeTextColor?: (d: { color: string }) => Promise<void> };
    if (typeof actionAny.setBadgeTextColor === 'function') {
      await actionAny.setBadgeTextColor({ color: '#FFFFFF' }).catch(() => {});
    }
  }
  if (title) {
    await browser.action.setTitle({ title }).catch(() => {});
  }
}

async function getQoderSettings(): Promise<QoderSettings> {
  const res = await browser.storage.local.get([QODER_SETTINGS_KEY, BADGE_MIGRATED_KEY]);
  const stored = (res[QODER_SETTINGS_KEY] || {}) as Partial<QoderSettings>;
  const merged: QoderSettings = { ...DEFAULT_QODER_SETTINGS, ...stored };
  if (!res[BADGE_MIGRATED_KEY]) {
    if (stored.badgeMode === 'today') {
      merged.badgeMode = 'aitop-smart';
      await browser.storage.local.set({ [QODER_SETTINGS_KEY]: merged, [BADGE_MIGRATED_KEY]: true });
    } else {
      await browser.storage.local.set({ [BADGE_MIGRATED_KEY]: true });
    }
  }
  return merged;
}

async function getAitopBadgeSnapshot(): Promise<AitopBadgeSnapshot> {
  const res = await browser.storage.local.get(AITOP_BADGE_KEY);
  const raw = res[AITOP_BADGE_KEY] as Partial<AitopBadgeSnapshot> | undefined;
  return {
    gapCount: Number(raw?.gapCount) || 0,
    todoCount: Number(raw?.todoCount) || 0,
    defectCount: Number(raw?.defectCount) || 0,
    updatedAt: Number(raw?.updatedAt) || 0,
  };
}

async function renderCurrentBadge(qoderOverride?: QoderDashboardData, settingsOverride?: QoderSettings) {
  try {
    if (badgeFlashTimer) return;
    const settings = settingsOverride ?? (await getQoderSettings());
    const mode = settings.badgeMode ?? 'aitop-smart';

    if (mode === 'off') {
      await applyActionBadge('', BADGE_COLORS.indigo, 'AITOP 研发工作台');
      return;
    }

    if (mode === 'aitop-smart' || mode === 'aitop-gap' || mode === 'aitop-todo') {
      const snap = await getAitopBadgeSnapshot();
      if (mode === 'aitop-smart') {
        if (snap.gapCount > 0) {
          await applyActionBadge(
            formatCountBadge(snap.gapCount),
            BADGE_COLORS.amber,
            `AITOP 研发工作台 · ${snap.gapCount} 条待写回工时差异`,
          );
        } else if (snap.todoCount > 0) {
          await applyActionBadge(
            formatCountBadge(snap.todoCount),
            BADGE_COLORS.indigo,
            `AITOP 研发工作台 · 今日 ${snap.todoCount} 项待办${snap.defectCount > 0 ? `（含 ${snap.defectCount} 缺陷）` : ''}`,
          );
        } else {
          await applyActionBadge('', BADGE_COLORS.indigo, 'AITOP 研发工作台 · 当前清爽无待办');
        }
        return;
      }
      if (mode === 'aitop-gap') {
        await applyActionBadge(
          formatCountBadge(snap.gapCount),
          BADGE_COLORS.amber,
          snap.gapCount > 0 ? `AITOP 研发工作台 · ${snap.gapCount} 条待写回工时差异` : 'AITOP 研发工作台 · 工时已对齐',
        );
        return;
      }
      await applyActionBadge(
        formatCountBadge(snap.todoCount),
        BADGE_COLORS.indigo,
        snap.todoCount > 0 ? `AITOP 研发工作台 · 今日 ${snap.todoCount} 项待办` : 'AITOP 研发工作台 · 今日无待办',
      );
      return;
    }

    // Qoder 消耗 / 剩余模式
    let data = qoderOverride;
    if (!data) {
      const cacheRes = await browser.storage.local.get(QODER_CACHE_KEY);
      const cacheMap = (cacheRes[QODER_CACHE_KEY] || {}) as Record<string, QoderDashboardData>;
      data = cacheMap._latest;
    }
    if (!data) {
      await applyActionBadge('', BADGE_COLORS.indigo, 'AITOP 研发工作台 · Qoder 待同步');
      return;
    }
    const val =
      mode === 'remaining'
        ? data.kpi.effectiveRemainingCredits ?? data.kpi.remainingCredits
        : data.kpi.todayCredits;
    const text = formatBadgeText(val);
    const sigma = settings.burnRateAlertMultiplier ?? 3;
    const f = data.finops;
    const sev = f ? evaluateBurnSeverity(f.recent15mCredits, f.recent1hCredits, f.z15m, f.z1h, sigma) : 'none';
    const isCritical =
      (data.kpi.orgPool?.usage_percentage ?? 0) >= 95 ||
      data.kpi.burnRate >= 1.5 ||
      sev === 'fast' ||
      (settings.dailyWarningThreshold > 0 && data.kpi.todayCredits >= settings.dailyWarningThreshold);
    const isWarning =
      (data.kpi.orgPool?.usage_percentage ?? 0) >= 85 ||
      data.kpi.burnRate >= 1.1 ||
      sev === 'slow';
    const color = isCritical ? BADGE_COLORS.rose : isWarning ? BADGE_COLORS.amber : BADGE_COLORS.indigo;
    const label = mode === 'remaining' ? `Qoder 剩余 ${text}` : `Qoder 今日 ${text}`;
    await applyActionBadge(text, color, `AITOP 研发工作台 · ${label}`);
  } catch (e) {
    console.warn('[Background] setBadge failed:', e);
  }
}

async function flashBadge(text: string, color: string, durationMs = 2000) {
  try {
    if (badgeFlashTimer) {
      clearTimeout(badgeFlashTimer);
      badgeFlashTimer = null;
    }
    await applyActionBadge(text, color);
    badgeFlashTimer = setTimeout(() => {
      badgeFlashTimer = null;
      void renderCurrentBadge();
    }, durationMs);
  } catch (e) {
    console.warn('[Background] flashBadge failed:', e);
  }
}

async function updateQoderBadge(data: QoderDashboardData, settings: QoderSettings) {
  await renderCurrentBadge(data, settings);
}

async function captureQoderCookies(): Promise<QoderSavedCookie[]> {
  const cookies = await browser.cookies.getAll({ domain: 'qoder.com' });
  return cookies.map((c) => ({
    name: c.name,
    value: c.value,
    domain: c.domain,
    path: c.path || '/',
    secure: Boolean(c.secure),
    httpOnly: Boolean(c.httpOnly),
    sameSite: c.sameSite,
    expirationDate: c.expirationDate,
  }));
}

async function restoreQoderCookies(savedCookies: QoderSavedCookie[]): Promise<void> {
  const existing = await browser.cookies.getAll({ domain: 'qoder.com' });
  await Promise.all(
    existing.map((c) => {
      const host = c.domain.replace(/^\./, '');
      const url = `https://${host}${c.path || '/'}`;
      return browser.cookies.remove({ url, name: c.name }).catch(() => {});
    }),
  );

  const nowSec = Date.now() / 1000;
  for (const c of savedCookies) {
    if (c.expirationDate && c.expirationDate < nowSec) continue;
    const isHostPrefix = c.name.startsWith('__Host-');
    const host = c.domain.replace(/^\./, '') || 'qoder.com';
    const path = isHostPrefix ? '/' : c.path || '/';
    const url = `https://${host}${path}`;
    const sameSite = c.sameSite === 'no_restriction' || c.sameSite === 'lax' || c.sameSite === 'strict'
      ? c.sameSite
      : undefined;
    const secure = isHostPrefix || sameSite === 'no_restriction' ? true : c.secure;

    const details: any = {
      url,
      name: c.name,
      value: c.value,
      path,
      secure,
      httpOnly: c.httpOnly,
    };
    if (!isHostPrefix && c.domain.startsWith('.')) {
      details.domain = c.domain;
    }
    if (sameSite) {
      details.sameSite = sameSite;
    }
    if (c.expirationDate) {
      details.expirationDate = c.expirationDate;
    }
    await browser.cookies.set(details).catch((err) => {
      console.warn('[Background] cookies.set skipped:', c.name, err?.message);
    });
  }
}

async function syncQoderDashboard(range: TimeRangeKey = 'week', includeHeatmap = true) {
  const settings = await getQoderSettings();
  const data = await fetchQoderDashboard(range, {
    includeHeatmap,
    dayStartHour: settings.dayStartHour,
  });
  const cacheRes = await browser.storage.local.get(QODER_CACHE_KEY);
  const cacheMap = (cacheRes[QODER_CACHE_KEY] || {}) as Record<string, QoderDashboardData>;
  cacheMap[range] = data;
  cacheMap._latest = data;
  await browser.storage.local.set({ [QODER_CACHE_KEY]: cacheMap });

  // 按 userId 自动归档账号额度快照与登录态 Cookie（用于多账号对比与一键免密切换）
  const [accRes, cookieRes, currentCookies] = await Promise.all([
    browser.storage.local.get(QODER_ACCOUNTS_KEY),
    browser.storage.local.get(QODER_COOKIES_KEY),
    captureQoderCookies().catch(() => [] as QoderSavedCookie[]),
  ]);
  const accMap = (accRes[QODER_ACCOUNTS_KEY] || {}) as Record<string, QoderAccountSnapshot>;
  const cookieMap = (cookieRes[QODER_COOKIES_KEY] || {}) as Record<string, QoderSavedCookie[]>;

  if (currentCookies.length > 0) {
    cookieMap[data.user.id] = currentCookies;
    await browser.storage.local.set({ [QODER_COOKIES_KEY]: cookieMap });
  }
  const hasSavedSession = (cookieMap[data.user.id]?.length ?? 0) > 0;

  accMap[data.user.id] = {
    userId: data.user.id,
    name: data.user.name || data.user.email,
    email: data.user.email,
    orgName: data.kpi.orgName,
    todayCredits: data.kpi.todayCredits,
    remainingCredits: data.kpi.remainingCredits,
    effectiveRemainingCredits: data.kpi.effectiveRemainingCredits,
    usedCredits: data.kpi.usedCredits,
    limitCredits: data.kpi.limitCredits,
    usagePercentage: data.kpi.usagePercentage,
    updatedAt: data.fetchedAt,
    hasSavedSession,
    sessionSavedAt: hasSavedSession ? Date.now() : accMap[data.user.id]?.sessionSavedAt,
  };
  await browser.storage.local.set({ [QODER_ACCOUNTS_KEY]: accMap });

  await updateQoderBadge(data, settings);

  // 低打扰智能告警评估（SPC 双窗口 z 值 + 4 小时冷却期与自动消警）
  if (settings.enableSmartAlerts !== false) {
    const alertRes = await browser.storage.local.get(QODER_ALERT_KEY);
    const prevAlert = alertRes[QODER_ALERT_KEY] as QoderAlertState | undefined;
    const cooldownOk = !prevAlert?.triggeredAt || Date.now() - prevAlert.triggeredAt > 4 * 60 * 60 * 1000;
    const sigmaThreshold = settings.burnRateAlertMultiplier ?? 3;
    const f = data.finops;
    const sreSev = f
      ? evaluateBurnSeverity(f.recent15mCredits, f.recent1hCredits, f.z15m, f.z1h, sigmaThreshold)
      : 'none';
    const advice = evaluateAdvice(buildRuleContext(data, sreSev));
    const poolPct = data.kpi.orgPool?.usage_percentage ?? data.kpi.usagePercentage;

    let nextAlert: QoderAlertState | null = null;
    if (poolPct >= 90 || (settings.dailyWarningThreshold > 0 && data.kpi.todayCredits >= settings.dailyWarningThreshold)) {
      nextAlert = {
        triggeredAt: Date.now(),
        level: 'critical',
        title: poolPct >= 90 ? `额度池已使用 ${poolPct}%` : `今日消耗已达预警线`,
        detail: `有效余量 ${Math.round(data.kpi.effectiveRemainingCredits)} cr，建议切换轻量模型或控制长上下文。`,
      };
    } else if (advice.level === 'slow') {
      nextAlert = {
        triggeredAt: Date.now(),
        level: sreSev === 'fast' ? 'critical' : 'warning',
        title: advice.title,
        detail: advice.reasons.length ? `${advice.detail}（${advice.reasons.join('；')}）` : advice.detail,
      };
    }

    if (nextAlert && cooldownOk) {
      await browser.storage.local.set({ [QODER_ALERT_KEY]: nextAlert });
    } else if (!nextAlert && prevAlert && !prevAlert.dismissedAt) {
      // Google SRE 短窗口恢复即自动消警
      await browser.storage.local.remove(QODER_ALERT_KEY);
    }
  }

  return data;
}

/**
 * 稳妥唤醒 Chrome 原生侧边栏 (Side Panel)
 * 优先采用 Chrome 官方提供的 chrome.sidePanel API，兼顾 windowId 与 tabId
 */
async function openSidePanelSafe(windowId?: number, tabId?: number): Promise<boolean> {
  const sidePanelApi = (globalThis as any).chrome?.sidePanel;
  if (!sidePanelApi?.open) {
    console.error('[Background] 当前浏览器内核不支持 chrome.sidePanel API (需 Chrome 114+)');
    return false;
  }

  // 1. 尝试以指定 windowId 唤起全局侧边栏
  if (windowId) {
    try {
      await sidePanelApi.open({ windowId });
      return true;
    } catch (e) {
      console.warn('[Background] 通过 windowId 开启侧边栏失败，尝试以 tabId 打开:', e);
    }
  }

  // 2. 尝试以指定 tabId 唤起针对当前标签页的侧边栏
  if (tabId) {
    try {
      await sidePanelApi.open({ tabId });
      return true;
    } catch (e) {
      console.warn('[Background] 通过 tabId 开启侧边栏失败:', e);
    }
  }

  // 3. 兜底获取最近聚焦的窗口唤起
  try {
    const win = await (globalThis as any).chrome?.windows?.getLastFocused?.();
    if (win?.id) {
      await sidePanelApi.open({ windowId: win.id });
      return true;
    }
  } catch (e) {
    console.error('[Background] 兜底获取最后聚焦窗口打开侧边栏失败:', e);
  }

  return false;
}

export default defineBackground(() => {
  console.log('[Background] Service Worker starting with id:', browser.runtime.id);

  // 1. 初始化安装事件：注册右键菜单、配置侧边栏默认路径与后台定时任务
  browser.runtime.onInstalled.addListener(async () => {
    console.log('[Background] Extension installed/updated, configuring context menus & alarms...');

    // 显式确保侧边栏已针对所有标签页全局就绪
    const sidePanelApi = (globalThis as any).chrome?.sidePanel;
    if (sidePanelApi?.setOptions) {
      try {
        await sidePanelApi.setOptions({
          path: 'sidepanel.html',
          enabled: true,
        });
      } catch (err) {
        console.warn('[Background] sidePanel.setOptions error:', err);
      }
    }

    // 移除旧菜单，防止重复注册报错
    try {
      await browser.contextMenus.removeAll();
    } catch {}

    // 创建右键菜单项
    browser.contextMenus.create({
      id: 'open-sidepanel',
      title: '在侧边栏中打开工作台',
      contexts: ['all'],
    });

    browser.contextMenus.create({
      id: 'extract-page',
      title: '提取当前网页纯净正文',
      contexts: ['page', 'selection'],
    });

    browser.contextMenus.create({
      id: 'open-chat',
      title: '打开全屏 AI 智能助手 (Studio)',
      contexts: ['all'],
    });

    browser.contextMenus.create({
      id: 'open-reader',
      title: '打开文稿阅读器实验室 (Reader Studio)',
      contexts: ['all'],
    });

    browser.contextMenus.create({
      id: 'open-aitop-board',
      title: '打开 AITOP 工时看板',
      contexts: ['all'],
    });

    browser.contextMenus.create({
      id: 'open-options',
      title: '打开系统偏好设置',
      contexts: ['action'],
    });

    // 注册定时任务（每 60 分钟一次安全心跳 + Qoder 用量定时同步）
    browser.alarms.create('maintenance-alarm', {
      periodInMinutes: 60,
    });
    const settings = await getQoderSettings();
    if (settings.autoRefreshMinutes > 0) {
      browser.alarms.create('qoder-sync-alarm', {
        periodInMinutes: Math.max(1, settings.autoRefreshMinutes),
      });
    }
    syncQoderDashboard('week', true).catch(() => {});
    void renderCurrentBadge();
  });

  // 监听 AITOP 角标快照与偏好变更，自动刷新角标（Service Worker 唤醒也能即时生效）
  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes[AITOP_BADGE_KEY] || changes[QODER_SETTINGS_KEY]) {
      void renderCurrentBadge();
    }
  });
  void renderCurrentBadge();

  // 2. 右键菜单交互调度
  browser.contextMenus.onClicked.addListener(async (info, tab) => {
    if (info.menuItemId === 'open-sidepanel') {
      await openSidePanelSafe(tab?.windowId, tab?.id);
    } else if (info.menuItemId === 'open-chat') {
      await browser.tabs.create({ url: browser.runtime.getURL('/chat.html') });
    } else if (info.menuItemId === 'open-reader') {
      await browser.tabs.create({ url: browser.runtime.getURL('/reader.html') });
    } else if (info.menuItemId === 'open-aitop-board') {
      await browser.tabs.create({ url: browser.runtime.getURL('/aitop-board.html') });
    } else if (info.menuItemId === 'open-options') {
      await browser.runtime.openOptionsPage();
    } else if (info.menuItemId === 'extract-page') {
      if (tab?.id && tab.url) {
        try {
          await db.articles.add({
            url: tab.url,
            title: tab.title || '提取网页快照',
            content: `来自右键抓取的快速快照：${tab.url}`,
            createdAt: Date.now(),
            tags: ['右键抓取'],
          });
          await flashBadge('✓', BADGE_COLORS.emerald, 2000);
        } catch (e) {
          console.error('[Background] Failed to save article from context menu:', e);
        }
      }
    }
  });

  // 3. 浏览器全局快捷键监听 (Commands API)
  browser.commands.onCommand.addListener(async (command) => {
    console.log('[Background] Received command shortcut:', command);
    if (command === 'open-sidepanel') {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      await openSidePanelSafe(tab?.windowId, tab?.id);
    } else if (command === 'open-aitop-board') {
      await browser.tabs.create({ url: browser.runtime.getURL('/aitop-board.html') });
    } else if (command === 'quick-extract') {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (tab?.id && tab.url) {
        await db.articles.add({
          url: tab.url,
          title: tab.title || '快捷键提取记录',
          content: `通过快捷键快速存入: ${tab.url}`,
          createdAt: Date.now(),
          tags: ['快捷键'],
        });
        await flashBadge('OK', BADGE_COLORS.indigo, 2000);
      }
    }
  });

  // 4. 定时任务唤醒监听 (Alarms API)
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === 'maintenance-alarm') {
      console.log('[Background] Periodic alarm triggered:', new Date().toISOString());
    } else if (alarm.name === 'qoder-sync-alarm') {
      syncQoderDashboard('week', true).catch((err) => {
        console.warn('[Background] Scheduled Qoder sync skipped:', err?.message);
      });
    }
  });

  // 5. 强类型消息中心调度 (Messaging API)
  onExtensionMessage('qoder-fetch-dashboard', async (req) => {
    try {
      const range = req?.range || 'week';
      const data = await syncQoderDashboard(range, req?.includeHeatmap !== false);
      return { success: true, data };
    } catch (err: any) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        isAuthError: err instanceof QoderAuthError || err?.name === 'QoderAuthError',
      };
    }
  });

  onExtensionMessage('qoder-get-cached', async (req) => {
    const range = req?.range || 'week';
    const [cacheRes, settings, accRes] = await Promise.all([
      browser.storage.local.get(QODER_CACHE_KEY),
      getQoderSettings(),
      browser.storage.local.get(QODER_ACCOUNTS_KEY),
    ]);
    const cacheMap = (cacheRes[QODER_CACHE_KEY] || {}) as Record<string, QoderDashboardData>;
    const data = cacheMap[range] || cacheMap._latest;
    const accMap = (accRes[QODER_ACCOUNTS_KEY] || {}) as Record<string, QoderAccountSnapshot>;
    const accounts = Object.values(accMap).sort((a, b) => b.updatedAt - a.updatedAt);
    return { success: true, data, settings, accounts };
  });

  onExtensionMessage('qoder-open-login', async () => {
    await browser.tabs.create({ url: 'https://qoder.com/account/usage' });
    return { success: true };
  });

  onExtensionMessage('qoder-open-dashboard', async (req) => {
    const hash = req?.section === 'settings' ? '#settings' : '';
    await browser.tabs.create({ url: browser.runtime.getURL(`/options.html${hash}`) });
    return { success: true };
  });

  onExtensionMessage('qoder-update-settings', async (patch) => {
    const current = await getQoderSettings();
    const next: QoderSettings = { ...current, ...(patch || {}) };
    await browser.storage.local.set({ [QODER_SETTINGS_KEY]: next });

    await browser.alarms.clear('qoder-sync-alarm');
    if (next.autoRefreshMinutes > 0) {
      browser.alarms.create('qoder-sync-alarm', {
        periodInMinutes: Math.max(1, next.autoRefreshMinutes),
      });
    }
    const cacheRes = await browser.storage.local.get(QODER_CACHE_KEY);
    const cacheMap = (cacheRes[QODER_CACHE_KEY] || {}) as Record<string, QoderDashboardData>;
    await renderCurrentBadge(cacheMap._latest, next);
    return { success: true, settings: next };
  });

  onExtensionMessage('qoder-save-account-session', async () => {
    try {
      const data = await syncQoderDashboard('week', false);
      const cookieRes = await browser.storage.local.get(QODER_COOKIES_KEY);
      const cookieMap = (cookieRes[QODER_COOKIES_KEY] || {}) as Record<string, QoderSavedCookie[]>;
      const count = cookieMap[data.user.id]?.length ?? 0;
      return { success: true, userId: data.user.id, cookieCount: count };
    } catch (err: any) {
      return {
        success: false,
        error: err instanceof Error ? err.message : '请先在浏览器登录 qoder.com',
      };
    }
  });

  onExtensionMessage('qoder-switch-account', async (req) => {
    try {
      const [cookieRes, accRes] = await Promise.all([
        browser.storage.local.get(QODER_COOKIES_KEY),
        browser.storage.local.get(QODER_ACCOUNTS_KEY),
      ]);
      const cookieMap = (cookieRes[QODER_COOKIES_KEY] || {}) as Record<string, QoderSavedCookie[]>;
      const accMap = (accRes[QODER_ACCOUNTS_KEY] || {}) as Record<string, QoderAccountSnapshot>;
      const targetCookies = cookieMap[req.userId];
      if (!targetCookies?.length) {
        return { success: false, error: '该账号尚未保存登录态，请先登录一次该账号', needsRelogin: true };
      }

      await restoreQoderCookies(targetCookies);
      try {
        const data = await syncQoderDashboard(req.range || 'week', true);
        if (req.reloadTabs) {
          const tabs = await browser.tabs.query({ url: 'https://qoder.com/*' });
          await Promise.all(tabs.map((t) => (t.id ? browser.tabs.reload(t.id).catch(() => {}) : Promise.resolve())));
        }
        const freshAccRes = await browser.storage.local.get(QODER_ACCOUNTS_KEY);
        const freshAccMap = (freshAccRes[QODER_ACCOUNTS_KEY] || {}) as Record<string, QoderAccountSnapshot>;
        const accounts = Object.values(freshAccMap).sort((a, b) => b.updatedAt - a.updatedAt);
        return { success: true, data, accounts };
      } catch (err: any) {
        const isAuth = err instanceof QoderAuthError || err?.name === 'QoderAuthError';
        const existingAcc = accMap[req.userId];
        if (isAuth && existingAcc) {
          accMap[req.userId] = { ...existingAcc, hasSavedSession: false };
          await browser.storage.local.set({ [QODER_ACCOUNTS_KEY]: accMap });
        }
        return {
          success: false,
          needsRelogin: isAuth,
          error: isAuth ? '该账号登录态已过期，请重新登录一次以刷新凭证' : String(err?.message || err),
        };
      }
    } catch (err: any) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  onExtensionMessage('qoder-remove-account', async (req) => {
    const [accRes, cookieRes] = await Promise.all([
      browser.storage.local.get(QODER_ACCOUNTS_KEY),
      browser.storage.local.get(QODER_COOKIES_KEY),
    ]);
    const accMap = (accRes[QODER_ACCOUNTS_KEY] || {}) as Record<string, QoderAccountSnapshot>;
    const cookieMap = (cookieRes[QODER_COOKIES_KEY] || {}) as Record<string, QoderSavedCookie[]>;
    delete accMap[req.userId];
    delete cookieMap[req.userId];
    await Promise.all([
      browser.storage.local.set({ [QODER_ACCOUNTS_KEY]: accMap }),
      browser.storage.local.set({ [QODER_COOKIES_KEY]: cookieMap }),
    ]);
    const accounts = Object.values(accMap).sort((a, b) => b.updatedAt - a.updatedAt);
    return { success: true, accounts };
  });

  onExtensionMessage('qoder-refresh-all-accounts', async () => {
    const originalCookies = await captureQoderCookies().catch(() => [] as QoderSavedCookie[]);
    const [accRes, cookieRes, cacheRes] = await Promise.all([
      browser.storage.local.get(QODER_ACCOUNTS_KEY),
      browser.storage.local.get(QODER_COOKIES_KEY),
      browser.storage.local.get(QODER_CACHE_KEY),
    ]);
    const accMap = (accRes[QODER_ACCOUNTS_KEY] || {}) as Record<string, QoderAccountSnapshot>;
    const cookieMap = (cookieRes[QODER_COOKIES_KEY] || {}) as Record<string, QoderSavedCookie[]>;
    const originalLatest = (cacheRes[QODER_CACHE_KEY] as Record<string, QoderDashboardData> | undefined)?._latest;
    const originalUserId = originalLatest?.user?.id;

    let refreshedCount = 0;
    const failedNames: string[] = [];

    try {
      for (const acc of Object.values(accMap)) {
        const saved = cookieMap[acc.userId];
        if (!saved?.length) continue;
        try {
          await restoreQoderCookies(saved);
          await syncQoderDashboard('week', false);
          refreshedCount += 1;
        } catch {
          failedNames.push(acc.name);
        }
      }
    } finally {
      if (originalUserId && cookieMap[originalUserId]?.length) {
        await restoreQoderCookies(cookieMap[originalUserId]);
        await syncQoderDashboard('week', true).catch(() => {});
      } else if (originalCookies.length > 0) {
        await restoreQoderCookies(originalCookies);
      }
    }

    const freshAccRes = await browser.storage.local.get(QODER_ACCOUNTS_KEY);
    const freshAccMap = (freshAccRes[QODER_ACCOUNTS_KEY] || {}) as Record<string, QoderAccountSnapshot>;
    const accounts = Object.values(freshAccMap).sort((a, b) => b.updatedAt - a.updatedAt);
    return { success: true, accounts, refreshedCount, failedNames };
  });

  onExtensionMessage('qoder-prepare-add-account', async () => {
    let savedPrevious = false;
    try {
      await syncQoderDashboard('week', false);
      savedPrevious = true;
    } catch {
      // 当前可能本就未登录，直接清理本地 Cookie 打开登录页即可
    }

    const existing = await browser.cookies.getAll({ domain: 'qoder.com' });
    await Promise.all(
      existing.map((c) => {
        const host = c.domain.replace(/^\./, '');
        const url = `https://${host}${c.path || '/'}`;
        return browser.cookies.remove({ url, name: c.name }).catch(() => {});
      }),
    );

    await browser.tabs.create({ url: 'https://qoder.com/account/usage' });
    return { success: true, savedPrevious };
  });

  onExtensionMessage('GET_CURRENT_TAB', async () => {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    return {
      id: tab?.id,
      url: tab?.url,
      title: tab?.title,
    };
  });

  onExtensionMessage('PING', async () => {
    return {
      pong: true,
      time: Date.now(),
    };
  });

  onExtensionMessage('OPEN_SIDEPANEL', async () => {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    const success = await openSidePanelSafe(tab?.windowId, tab?.id);
    return {
      success,
      error: success ? undefined : '未能呼出侧边栏，请使用全局快捷键 ⌘⇧S 或在网页上右键打开',
    };
  });

  onExtensionMessage('OPEN_OPTIONS', async () => {
    try {
      await browser.runtime.openOptionsPage();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  });

  onExtensionMessage('SET_BADGE', async (data) => {
    try {
      await applyActionBadge(data.text, data.color || BADGE_COLORS.indigo);
      return { success: true };
    } catch {
      return { success: false };
    }
  });

  onExtensionMessage('SAVE_ARTICLE', async (data) => {
    try {
      const id = await db.articles.add({
        url: data.url,
        title: data.title,
        content: data.content,
        author: data.author,
        createdAt: Date.now(),
        tags: data.tags || ['通用'],
      });
      return { success: true, id };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  });

  onExtensionMessage('CAPTURE_SCREENSHOT', async () => {
    try {
      const dataUrl = await browser.tabs.captureVisibleTab(undefined as any, { format: 'png' });
      return { success: true, dataUrl };
    } catch (err: any) {
      console.error('[Background] Failed to capture visible tab:', err);
      return { success: false, error: err.message };
    }
  });

  onExtensionMessage('OPEN_CHAT', async () => {
    try {
      await browser.tabs.create({ url: browser.runtime.getURL('/chat.html') });
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  });

  onExtensionMessage('OPEN_READER', async () => {
    try {
      await browser.tabs.create({ url: browser.runtime.getURL('/reader.html') });
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  });

  // 自动确保 AITMS 页面已挂载导出悬浮条（兼容 wxt dev 热重载与已打开的旧标签页）
  async function ensureAitmsExporterInjected(tabId: number) {
    try {
      const [{ result: alreadyMounted } = { result: false }] = await browser.scripting.executeScript({
        target: { tabId },
        func: () => Boolean(document.querySelector('wxt-shadow-ui')),
      });
      if (alreadyMounted) return;
      await browser.scripting.executeScript({
        target: { tabId },
        files: ['/content-scripts/content.js'],
      });
    } catch (err) {
      console.warn('[Background] ensureAitmsExporterInjected skipped:', err);
    }
  }

  browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status === 'complete' && tab.url?.startsWith('https://aitms.anta.com/')) {
      void ensureAitmsExporterInjected(tabId);
    }
  });

  void browser.tabs
    .query({ url: 'https://aitms.anta.com/*' })
    .then((tabs) => {
      for (const tab of tabs) {
        if (tab.id !== undefined) void ensureAitmsExporterInjected(tab.id);
      }
    })
    .catch(() => {});
});
