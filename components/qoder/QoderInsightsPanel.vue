<script lang="ts" setup>
import { computed, ref } from 'vue';
import dayjs from 'dayjs';
import { Badge, Progress, Slider, Tooltip, TooltipProvider } from '@/components/ui';
import { formatCredits } from '@/services/qoderCurrency';
import type { DisplayCurrency, QoderDashboardData } from '@/types/qoder';

const props = withDefaults(
  defineProps<{
    dashboard: QoderDashboardData;
    isDark?: boolean;
    currency?: DisplayCurrency;
  }>(),
  {
    isDark: true,
    currency: 'credits',
  },
);

// What-If 省流模拟器（Slider 组件使用 number[]）
const shiftPercentArr = ref<number[]>([50]);
const shiftPercent = computed(() => shiftPercentArr.value[0] ?? 50);

const total30d = computed(() =>
  props.dashboard.dailySeries.reduce((s, d) => s + d.credits, 0),
);

// 1. 算力段位（基于近 30 天累计 Credits）
const rankInfo = computed(() => {
  const v = total30d.value;
  const tiers = [
    { name: '算力新兵', min: 0, max: 2000, color: 'text-slate-400', icon: 'i-lucide-shield' },
    { name: '白银极客', min: 2000, max: 8000, color: 'text-cyan-300', icon: 'i-lucide-medal' },
    { name: '黄金架构师', min: 8000, max: 20000, color: 'text-amber-400', icon: 'i-lucide-award' },
    { name: '钻石指挥官', min: 20000, max: 45000, color: 'text-indigo-400', icon: 'i-lucide-gem' },
    { name: '算力王者', min: 45000, max: 100000, color: 'text-rose-400', icon: 'i-lucide-crown' },
  ];
  let current = tiers[0]!;
  for (const t of tiers) {
    if (v >= t.min) current = t;
  }
  const pct = Math.min(100, Math.round(((v - current.min) / Math.max(1, current.max - current.min)) * 100));
  return { ...current, pct, total: Math.round(v) };
});

// 2. 今日编码人格
const persona = computed(() => {
  const snaps = props.dashboard.daySnapshots;
  const today = snaps?.today;
  const todayCredits = props.dashboard.kpi.todayCredits;
  const models = today?.modelStats ?? props.dashboard.todayModelStats;
  const flashStat = models.find((m) => m.model.toLowerCase().includes('flash'));
  const hasNightCalls = (today?.histories ?? []).some((h) => {
    const hr = dayjs(h.begin_at || h.time).hour();
    return hr >= 0 && hr <= 5;
  });

  if (hasNightCalls) {
    return { icon: 'i-lucide-moon', tone: 'text-indigo-400 bg-indigo-500/15', title: '深夜修仙党', desc: '凌晨仍在与 AI 并肩作战，注意休息' };
  }
  if (todayCredits >= 5000) {
    return { icon: 'i-lucide-flame', tone: 'text-amber-400 bg-amber-500/15', title: '算力狂飙手', desc: '今日火力全开，高强度推进复杂任务' };
  }
  if (flashStat && flashStat.percentage >= 65) {
    return { icon: 'i-lucide-zap', tone: 'text-cyan-400 bg-cyan-500/15', title: '极速省流侠', desc: '善用轻量模型高频迭代，性价比拉满' };
  }
  if (models[0] && models[0].percentage >= 65 && !models[0].model.toLowerCase().includes('flash')) {
    return { icon: 'i-lucide-gem', tone: 'text-violet-400 bg-violet-500/15', title: '极致精度控', desc: '偏爱旗舰模型一锤定音，追求最高质量' };
  }
  if (todayCredits < 300) {
    return { icon: 'i-lucide-leaf', tone: 'text-emerald-400 bg-emerald-500/15', title: '佛系养生派', desc: '今日轻量使用或深度思考中，额度充沛' };
  }
  return { icon: 'i-lucide-rocket', tone: 'text-indigo-400 bg-indigo-500/15', title: '稳健巡航手', desc: '节奏均衡，兼顾开发效率与配额健康' };
});

// 3. 趣味等价物换算
const funEquivalents = computed(() => {
  const usd = total30d.value * 0.0132;
  const cny = usd * 7.25;
  const coffees = Math.max(1, Math.round(cny / 15));
  const savedHours = Math.max(1, Math.round(total30d.value / 180));
  return { coffees, savedHours, money: formatCredits(total30d.value, props.currency) };
});

// 4. 近 3 日 24 小时编码生物钟
const rhythm24h = computed(() => {
  const buckets = Array.from({ length: 24 }, (_, h) => ({ hour: h, credits: 0 }));
  const snaps = props.dashboard.daySnapshots;
  const list = snaps ? [snaps.today, snaps.yesterday, snaps['day-before']] : [];
  for (const s of list) {
    s?.hourly.forEach((pt, idx) => {
      if (buckets[idx]) buckets[idx].credits += pt.credits;
    });
  }
  const maxVal = Math.max(1, ...buckets.map((b) => b.credits));
  let peakHour = 0;
  buckets.forEach((b, i) => {
    if (b.credits > (buckets[peakHour]?.credits ?? 0)) peakHour = i;
  });
  return { buckets, maxVal, peakHour };
});

// 5. What-If 省流模拟器
const whatIfResult = computed(() => {
  const avg7d = props.dashboard.kpi.workdayAvg7d || props.dashboard.kpi.dailyAvg || 100;
  const rem = props.dashboard.kpi.effectiveRemainingCredits ?? props.dashboard.kpi.remainingCredits;
  const savingFactor = 1 - (shiftPercent.value / 100) * 0.65;
  const newDaily = Math.max(10, avg7d * savingFactor);
  const oldDays = avg7d > 0 ? rem / avg7d : 99;
  const newDays = rem / newDaily;
  return {
    extraDays: Math.max(0, newDays - oldDays).toFixed(1),
    newDaily: Math.round(newDaily),
  };
});

// 6. 成就徽章墙
const achievements = computed(() => {
  const kpi = props.dashboard.kpi;
  const heatItems = props.dashboard.heatmap?.items ?? [];
  const has8k = kpi.peakCredits >= 8000 || heatItems.some((i) => i.value >= 8000);
  const has1kToday = kpi.todayCredits >= 1000;
  const has100Calls = kpi.todayCalls >= 100;
  const flash = props.dashboard.todayModelStats.find((m) => m.model.toLowerCase().includes('flash'));
  const hasFlashMaster = Boolean(flash && flash.percentage >= 60);
  const hasNight = (props.dashboard.todayHistories ?? []).some((h) => {
    const hr = dayjs(h.begin_at || h.time).hour();
    return hr >= 0 && hr <= 5;
  });

  let maxStreak = 0;
  let cur = 0;
  for (const it of heatItems) {
    if (it.value > 0) {
      cur++;
      if (cur > maxStreak) maxStreak = cur;
    } else {
      cur = 0;
    }
  }

  return [
    { icon: 'i-lucide-trophy', name: '千禧之战', desc: `单日消耗 ≥ ${formatCredits(1000, props.currency)}`, unlocked: has1kToday || kpi.peakCredits >= 1000 },
    { icon: 'i-lucide-flame', name: '八千岁', desc: `单日峰值 ≥ ${formatCredits(8000, props.currency)}`, unlocked: has8k },
    { icon: 'i-lucide-repeat', name: '七日连击', desc: '连续活跃 ≥ 7 天', unlocked: maxStreak >= 7 },
    { icon: 'i-lucide-zap', name: '百次召唤', desc: '单日调用 ≥ 100 次', unlocked: has100Calls },
    { icon: 'i-lucide-shield-check', name: '精打细算', desc: '轻量模型占比 ≥ 60%', unlocked: hasFlashMaster },
    { icon: 'i-lucide-moon', name: '夜猫认证', desc: '凌晨 00–05 点活跃', unlocked: hasNight },
  ];
});
</script>

<template>
  <TooltipProvider :delay-duration="280" :skip-delay-duration="450">
    <div class="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
      <!-- 左上：编码人格 + 算力段位 -->
      <div
        class="rounded-xl border p-2.5 space-y-2"
        :class="isDark ? 'bg-[#1a163b] border-[#2e2960]' : 'bg-slate-50 border-slate-200'"
      >
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" :class="persona.tone">
              <span :class="persona.icon" class="w-4 h-4" />
            </div>
            <div class="min-w-0">
              <div class="font-bold text-sm truncate">{{ persona.title }}</div>
              <div class="text-[11px] opacity-65 truncate">{{ persona.desc }}</div>
            </div>
          </div>
          <div class="text-right shrink-0">
            <div class="font-bold flex items-center justify-end gap-1" :class="rankInfo.color">
              <span :class="rankInfo.icon" class="w-3.5 h-3.5" />
              <span>{{ rankInfo.name }}</span>
            </div>
            <div class="text-[10px] opacity-60 font-mono">周期 {{ formatCredits(rankInfo.total, currency) }}</div>
          </div>
        </div>

        <div class="space-y-1.5">
          <Progress :model-value="rankInfo.pct" accent="blue" />
          <div class="flex items-center justify-between text-[10px] opacity-75">
            <span class="inline-flex items-center gap-1">
              <span class="i-lucide-coffee w-3 h-3 text-amber-400" />
              约 {{ funEquivalents.coffees }} 杯咖啡 ({{ funEquivalents.money }})
            </span>
            <span class="inline-flex items-center gap-1">
              <span class="i-lucide-clock w-3 h-3 text-indigo-400" />
              约省下 {{ funEquivalents.savedHours }}h 编码
            </span>
          </div>
        </div>
      </div>

      <!-- 右上：What-If 省流模拟器 + 24h 编码生物钟 -->
      <div
        class="rounded-xl border p-2.5 space-y-2"
        :class="isDark ? 'bg-[#1a163b] border-[#2e2960]' : 'bg-slate-50 border-slate-200'"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="font-semibold inline-flex items-center gap-1.5">
            <span class="i-lucide-flask-conical w-3.5 h-3.5 text-indigo-400" />
            省流模拟：切换 {{ shiftPercent }}% 轻量模型
          </span>
          <Badge variant="success">+{{ whatIfResult.extraDays }} 工作日</Badge>
        </div>

        <div class="py-1">
          <Slider v-model="shiftPercentArr" :min="0" :max="100" :step="10" accent="purple" />
        </div>

        <div class="space-y-1">
          <div class="flex items-center justify-between text-[10px] opacity-70">
            <span class="inline-flex items-center gap-1">
              <span class="i-lucide-activity w-3 h-3 text-indigo-400" />
              近3日编码生物钟
            </span>
            <span class="font-mono text-amber-400">最猛时段 {{ String(rhythm24h.peakHour).padStart(2, '0') }}:00</span>
          </div>
          <div class="flex items-end gap-[2px] h-7">
            <Tooltip
              v-for="b in rhythm24h.buckets"
              :key="b.hour"
              :content="`${String(b.hour).padStart(2, '0')}:00 · ${formatCredits(b.credits, currency)}`"
            >
              <div
                class="flex-1 rounded-t-[2px] transition-[opacity,background-color] duration-[140ms] hover:opacity-95 cursor-pointer"
                :class="
                  b.hour === rhythm24h.peakHour
                    ? 'bg-amber-400'
                    : b.credits > 0
                      ? 'bg-indigo-400/75'
                      : isDark
                        ? 'bg-[#25204d]'
                        : 'bg-slate-200'
                "
                :style="{ height: `${Math.max(12, Math.round((b.credits / rhythm24h.maxVal) * 100))}%` }"
              />
            </Tooltip>
          </div>
        </div>
      </div>

      <!-- 底部跨栏：成就徽章墙 -->
      <div
        class="md:col-span-2 rounded-xl border p-2.5"
        :class="isDark ? 'bg-[#1a163b] border-[#2e2960]' : 'bg-slate-50 border-slate-200'"
      >
        <div class="text-xs font-semibold mb-1.5 flex items-center justify-between">
          <span class="inline-flex items-center gap-1.5">
            <span class="i-lucide-award w-3.5 h-3.5 text-amber-500" />
            算力成就墙
          </span>
          <Badge variant="primary">
            已解锁 {{ achievements.filter((a) => a.unlocked).length }} / {{ achievements.length }}
          </Badge>
        </div>
        <div class="grid grid-cols-3 sm:grid-cols-6 gap-2">
          <Tooltip v-for="a in achievements" :key="a.name" :content="a.desc">
            <div
              class="rounded-lg border p-1.5 text-center cursor-default"
              :class="
                a.unlocked
                  ? isDark
                    ? 'bg-gradient-to-b from-indigo-500/25 to-violet-500/10 border-indigo-400/60 hover:border-indigo-400/90 transition-colors duration-[180ms] text-slate-100 shadow-sm'
                    : 'bg-gradient-to-b from-indigo-50 to-white border-indigo-300 hover:border-indigo-400 transition-colors duration-[180ms] text-slate-900 shadow-xs'
                  : isDark
                    ? 'bg-[#14112e] border-[#24204a] opacity-40'
                    : 'bg-slate-100/70 border-slate-200 opacity-50'
              "
            >
              <span
                :class="[a.icon, a.unlocked ? 'text-amber-500' : 'text-slate-400']"
                class="w-4 h-4 mx-auto block"
              />
              <div class="text-[11px] font-semibold mt-0.5 leading-tight">{{ a.name }}</div>
              <div class="text-[9px] opacity-75 leading-tight mt-0.5">{{ a.desc }}</div>
            </div>
          </Tooltip>
        </div>
      </div>
    </div>
  </TooltipProvider>
</template>
