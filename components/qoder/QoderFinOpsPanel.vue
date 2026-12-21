<script lang="ts" setup>
import { computed } from 'vue';
import dayjs from 'dayjs';
import { Badge, Empty, Progress, SegmentedControl, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui';
import { evaluateBurnSeverity } from '@/services/qoder';
import { formatCredits, formatTokensPerUnit } from '@/services/qoderCurrency';
import { buildRuleContext, evaluateAdvice } from '@/services/qoderRules';
import type { DisplayCurrency, QoderAlertState, QoderDashboardData } from '@/types/qoder';
import QoderBulletChart from './QoderBulletChart.vue';

const props = withDefaults(
  defineProps<{
    dashboard: QoderDashboardData;
    isDark?: boolean;
    currency?: DisplayCurrency;
    numberUnit?: 'en' | 'zh';
    activeAlert?: QoderAlertState | null;
    alertMultiplier?: number;
    safeSpendBasis?: 'workday' | 'calendar';
  }>(),
  {
    isDark: true,
    currency: 'credits',
    numberUnit: 'en',
    activeAlert: null,
    alertMultiplier: 3,
    safeSpendBasis: 'workday',
  },
);

const emit = defineEmits<{
  (e: 'dismiss-alert'): void;
  (e: 'update:safeSpendBasis', value: 'workday' | 'calendar'): void;
  (e: 'drill-session', sessionId: string): void;
}>();

const finops = computed(() => props.dashboard.finops);

const burnSeverity = computed(() => {
  const f = finops.value;
  if (!f) return 'none';
  return evaluateBurnSeverity(f.recent15mCredits, f.recent1hCredits, f.z15m, f.z1h, props.alertMultiplier);
});

const safeSpendBasisOptions = [
  { value: 'workday', label: '工作日', icon: 'i-lucide-briefcase' },
  { value: 'calendar', label: '自然日', icon: 'i-lucide-calendar-days' },
];

function handleBasisChange(val: unknown) {
  if (val === 'workday' || val === 'calendar') emit('update:safeSpendBasis', val);
}

const safeSpendLimit = computed(() => {
  const f = finops.value;
  if (!f) return 0;
  return props.safeSpendBasis === 'calendar' ? f.dynamicDailyCalendarCredits : f.dynamicDailyWorkdayCredits;
});

/** 今日可烧 = 今日安全线 − 今日已用；负数即已透支 */
const safeToSpend = computed(() => safeSpendLimit.value - props.dashboard.kpi.todayCredits);

const safeSpendTone = computed<'ample' | 'tight' | 'over'>(() => {
  if (safeToSpend.value < 0) return 'over';
  if (safeSpendLimit.value > 0 && safeToSpend.value / safeSpendLimit.value < 0.3) return 'tight';
  return 'ample';
});

const safeSpendUsedPct = computed(() => {
  if (safeSpendLimit.value <= 0) return 0;
  return Math.min(100, Math.round((props.dashboard.kpi.todayCredits / safeSpendLimit.value) * 100));
});

const advice = computed(() => {
  const f = finops.value;
  if (!f) return null;
  const ctx = buildRuleContext(props.dashboard, burnSeverity.value);
  ctx.safeToSpend = safeToSpend.value;
  return evaluateAdvice(ctx);
});

const adviceMeta = computed(() => {
  const level = advice.value?.level ?? 'hold';
  if (level === 'slow') {
    return {
      badge: '降速',
      icon: 'i-lucide-trending-down',
      tone: 'text-rose-400',
      badgeTone: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
    };
  }
  if (level === 'push') {
    return {
      badge: '冲',
      icon: 'i-lucide-rocket',
      tone: 'text-emerald-400',
      badgeTone: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
    };
  }
  return {
    badge: '保持',
    icon: 'i-lucide-pause-circle',
    tone: 'text-amber-400',
    badgeTone: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
  };
});

const safeSpendBulletTone = computed<'ok' | 'warn' | 'bad'>(() =>
  safeSpendTone.value === 'over' ? 'bad' : safeSpendTone.value === 'tight' ? 'warn' : 'ok',
);

/** 建议三档刻度：高亮当前档，其余灰显 */
const adviceLevels = computed(() => {
  const current = advice.value?.level ?? 'hold';
  return [
    { key: 'push', label: '冲', icon: 'i-lucide-rocket', activeClass: 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40' },
    { key: 'hold', label: '保持', icon: 'i-lucide-pause-circle', activeClass: 'bg-amber-500/20 text-amber-400 border-amber-500/40' },
    { key: 'slow', label: '降速', icon: 'i-lucide-trending-down', activeClass: 'bg-rose-500/20 text-rose-400 border-rose-500/40' },
  ].map((l) => ({ ...l, active: l.key === current }));
});

function formatAmount(credits: number): string {
  return formatCredits(credits, props.currency);
}

function formatTokens(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '0';
  if (props.numberUnit === 'zh') {
    if (val >= 100_000_000) return `${(val / 100_000_000).toFixed(2)}亿`;
    if (val >= 10_000) return `${(val / 10_000).toFixed(1)}万`;
    return String(Math.round(val));
  }
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(1)}K`;
  return String(Math.round(val));
}

const verdictMeta = computed(() => {
  const v = finops.value?.spikeVerdict ?? 'healthy';
  if (v === 'context-bloat') {
    return {
      icon: 'i-lucide-alert-octagon',
      badge: '坏脉冲预警',
      toneClass: 'text-rose-400',
      badgeTone: 'bg-rose-500/15 text-rose-400 border-rose-500/25',
    };
  }
  if (v === 'high-output') {
    return {
      icon: 'i-lucide-zap',
      badge: '良性高产出',
      toneClass: 'text-amber-400',
      badgeTone: 'bg-amber-500/15 text-amber-400 border-amber-500/25',
    };
  }
  if (v === 'idle') {
    return {
      icon: 'i-lucide-coffee',
      badge: '待机中',
      toneClass: 'text-slate-400',
      badgeTone: 'bg-slate-500/15 text-slate-400 border-slate-500/25',
    };
  }
  return {
    icon: 'i-lucide-shield-check',
    badge: '结构健康',
    toneClass: 'text-emerald-400',
    badgeTone: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/25',
  };
});

const paceProgress = computed(() => {
  const ratio = finops.value?.todayPaceRatio ?? 0;
  return Math.min(100, Math.round(ratio * 100));
});

const cardClass = computed(() =>
  props.isDark
    ? 'rounded-xl border p-3 bg-[#151230]/80 border-[#292556]'
    : 'rounded-xl border p-3 bg-white border-slate-200',
);
</script>

<template>
  <TooltipProvider :delay-duration="280" :skip-delay-duration="450">
    <div v-if="finops" class="space-y-3">
      <!-- 激活的低打扰告警条（如果有未忽略的告警） -->
      <Transition name="motion-banner">
      <div v-if="activeAlert && !activeAlert.dismissedAt">
      <div class="overflow-hidden">
      <div
        class="rounded-xl border px-3 py-2 flex items-center justify-between gap-2 text-xs"
        :class="
          activeAlert.level === 'critical'
            ? isDark
              ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
              : 'bg-rose-50 border-rose-200 text-rose-800'
            : isDark
              ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
              : 'bg-amber-50 border-amber-200 text-amber-800'
        "
      >
        <div class="flex items-start gap-2 min-w-0">
          <span class="i-lucide-bell-ring w-4 h-4 shrink-0 mt-0.5" />
          <div class="min-w-0">
            <div class="font-semibold truncate">{{ activeAlert.title }}</div>
            <div class="text-[11px] opacity-80 truncate">{{ activeAlert.detail }}</div>
          </div>
        </div>
        <button
          type="button"
          class="text-[11px] px-2 py-0.5 rounded-md border shrink-0 apple-pressable hover:opacity-85 cursor-pointer"
          :class="isDark ? 'border-white/15 bg-white/5' : 'border-black/10 bg-white'"
          @click="emit('dismiss-alert')"
        >
          知道了
        </button>
      </div>
      </div>
      </div>
      </Transition>

      <!-- 今日可烧 Safe-to-Spend：只给一个数 + 口径切换 -->
      <div :class="cardClass" class="space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="inline-flex items-center gap-1.5 text-xs font-semibold">
            <span class="i-lucide-wallet w-3.5 h-3.5 text-indigo-400" />
            今日可烧
            <Tooltip>
              <TooltipTrigger as-child>
                <span class="i-lucide-help-circle w-3 h-3 opacity-55 cursor-help" />
              </TooltipTrigger>
              <TooltipContent>
                <p>柱 = 今日已用，白线 = 今日安全线；柱越过白线即已透支后面的额度。</p>
                <p class="mt-1">工作日口径：剩余额度只摊到剩余工作日，周末不占预算，节奏最紧、也最不容易月底翻车。</p>
                <p>自然日口径：剩余额度摊到含周末的每一天，数字更好看，但周末不干活时会把额度提前吃掉，月末容易被迫降速。</p>
              </TooltipContent>
            </Tooltip>
          </span>
          <SegmentedControl
            :model-value="safeSpendBasis"
            :options="safeSpendBasisOptions"
            class="!w-auto"
            @update:model-value="handleBasisChange"
          />
        </div>

        <div class="flex items-end justify-between gap-2">
          <div
            class="text-2xl font-bold font-mono tracking-tight transition-colors duration-[180ms]"
            :class="
              safeSpendTone === 'over' ? 'text-rose-400' : safeSpendTone === 'tight' ? 'text-amber-400' : 'text-emerald-400'
            "
          >
            {{ safeToSpend < 0 ? `超支 ${formatAmount(Math.abs(safeToSpend))}` : formatAmount(safeToSpend) }}
          </div>
          <span
            class="text-[10px] px-1.5 py-0.5 rounded border font-medium shrink-0 transition-colors duration-[180ms]"
            :class="
              safeSpendTone === 'over'
                ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                : safeSpendTone === 'tight'
                  ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                  : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
            "
          >
            {{ safeSpendTone === 'over' ? '已超安全线' : safeSpendTone === 'tight' ? '余量紧张' : '充裕' }}
          </span>
        </div>

        <QoderBulletChart
          :value="dashboard.kpi.todayCredits"
          :marker="safeSpendLimit"
          :tone="safeSpendBulletTone"
          :is-dark="isDark"
        />
        <div class="flex items-center justify-between text-[10px] opacity-65 font-mono">
          <span>今日已用 {{ formatAmount(dashboard.kpi.todayCredits) }} / {{ formatAmount(safeSpendLimit) }}</span>
          <span>{{ safeSpendUsedPct }}%</span>
        </div>
      </div>

      <!-- 规则化建议（三档：冲 / 保持 / 降速） -->
      <div v-if="advice" :class="cardClass" class="space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <span class="inline-flex items-center gap-1.5 text-xs font-semibold">
            <span :class="[adviceMeta.icon, adviceMeta.tone]" class="w-3.5 h-3.5" />
            {{ advice.title }}
          </span>
          <span class="text-[10px] px-1.5 py-0.5 rounded border font-medium shrink-0" :class="adviceMeta.badgeTone">
            {{ adviceMeta.badge }}
          </span>
        </div>
        <div class="grid grid-cols-3 gap-1">
          <div
            v-for="lv in adviceLevels"
            :key="lv.key"
            class="flex items-center justify-center gap-1 rounded-md border py-1 text-[10px] font-medium transition-colors"
            :class="lv.active ? lv.activeClass : isDark ? 'border-white/10 opacity-40' : 'border-slate-200 opacity-45'"
          >
            <span :class="lv.icon" class="w-3 h-3" />
            {{ lv.label }}
          </div>
        </div>
        <p class="text-[11px] opacity-80 leading-relaxed">{{ advice.detail }}</p>
        <ul v-if="advice.reasons.length" class="space-y-0.5">
          <li
            v-for="(r, idx) in advice.reasons"
            :key="idx"
            class="text-[10px] opacity-65 font-mono flex items-start gap-1"
          >
            <span class="i-lucide-dot w-3 h-3 shrink-0 -mt-0.5" />
            <span>{{ r }}</span>
          </li>
        </ul>
      </div>

      <!-- 健康分拆解：短板优先（OEE 思路，任一维崩掉必须显形） -->
      <div :class="cardClass" class="space-y-2">
        <div class="flex items-center justify-between text-xs">
          <span class="font-semibold inline-flex items-center gap-1.5">
            <span class="i-lucide-activity w-3.5 h-3.5 text-indigo-400" />
            健康分拆解 {{ finops.healthScore }}/100 · {{ finops.healthLabel }}
          </span>
          <span class="text-[10px] opacity-60">短板优先，未取到数据的分量不计入</span>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          <div v-for="part in finops.healthBreakdown" :key="part.key" class="space-y-1">
            <div class="flex items-center justify-between text-[11px]">
              <span :class="part.key === finops.weakestHealthKey ? 'text-amber-400 font-semibold' : 'opacity-80'">
                {{ part.label }}
                <template v-if="part.key === finops.weakestHealthKey"> · 短板</template>
              </span>
              <span class="font-mono">{{ part.available ? `${part.score}/${part.max}` : '暂无' }}</span>
            </div>
            <Progress :model-value="part.available ? Math.round((part.score / part.max) * 100) : 0" class="h-1.5" />
            <div class="text-[10px] opacity-60 truncate">{{ part.detail }}</div>
          </div>
        </div>
      </div>

      <!-- 顶部 3 卡：重置倒计时与动态日均预算 / 1h 速率倍率 / 效率诊断 -->
      <div class="grid grid-cols-1 md:grid-cols-3 gap-2.5">
        <!-- 1. 周期重置倒计时 & 动态再平衡预算 -->
        <div :class="cardClass" class="space-y-2">
          <div class="flex items-center justify-between text-[11px]">
            <span class="inline-flex items-center gap-1.5 font-medium opacity-75">
              <span class="i-lucide-timer w-3.5 h-3.5 text-indigo-400" />
              周期重置倒计时
            </span>
            <Tooltip>
              <TooltipTrigger as-child>
                <span class="font-mono text-[11px] opacity-65 cursor-help">
                  {{ dayjs(dashboard.kpi.nextResetAt).format('MM-DD HH:mm') }}
                </span>
              </TooltipTrigger>
              <TooltipContent>下个账单/额度周期重置时间点</TooltipContent>
            </Tooltip>
          </div>
          <div class="text-lg font-bold font-mono tracking-tight">
            {{ finops.resetCountdownText }}
          </div>
          <div class="space-y-1">
            <div class="flex items-center justify-between text-[11px] opacity-75">
              <span>动态日均安全线</span>
              <span class="font-mono font-semibold text-indigo-400">
                {{ formatAmount(finops.dynamicDailyWorkdayCredits) }}/工作日
              </span>
            </div>
            <Progress :model-value="paceProgress" class="h-1.5" />
            <div class="flex items-center justify-between text-[10px] opacity-60 font-mono">
              <span>今日已占安全线 {{ paceProgress }}%</span>
              <span>自然日均 {{ formatAmount(finops.dynamicDailyCalendarCredits) }}</span>
            </div>
          </div>
        </div>

        <!-- 2. 1 小时实时速率倍率 (Burn Rate Multiplier) -->
        <div :class="cardClass" class="space-y-2">
          <div class="flex items-center justify-between text-[11px]">
            <span class="inline-flex items-center gap-1.5 font-medium opacity-75">
              <span class="i-lucide-gauge w-3.5 h-3.5 text-cyan-400" />
              1h 实时速率倍率
            </span>
            <Badge
              variant="outline"
              class="text-[10px] px-1.5 py-0 font-mono"
              :class="
                burnSeverity === 'fast'
                  ? 'border-rose-500/40 text-rose-400'
                  : burnSeverity === 'slow'
                    ? 'border-amber-500/40 text-amber-400'
                    : 'border-emerald-500/40 text-emerald-400'
              "
            >
              {{ finops.velocityMultiplier.toFixed(1) }}x · {{ finops.z1h.toFixed(1) }}σ
            </Badge>
          </div>
          <div class="text-lg font-bold font-mono tracking-tight">
            {{ formatAmount(finops.recent1hCredits) }}
            <span class="text-[11px] font-normal opacity-60">/ 近1h</span>
          </div>
          <div class="text-[11px] opacity-70 space-y-1">
            <div class="flex items-center justify-between font-mono">
              <span>15m 短窗 (SRE 防抖)</span>
              <span>{{ finops.z15m.toFixed(1) }}σ · {{ formatAmount(finops.recent15mCredits) }}</span>
            </div>
            <div class="flex items-center justify-between font-mono">
              <span>
                {{ finops.baselineSource === 'seasonal' ? `同刻基线 (${finops.baselineSampleDays}日)` : '7日基线' }} · 阈值
              </span>
              <span>{{ formatAmount(finops.baseline1hCredits) }}/h · ≥{{ alertMultiplier }}σ</span>
            </div>
          </div>
        </div>

        <!-- 3. 好/坏脉冲上下文效率诊断 -->
        <div :class="cardClass" class="space-y-1.5">
          <div class="flex items-center justify-between text-[11px]">
            <span class="inline-flex items-center gap-1.5 font-medium opacity-75">
              <span :class="[verdictMeta.icon, verdictMeta.toneClass]" class="w-3.5 h-3.5" />
              上下文效率诊断
            </span>
            <span class="text-[10px] px-1.5 py-0.5 rounded border font-medium" :class="verdictMeta.badgeTone">
              {{ verdictMeta.badge }}
            </span>
          </div>
          <div class="text-sm font-semibold truncate">{{ finops.spikeTitle }}</div>
          <p class="text-[11px] opacity-75 leading-relaxed line-clamp-2">
            {{ finops.spikeReason }}
          </p>
          <div
            class="text-[10px] px-2 py-1 rounded-md border flex items-start gap-1.5"
            :class="isDark ? 'bg-white/[0.03] border-white/10 text-slate-300' : 'bg-slate-50 border-slate-200 text-slate-700'"
          >
            <span class="i-lucide-lightbulb w-3 h-3 shrink-0 mt-0.5 text-amber-400" />
            <span class="leading-snug">{{ finops.actionHint }}</span>
          </div>
        </div>
      </div>

      <!-- 下方：模型单位经济性排行 + 上下文膨胀嫌疑会话 -->
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-2.5">
        <!-- 模型单位经济性 (Unit Economics) -->
        <div :class="cardClass" class="lg:col-span-2 space-y-2">
          <div class="flex items-center justify-between text-xs font-semibold">
            <span class="inline-flex items-center gap-1.5">
              <span class="i-lucide-coins w-3.5 h-3.5 text-amber-400" />
              模型单位经济性排行（今日）
            </span>
            <span class="text-[11px] font-normal opacity-60">每积分 Token 产出越高越划算</span>
          </div>

          <div v-if="finops.unitEconomics.length" class="space-y-1.5 max-h-[168px] overflow-y-auto pr-1">
            <div
              v-for="item in finops.unitEconomics"
              :key="item.model"
              class="flex items-center justify-between gap-2 text-[11px] py-1.5 px-2 rounded-lg border"
              :class="isDark ? 'bg-[#1b1740]/60 border-white/[0.06]' : 'bg-slate-50/70 border-slate-200/80'"
            >
              <div class="min-w-0 flex-1">
                <div class="font-medium truncate">{{ item.model }}</div>
                <div class="text-[10px] opacity-60 font-mono">
                  {{ item.calls }} 次 · 单次 {{ formatAmount(item.avgCreditsPerCall) }} · {{ Math.round(item.tokensPerSecond) }} tok/s
                </div>
              </div>
              <div class="text-right shrink-0 font-mono">
                <div class="font-semibold text-emerald-400">
                  {{ formatTokensPerUnit(item.tokensPerCredit, currency, formatTokens) }}
                </div>
                <div class="text-[10px] opacity-65">
                  ${{ item.costPer1MTokensUsd.toFixed(2) }} / 1M tok
                </div>
              </div>
            </div>
          </div>
          <Empty v-else description="今日暂无模型调用记录" />
        </div>

        <!-- 上下文膨胀嫌疑会话 -->
        <div :class="cardClass" class="space-y-2">
          <div class="flex items-center justify-between text-xs font-semibold">
            <span class="inline-flex items-center gap-1.5">
              <span class="i-lucide-layers w-3.5 h-3.5 text-rose-400" />
              重型长上下文会话
            </span>
            <span class="text-[10px] font-mono opacity-60">≥11万 tok/次</span>
          </div>

          <div v-if="finops.bloatedSessions.length" class="space-y-1.5">
            <button
              v-for="s in finops.bloatedSessions"
              :key="s.sessionId"
              type="button"
              class="w-full text-left p-2 rounded-lg border text-[11px] space-y-0.5 cursor-pointer apple-pressable transition-[border-color,background-color] duration-[140ms]"
              :class="
                isDark
                  ? 'bg-rose-500/[0.06] border-rose-500/20 hover:border-rose-400/55 hover:bg-rose-500/[0.12]'
                  : 'bg-rose-50 border-rose-200 hover:border-rose-300 hover:bg-rose-100/70'
              "
              @click="emit('drill-session', s.sessionId)"
            >
              <div class="flex items-center justify-between font-mono">
                <span class="font-semibold inline-flex items-center gap-1">
                  #{{ s.shortId }}
                  <span class="i-lucide-arrow-up-right w-3 h-3 opacity-55" />
                </span>
                <span class="text-rose-400 font-semibold">{{ formatAmount(s.credits) }}</span>
              </div>
              <div class="text-[10px] opacity-70 font-mono flex items-center justify-between">
                <span>{{ s.calls }} 轮对话</span>
                <span>均值 {{ formatTokens(s.avgTokensPerCall) }}/次</span>
              </div>
            </button>
          </div>
          <div
            v-else
            class="h-[120px] flex flex-col items-center justify-center text-center text-[11px] opacity-65 gap-1.5"
          >
            <span class="i-lucide-check-circle-2 w-5 h-5 text-emerald-400" />
            <span>今日无超长上下文空转会话</span>
          </div>
        </div>
      </div>
    </div>
  </TooltipProvider>
</template>
