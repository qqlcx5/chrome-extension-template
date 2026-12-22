<script lang="ts" setup>
import { Button, Tooltip } from '@/components/ui';
import { formatCredits } from '@/services/qoderCurrency';
import type {
  DisplayCurrency,
  QoderAccountSnapshot,
  QoderDashboardData,
} from '@/types/qoder';

const props = defineProps<{
  isDark: boolean;
  plainSummary: { headline: string; advice: string; tone: 'ok' | 'warn' | 'danger' } | null;
  needsSwitchNudge: boolean;
  topBloatedSession: { sessionId: string; shortId: string } | null;
  recommendedSwitchAccount: QoderAccountSnapshot | null;
  switchingAccount: boolean;
  displayCurrency: DisplayCurrency;
  finops: QoderDashboardData['finops'];
  healthTooltip: string;
}>();

const emit = defineEmits<{
  (e: 'drill-session', sessionId: string): void;
  (e: 'switch-account', userId: string): void;
}>();

function formatNum(val: number | undefined, decimals = 0): string {
  if (val === undefined || !Number.isFinite(val)) return '0';
  if (props.displayCurrency === 'credits') {
    return decimals > 0 ? val.toFixed(decimals) : String(Math.round(val));
  }
  return formatCredits(val, props.displayCurrency, decimals > 0 ? decimals : undefined);
}
</script>

<template>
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
              @click="emit('drill-session', topBloatedSession.sessionId)"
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
              @click="emit('switch-account', recommendedSwitchAccount.userId)"
            >
              切至 {{ recommendedSwitchAccount.name }} (余 {{ formatNum(recommendedSwitchAccount.effectiveRemainingCredits) }})
            </Button>
            <template v-if="finops">
              <Tooltip
                content="ACWR 急慢性负荷比 = 近7日均值 ÷ 区间基线均值（0.75~1.35 为高效甜区，>1.35 为高负荷透支）"
              >
                <span
                  class="text-[10px] font-mono px-1.5 py-0.5 rounded border cursor-help"
                  :class="
                    finops.acwrZone === 'overload'
                      ? 'border-rose-500/35 text-rose-400 bg-rose-500/10'
                      : finops.acwrZone === 'sweet-spot'
                        ? 'border-emerald-500/35 text-emerald-400 bg-emerald-500/10'
                        : 'border-slate-500/30 opacity-75'
                  "
                >
                  ACWR {{ finops.acwr.toFixed(1) }}x
                </span>
              </Tooltip>
              <Tooltip :content="healthTooltip">
                <span
                  class="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded border cursor-help"
                  :class="
                    finops.healthScore >= 75
                      ? isDark
                        ? 'border-white/15 bg-white/5 text-slate-200'
                        : 'border-slate-300 bg-white text-slate-700'
                      : finops.healthScore >= 55
                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-400'
                        : 'border-rose-500/40 bg-rose-500/10 text-rose-400'
                  "
                >
                  健康 {{ finops.healthScore }}
                </span>
              </Tooltip>
            </template>
            <slot name="extra-actions" />
          </div>
        </div>
      </div>
    </div>
  </Transition>
</template>
