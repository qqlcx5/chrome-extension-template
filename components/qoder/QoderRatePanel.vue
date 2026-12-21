<script lang="ts" setup>
import { computed, ref } from 'vue';
import dayjs from 'dayjs';
import { Button, Empty, SegmentedControl, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui';
import {
  buildHourlyRateSeries,
  buildPeakDemand,
  buildWindowRates,
  computeMonotonyStrain,
  computeTaskBaseline,
  extrapolatePartial,
  HOUR_MS,
  type RateBaselineBasis,
  type RateBaselineContext,
} from '@/services/qoderRate';
import { formatCredits, unitSymbol } from '@/services/qoderCurrency';
import type { DisplayCurrency, QoderUsageHistoryItem } from '@/types/qoder';
import QoderBulletChart from './QoderBulletChart.vue';
import QoderMiniBars from './QoderMiniBars.vue';
import QoderTrendChart from './QoderTrendChart.vue';

const props = withDefaults(
  defineProps<{
    histories: QoderUsageHistoryItem[];
    /** 全局小时基线（无同刻历史时的兜底），cr/h */
    globalHourBaseline?: number;
    /** 日均消耗（1 日口径基线），cr/日 */
    dayBaseline?: number;
    /** 近 7 日每日消耗，用于单调性/负荷 */
    dailyCredits?: number[];
    /** 有效剩余额度，用于「还能烧多久」 */
    remainingCredits?: number;
    /** 距重置时间戳，用于「还能烧多久」 */
    nextResetAt?: number;
    basis?: RateBaselineBasis;
    isDark?: boolean;
    currency?: DisplayCurrency;
  }>(),
  {
    globalHourBaseline: 1,
    dayBaseline: 0,
    dailyCredits: () => [],
    remainingCredits: 0,
    nextResetAt: 0,
    basis: 'hour',
    isDark: true,
    currency: 'credits',
  },
);

const emit = defineEmits<{
  (e: 'update:basis', value: RateBaselineBasis): void;
}>();

const ROLLING_HOURS = 24;
const DEMAND_MINUTES = 15;
/** 运动科学经验阈值：单调性 > 2 说明训练/消耗过于单调，风险升高 */
const MONOTONY_RISK = 2;

const basisOptions = [
  { value: 'task', label: '任务', icon: 'i-lucide-check-square' },
  { value: 'hour', label: '1 小时', icon: 'i-lucide-clock' },
  { value: 'day', label: '1 日', icon: 'i-lucide-calendar' },
];

function handleBasisChange(val: unknown) {
  if (val === 'task' || val === 'hour' || val === 'day') emit('update:basis', val);
}

const nowMs = computed(() => {
  // 依赖 histories，刷新数据时重新取当前时间
  void props.histories;
  return Date.now();
});

const taskBaseline = computed(() => computeTaskBaseline(props.histories));

const baselineCtx = computed<RateBaselineContext>(() => ({
  basis: props.basis,
  globalHourBaseline: props.globalHourBaseline,
  taskBaseline: taskBaseline.value,
  dayBaseline: props.dayBaseline || props.globalHourBaseline * 24,
}));

const windowRates = computed(() =>
  buildWindowRates(props.histories, nowMs.value, [15, 60, 360, 1440], baselineCtx.value),
);

/** 四档窗口共用同一坐标轴，柱子长度可直接横向比较 */
const windowAxisMax = computed(() => {
  let m = 0;
  for (const w of windowRates.value) {
    m = Math.max(m, w.ratePerHour, w.baselinePerHour);
  }
  return m * 1.15;
});

const currentWindow = computed(() => windowRates.value.find((w) => w.minutes === 60) ?? null);

/** 结论区：按最近 1 小时的速度，剩余额度还能撑多久 */
const currentRate = computed(() => currentWindow.value?.ratePerHour ?? 0);
const hoursLeft = computed(() => Math.max(0, (props.nextResetAt - nowMs.value) / HOUR_MS));
const hasQuota = computed(() => props.remainingCredits > 0 && hoursLeft.value > 0);

/** 可烧上限（节拍）：剩余额度摊到剩余时间 */
const safePerHour = computed(() =>
  hasQuota.value ? props.remainingCredits / hoursLeft.value : 0,
);

/** 跑道时长：剩余 ÷ 当前速度；速度为 0 时视为无限 */
const runwayHours = computed(() =>
  currentRate.value > 0 ? props.remainingCredits / currentRate.value : Number.POSITIVE_INFINITY,
);

/** 跑道 ÷ 剩余时间：< 1 表示撑不到重置 */
const runwayRatio = computed(() =>
  hasQuota.value && Number.isFinite(runwayHours.value) ? runwayHours.value / hoursLeft.value : 1,
);

const willExhaust = computed(() => hasQuota.value && runwayRatio.value < 1);
const earlyHours = computed(() => Math.max(0, hoursLeft.value - runwayHours.value));
const projectedSurplus = computed(() => props.remainingCredits - currentRate.value * hoursLeft.value);
const taktRatio = computed(() => (safePerHour.value > 0 ? currentRate.value / safePerHour.value : 0));

const heroTone = computed<'ok' | 'warn' | 'bad'>(() => {
  if (!hasQuota.value) return 'ok';
  if (runwayRatio.value < 1) return 'bad';
  if (runwayRatio.value < 1.2) return 'warn';
  return 'ok';
});

const heroTextClass = computed(() =>
  heroTone.value === 'bad' ? 'text-rose-400' : heroTone.value === 'warn' ? 'text-amber-400' : 'text-emerald-400',
);

const heroFillClass = computed(() =>
  heroTone.value === 'bad' ? 'bg-rose-500' : heroTone.value === 'warn' ? 'bg-amber-500' : 'bg-emerald-500',
);

/** 时间轴填充比例：能撑多久 ÷ 距离重置多久 */
const timelinePct = computed(() => Math.min(100, Math.max(0, runwayRatio.value * 100)));

const resetLabel = computed(() => `${dayjs(props.nextResetAt).format('MM-DD HH:mm')} 重置`);
const exhaustLabel = computed(() => dayjs(nowMs.value + runwayHours.value * HOUR_MS).format('MM-DD HH:mm'));

const hourlySeries = computed(() => {
  const start = dayjs().startOf('hour').valueOf() - (ROLLING_HOURS - 1) * HOUR_MS;
  const series = buildHourlyRateSeries(props.histories, start, ROLLING_HOURS, baselineCtx.value);
  const elapsedRatio = dayjs().minute() / 60;
  const last = series[series.length - 1];
  if (last) {
    last.rate = extrapolatePartial(last.rate, elapsedRatio);
    last.multiplier = extrapolatePartial(last.multiplier, elapsedRatio);
  }
  return series;
});

const chartPoints = computed(() =>
  hourlySeries.value.map((p) => ({
    label: dayjs(p.startMs).format('HH:00'),
    subLabel: `${dayjs(p.startMs).format('MM-DD')} ${dayjs(p.startMs).format('HH:00')}`,
    value: p.rate,
    calls: p.calls,
    isHighlight: p.startMs === dayjs().startOf('hour').valueOf(),
    isAlert: p.isOutOfControl,
  })),
);

const ratePoints = computed(() => hourlySeries.value.map((p) => ({ rate: p.rate, multiplier: p.multiplier })));

const bandPoints = computed(() =>
  hourlySeries.value.map((p) => ({
    lower: Math.max(0, p.baseline - 3 * p.sigma),
    upper: p.baseline + 3 * p.sigma,
  })),
);

const peakHour = computed(() => {
  let best = hourlySeries.value[0] ?? null;
  for (const p of hourlySeries.value) if (p.rate > (best?.rate ?? 0)) best = p;
  return best;
});

const peakMultiplierHour = computed(() => {
  let best = hourlySeries.value[0] ?? null;
  for (const p of hourlySeries.value) if (p.multiplier > (best?.multiplier ?? 0)) best = p;
  return best;
});

const ewmaNow = computed(() => hourlySeries.value[hourlySeries.value.length - 1]?.ewma ?? 0);

const outOfControlCount = computed(() => hourlySeries.value.filter((p) => p.isOutOfControl).length);

/** 逐小时失控点阵：24 格，红格 = 超出上控制限 */
const alertCells = computed(() => hourlySeries.value.map((p) => p.isOutOfControl));

/** 峰值需量：近 24 小时内的 15 分钟最大消耗（电力「最大需量」口径） */
const peakDemand = computed(() => {
  const end = dayjs().startOf('hour').valueOf() + HOUR_MS;
  return buildPeakDemand(props.histories, end - ROLLING_HOURS * HOUR_MS, end, DEMAND_MINUTES);
});

/** 近 24 小时逐 15 分钟消耗序列，用于需量分布柱 */
const demandSeries = computed(() => {
  const end = dayjs().startOf('hour').valueOf() + HOUR_MS;
  const start = end - ROLLING_HOURS * HOUR_MS;
  const bucketMs = DEMAND_MINUTES * 60 * 1000;
  const count = Math.round((end - start) / bucketMs);
  const buckets = new Array<number>(count).fill(0);
  for (const h of props.histories) {
    const ts = h.begin_at || h.time;
    if (ts < start || ts >= end) continue;
    const idx = Math.floor((ts - start) / bucketMs);
    if (idx < 0 || idx >= count) continue;
    buckets[idx] = (buckets[idx] ?? 0) + (Number(h.credits) || 0);
  }
  return buckets;
});

const demandPeakIndex = computed(() => {
  let idx = -1;
  let best = 0;
  demandSeries.value.forEach((v, i) => {
    if (v > best) {
      best = v;
      idx = i;
    }
  });
  return idx;
});

const dailyBars = computed(() => props.dailyCredits.slice(-7));

const monotony = computed(() => computeMonotonyStrain(dailyBars.value));

const showAdvanced = ref(false);

function formatAmount(credits: number): string {
  return formatCredits(credits, props.currency);
}

function windowLabel(minutes: number): string {
  if (minutes < 60) return `近 ${minutes} 分钟`;
  return `近 ${minutes / 60} 小时`;
}

function formatDuration(hours: number): string {
  if (!Number.isFinite(hours) || hours <= 0) return '0 小时';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} 分钟`;
  const total = Math.round(hours);
  const days = Math.floor(total / 24);
  const rest = total % 24;
  if (days === 0) return `${rest} 小时`;
  return rest > 0 ? `${days} 天 ${rest} 小时` : `${days} 天`;
}

function toneOf(multiplier: number): string {
  if (multiplier >= 2) return 'text-rose-400';
  if (multiplier >= 1.3) return 'text-amber-400';
  return 'text-emerald-400';
}

function toneLevel(multiplier: number): 'ok' | 'warn' | 'bad' {
  if (multiplier >= 2) return 'bad';
  if (multiplier >= 1.3) return 'warn';
  return 'ok';
}

function taktLevel(ratio: number): 'ok' | 'warn' | 'bad' {
  if (ratio >= 1.2) return 'bad';
  if (ratio >= 0.9) return 'warn';
  return 'ok';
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
      <!-- 1. 结论区：还能烧多久 -->
      <div :class="cardClass" class="space-y-2.5">
        <div class="flex items-center justify-between gap-2 text-xs font-semibold">
          <span class="inline-flex items-center gap-1.5">
            <span class="i-lucide-hourglass w-3.5 h-3.5 text-cyan-400" />
            还能烧多久
          </span>
          <span v-if="hasQuota" class="text-[10px] font-normal opacity-60 font-mono">
            剩余 {{ formatAmount(remainingCredits) }} · 距重置 {{ formatDuration(hoursLeft) }}
          </span>
        </div>

        <div class="min-h-[50px]">
        <Transition name="motion-tab" mode="out-in">
        <div v-if="!hasQuota" key="no-quota" class="space-y-1">
          <div class="text-sm font-semibold opacity-80">暂无额度数据</div>
          <div class="text-[11px] opacity-60">
            抓取到额度与重置时间后，这里会直接告诉你还能烧多久。当前速度 {{ formatAmount(currentRate) }}/h。
          </div>
        </div>

        <div v-else-if="currentRate <= 0" key="idle" class="space-y-1">
          <div class="text-xl font-bold tracking-tight text-emerald-400">最近 1 小时没在烧</div>
          <div class="text-[11px] opacity-70">
            按这个速度，到 {{ resetLabel }} 时额度不会减少，还剩 {{ formatAmount(remainingCredits) }}。
          </div>
        </div>

        <div v-else-if="willExhaust" key="exhaust" class="space-y-1">
          <div class="text-xl font-bold tracking-tight transition-colors duration-[180ms]" :class="heroTextClass">
            还能烧 {{ formatDuration(runwayHours) }}
          </div>
          <div class="text-[11px] opacity-70">
            按最近 1 小时的速度，会在 <strong class="font-mono">{{ exhaustLabel }}</strong> 烧完，比 {{ resetLabel }} 早
            {{ formatDuration(earlyHours) }}。
          </div>
        </div>

        <div v-else key="safe" class="space-y-1">
          <div class="text-xl font-bold tracking-tight transition-colors duration-[180ms]" :class="heroTextClass">够烧到重置</div>
          <div class="text-[11px] opacity-70">
            按最近 1 小时的速度，到 {{ resetLabel }} 时预计还剩
            <strong class="font-mono">{{ formatAmount(Math.max(0, projectedSurplus)) }}</strong>。
          </div>
        </div>
        </Transition>
        </div>

        <!-- 额度时间轴：整条 = 现在到重置，填充 = 按当前速度能撑到的位置 -->
        <div v-if="hasQuota && currentRate > 0" class="space-y-1">
          <div class="relative h-3 w-full rounded-full" :class="isDark ? 'bg-white/10' : 'bg-slate-200'">
            <div class="h-full w-full rounded-full overflow-hidden">
              <div
                class="h-full w-full rounded-full origin-left transition-[transform,background-color] duration-[320ms] ease-[var(--motion-ease-out)]"
                :class="heroFillClass"
                :style="{ transform: `scaleX(${timelinePct / 100})` }"
              />
            </div>
            <span
              class="absolute -top-1 -bottom-1 right-0 w-0.5 rounded-full"
              :class="isDark ? 'bg-white/75' : 'bg-slate-500'"
            />
          </div>
          <div class="flex items-center justify-between text-[10px] font-mono opacity-65">
            <span>现在</span>
            <span v-if="willExhaust" class="inline-flex items-center gap-1 text-rose-400">
              <span class="i-lucide-alert-triangle w-3 h-3" />
              {{ exhaustLabel }} 烧完
            </span>
            <span>{{ resetLabel }}</span>
          </div>
        </div>

        <!-- 三个关键读数 -->
        <div class="grid grid-cols-3 gap-2 pt-0.5">
          <div
            class="rounded-lg border p-2"
            :class="isDark ? 'bg-[#1b1740]/60 border-white/[0.06]' : 'bg-slate-50 border-slate-200/80'"
          >
            <div class="text-[10px] opacity-65">当前速度（近 1 小时）</div>
            <div class="text-sm font-bold font-mono mt-0.5">{{ formatAmount(currentRate) }}/h</div>
          </div>
          <div
            class="rounded-lg border p-2"
            :class="isDark ? 'bg-[#1b1740]/60 border-white/[0.06]' : 'bg-slate-50 border-slate-200/80'"
          >
            <div class="text-[10px] opacity-65">可烧上限（摊到重置）</div>
            <div class="text-sm font-bold font-mono mt-0.5">
              {{ safePerHour > 0 ? `${formatAmount(safePerHour)}/h` : '—' }}
            </div>
          </div>
          <div
            class="rounded-lg border p-2"
            :class="isDark ? 'bg-[#1b1740]/60 border-white/[0.06]' : 'bg-slate-50 border-slate-200/80'"
          >
            <div class="text-[10px] opacity-65">跟平时比</div>
            <div class="text-sm font-bold font-mono mt-0.5" :class="toneOf(currentWindow?.multiplier ?? 0)">
              {{ (currentWindow?.multiplier ?? 0).toFixed(2) }}x
            </div>
          </div>
        </div>
      </div>

      <!-- 2. 跟平时比：口径切换 -->
      <div class="flex flex-wrap items-center justify-between gap-2 px-1">
        <div class="flex items-center gap-1.5 text-xs font-semibold">
          <span class="i-lucide-scale w-3.5 h-3.5 text-indigo-400" />
          跟平时比
          <Tooltip>
            <TooltipTrigger as-child>
              <span class="i-lucide-help-circle w-3 h-3 opacity-55 cursor-help" />
            </TooltipTrigger>
            <TooltipContent>
              <p>倍率 = 实际 ÷ 平时（白线）。1x 表示跟平时一样，越高越贵。</p>
              <p class="mt-1">任务：单次调用均价 ÷ 历史单次定额，看每次任务是否变贵。</p>
              <p>1 小时：近两日同一钟点的中位数，最贴近「现在本来就该花多少」。</p>
              <p>1 日：日均消耗按窗口切分，最平滑但看不出忙闲规律。</p>
            </TooltipContent>
          </Tooltip>
        </div>
        <SegmentedControl
          :model-value="basis"
          :options="basisOptions"
          class="!w-auto"
          @update:model-value="handleBasisChange"
        />
      </div>

      <!-- 3. 四个时间窗口（同一把尺子，可直接比长短） -->
      <div :class="cardClass" class="space-y-2">
        <div v-for="w in windowRates" :key="w.minutes" class="grid grid-cols-[72px_1fr_auto] items-center gap-2">
          <span class="text-[11px] opacity-75">{{ windowLabel(w.minutes) }}</span>
          <QoderBulletChart
            :value="w.ratePerHour"
            :marker="w.baselinePerHour"
            :max="windowAxisMax"
            :tone="toneLevel(w.multiplier)"
            :is-dark="isDark"
          />
          <span class="font-mono text-[11px] text-right whitespace-nowrap">
            <strong :class="toneOf(w.multiplier)">{{ formatAmount(w.ratePerHour) }}/h</strong>
            <span class="opacity-60 ml-1">{{ w.multiplier.toFixed(2) }}x</span>
          </span>
        </div>
        <div class="text-[10px] opacity-60">
          四条共用同一把尺子，长短可直接比；白线 = 平时同一时段，条超过白线 = 现在比平时烧得快。
        </div>
      </div>

      <!-- 4. 每小时烧多少（主图） -->
      <div :class="cardClass" class="space-y-1.5">
        <div class="flex flex-wrap items-center justify-between gap-2 text-[10px] opacity-70 font-mono">
          <span class="inline-flex items-center gap-1">
            <span class="w-2 h-2 rounded-sm bg-rose-500 inline-block" />超出平时太多
            <span class="w-2 h-2 rounded-sm bg-indigo-500 inline-block ml-2" />每小时消耗
            <span class="w-3 h-0.5 bg-pink-400 inline-block ml-2" />倍率
          </span>
          <span>最近趋势 {{ ewmaNow.toFixed(2) }}x · 异常 {{ outOfControlCount }} / {{ hourlySeries.length }} 小时</span>
        </div>
        <QoderTrendChart
          v-if="chartPoints.length"
          :points="chartPoints"
          :rate-points="ratePoints"
          :band-points="bandPoints"
          band-label="平时+3σ"
          :show-rate="true"
          rate-label="倍率"
          :unit="`每小时消耗 ${unitSymbol(currency)}/h`"
          :show-points="false"
          :show-labels="false"
          chart-style="bar"
          :height="220"
          :is-dark="isDark"
          :currency="currency"
        />
        <Empty v-else title="暂无速率数据" description="点击右上角「抓取数据」加载" />
      </div>

      <!-- 5. 高级诊断（默认收起） -->
      <div class="space-y-2">
        <Button
          variant="ghost"
          size="sm"
          class="!text-xs"
          :aria-expanded="showAdvanced"
          @click="showAdvanced = !showAdvanced"
        >
          <span
            class="i-lucide-chevron-right w-3.5 h-3.5 transition-transform duration-[180ms] ease-[var(--motion-ease-out)]"
            :class="showAdvanced ? 'rotate-90' : ''"
          />
          高级诊断（节拍 · 峰值需量 · 单调性 · 漂移）
        </Button>

        <div class="motion-collapse-grid" :data-open="showAdvanced">
        <div class="motion-collapse-inner">
        <div class="space-y-2.5 pt-1">
          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5 text-[11px]">
            <!-- 节拍：白线 = 每小时最多能烧，条 = 近 1 小时实际 -->
            <div :class="cardClass" class="space-y-1.5">
              <div class="opacity-70 flex items-center gap-1.5">
                <span class="i-lucide-timer w-3.5 h-3.5 text-indigo-400" />
                节拍
                <Tooltip>
                  <TooltipTrigger as-child>
                    <span class="i-lucide-help-circle w-3 h-3 opacity-55 cursor-help" />
                  </TooltipTrigger>
                  <TooltipContent>
                    制造业节拍时间：剩余额度摊到剩余 {{ hoursLeft.toFixed(1) }} 小时 = 每小时最多能烧多少（白线）。条超过白线就是在透支后面的额度。
                  </TooltipContent>
                </Tooltip>
              </div>
              <div class="flex items-baseline justify-between font-mono">
                <span class="font-semibold text-sm">{{ formatAmount(currentRate) }}/h</span>
                <span class="text-[10px] opacity-70" :class="toneOf(taktRatio)">{{ taktRatio.toFixed(2) }}x</span>
              </div>
              <QoderBulletChart
                :value="currentRate"
                :marker="safePerHour"
                :tone="taktLevel(taktRatio)"
                :is-dark="isDark"
              />
              <div class="text-[10px] opacity-60 font-mono">可烧 {{ formatAmount(safePerHour) }}/h</div>
            </div>

            <!-- 峰值需量：近 24 小时逐 15 分钟柱，红柱 = 最大需量 -->
            <div :class="cardClass" class="space-y-1.5">
              <div class="opacity-70 flex items-center gap-1.5">
                <span class="i-lucide-zap w-3.5 h-3.5 text-amber-400" />
                峰值需量
                <Tooltip>
                  <TooltipTrigger as-child>
                    <span class="i-lucide-help-circle w-3 h-3 opacity-55 cursor-help" />
                  </TooltipTrigger>
                  <TooltipContent>
                    电力最大需量口径：近 24 小时内任意 15 分钟窗口的最大消耗（红柱），用来识别短时爆发。
                  </TooltipContent>
                </Tooltip>
              </div>
              <div v-if="peakDemand" class="flex items-baseline justify-between font-mono">
                <span class="font-semibold text-sm">{{ formatAmount(peakDemand.credits) }}</span>
                <span class="text-[10px] opacity-70">{{ dayjs(peakDemand.startMs).format('HH:mm') }}</span>
              </div>
              <QoderMiniBars
                :values="demandSeries"
                :highlight-index="demandPeakIndex"
                :height="40"
                :is-dark="isDark"
              />
              <div v-if="peakDemand" class="text-[10px] opacity-60 font-mono">
                折合 {{ formatAmount(peakDemand.ratePerHour) }}/h
              </div>
            </div>

            <!-- 单调性：近 7 日柱 + 均值虚线 + ±1SD 带；子弹图对照风险阈值 -->
            <div :class="cardClass" class="space-y-1.5">
              <div class="opacity-70 flex items-center gap-1.5">
                <span class="i-lucide-repeat w-3.5 h-3.5 text-emerald-400" />
                单调性
                <Tooltip>
                  <TooltipTrigger as-child>
                    <span class="i-lucide-help-circle w-3 h-3 opacity-55 cursor-help" />
                  </TooltipTrigger>
                  <TooltipContent>
                    运动科学训练单调性 = 日均 ÷ 日标准差。柱是近 7 日消耗，虚线是日均，灰带是 ±1 标准差。白线阈值 2：越接近越说明每天烧得「一个模子」，风险高；越低说明忽高忽低。负荷 = 总消耗 × 单调性。
                  </TooltipContent>
                </Tooltip>
              </div>
              <div class="flex items-baseline justify-between font-mono">
                <span class="font-semibold text-sm">{{ monotony.monotony.toFixed(2) }}</span>
                <span class="text-[10px] opacity-70">负荷 {{ Math.round(monotony.strain) }}</span>
              </div>
              <QoderMiniBars
                :values="dailyBars"
                :mean="monotony.mean"
                :sd="monotony.sd"
                :height="40"
                :is-dark="isDark"
              />
              <QoderBulletChart
                :value="monotony.monotony"
                :marker="MONOTONY_RISK"
                :max="4"
                :tone="monotony.monotony >= MONOTONY_RISK ? 'bad' : monotony.monotony >= 1.2 ? 'warn' : 'ok'"
                :is-dark="isDark"
              />
            </div>

            <!-- 漂移：EWMA 子弹图 + 逐小时失控点阵 -->
            <div :class="cardClass" class="space-y-1.5">
              <div class="opacity-70 flex items-center gap-1.5">
                <span class="i-lucide-activity w-3.5 h-3.5 text-rose-400" />
                漂移 EWMA
                <Tooltip>
                  <TooltipTrigger as-child>
                    <span class="i-lucide-help-circle w-3 h-3 opacity-55 cursor-help" />
                  </TooltipTrigger>
                  <TooltipContent>
                    SPC 指数加权移动平均（λ=0.3）：对缓慢爬升比单点更敏感。白线 = 1x 基线，条超过说明趋势性变贵。下方 24 格 = 逐小时是否超出上控制限。
                  </TooltipContent>
                </Tooltip>
              </div>
              <div class="flex items-baseline justify-between font-mono">
                <span class="font-semibold text-sm">{{ ewmaNow.toFixed(2) }}x</span>
                <span class="text-[10px] opacity-70">失控 {{ outOfControlCount }}</span>
              </div>
              <QoderBulletChart :value="ewmaNow" :marker="1" :max="3" :tone="toneLevel(ewmaNow)" :is-dark="isDark" />
              <div class="flex items-center gap-0.5 pt-0.5">
                <span
                  v-for="(alert, i) in alertCells"
                  :key="i"
                  class="flex-1 h-1.5 rounded-[1px]"
                  :class="alert ? 'bg-rose-500' : isDark ? 'bg-white/10' : 'bg-slate-200'"
                />
              </div>
            </div>
          </div>

          <div
            v-if="peakHour"
            :class="cardClass"
            class="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono opacity-75"
          >
            <span class="inline-flex items-center gap-1.5">
              <span class="i-lucide-flame w-3 h-3 text-rose-400" />
              峰值 {{ dayjs(peakHour.startMs).format('MM-DD HH:00') }} · {{ formatAmount(peakHour.rate) }}/h
            </span>
            <span v-if="peakMultiplierHour">最高倍率 {{ peakMultiplierHour.multiplier.toFixed(2) }}x</span>
          </div>
        </div>
        </div>
        </div>
      </div>
    </div>
  </TooltipProvider>
</template>
