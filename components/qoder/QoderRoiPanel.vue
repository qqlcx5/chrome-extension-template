<script lang="ts" setup>
import { computed, ref } from 'vue';
import { Badge, Empty, Progress, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui';
import { formatCredits, unitSymbol, USD_PER_CREDIT, CNY_PER_USD } from '@/services/qoderCurrency';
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

const roi = computed(() => props.dashboard.analytics);
const hoverIdx = ref<number | null>(null);

function formatCost(credits: number): string {
  if (!Number.isFinite(credits) || credits <= 0) return '0';
  return formatCredits(credits, props.currency);
}

const cardClass = computed(() =>
  props.isDark
    ? 'rounded-xl border p-3 bg-[#151230]/80 border-[#292556]'
    : 'rounded-xl border p-3 bg-white border-slate-200',
);

/** 每 1 个显示单位能换到多少提交行（后端只给每元口径） */
const linesPerUnit = computed(() => {
  const base = roi.value?.committedLinesPerCny ?? 0;
  if (base <= 0) return 0;
  if (props.currency === 'usd') return base * CNY_PER_USD;
  if (props.currency === 'credits') return base * CNY_PER_USD * USD_PER_CREDIT;
  return base;
});

const funnelRows = computed(() => {
  const a = roi.value;
  if (!a) return [];
  const base = Math.max(1, a.suggestedLines, a.acceptedLines, a.committedAiLines);
  return [
    {
      label: '1. AI 建议产出',
      value: a.suggestedLines,
      pctOfBase: Math.round((a.suggestedLines / base) * 100),
      tag: '毛产能',
      barClass: 'bg-indigo-400/80',
    },
    {
      label: '2. 开发者采纳',
      value: a.acceptedLines,
      pctOfBase: Math.round((a.acceptedLines / base) * 100),
      tag: `采纳率 ${a.acceptanceRate.toFixed(1)}%`,
      barClass: 'bg-cyan-400',
    },
    {
      label: '3. Git 提交落袋',
      value: a.committedAiLines,
      pctOfBase: Math.max(4, Math.round((a.committedAiLines / base) * 100)),
      tag: `提交转化 ${a.commitConversionRate.toFixed(1)}%`,
      barClass: 'bg-emerald-400',
    },
  ];
});

// 每日烧积分 vs 有效提交行双轴图
const vbW = 680;
const vbH = 175;
const padL = 38;
const padR = 38;
const padT = 16;
const padB = 24;
const plotW = vbW - padL - padR;
const plotH = vbH - padT - padB;

const dailyPoints = computed(() => {
  const list = roi.value?.dailyRoi ?? [];
  if (!list.length) return [];
  const maxCr = Math.max(1, ...list.map((d) => d.credits));
  const maxLines = Math.max(1, ...list.map((d) => d.committedAiLines));
  const colW = plotW / list.length;
  const barW = Math.min(26, Math.max(6, colW * 0.48));

  return list.map((d, idx) => {
    const cx = padL + idx * colW + colW / 2;
    const barH = d.credits > 0 ? Math.max(2, (d.credits / maxCr) * plotH) : 0;
    const lineY = padT + plotH - (d.committedAiLines / maxLines) * plotH;
    return {
      ...d,
      idx,
      cx,
      colX: padL + idx * colW,
      colW,
      barX: cx - barW / 2,
      barY: padT + plotH - barH,
      barW,
      barH,
      lineY,
    };
  });
});

const commitLinePath = computed(() => {
  const pts = dailyPoints.value;
  if (pts.length < 2) return '';
  return pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.cx.toFixed(1)} ${p.lineY.toFixed(1)}`).join(' ');
});

const lowYieldCount = computed(() => (roi.value?.dailyRoi ?? []).filter((d) => d.isLowYieldDay).length);
const hoveredDay = computed(() => (hoverIdx.value !== null ? dailyPoints.value[hoverIdx.value] ?? null : null));

// 全链路桑基流向图（算力消耗 -> 采纳转化 -> Git 落袋 / 未落袋）
const sankeyData = computed(() => {
  const a = roi.value;
  if (!a) return null;
  const totalCredits = props.dashboard.kpi.rangeTotalCredits || 0;
  const accepted = Math.max(0, a.acceptedLines);
  const committed = Math.max(0, Math.min(accepted, a.committedAiLines));
  const uncommitted = Math.max(0, accepted - committed);
  const rejected = Math.max(0, a.suggestedLines - accepted);

  const maxH = 84;
  const survH = accepted > 0 ? Math.max(8, Math.round((committed / accepted) * maxH)) : 12;
  const rewH = Math.max(8, maxH - survH);

  return {
    totalCredits,
    suggested: a.suggestedLines,
    accepted,
    committed,
    uncommitted,
    rejected,
    survH,
    rewH,
  };
});

function ribbonPath(x1: number, y1Top: number, y1Bot: number, x2: number, y2Top: number, y2Bot: number): string {
  const cx = (x1 + x2) / 2;
  return `M ${x1} ${y1Top} C ${cx} ${y1Top}, ${cx} ${y2Top}, ${x2} ${y2Top} L ${x2} ${y2Bot} C ${cx} ${y2Bot}, ${cx} ${y1Bot}, ${x1} ${y1Bot} Z`;
}
</script>

<template>
  <TooltipProvider :delay-duration="280" :skip-delay-duration="450">
    <div v-if="roi" class="space-y-3">
      <!-- 顶部：三段式代码产出漏斗 + 真·ROI 单位经济性 -->
      <div class="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        <!-- 产出漏斗 -->
        <div :class="cardClass" class="space-y-2">
          <div class="flex items-center justify-between text-xs font-semibold">
            <span class="inline-flex items-center gap-1.5">
              <span class="i-lucide-filter w-3.5 h-3.5 text-cyan-400" />
              AI 代码产出漏斗（区间汇总）
            </span>
            <Tooltip>
              <TooltipTrigger as-child>
                <Badge variant="outline" class="text-[10px] font-mono cursor-help border-amber-500/35 text-amber-400">
                  采纳后未落袋 {{ roi.uncommittedRate.toFixed(1) }}%
                </Badge>
              </TooltipTrigger>
              <TooltipContent>
                分子为 Git 提交 diff 行、分母为 Agent 编辑采纳行，两者口径不同源，可能超过 100%。
                未落袋包含「未提交」与「口径差异」，不等于代码被返工或删除。
              </TooltipContent>
            </Tooltip>
          </div>

          <div class="space-y-2">
            <div v-for="row in funnelRows" :key="row.label" class="space-y-1">
              <div class="flex items-center justify-between text-[11px]">
                <span class="opacity-80">{{ row.label }}</span>
                <span class="font-mono">
                  <strong class="font-semibold">{{ row.value.toLocaleString() }} 行</strong>
                  <span class="opacity-65 ml-1.5">({{ row.tag }})</span>
                </span>
              </div>
              <div class="h-2 rounded-full overflow-hidden" :class="isDark ? 'bg-white/10' : 'bg-slate-200'">
                <div
                  class="h-full w-full rounded-full origin-left transition-transform duration-[320ms] ease-[var(--motion-ease-out)]"
                  :class="row.barClass"
                  :style="{ transform: `scaleX(${Math.max(0, Math.min(100, row.pctOfBase)) / 100})` }"
                />
              </div>
            </div>
          </div>
        </div>

        <!-- 单位经济性 ROI -->
        <div :class="cardClass" class="space-y-2">
          <div class="flex items-center justify-between text-xs font-semibold">
            <span class="inline-flex items-center gap-1.5">
              <span class="i-lucide-trending-up w-3.5 h-3.5 text-emerald-400" />
              单位经济性 ROI（算力成本 × 有效交付）
            </span>
            <Badge variant="secondary" class="text-[10px] font-mono">
              AI 贡献占比 {{ roi.aiShareRate.toFixed(1) }}%
            </Badge>
          </div>

          <div class="grid grid-cols-2 gap-2 pt-0.5">
            <div
              class="rounded-lg border p-2"
              :class="isDark ? 'bg-[#1b1740]/60 border-white/[0.06]' : 'bg-slate-50 border-slate-200/80'"
            >
              <div class="text-[10px] opacity-65">每百行有效 AI 提交成本</div>
              <div class="text-base font-bold font-mono text-indigo-400 mt-0.5">
                {{ roi.committedAiLines > 0 ? formatCost(roi.creditsPer100CommittedLines) : '—' }}
              </div>
              <div class="text-[10px] opacity-60 font-mono">
                共提交 {{ roi.committedAiLines.toLocaleString() }} / {{ roi.totalCommittedLines.toLocaleString() }} 行
              </div>
            </div>

            <div
              class="rounded-lg border p-2"
              :class="isDark ? 'bg-[#1b1740]/60 border-white/[0.06]' : 'bg-slate-50 border-slate-200/80'"
            >
              <div class="text-[10px] opacity-65">每 {{ unitSymbol(currency) }} 购买力产出提交</div>
              <div class="text-base font-bold font-mono text-emerald-400 mt-0.5">
                {{ linesPerUnit > 0 ? `${Math.round(linesPerUnit)} 行/${unitSymbol(currency)}` : '—' }}
              </div>
              <div class="text-[10px] opacity-60 font-mono">
                累计会话 {{ roi.sessionCount }} 次
              </div>
            </div>
          </div>

          <div class="text-[10px] opacity-70 flex items-center justify-between pt-0.5">
            <span>
              <template v-if="lowYieldCount > 0">
                <span class="text-rose-400 font-semibold">发现 {{ lowYieldCount }} 天高消耗低落袋</span>（烧积分较多但未提交进 Git）
              </template>
              <template v-else>区间内无明显「高烧积分零提交」返工日</template>
            </span>
          </div>
        </div>
      </div>

      <!-- 中部：全链路桑基流向图（Sankey Flow） -->
      <div v-if="sankeyData" :class="cardClass" class="space-y-1.5">
        <div class="text-xs font-semibold flex items-center justify-between">
          <span class="inline-flex items-center gap-1.5">
            <span class="i-lucide-git-fork w-3.5 h-3.5 text-indigo-400" />
            算力全链路流向（Sankey Flow：投入 → 采纳 → 落袋 / 损耗）
          </span>
          <span class="text-[10px] font-normal opacity-60">
            未采纳建议 {{ sankeyData.rejected.toLocaleString() }} 行
          </span>
        </div>

        <svg viewBox="0 0 680 112" class="w-full h-auto overflow-visible select-none">
          <!-- Ribbons -->
          <path
            :d="ribbonPath(132, 14, 98, 274, 14, 98)"
            fill="rgba(99, 102, 241, 0.22)"
          />
          <path
            :d="ribbonPath(406, 14, 14 + sankeyData.survH, 540, 14, 14 + sankeyData.survH)"
            fill="rgba(52, 211, 153, 0.30)"
          />
          <path
            :d="ribbonPath(406, 14 + sankeyData.survH, 98, 540, 14 + sankeyData.survH + 4, 102)"
            fill="rgba(251, 113, 133, 0.24)"
          />

          <!-- Node 1: 算力投入 -->
          <rect x="8" y="14" width="124" height="84" rx="8" fill="#6366f1" fill-opacity="0.85" />
          <text x="70" y="48" text-anchor="middle" fill="#ffffff" style="font-size: 11px; font-weight: 600">
            算力投入
          </text>
          <text x="70" y="66" text-anchor="middle" fill="rgba(255,255,255,0.9)" style="font-size: 10px; font-family: ui-monospace, monospace">
            {{ formatCost(sankeyData.totalCredits) }}
          </text>

          <!-- Node 2: 采纳转化 -->
          <rect x="274" y="14" width="132" height="84" rx="8" fill="#06b6d4" fill-opacity="0.85" />
          <text x="340" y="48" text-anchor="middle" fill="#ffffff" style="font-size: 11px; font-weight: 600">
            采纳 {{ sankeyData.accepted.toLocaleString() }} 行
          </text>
          <text x="340" y="66" text-anchor="middle" fill="rgba(255,255,255,0.9)" style="font-size: 10px; font-family: ui-monospace, monospace">
            采纳率 {{ roi.acceptanceRate.toFixed(1) }}%
          </text>

          <!-- Node 3A: Git 落袋 -->
          <rect x="540" y="14" width="132" :height="sankeyData.survH" rx="6" fill="#10b981" fill-opacity="0.88" />
          <text
            x="606"
            :y="14 + sankeyData.survH / 2 + 4"
            text-anchor="middle"
            fill="#ffffff"
            style="font-size: 10px; font-weight: 600"
          >
            落袋 {{ sankeyData.committed.toLocaleString() }} 行 ({{ roi.commitConversionRate.toFixed(0) }}%)
          </text>

          <!-- Node 3B: 采纳后未落袋 -->
          <rect x="540" :y="14 + sankeyData.survH + 4" width="132" :height="sankeyData.rewH" rx="6" fill="#f43f5e" fill-opacity="0.78" />
          <text
            x="606"
            :y="14 + sankeyData.survH + 4 + sankeyData.rewH / 2 + 4"
            text-anchor="middle"
            fill="#ffffff"
            style="font-size: 10px; font-weight: 600"
          >
            未落袋 {{ sankeyData.uncommitted.toLocaleString() }} 行
          </text>
        </svg>
      </div>

      <!-- 中部：每日「烧积分 vs AI 提交行数」双轴对照图 -->
      <div :class="cardClass" class="space-y-1.5">
        <div class="flex items-center justify-between text-xs">
          <span class="font-semibold inline-flex items-center gap-1.5">
            <span class="i-lucide-git-commit-horizontal w-3.5 h-3.5 text-emerald-400" />
            每日成本与有效产出对照（柱状: 消耗积分 · 绿线: AI 提交行 · 红点: 高耗低落袋）
          </span>
        </div>

        <div v-if="dailyPoints.length" class="relative">
          <svg :viewBox="`0 0 ${vbW} ${vbH}`" class="w-full h-auto overflow-visible select-none">
            <line
              v-for="step in [0, 0.5, 1]"
              :key="step"
              :x1="padL"
              :x2="vbW - padR"
              :y1="padT + plotH * (1 - step)"
              :y2="padT + plotH * (1 - step)"
              :stroke="isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)'"
              stroke-dasharray="3 3"
            />

            <g v-for="p in dailyPoints" :key="p.date">
              <rect
                :x="p.colX"
                :y="padT"
                :width="p.colW"
                :height="plotH"
                :fill="hoverIdx === p.idx ? (isDark ? 'rgba(255,255,255,0.05)' : 'rgba(99,102,241,0.06)') : 'transparent'"
                class="transition-[fill] duration-[120ms]"
                @mouseenter="hoverIdx = p.idx"
                @mouseleave="hoverIdx = null"
              />
              <rect
                :x="p.barX"
                :y="p.barY"
                :width="p.barW"
                :height="p.barH"
                :fill="p.isLowYieldDay ? '#fb7185' : '#6366f1'"
                fill-opacity="0.72"
                rx="2"
                class="pointer-events-none"
              />
              <text
                v-if="dailyPoints.length <= 14 || p.idx % Math.ceil(dailyPoints.length / 10) === 0"
                :x="p.cx"
                :y="vbH - 6"
                text-anchor="middle"
                :fill="isDark ? 'rgba(226,232,240,0.55)' : 'rgba(51,65,85,0.65)'"
                style="font-size: 10px; font-family: ui-monospace, monospace"
              >
                {{ p.shortDate }}
              </text>
            </g>

            <path
              v-if="commitLinePath"
              :d="commitLinePath"
              fill="none"
              stroke="#34d399"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              class="pointer-events-none"
            />
            <circle
              v-for="p in dailyPoints"
              :key="`dot-${p.date}`"
              :cx="p.cx"
              :cy="p.lineY"
              :r="p.isLowYieldDay ? 4 : 3"
              :fill="p.isLowYieldDay ? '#fb7185' : '#34d399'"
              class="pointer-events-none"
            />
          </svg>

          <Transition name="motion-pop">
          <div
            v-if="hoveredDay"
            class="absolute top-1 z-10 rounded-lg border px-2.5 py-1.5 text-[10px] shadow-md pointer-events-none space-y-0.5 font-mono backdrop-blur-md"
            :class="[
              isDark ? 'bg-[#171336]/95 border-[#322d68] text-slate-100' : 'bg-white/95 border-slate-200 text-slate-900',
              (hoverIdx ?? 0) >= dailyPoints.length / 2 ? 'left-2' : 'right-2',
            ]"
          >
            <div class="font-semibold">{{ hoveredDay.date }}</div>
            <div>消耗: {{ formatCost(hoveredDay.credits) }}</div>
            <div>建议/采纳: {{ hoveredDay.suggestedLines }} / {{ hoveredDay.acceptedLines }} 行</div>
            <div class="text-emerald-400">Git 提交: {{ hoveredDay.committedAiLines }} 行 ({{ hoveredDay.aiShareRate.toFixed(0) }}%)</div>
          </div>
          </Transition>
        </div>
      </div>

      <!-- 底部：仓库贡献排行 + 语言分布 -->
      <div class="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        <div :class="cardClass" class="space-y-2">
          <div class="text-xs font-semibold flex items-center gap-1.5">
            <span class="i-lucide-folder-git-2 w-3.5 h-3.5 text-indigo-400" />
            仓库 AI 贡献排行
          </div>
          <div v-if="roi.repoRankings.length" class="space-y-1.5 max-h-[140px] overflow-y-auto pr-1">
            <div v-for="repo in roi.repoRankings" :key="repo.displayName" class="space-y-0.5 text-[11px]">
              <div class="flex items-center justify-between gap-2">
                <span class="truncate font-medium">{{ repo.displayName }}</span>
                <span class="font-mono shrink-0 opacity-80">
                  {{ repo.aiLinesChanged }} 行 ({{ repo.aiShareRate.toFixed(0) }}%)
                </span>
              </div>
              <Progress :model-value="Math.min(100, Math.round(repo.aiShareRate))" class="h-1" />
            </div>
          </div>
          <Empty v-else description="当前区间暂无仓库代码统计" />
        </div>

        <div :class="cardClass" class="space-y-2">
          <div class="text-xs font-semibold flex items-center gap-1.5">
            <span class="i-lucide-code-2 w-3.5 h-3.5 text-cyan-400" />
            语言产出分布（Agent 编辑净增行）
          </div>
          <div v-if="roi.languageStats.length" class="space-y-1.5 max-h-[140px] overflow-y-auto pr-1">
            <div v-for="lang in roi.languageStats" :key="lang.language" class="space-y-0.5 text-[11px]">
              <div class="flex items-center justify-between gap-2">
                <span class="font-medium">{{ lang.language }}</span>
                <span class="font-mono opacity-80">
                  {{ lang.lines.toLocaleString() }} 行 ({{ lang.percentage.toFixed(1) }}%)
                </span>
              </div>
              <Progress :model-value="Math.min(100, Math.round(lang.percentage))" class="h-1" />
            </div>
          </div>
          <Empty v-else description="当前区间暂无语言分布数据" />
        </div>
      </div>
    </div>

    <Empty v-else title="暂无效能 ROI 数据" description="请先点击右上角「抓取数据」同步 qoder.com/account/analytics 指标" />
  </TooltipProvider>
</template>
