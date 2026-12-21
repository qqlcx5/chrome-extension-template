<script lang="ts" setup>
import { computed, ref } from 'vue';
import { Empty, Progress, SegmentedControl, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui';
import { formatCredits } from '@/services/qoderCurrency';
import type { DisplayCurrency, QoderAttribution, QoderAttributionItem } from '@/types/qoder';

const props = withDefaults(
  defineProps<{
    attribution: QoderAttribution;
    /** 归因窗口小时数，用于把累计消耗折算成速率 */
    windowHours?: number;
    isDark?: boolean;
    currency?: DisplayCurrency;
    numberUnit?: 'en' | 'zh';
  }>(),
  {
    windowHours: 72,
    isDark: true,
    currency: 'credits',
    numberUnit: 'en',
  },
);

type DimensionKey = 'byKind' | 'byOperation' | 'bySource' | 'bySession';

const emit = defineEmits<{
  (e: 'drill-session', sessionId: string): void;
}>();

const dimension = ref<DimensionKey>('byKind');

const dimensionOptions = [
  { value: 'byKind', label: '类型', icon: 'i-lucide-shapes' },
  { value: 'byOperation', label: '操作', icon: 'i-lucide-wrench' },
  { value: 'bySource', label: '来源', icon: 'i-lucide-terminal' },
  { value: 'bySession', label: '会话', icon: 'i-lucide-messages-square' },
];

const items = computed<QoderAttributionItem[]>(() => props.attribution[dimension.value] || props.attribution.byKind);

const topItem = computed(() => items.value[0] ?? null);

function rateOf(credits: number): number {
  return credits / Math.max(1, props.windowHours);
}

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
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(1)}K`;
  return String(Math.round(val));
}

const cardClass = computed(() =>
  props.isDark
    ? 'rounded-xl border p-3 bg-[#151230]/80 border-[#292556]'
    : 'rounded-xl border p-3 bg-white border-slate-200',
);
</script>

<template>
  <TooltipProvider :delay-duration="280" :skip-delay-duration="450">
    <div class="space-y-3">
      <!-- 总表读数 + 维度切换 -->
      <div :class="cardClass" class="space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 text-xs font-semibold">
            <span class="i-lucide-split w-3.5 h-3.5 text-indigo-400" />
            消耗归因
            <Tooltip>
              <TooltipTrigger as-child>
                <span class="i-lucide-help-circle w-3 h-3 opacity-55 cursor-help" />
              </TooltipTrigger>
              <TooltipContent>
                像电力公司只装一块总电表、却能拆出每台家电耗电一样：这里把总消耗按不同维度拆开，先看谁占大头，再决定砍哪里。
              </TooltipContent>
            </Tooltip>
          </div>
          <SegmentedControl v-model="dimension" :options="dimensionOptions" class="!w-auto" />
        </div>

        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <div class="text-lg font-bold font-mono tracking-tight">
            {{ formatAmount(attribution.totalCredits) }}
            <span class="text-[11px] font-normal opacity-60">/ {{ attribution.windowLabel }}</span>
          </div>
          <div class="text-[11px] opacity-70 font-mono">
            {{ attribution.totalCalls }} 次调用
            <template v-if="topItem">
              · 最大项 {{ topItem.label }} 占 {{ topItem.percentage.toFixed(0) }}%
            </template>
          </div>
        </div>
      </div>

      <!-- 分解明细 -->
      <Transition name="motion-tab" mode="out-in">
      <div v-if="items.length" :key="dimension" :class="cardClass" class="space-y-2">
        <div
          v-for="item in items"
          :key="item.key"
          class="space-y-1 py-1.5 border-b last:border-b-0 transition-colors duration-[140ms]"
          :class="[
            isDark ? 'border-white/[0.06]' : 'border-slate-100',
            dimension === 'bySession'
              ? 'cursor-pointer rounded-lg px-1.5 -mx-1.5 hover:bg-black/[0.03] dark:hover:bg-white/[0.05]'
              : '',
          ]"
          @click="dimension === 'bySession' ? emit('drill-session', item.key) : undefined"
        >
          <div class="flex items-center justify-between gap-2 text-xs">
            <span class="font-medium truncate inline-flex items-center gap-1">
              <span class="truncate">{{ item.label }}</span>
              <span v-if="dimension === 'bySession'" class="i-lucide-arrow-up-right w-3 h-3 opacity-50 shrink-0" />
            </span>
            <span class="font-mono shrink-0">
              {{ formatAmount(item.credits) }}
              <span class="opacity-60">· {{ item.percentage.toFixed(1) }}%</span>
            </span>
          </div>
          <Progress :model-value="Math.min(100, Math.round(item.percentage))" class="h-1.5" />
          <div class="flex items-center justify-between gap-2 text-[10px] opacity-65 font-mono">
            <span>{{ item.calls }} 次 · {{ formatTokens(item.tokens) }} tok</span>
            <span>单次 {{ formatAmount(item.avgCreditsPerCall) }} · 速率 {{ formatAmount(rateOf(item.credits)) }}/h</span>
          </div>
        </div>
      </div>
      <Empty v-else :key="`${dimension}-empty`" title="该维度暂无记录" description="换个维度看看，或点击右上角「抓取数据」" />
      </Transition>
    </div>
  </TooltipProvider>
</template>
