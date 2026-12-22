<script lang="ts" setup>
import {
  AccordionItem,
  AccordionRoot,
  Badge,
  Button,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
  DropdownMenu,
  type DropdownGroup,
  Kbd,
  Tooltip,
} from '@/components/ui';
import type {
  DisplayCurrency,
  QoderAccountSnapshot,
  QoderDashboardData,
} from '@/types/qoder';

defineProps<{
  mode: 'popup' | 'sidepanel' | 'full';
  isDark: boolean;
  isScrolled: boolean;
  privacyMode: boolean;
  loading: boolean;
  justFetched: boolean;
  displayCurrency: DisplayCurrency;
  freshnessLabel: string;
  currentStreak: number;
  dashboard: QoderDashboardData | null;
  savedAccounts: QoderAccountSnapshot[];
  accountMenuGroups: DropdownGroup[];
  moreMenuGroups: DropdownGroup[];
  helpDialogOpen: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:helpDialogOpen', value: boolean): void;
  (e: 'open-command'): void;
  (e: 'cycle-currency'): void;
  (e: 'refresh'): void;
  (e: 'toggle-theme', event: MouseEvent): void;
}>();
</script>

<template>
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
          @click="emit('open-command')"
        >
          <span class="hidden md:inline opacity-70 font-mono text-[10px]">⌘K</span>
        </Button>
      </Tooltip>
      <Tooltip content="切换显示单位：Credits / 美元 / 人民币">
        <Button
          variant="secondary"
          size="sm"
          class="!h-7 !px-2 !rounded-lg font-mono !text-[11px] min-w-[40px]"
          @click="emit('cycle-currency')"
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
          @click="emit('refresh')"
        />
      </Tooltip>
      <Tooltip content="切换浅色/深色主题">
        <Button
          variant="secondary"
          size="icon"
          :icon="isDark ? 'i-lucide-sun' : 'i-lucide-moon'"
          class="!h-7 !w-7 !rounded-lg"
          @click="emit('toggle-theme', $event)"
        />
      </Tooltip>
      <DropdownMenu :groups="moreMenuGroups" align="end">
        <template #trigger>
          <Button variant="secondary" size="icon" icon="i-lucide-more-horizontal" class="!h-7 !w-7 !rounded-lg" />
        </template>
      </DropdownMenu>

      <DialogRoot :open="helpDialogOpen" @update:open="emit('update:helpDialogOpen', $event)">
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
</template>
