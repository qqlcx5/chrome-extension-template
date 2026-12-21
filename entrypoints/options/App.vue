<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useDark } from '@vueuse/core';
import dayjs from 'dayjs';
import { browser } from 'wxt/browser';
import QoderDashboard from '@/components/qoder/QoderDashboard.vue';
import { Badge, Button, Card, Input, Progress, SegmentedControl, Select, Switch, Toast } from '@/components/ui';
import { sendToBackground } from '@/utils/messaging';
import { prefersReducedMotion } from '@/utils/motion';
import type { DisplayCurrency, QoderAccountSnapshot, QoderSettings } from '@/types/qoder';

const isDark = useDark({ initialValue: 'dark' });

const accounts = ref<QoderAccountSnapshot[]>([]);
const activeUserId = ref('');
const switchingId = ref<string | null>(null);
const refreshingAll = ref(false);
const savingSession = ref(false);
const addingAccount = ref(false);

const recommendedAccountId = computed(() => {
  let bestId = '';
  let bestRem = -1;
  for (const acc of accounts.value) {
    if (acc.hasSavedSession && acc.userId !== activeUserId.value && acc.effectiveRemainingCredits > bestRem) {
      bestRem = acc.effectiveRemainingCredits;
      bestId = acc.userId;
    }
  }
  return bestId;
});
const settings = ref<QoderSettings>({
  autoRefreshMinutes: 15,
  badgeMode: 'today',
  dailyWarningThreshold: 8000,
  showFloatingOnQoder: true,
  currency: 'credits',
  dayStartHour: 0,
  numberUnit: 'en',
  enableSmartAlerts: true,
  burnRateAlertMultiplier: 3,
  budgetPaceMode: 'balanced',
  customDailyBudget: 0,
});
const toastVisible = ref(false);
const toastMessage = ref('');
const toastType = ref<'success' | 'info' | 'warning' | 'error'>('success');
let toastTimer: ReturnType<typeof setTimeout> | null = null;

const badgeOptions = [
  { value: 'today', label: '当日消耗 Credits', icon: 'i-lucide-flame' },
  { value: 'remaining', label: '有效剩余 Credits', icon: 'i-lucide-wallet' },
  { value: 'off', label: '关闭角标', icon: 'i-lucide-bell-off' },
];

const refreshOptions = [
  { value: '5', label: '每 5 分钟', icon: 'i-lucide-zap' },
  { value: '15', label: '每 15 分钟', icon: 'i-lucide-clock' },
  { value: '30', label: '每 30 分钟', icon: 'i-lucide-clock' },
  { value: '60', label: '每 60 分钟', icon: 'i-lucide-clock' },
  { value: '0', label: '仅手动抓取', icon: 'i-lucide-hand' },
];

const currencyOptions = [
  { value: 'credits', label: 'Credits' },
  { value: 'usd', label: '$ 美元' },
  { value: 'cny', label: '¥ 人民币' },
];

const dayStartOptions = [0, 1, 2, 3, 4, 5, 6].map((h) => ({
  value: String(h),
  label: `${h}:00`,
}));

const numberUnitOptions = [
  { value: 'en', label: '英文 (K / M / B)' },
  { value: 'zh', label: '中文 (万 / 亿)' },
];

const alertMultiplierOptions = [
  { value: '2', label: '2σ（敏感）' },
  { value: '3', label: '3σ（推荐）' },
  { value: '5', label: '5σ（仅极端峰值）' },
];

const budgetPaceOptions = [
  { value: 'eco', label: '省流 0.7x', icon: 'i-lucide-leaf' },
  { value: 'balanced', label: '均衡 1.0x', icon: 'i-lucide-scale' },
  { value: 'sprint', label: '冲刺 1.3x', icon: 'i-lucide-flame' },
];

const budgetPaceStr = computed({
  get: () => settings.value.budgetPaceMode ?? 'balanced',
  set: (v: string) => {
    settings.value.budgetPaceMode = v as 'eco' | 'balanced' | 'sprint';
    saveSettings();
  },
});

const alertMultiplierStr = computed({
  get: () => String(settings.value.burnRateAlertMultiplier ?? 3),
  set: (v: string) => {
    settings.value.burnRateAlertMultiplier = Number(v);
    saveSettings();
  },
});

const refreshStr = computed({
  get: () => String(settings.value.autoRefreshMinutes),
  set: (v: string) => {
    settings.value.autoRefreshMinutes = Number(v);
    saveSettings();
  },
});

const badgeStr = computed({
  get: () => settings.value.badgeMode,
  set: (v: string) => {
    settings.value.badgeMode = v as QoderSettings['badgeMode'];
    saveSettings();
  },
});

const currencyStr = computed({
  get: () => settings.value.currency,
  set: (v: string) => {
    settings.value.currency = v as DisplayCurrency;
    saveSettings();
  },
});

const dayStartStr = computed({
  get: () => String(settings.value.dayStartHour),
  set: (v: string) => {
    settings.value.dayStartHour = Number(v);
    saveSettings();
  },
});

const numberUnitStr = computed({
  get: () => settings.value.numberUnit,
  set: (v: string) => {
    settings.value.numberUnit = v as 'en' | 'zh';
    saveSettings();
  },
});

async function loadSettings() {
  try {
    const res = await sendToBackground('qoder-get-cached');
    if (res?.settings) {
      settings.value = { ...settings.value, ...res.settings };
    }
    if (res?.accounts) {
      accounts.value = res.accounts;
    }
    if (res?.data?.user?.id) {
      activeUserId.value = res.data.user.id;
    }
  } catch {}
}

function showToastMsg(msg: string, type: 'success' | 'info' | 'warning' | 'error' = 'success') {
  if (toastTimer) clearTimeout(toastTimer);
  toastMessage.value = msg;
  toastType.value = type;
  toastVisible.value = true;
  toastTimer = setTimeout(() => {
    toastVisible.value = false;
    toastTimer = null;
  }, type === 'error' ? 3200 : 2400);
}

async function handleSaveSession() {
  savingSession.value = true;
  try {
    const res = await sendToBackground('qoder-save-account-session');
    if (res?.success) {
      await loadSettings();
      showToastMsg(`已保存当前账号登录态（${res.cookieCount ?? 0} 条凭证）`, 'success');
    } else {
      showToastMsg(res?.error || '保存失败，请确认已在浏览器登录 qoder.com', 'error');
    }
  } catch {
    showToastMsg('保存登录态失败，请重试', 'error');
  } finally {
    savingSession.value = false;
  }
}

async function handlePrepareAddAccount() {
  addingAccount.value = true;
  try {
    const res = await sendToBackground('qoder-prepare-add-account');
    if (res?.success) {
      showToastMsg(
        res.savedPrevious
          ? '已托管原账号登录态并清理本地Cookie，请在新标签页登录第二个账号'
          : '已打开 Qoder 登录页，请登录账号后返回刷新',
        'info',
      );
    } else {
      showToastMsg(res?.error || '打开登录页失败，请重试', 'error');
    }
  } catch {
    showToastMsg('打开登录页失败，请重试', 'error');
  } finally {
    addingAccount.value = false;
  }
}

async function handleSwitchAccount(userId: string) {
  switchingId.value = userId;
  try {
    const res = await sendToBackground('qoder-switch-account', { userId, range: '7d', reloadTabs: true });
    if (res?.success) {
      if (res.accounts) accounts.value = res.accounts;
      if (res.data?.user?.id) activeUserId.value = res.data.user.id;
      showToastMsg(`已切换至 ${res.data?.user?.name || res.data?.user?.email}`, 'success');
    } else {
      await loadSettings();
      showToastMsg(res?.error || '切换失败', 'error');
    }
  } catch {
    showToastMsg('切换账号失败，请重试', 'error');
  } finally {
    switchingId.value = null;
  }
}

async function handleRemoveAccount(userId: string) {
  try {
    const res = await sendToBackground('qoder-remove-account', { userId });
    if (res?.success) {
      accounts.value = res.accounts;
      showToastMsg('已移除该账号快照与托管凭证', 'info');
    } else {
      showToastMsg('移除失败，请重试', 'error');
    }
  } catch {
    showToastMsg('移除账号失败，请重试', 'error');
  }
}

async function handleRefreshAllAccounts() {
  refreshingAll.value = true;
  try {
    const res = await sendToBackground('qoder-refresh-all-accounts');
    if (res?.success) {
      accounts.value = res.accounts;
      const hasFailures = res.failedNames.length > 0;
      const failText = hasFailures ? `（${res.failedNames.join('、')} 登录态已过期）` : '';
      showToastMsg(`已轮询更新 ${res.refreshedCount} 个账号余额${failText}`, hasFailures ? 'warning' : 'success');
    } else {
      showToastMsg(res?.error || '轮询失败，请重试', 'error');
    }
  } catch {
    showToastMsg('轮询账号余额失败，请重试', 'error');
  } finally {
    refreshingAll.value = false;
  }
}

function handleStorageChanged(changes: Record<string, { oldValue?: any; newValue?: any }>, areaName: string) {
  if (areaName !== 'local') return;
  if (changes.qoder_account_snapshots?.newValue) {
    const map = changes.qoder_account_snapshots.newValue as Record<string, QoderAccountSnapshot>;
    accounts.value = Object.values(map).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  if (changes.qoder_dashboard_cache?.newValue?._latest?.user?.id) {
    activeUserId.value = changes.qoder_dashboard_cache.newValue._latest.user.id;
  }
}

async function saveSettings() {
  try {
    const res = await sendToBackground('qoder-update-settings', settings.value);
    if (res?.success) {
      settings.value = res.settings;
      showToastMsg('设置已保存并立即生效', 'success');
    } else {
      showToastMsg('保存设置失败，请重试', 'error');
    }
  } catch {
    showToastMsg('保存设置失败，请重试', 'error');
  }
}

onMounted(() => {
  loadSettings();
  browser.storage.onChanged.addListener(handleStorageChanged);
  if (window.location.hash === '#settings') {
    setTimeout(() => {
      document.getElementById('qoder-settings-section')?.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
    }, 180);
  }
});

onUnmounted(() => {
  browser.storage.onChanged.removeListener(handleStorageChanged);
  if (toastTimer) clearTimeout(toastTimer);
});
</script>

<template>
  <div
    class="min-h-screen transition-colors"
    :class="isDark ? 'bg-[#100e24] text-slate-100' : 'bg-[#f4f5f9] text-slate-900'"
  >
    <Toast :show="toastVisible" :message="toastMessage" :type="toastType" />

    <QoderDashboard mode="full" />

    <div id="qoder-settings-section" class="w-full max-w-6xl mx-auto px-6 pb-10 space-y-4">
      <!-- 多账号监控与一键免密切换 -->
      <Card title="多账号额度监控与一键免密切换">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-3 px-1 text-xs">
          <span class="opacity-65">
            每次登录并同步 Qoder 账号后自动托管网页登录态（Cookie），支持后台轮询余额与一键免密切换。
          </span>
          <div class="flex items-center gap-2 shrink-0 flex-wrap">
            <Button
              variant="secondary"
              size="sm"
              icon="i-lucide-user-plus"
              :loading="addingAccount"
              @click="handlePrepareAddAccount"
            >
              {{ addingAccount ? '准备中…' : '添加新账号（不退出原号）' }}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon="i-lucide-bookmark-plus"
              :loading="savingSession"
              @click="handleSaveSession"
            >
              {{ savingSession ? '保存中…' : '保存当前登录态' }}
            </Button>
            <Button
              v-if="accounts.length > 0"
              variant="primary"
              size="sm"
              icon="i-lucide-refresh-cw"
              :loading="refreshingAll"
              @click="handleRefreshAllAccounts"
            >
              {{ refreshingAll ? '轮询中…' : '一键轮询全部' }}
            </Button>
          </div>
        </div>

        <TransitionGroup
          v-if="accounts.length > 0"
          name="motion-list"
          tag="div"
          class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 p-1 text-xs"
        >
          <div
            v-for="acc in accounts"
            :key="acc.userId"
            class="rounded-xl border p-3 space-y-2 transition-[border-color,box-shadow,background-color] duration-[220ms] ease-[var(--motion-ease-out)]"
            :class="[
              isDark ? 'bg-[#191538] border-[#2c275b]' : 'bg-slate-50 border-slate-200',
              acc.userId === activeUserId ? 'ring-1 ring-indigo-500/60' : '',
            ]"
          >
            <div class="flex items-center justify-between gap-2">
              <div class="font-semibold truncate flex items-center gap-1.5 min-w-0">
                <span class="truncate">{{ acc.name }}</span>
                <span v-if="acc.orgName" class="opacity-60 font-normal truncate">· {{ acc.orgName }}</span>
              </div>
              <Badge variant="primary" class="font-mono shrink-0">
                余 {{ Math.round(acc.effectiveRemainingCredits) }}
              </Badge>
            </div>
            <Progress :model-value="acc.usagePercentage" accent="blue" />
            <div class="flex items-center justify-between text-[11px] opacity-70 font-mono">
              <span>今日 {{ Math.round(acc.todayCredits) }} · 已用 {{ acc.usagePercentage }}%</span>
              <span>{{ dayjs(acc.updatedAt).format('MM-DD HH:mm') }}</span>
            </div>
            <div class="pt-1 flex items-center justify-between gap-2 border-t border-black/[0.06] dark:border-white/[0.06]">
              <Badge
                v-if="acc.userId === activeUserId"
                variant="success"
                icon="i-lucide-check-circle-2"
                class="text-[10px]"
              >
                当前激活
              </Badge>
              <Badge
                v-else-if="acc.userId === recommendedAccountId && accounts.length > 1"
                variant="primary"
                icon="i-lucide-sparkles"
                class="text-[10px]"
              >
                推荐切换
              </Badge>
              <Badge
                v-else-if="acc.hasSavedSession"
                variant="secondary"
                icon="i-lucide-key-round"
                class="text-[10px]"
              >
                已托管凭证
              </Badge>
              <Badge v-else variant="warning" icon="i-lucide-alert-circle" class="text-[10px]">
                需重新登录
              </Badge>

              <div class="flex items-center gap-1.5">
                <Button
                  v-if="acc.userId !== activeUserId && acc.hasSavedSession"
                  variant="primary"
                  size="sm"
                  icon="i-lucide-arrow-left-right"
                  :loading="switchingId === acc.userId"
                  class="!h-6 !px-2 !text-[11px]"
                  @click="handleSwitchAccount(acc.userId)"
                >
                  {{ switchingId === acc.userId ? '切换中…' : '切换' }}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  icon="i-lucide-trash-2"
                  class="!h-6 !w-6 opacity-60 hover:opacity-100"
                  @click="handleRemoveAccount(acc.userId)"
                />
              </div>
            </div>
          </div>
        </TransitionGroup>
        <div v-else class="text-xs opacity-60 px-1 py-2">
          暂无已归档账号，点击右上角「保存当前登录态」即可将当前浏览器登录的 Qoder 账号纳入托管。
        </div>
      </Card>

      <!-- 显示与统计规则（货币 / 一天从几点开始 / 数字单位） -->
      <Card title="显示与统计规则">
        <div class="flex flex-col text-xs">
          <div class="flex flex-wrap items-center justify-between gap-3 py-2">
            <div>
              <div class="font-medium">货币</div>
              <div class="text-[11px] opacity-60 mt-0.5">切换看板默认显示的算力与金额单位</div>
            </div>
            <SegmentedControl v-model="currencyStr" :options="currencyOptions" class="!w-auto" />
          </div>

          <div class="my-1 border-b border-black/[0.05] dark:border-white/[0.06]" />

          <div class="flex flex-wrap items-center justify-between gap-3 py-2">
            <div>
              <div class="font-medium">一天从几点开始</div>
              <div class="text-[11px] opacity-60 mt-0.5">凌晨时段归入前一逻辑日（适合夜猫子开发统计）</div>
            </div>
            <SegmentedControl v-model="dayStartStr" :options="dayStartOptions" class="!w-auto" />
          </div>

          <div class="my-1 border-b border-black/[0.05] dark:border-white/[0.06]" />

          <div class="flex flex-wrap items-center justify-between gap-3 py-2">
            <div>
              <div class="font-medium">数字单位</div>
              <div class="text-[11px] opacity-60 mt-0.5">Tokens 与大额数值的缩写格式</div>
            </div>
            <SegmentedControl v-model="numberUnitStr" :options="numberUnitOptions" class="!w-auto" />
          </div>

          <div class="my-1 border-b border-black/[0.05] dark:border-white/[0.06]" />

          <div class="flex flex-wrap items-center justify-between gap-3 py-2">
            <div>
              <div class="font-medium">个人日预算配速（今日可烧包络）</div>
              <div class="text-[11px] opacity-60 mt-0.5">按剩余安全日均自动乘以系数，悬浮胶囊与首屏实时同步</div>
            </div>
            <SegmentedControl v-model="budgetPaceStr" :options="budgetPaceOptions" class="!w-auto" />
          </div>

          <div class="my-1 border-b border-black/[0.05] dark:border-white/[0.06]" />

          <div class="flex flex-wrap items-center justify-between gap-3 py-2">
            <div>
              <div class="font-medium">自定义每日预算上限 (Credits)</div>
              <div class="text-[11px] opacity-60 mt-0.5">填 0 表示跟随自动安全线；填写大于 0 的数字则按固定目标计算今日可烧</div>
            </div>
            <Input
              v-model="settings.customDailyBudget"
              type="number"
              icon="i-lucide-target"
              placeholder="0 = 自动安全线"
              class="!w-44"
              @change="saveSettings"
            />
          </div>
        </div>
      </Card>

      <!-- 监控与角标偏好设置 -->
      <Card title="插件监控与角标偏好设置">
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs p-1">
          <div class="space-y-1.5">
            <span class="opacity-75 block font-medium">扩展图标角标显示</span>
            <Select v-model="badgeStr" :options="badgeOptions" />
          </div>

          <div class="space-y-1.5">
            <span class="opacity-75 block font-medium">后台自动同步间隔</span>
            <Select v-model="refreshStr" :options="refreshOptions" />
          </div>

          <div class="space-y-1.5">
            <span class="opacity-75 block font-medium">当日消耗预警线 (角标变红)</span>
            <Input
              v-model="settings.dailyWarningThreshold"
              type="number"
              icon="i-lucide-alert-triangle"
              placeholder="例如 8000"
              @change="saveSettings"
            />
          </div>

          <div class="flex items-center justify-between pt-4 sm:pt-5">
            <div>
              <div class="font-medium">Qoder 网页悬浮胶囊</div>
              <div class="text-[11px] opacity-60 mt-0.5">在 qoder.com 显示贴边挂件</div>
            </div>
            <Switch v-model="settings.showFloatingOnQoder" @update:model-value="saveSettings" />
          </div>

          <div class="flex items-center justify-between pt-2">
            <div>
              <div class="font-medium">低打扰智能速率告警</div>
              <div class="text-[11px] opacity-60 mt-0.5">速率或池余量异常时变色提示（4h 冷却防骚扰）</div>
            </div>
            <Switch v-model="settings.enableSmartAlerts" @update:model-value="saveSettings" />
          </div>

          <div class="space-y-1.5">
            <span class="opacity-75 block font-medium">速率告警灵敏度（σ 阈值）</span>
            <Select v-model="alertMultiplierStr" :options="alertMultiplierOptions" />
            <p class="text-[11px] opacity-60">
              基线取近两日同一钟点窗口的消耗中位数，15m 与 1h 双窗口同时越过该 σ 数才告警。
            </p>
          </div>
        </div>
      </Card>

      <!-- 企业级底部状态栏 -->
      <footer class="pt-2 pb-4 flex flex-wrap items-center justify-between gap-2 text-[11px] opacity-55">
        <span class="inline-flex items-center gap-1.5">
          <span class="i-lucide-shield-check w-3.5 h-3.5 text-emerald-400" />
          Qoder 用量统计助手 v1.0.0 · 数据仅本地缓存，直连 qoder.com
        </span>
        <span class="font-mono">快捷键: Ctrl+Shift+Y (弹窗) · Ctrl+Shift+S (侧边栏)</span>
      </footer>
    </div>
  </div>
</template>
