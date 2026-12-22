<script lang="ts" setup>
import { RollingNumber, Skeleton, Tooltip } from '@/components/ui';
import { formatCredits } from '@/services/qoderCurrency';
import type {
  ChartTabKey,
  DayOffsetKey,
  DisplayCurrency,
  QoderDashboardData,
} from '@/types/qoder';

const props = defineProps<{
  mode: 'popup' | 'sidepanel' | 'full';
  isDark: boolean;
  loading: boolean;
  dashboard: QoderDashboardData | null;
  displayCurrency: DisplayCurrency;
  todayFlash: boolean;
  remainingFlash: boolean;
  isTodayElevated: boolean;
  sameTimeVsYesterdayPct: number | null;
  todaySafeRemaining: number | null;
  todayBudgetPct: number;
  dailyBudgetTarget: number;
  budgetPaceMode: 'eco' | 'balanced' | 'sprint';
  personalRemainingPct: number;
  orgPoolRemainingPct: number;
  remainingSparklinePath: string;
  dailySparklinePath: string;
}>();

const emit = defineEmits<{
  (e: 'select-tab', tab: ChartTabKey): void;
  (e: 'jump-day', day: DayOffsetKey): void;
  (e: 'cycle-pace'): void;
}>();

function formatNum(val: number | undefined, decimals = 0): string {
  if (val === undefined || !Number.isFinite(val)) return '0';
  // KPI 卡片空间紧凑：积分模式只出数字，货币模式带符号
  if (props.displayCurrency === 'credits') {
    return decimals > 0 ? val.toFixed(decimals) : String(Math.round(val));
  }
  return formatCredits(val, props.displayCurrency, decimals > 0 ? decimals : undefined);
}
</script>

<template>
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
        @click="emit('select-tab', 'today-trend')"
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
            @click.stop="emit('cycle-pace')"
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
          <button class="apple-pressable inline-block hover:text-amber-500 underline decoration-dotted cursor-pointer bg-transparent border-0 p-0 text-inherit font-inherit" @click.stop="emit('jump-day', 'yesterday')">
            昨{{ formatNum(dashboard.daySnapshots.yesterday.credits) }}
          </button>
          ·
          <button class="apple-pressable inline-block hover:text-amber-500 underline decoration-dotted cursor-pointer bg-transparent border-0 p-0 text-inherit font-inherit" @click.stop="emit('jump-day', 'day-before')">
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
        @click="emit('select-tab', 'burndown')"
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
        @click="emit('select-tab', 'rate')"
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
        @click="emit('select-tab', 'daily')"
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
        @click="emit('select-tab', 'daily')"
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
        @click="emit('select-tab', 'finops')"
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
</template>
