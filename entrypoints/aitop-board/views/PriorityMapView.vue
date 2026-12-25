<script lang="ts" setup>
import { computed, onUnmounted, ref, watch } from 'vue';
import { Badge, Button, Empty, SegmentedControl, Switch, Tooltip } from '@/components/ui';
import type { AitopItem, PlanEntry } from '@/types/aitop';
import type { AgingInfo } from '@/services/aitop/flowMetrics';
import {
  GOAL,
  PRIORITY_PRESETS,
  compareByDecisionSpine,
  evaluatePriority,
  loadPinnedIds,
  loadPriorityPreset,
  remainingHours,
  savePinnedIds,
  savePriorityPreset,
  subscribePriorityPolicy,
  workReasons,
  type PriorityContext,
  type PriorityPresetKey,
} from '@/services/aitop/goal';
import { isDefect, itemAgeDays } from '@/services/aitop/plan';

type ViewMode = 'quadrant' | 'ladder' | 'pareto' | 'burnup';
type KindFilter = 'all' | 'defect' | 'task';
type QuadrantKey = 'all' | 'Q1' | 'Q2' | 'Q3' | 'Q4';

interface ScoredNode {
  item: AitopItem;
  entry?: PlanEntry;
  rank: number;
  tier: 0 | 1 | 2;
  pinned: boolean;
  pinIndex: number;
  eevdfEligible: boolean;
  agingSeverity: AgingInfo['severity'];
  defect: boolean;
  effort: number;
  hasEstimate: boolean;
  ageDays: number;
  isAging: boolean;
  severityPart: number;
  agingPart: number;
  statePart: number;
  valueWeight: number;
  urgency: number;
  wspt: number;
  quadrant: Exclude<QuadrantKey, 'all'>;
  isPareto: boolean;
  cumHours: number;
}

const props = defineProps<{
  items: AitopItem[];
  planMap: Record<string, PlanEntry>;
  todayStr: string;
  tomorrowStr: string;
  agingMap?: Map<string, AgingInfo>;
  selectedItemId?: string | null;
}>();

const emit = defineEmits<{
  (e: 'planTo', payload: { objectId: string; date: string }): void;
  (e: 'batchPlanToday', objectIds: string[]): void;
  (e: 'batchSnooze', objectIds: string[]): void;
  (e: 'openInWorkspace', objectId: string): void;
  (e: 'toggleSnooze', objectId: string): void;
  (e: 'openExternal', key: string): void;
  (e: 'planBySchedule'): void;
}>();

const viewMode = ref<ViewMode>('quadrant');
const rightTab = ref<'info' | 'strategy'>('info');
const kindFilter = ref<KindFilter>('all');
const quadrantFilter = ref<QuadrantKey>('all');
const paretoOnlyHighlight = ref(false);
const activeId = ref<string | null>(props.selectedItemId ?? null);
const hoveredId = ref<string | null>(null);

// === 1. AMAN 人工锁定置顶 + 3 套有观点预设（与工作台/排期引擎实时共享唯一决策脊柱） ===
const pinnedIds = ref<string[]>(loadPinnedIds());
const priorityPreset = ref<PriorityPresetKey>(loadPriorityPreset());

const unsubPolicy = subscribePriorityPolicy(() => {
  pinnedIds.value = loadPinnedIds();
  priorityPreset.value = loadPriorityPreset();
});
onUnmounted(unsubPolicy);

function togglePin(objectId: string) {
  const idx = pinnedIds.value.indexOf(objectId);
  const next =
    idx >= 0 ? pinnedIds.value.filter((id) => id !== objectId) : [...pinnedIds.value, objectId];
  pinnedIds.value = next;
  savePinnedIds(next);
}

function movePin(objectId: string, delta: -1 | 1) {
  const idx = pinnedIds.value.indexOf(objectId);
  if (idx < 0) return;
  const nextIdx = idx + delta;
  if (nextIdx < 0 || nextIdx >= pinnedIds.value.length) return;
  const arr = [...pinnedIds.value];
  const [moved] = arr.splice(idx, 1);
  if (moved) arr.splice(nextIdx, 0, moved);
  pinnedIds.value = arr;
  savePinnedIds(arr);
}

function selectPreset(key: PriorityPresetKey) {
  priorityPreset.value = key;
  savePriorityPreset(key);
}

const RIGHT_TAB_OPTIONS = [
  { value: 'info', label: '任务信息', icon: 'i-lucide-file-text' },
  { value: 'strategy', label: '决策预设', icon: 'i-lucide-sliders-horizontal' },
];

const PRESET_OPTIONS = [
  { value: 'flow', label: PRIORITY_PRESETS.flow.label },
  { value: 'defect', label: PRIORITY_PRESETS.defect.label },
  { value: 'quick_clear', label: PRIORITY_PRESETS.quick_clear.label },
];

const VIEW_OPTIONS = [
  { value: 'quadrant', label: '四象限矩阵', icon: 'i-lucide-layout-grid' },
  { value: 'ladder', label: '排序阶梯图', icon: 'i-lucide-bar-chart-horizontal' },
  { value: 'pareto', label: '帕累托散点', icon: 'i-lucide-scatter-chart' },
  { value: 'burnup', label: '产能批次', icon: 'i-lucide-layers' },
];

const KIND_OPTIONS = [
  { value: 'all', label: '全部' },
  { value: 'defect', label: '缺陷', icon: 'i-lucide-bug' },
  { value: 'task', label: '任务', icon: 'i-lucide-check-square' },
];

const QUADRANT_META: Record<
  Exclude<QuadrantKey, 'all'>,
  { label: string; desc: string; badgeVariant: 'success' | 'warning' | 'indigo' | 'secondary'; tone: string }
> = {
  Q1: {
    label: '立刻收割',
    desc: '高价值/老化优先 + 短耗时，WSPT 性价比最高，优先清零释放注意力',
    badgeVariant: 'success',
    tone: 'text-emerald-700 dark:text-emerald-300',
  },
  Q2: {
    label: '核心攻坚',
    desc: '高价值/老化优先 + 长耗时，建议整块 Pitch 专注或拆分推进',
    badgeVariant: 'warning',
    tone: 'text-amber-700 dark:text-amber-300',
  },
  Q3: {
    label: '顺手清零',
    desc: '常规价值 + 短耗时，适合同主题聚类时顺手收尾',
    badgeVariant: 'indigo',
    tone: 'text-indigo-700 dark:text-indigo-300',
  },
  Q4: {
    label: '拆解/挂起',
    desc: '耗时较长且当前未达老化阈值，建议拆解或暂挂以减轻视野噪音',
    badgeVariant: 'secondary',
    tone: 'text-slate-600 dark:text-slate-400',
  },
};

const EFFORT_SPLIT = 8;
const URGENCY_SPLIT = 45;

const priorityCtx = computed<PriorityContext>(() => ({
  pinnedIds: pinnedIds.value,
  agingMap: props.agingMap,
  preset: priorityPreset.value,
  planMap: props.planMap,
}));

const activePresetMeta = computed(() => PRIORITY_PRESETS[priorityPreset.value]);

const allScored = computed<ScoredNode[]>(() => {
  const ctx = priorityCtx.value;
  const filtered = props.items.filter((item) => {
    if (kindFilter.value === 'defect') return isDefect(item);
    if (kindFilter.value === 'task') return !isDefect(item);
    return true;
  });

  const raw = filtered.map((item) => {
    const entry = props.planMap[item.objectId];
    const defect = isDefect(item);
    const rem = remainingHours(item);
    const hasEstimate = rem !== null && rem > 0;
    const ev = evaluatePriority(item, ctx);
    const ageDays = ev.agingDays || itemAgeDays(item) || 0;

    const quadrant: Exclude<QuadrantKey, 'all'> =
      ev.urgency >= URGENCY_SPLIT || ev.eevdfEligible || ev.pinned
        ? ev.effectiveHours <= EFFORT_SPLIT
          ? 'Q1'
          : 'Q2'
        : ev.effectiveHours <= EFFORT_SPLIT
          ? 'Q3'
          : 'Q4';

    return {
      item,
      entry,
      rank: 0,
      tier: ev.tier,
      pinned: ev.pinned,
      pinIndex: ev.pinIndex,
      eevdfEligible: ev.eevdfEligible,
      agingSeverity: ev.agingSeverity,
      defect,
      effort: ev.effectiveHours,
      hasEstimate,
      ageDays,
      isAging: ev.eevdfEligible,
      severityPart: ev.severityPart,
      agingPart: ev.agingPart,
      statePart: ev.statePart,
      valueWeight: ev.valueWeight,
      urgency: ev.urgency,
      wspt: ev.wspt,
      quadrant,
      isPareto: false,
      cumHours: 0,
    };
  });

  // 帕累托有效前沿：同剩余工时下无其他事项紧迫度严格更优
  for (let i = 0; i < raw.length; i++) {
    const a = raw[i];
    if (!a) continue;
    let dominated = false;
    for (let j = 0; j < raw.length; j++) {
      if (i === j) continue;
      const b = raw[j];
      if (!b) continue;
      if (b.effort <= a.effort && b.urgency >= a.urgency && (b.effort < a.effort || b.urgency > a.urgency)) {
        dominated = true;
        break;
      }
    }
    a.isPareto = !dominated;
  }

  // 全站唯一单脊柱排序：pinnedIds > EEVDF 老化资格 > WSPT
  raw.sort((a, b) => compareByDecisionSpine(a.item, b.item, ctx));

  let acc = 0;
  return raw.map((node, idx) => {
    acc = Math.round((acc + node.effort) * 10) / 10;
    return { ...node, rank: idx + 1, cumHours: acc };
  });
});

const visibleNodes = computed(() =>
  quadrantFilter.value === 'all'
    ? allScored.value
    : allScored.value.filter((n) => n.quadrant === quadrantFilter.value),
);

const pinnedCount = computed(() => visibleNodes.value.filter((n) => n.pinned).length);
const eevdfCount = computed(() => visibleNodes.value.filter((n) => !n.pinned && n.eevdfEligible).length);
const paretoNodes = computed(() => visibleNodes.value.filter((n) => n.isPareto));

// Heijunka 今日 7h 批次（预留 1h 插单缓冲槽）
const topTodayBatch = computed(() => {
  const picked: ScoredNode[] = [];
  let sum = 0;
  for (const n of visibleNodes.value) {
    if (picked.length > 0 && sum + n.effort > GOAL.dailyPlannableHours + 0.5) break;
    picked.push(n);
    sum = Math.round((sum + n.effort) * 10) / 10;
    if (sum >= GOAL.dailyPlannableHours) break;
  }
  return { items: picked, hours: sum };
});

const q4BatchIds = computed(() =>
  allScored.value.filter((n) => n.quadrant === 'Q4' && !n.pinned && !n.eevdfEligible).map((n) => n.item.objectId),
);

const quadrantBuckets = computed(() => {
  const map: Record<Exclude<QuadrantKey, 'all'>, ScoredNode[]> = {
    Q1: [],
    Q2: [],
    Q3: [],
    Q4: [],
  };
  for (const n of visibleNodes.value) {
    if (paretoOnlyHighlight.value && !n.isPareto && !n.pinned && !n.eevdfEligible) continue;
    map[n.quadrant].push(n);
  }
  return map;
});

const quadrantCounts = computed(() => {
  const counts: Record<Exclude<QuadrantKey, 'all'>, { count: number; hours: number }> = {
    Q1: { count: 0, hours: 0 },
    Q2: { count: 0, hours: 0 },
    Q3: { count: 0, hours: 0 },
    Q4: { count: 0, hours: 0 },
  };
  for (const n of allScored.value) {
    counts[n.quadrant].count++;
    counts[n.quadrant].hours = Math.round((counts[n.quadrant].hours + n.effort) * 10) / 10;
  }
  return counts;
});

const totalRemainingHours = computed(
  () => Math.round(visibleNodes.value.reduce((s, n) => s + n.effort, 0) * 10) / 10,
);

// === 视角 3：帕累托散点图（SVG，X=剩余工时，Y=紧迫度，内联字号符合 Attributify 规范） ===
const PARETO_W = 680;
const PARETO_H = 360;
const PARETO_PAD = { top: 24, right: 28, bottom: 42, left: 48 };

const paretoChart = computed(() => {
  const nodes = visibleNodes.value;
  const maxEffort = Math.max(8, ...nodes.map((n) => n.effort)) * 1.1;
  const maxUrgency = Math.max(60, ...nodes.map((n) => n.urgency)) * 1.1;
  const innerW = PARETO_W - PARETO_PAD.left - PARETO_PAD.right;
  const innerH = PARETO_H - PARETO_PAD.top - PARETO_PAD.bottom;

  const toX = (effort: number) => PARETO_PAD.left + (effort / maxEffort) * innerW;
  const toY = (urgency: number) => PARETO_PAD.top + innerH - (urgency / maxUrgency) * innerH;

  const points = nodes.map((n) => ({
    node: n,
    x: toX(n.effort),
    y: toY(n.urgency),
    r: n.pinned ? 8.5 : n.isPareto ? 7 : n.eevdfEligible ? 6.5 : 5,
  }));

  const frontier = points
    .filter((p) => p.node.isPareto)
    .sort((a, b) => a.x - b.x)
    .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');

  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => ({
    x: PARETO_PAD.left + innerW * t,
    label: `${Math.round(maxEffort * t)}h`,
  }));
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => ({
    y: PARETO_PAD.top + innerH - innerH * t,
    label: `${Math.round(maxUrgency * t)}`,
  }));

  return {
    points,
    frontier,
    xTicks,
    yTicks,
    effortSplitX: toX(Math.min(maxEffort, EFFORT_SPLIT)),
    urgencySplitY: toY(Math.min(maxUrgency, URGENCY_SPLIT)),
    innerW,
    innerH,
  };
});

// === 视角 4：按每日可排容量（GOAL.dailyPlannableHours）切分的批次排期视图 ===
const capacityBatches = computed(() => {
  const cap = GOAL.dailyPlannableHours;
  const batches: Array<{
    dayIndex: number;
    title: string;
    targetDate: string;
    nodes: ScoredNode[];
    hours: number;
    defects: number;
    tasks: number;
  }> = [];

  const cursor = new Date(`${props.todayStr}T00:00:00`);
  const nextWorkday = () => {
    const pad = (n: number) => String(n).padStart(2, '0');
    while (cursor.getDay() === 0 || cursor.getDay() === 6) {
      cursor.setDate(cursor.getDate() + 1);
    }
    const out = `${cursor.getFullYear()}-${pad(cursor.getMonth() + 1)}-${pad(cursor.getDate())}`;
    cursor.setDate(cursor.getDate() + 1);
    return out;
  };

  let cur: (typeof batches)[number] | null = null;
  for (const n of visibleNodes.value) {
    if (!cur || (cur.nodes.length > 0 && cur.hours + n.effort > cap + 0.5 && batches.length < 4)) {
      const idx = batches.length;
      const targetDate = nextWorkday();
      cur = {
        dayIndex: idx + 1,
        title: idx === 0 ? '第 1 批 · 今日推荐' : idx === 1 ? '第 2 批 · 次日推进' : idx === 2 ? '第 3 批 · 第 3 工作日' : '后续缓冲池',
        targetDate,
        nodes: [],
        hours: 0,
        defects: 0,
        tasks: 0,
      };
      batches.push(cur);
    }
    cur.nodes.push(n);
    cur.hours = Math.round((cur.hours + n.effort) * 10) / 10;
    if (n.defect) cur.defects++;
    else cur.tasks++;
  }
  return batches;
});

function planBatchToDate(nodes: ScoredNode[], targetDate: string) {
  if (targetDate === props.todayStr) {
    emit('batchPlanToday', nodes.map((n) => n.item.objectId));
    return;
  }
  for (const n of nodes) {
    emit('planTo', { objectId: n.item.objectId, date: targetDate });
  }
}

watch(
  visibleNodes,
  (list) => {
    if (!list.length) {
      activeId.value = null;
      return;
    }
    if (!activeId.value || !list.some((n) => n.item.objectId === activeId.value)) {
      activeId.value = list[0]?.item.objectId ?? null;
    }
  },
  { immediate: true },
);

const activeNode = computed(() => {
  const targetId = hoveredId.value ?? activeId.value;
  return visibleNodes.value.find((n) => n.item.objectId === targetId) ?? visibleNodes.value[0] ?? null;
});

const activeReasons = computed<string[]>(() => {
  const n = activeNode.value;
  if (!n) return [];
  const reasons = [...workReasons(n.item, priorityCtx.value)];
  if (n.isPareto && reasons.length < 4) reasons.push('位于帕累托前沿（同耗时下紧迫度最高）');
  return reasons.slice(0, 4);
});

function isFreezeHorizonBoundary(idx: number): boolean {
  if (idx === 0) return false;
  const prev = visibleNodes.value[idx - 1];
  const cur = visibleNodes.value[idx];
  return !!prev?.pinned && !cur?.pinned;
}

function isEevdfBoundary(idx: number): boolean {
  if (idx === 0) return false;
  const prev = visibleNodes.value[idx - 1];
  const cur = visibleNodes.value[idx];
  return !!prev && !prev.pinned && prev.eevdfEligible && !!cur && !cur.eevdfEligible;
}

function watermarkBefore(idx: number): string | null {
  if (idx === 0) return null;
  const prevNode = visibleNodes.value[idx - 1];
  const curNode = visibleNodes.value[idx];
  if (!prevNode || !curNode) return null;
  const prev = prevNode.cumHours;
  const cur = curNode.cumHours;
  const d1 = GOAL.dailyPlannableHours;
  const d2 = d1 * 2;
  const w1 = d1 * 5;
  if (prev < d1 && cur >= d1) return `Day 1 · ${d1}h 排期水位（+1h 插单缓冲）`;
  if (prev < d2 && cur >= d2) return `Day 2 · ${d2}h 排期水位`;
  if (prev < w1 && cur >= w1) return `本周 · ${w1}h 排期水位`;
  return null;
}

function stackedBarWidths(n: ScoredNode): { sev: number; age: number; state: number } {
  const total = Math.max(1, n.severityPart + n.agingPart + n.statePart);
  const scale = Math.min(100, n.urgency);
  return {
    sev: Math.round((n.severityPart / total) * scale),
    age: Math.round((n.agingPart / total) * scale),
    state: Math.round((n.statePart / total) * scale),
  };
}

function toggleQuadrant(q: Exclude<QuadrantKey, 'all'>) {
  quadrantFilter.value = quadrantFilter.value === q ? 'all' : q;
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-hidden bg-slate-50/40 dark:bg-[#0d0b1e]">
    <!-- Top Control Strip -->
    <div
      class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-white/85 px-4 py-2 dark:border-white/[0.07] dark:bg-[#120f29]/85"
    >
      <div class="flex flex-wrap items-center gap-2">
        <SegmentedControl v-model="viewMode" class="!w-auto" :options="VIEW_OPTIONS" />

        <SegmentedControl
          :model-value="priorityPreset"
          class="!w-auto"
          :options="PRESET_OPTIONS"
          @update:model-value="(v) => v && selectPreset(v as PriorityPresetKey)"
        />

        <SegmentedControl v-model="kindFilter" class="!w-auto" :options="KIND_OPTIONS" />

        <label
          v-if="viewMode === 'quadrant'"
          class="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200/80 bg-slate-50/80 px-2 py-1 text-[11px] dark:border-white/[0.08] dark:bg-white/[0.03]"
        >
          <Switch v-model="paretoOnlyHighlight" />
          <span class="font-medium text-emerald-700 dark:text-emerald-300">
            只看帕累托前沿 ({{ paretoNodes.length }})
          </span>
        </label>

        <Badge
          v-if="quadrantFilter !== 'all'"
          variant="indigo"
          class="cursor-pointer !px-2 !py-0.5 !text-[11px]"
          @click="quadrantFilter = 'all'"
        >
          仅看 {{ QUADRANT_META[quadrantFilter].label }} ×
        </Badge>
      </div>

      <!-- Batch Cohort Routing Actions -->
      <div class="flex flex-wrap items-center gap-1.5">
        <span class="mr-1 font-mono text-xs opacity-60 tabular-nums">
          {{ visibleNodes.length }} 条 · {{ totalRemainingHours }}h
        </span>
        <Tooltip content="按全站单脊柱排序（置顶 > EEVDF 老化 > WSPT），一键将前 7h 批次排入今天（预留 1h 插单缓冲）">
          <Button
            variant="primary"
            size="sm"
            icon="i-lucide-zap"
            class="!h-7 !rounded-lg !text-[11px]"
            :disabled="!topTodayBatch.items.length"
            @click="emit('batchPlanToday', topTodayBatch.items.map((n) => n.item.objectId))"
          >
            前 {{ topTodayBatch.items.length }} 条 ({{ topTodayBatch.hours }}h) 排入今日
          </Button>
        </Tooltip>
        <Tooltip content="一键将 Q4 非老化大单批量本地挂起（不影响 AITOP），瞬间清空视野噪音">
          <Button
            v-if="q4BatchIds.length"
            variant="secondary"
            size="sm"
            icon="i-lucide-moon-star"
            class="!h-7 !rounded-lg !text-[11px]"
            @click="emit('batchSnooze', q4BatchIds)"
          >
            挂起 Q4 ({{ q4BatchIds.length }})
          </Button>
        </Tooltip>
        <Button
          variant="secondary"
          size="sm"
          icon="i-lucide-calendar-range"
          class="!h-7 !rounded-lg !text-[11px]"
          @click="emit('planBySchedule')"
        >
          规划确认台
        </Button>
      </div>
    </div>

    <!-- Main Split: Left Visual Map + Right Decision Console -->
    <div class="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[minmax(0,1fr)_340px]">
      <!-- LEFT VISUAL STAGE -->
      <div class="flex min-h-0 flex-col overflow-hidden p-4">
        <Empty
          v-if="!visibleNodes.length"
          icon="i-lucide-sparkles"
          title="当前筛选下没有待排序事项"
          description="试试切换类型过滤或取消象限筛选"
          class="m-auto"
        />

        <!-- MODE 1: 2x2 Spatial Quadrant Decision Matrix -->
        <div
          v-else-if="viewMode === 'quadrant'"
          class="grid min-h-0 flex-1 grid-cols-1 grid-rows-2 gap-3 overflow-hidden md:grid-cols-2"
        >
          <section
            v-for="q in (['Q1', 'Q2', 'Q3', 'Q4'] as const)"
            :key="q"
            class="flex min-h-0 flex-col overflow-hidden rounded-2xl border bg-white/90 shadow-xs dark:bg-[#14112d]/90"
            :class="
              q === 'Q1'
                ? 'border-emerald-300/70 dark:border-emerald-500/30'
                : q === 'Q2'
                  ? 'border-amber-300/70 dark:border-amber-500/30'
                  : q === 'Q3'
                    ? 'border-indigo-200/80 dark:border-indigo-500/25'
                    : 'border-slate-200/80 dark:border-white/[0.08]'
            "
          >
            <header
              class="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2"
              :class="
                q === 'Q1'
                  ? 'border-emerald-200/70 bg-emerald-50/60 dark:border-emerald-500/20 dark:bg-emerald-500/10'
                  : q === 'Q2'
                    ? 'border-amber-200/70 bg-amber-50/60 dark:border-amber-500/20 dark:bg-amber-500/10'
                    : q === 'Q3'
                      ? 'border-indigo-200/60 bg-indigo-50/50 dark:border-indigo-500/20 dark:bg-indigo-500/10'
                      : 'border-slate-200/70 bg-slate-50/70 dark:border-white/[0.06] dark:bg-white/[0.03]'
              "
            >
              <div class="min-w-0">
                <div class="flex items-center gap-1.5">
                  <span class="text-xs font-semibold" :class="QUADRANT_META[q].tone">
                    {{ q }} {{ QUADRANT_META[q].label }}
                  </span>
                  <span class="font-mono text-[10px] opacity-65">
                    {{ q === 'Q1' || q === 'Q3' ? '≤8h' : '>8h' }} · {{ q === 'Q1' || q === 'Q2' ? '高优先' : '常规' }}
                  </span>
                </div>
              </div>
              <span class="shrink-0 font-mono text-[11px] font-semibold opacity-70 tabular-nums">
                {{ quadrantBuckets[q].length }} 条 · {{ quadrantCounts[q].hours }}h
              </span>
            </header>

            <div class="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2.5">
              <div
                v-for="n in quadrantBuckets[q]"
                :key="n.item.objectId"
                class="group flex cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-1.5 transition-colors"
                :class="
                  activeNode?.item.objectId === n.item.objectId
                    ? 'border-indigo-400 bg-indigo-50/85 shadow-xs dark:border-indigo-500/60 dark:bg-indigo-500/18'
                    : n.pinned
                      ? 'border-amber-300/80 bg-amber-50/45 hover:border-amber-400 dark:border-amber-500/35 dark:bg-amber-500/10'
                      : n.eevdfEligible
                        ? 'border-rose-300/70 bg-rose-50/35 hover:border-rose-400 dark:border-rose-500/30 dark:bg-rose-500/8'
                        : 'border-slate-200/70 bg-slate-50/45 hover:border-slate-300 dark:border-white/[0.07] dark:bg-white/[0.02]'
                "
                @click="activeId = n.item.objectId"
              >
                <span
                  class="flex h-5 w-6 shrink-0 items-center justify-center rounded-md font-mono text-[10px] font-bold tabular-nums"
                  :class="
                    n.pinned
                      ? 'bg-amber-500 text-white'
                      : n.eevdfEligible
                        ? 'bg-rose-500 text-white'
                        : n.rank <= 5
                          ? 'bg-indigo-500 text-white'
                          : 'bg-slate-200/80 text-slate-700 dark:bg-white/[0.08] dark:text-slate-200'
                  "
                >
                  #{{ n.rank }}
                </span>

                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <span class="h-1.5 w-1.5 shrink-0 rounded-full" :class="n.defect ? 'bg-rose-500' : 'bg-indigo-500'" />
                    <span class="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                      {{ n.item.name || n.item.key }}
                    </span>
                  </div>
                  <div class="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] opacity-65 tabular-nums">
                    <span>{{ n.item.key }}</span>
                    <span>· WSPT {{ n.wspt }}</span>
                    <Badge
                      v-if="n.eevdfEligible"
                      :variant="n.agingSeverity === 'decide_now' ? 'destructive' : 'warning'"
                      class="!px-1 !py-0 !text-[9px]"
                    >
                      EEVDF 老化
                    </Badge>
                    <Badge v-if="n.isPareto" variant="success" class="!px-1 !py-0 !text-[9px]">前沿</Badge>
                  </div>
                </div>

                <div class="flex shrink-0 items-center gap-1">
                  <span class="font-mono text-[11px] font-semibold tabular-nums opacity-75">{{ n.effort }}h</span>
                  <Tooltip :content="n.pinned ? '取消置顶锁定' : 'AMAN 锁定置顶（同步影响工作台与排期）'">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      :icon="n.pinned ? 'i-lucide-pin-off' : 'i-lucide-pin'"
                      class="!h-6 !w-6"
                      :class="n.pinned ? 'text-amber-500' : 'opacity-35 group-hover:opacity-100'"
                      @click.stop="togglePin(n.item.objectId)"
                    />
                  </Tooltip>
                </div>
              </div>

              <p
                v-if="!quadrantBuckets[q].length"
                class="py-8 text-center text-[11px] opacity-45"
              >
                该象限暂无匹配任务
              </p>
            </div>
          </section>
        </div>

        <!-- MODE 2: Single-Spine Priority Ladder (AMAN -> EEVDF -> WSPT) -->
        <div
          v-else-if="viewMode === 'ladder'"
          class="min-h-0 flex-1 overflow-y-auto rounded-2xl border border-slate-200/80 bg-white/90 p-3.5 shadow-xs dark:border-white/[0.08] dark:bg-[#14112d]/90"
        >
          <div class="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div class="flex flex-wrap items-center gap-3 opacity-80">
              <span class="flex items-center gap-1"><span class="h-2 w-2 rounded-xs bg-rose-500" />严重度/价值</span>
              <span class="flex items-center gap-1"><span class="h-2 w-2 rounded-xs bg-amber-500" />EEVDF 老化</span>
              <span class="flex items-center gap-1"><span class="h-2 w-2 rounded-xs bg-indigo-500" />状态/被顶</span>
            </div>
            <span class="opacity-60">
              {{
                pinnedCount
                  ? `人工置顶 ${pinnedCount} 条 · EEVDF 老化优先 ${eevdfCount} 条`
                  : `当前预设「${activePresetMeta.label}」· 点击图钉可将任务锁定在冻结线之上`
              }}
            </span>
          </div>

          <div class="space-y-1.5">
            <template v-for="(n, idx) in visibleNodes" :key="n.item.objectId">
              <!-- AMAN Freeze Horizon Divider -->
              <div
                v-if="isFreezeHorizonBoundary(idx)"
                class="my-2 flex items-center gap-2 py-1 text-[10px] font-semibold text-amber-600 dark:text-amber-300"
              >
                <div class="h-px flex-1 border-t-2 border-dashed border-amber-400/70" />
                <span class="flex items-center gap-1 rounded-full bg-amber-500/12 px-2.5 py-0.5 font-mono">
                  <i class="i-lucide-lock h-3 w-3" />
                  第 1 层 · AMAN 人工冻结线（全局同步至工作台与排期）
                </span>
                <div class="h-px flex-1 border-t-2 border-dashed border-amber-400/70" />
              </div>

              <!-- EEVDF Anti-Starvation Boundary -->
              <div
                v-if="isEevdfBoundary(idx)"
                class="my-2 flex items-center gap-2 py-1 text-[10px] font-semibold text-rose-600 dark:text-rose-300"
              >
                <div class="h-px flex-1 border-t border-dashed border-rose-400/70" />
                <span class="flex items-center gap-1 rounded-full bg-rose-500/10 px-2.5 py-0.5 font-mono">
                  <i class="i-lucide-flame h-3 w-3" />
                  第 2 层 · EEVDF 老化资格线（以上超 P85 防饿死，以下按 WSPT 排）
                </span>
                <div class="h-px flex-1 border-t border-dashed border-rose-400/70" />
              </div>

              <!-- Capacity Watermark Divider -->
              <div
                v-if="watermarkBefore(idx)"
                class="my-2 flex items-center gap-2 py-1 text-[10px] font-semibold text-indigo-600 dark:text-indigo-300"
              >
                <div class="h-px flex-1 border-t border-dashed border-indigo-400/70" />
                <span class="rounded-full bg-indigo-500/10 px-2.5 py-0.5 font-mono">
                  {{ watermarkBefore(idx) }}
                </span>
                <div class="h-px flex-1 border-t border-dashed border-indigo-400/70" />
              </div>

              <div
                class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors"
                :class="
                  activeNode?.item.objectId === n.item.objectId
                    ? 'border-indigo-400/80 bg-indigo-50/80 dark:border-indigo-500/50 dark:bg-indigo-500/15'
                    : n.pinned
                      ? 'border-amber-300/80 bg-amber-50/40 hover:border-amber-400 dark:border-amber-500/35 dark:bg-amber-500/8'
                      : n.eevdfEligible
                        ? 'border-rose-300/70 bg-rose-50/35 hover:border-rose-400 dark:border-rose-500/30 dark:bg-rose-500/8'
                        : 'border-slate-200/70 bg-slate-50/40 hover:border-slate-300 dark:border-white/[0.07] dark:bg-white/[0.02]'
                "
                @click="activeId = n.item.objectId"
              >
                <span
                  class="flex h-6 w-7 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold tabular-nums"
                  :class="
                    n.pinned
                      ? 'bg-amber-500 text-white'
                      : n.eevdfEligible
                        ? 'bg-rose-500 text-white'
                        : n.rank <= 3
                          ? 'bg-indigo-500 text-white'
                          : 'bg-slate-200/70 text-slate-700 dark:bg-white/[0.08] dark:text-slate-200'
                  "
                >
                  #{{ n.rank }}
                </span>

                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <span class="h-2 w-2 shrink-0 rounded-full" :class="n.defect ? 'bg-rose-500' : 'bg-indigo-500'" />
                    <span class="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                      {{ n.item.name || n.item.key }}
                    </span>
                  </div>
                  <div class="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] opacity-65">
                    <span>{{ n.item.key }}</span>
                    <span>· {{ n.item.status }}</span>
                    <Badge :variant="QUADRANT_META[n.quadrant].badgeVariant" class="!px-1.5 !py-0 !text-[9px]">
                      {{ QUADRANT_META[n.quadrant].label }}
                    </Badge>
                    <Badge
                      v-if="n.eevdfEligible"
                      :variant="n.agingSeverity === 'decide_now' ? 'destructive' : 'warning'"
                      class="!px-1.5 !py-0 !text-[9px]"
                    >
                      EEVDF 老化
                    </Badge>
                    <Badge v-if="n.isPareto" variant="success" class="!px-1.5 !py-0 !text-[9px]">
                      帕累托最优
                    </Badge>
                  </div>
                </div>

                <!-- 3-Factor Stacked Bar (No PlanEnd Deadline Decay) -->
                <div class="hidden w-36 shrink-0 sm:block">
                  <div class="flex h-2 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/[0.08]">
                    <div class="bg-rose-500 transition-all duration-150" :style="{ width: `${stackedBarWidths(n).sev}%` }" />
                    <div class="bg-amber-500 transition-all duration-150" :style="{ width: `${stackedBarWidths(n).age}%` }" />
                    <div class="bg-indigo-500 transition-all duration-150" :style="{ width: `${stackedBarWidths(n).state}%` }" />
                  </div>
                  <div class="mt-0.5 flex items-center justify-between font-mono text-[10px] opacity-60 tabular-nums">
                    <span>权重 {{ n.valueWeight }}</span>
                    <span>WSPT {{ n.wspt }}</span>
                  </div>
                </div>

                <!-- Effort + Pin Controls -->
                <div class="flex shrink-0 items-center gap-1">
                  <div class="w-14 text-right font-mono tabular-nums">
                    <div class="text-xs font-semibold">{{ n.effort }}h</div>
                    <div class="text-[10px] opacity-50">累 {{ n.cumHours }}h</div>
                  </div>
                  <div v-if="n.pinned" class="flex flex-col">
                    <button
                      type="button"
                      class="rounded p-0.5 opacity-60 hover:bg-slate-200/70 hover:opacity-100 disabled:opacity-20 dark:hover:bg-white/[0.1]"
                      :disabled="n.pinIndex === 0"
                      title="上移置顶顺序"
                      @click.stop="movePin(n.item.objectId, -1)"
                    >
                      <i class="i-lucide-chevron-up h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      class="rounded p-0.5 opacity-60 hover:bg-slate-200/70 hover:opacity-100 disabled:opacity-20 dark:hover:bg-white/[0.1]"
                      :disabled="n.pinIndex === pinnedIds.length - 1"
                      title="下移置顶顺序"
                      @click.stop="movePin(n.item.objectId, 1)"
                    >
                      <i class="i-lucide-chevron-down h-3 w-3" />
                    </button>
                  </div>
                  <Tooltip :content="n.pinned ? '取消置顶锁定' : 'AMAN 锁定置顶（同步影响工作台与排期）'">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      :icon="n.pinned ? 'i-lucide-pin-off' : 'i-lucide-pin'"
                      class="!h-7 !w-7"
                      :class="n.pinned ? 'text-amber-500' : 'opacity-45 hover:opacity-100'"
                      @click.stop="togglePin(n.item.objectId)"
                    />
                  </Tooltip>
                </div>
              </div>
            </template>
          </div>
        </div>

        <!-- MODE 3: Pareto Efficiency Frontier Scatter Chart -->
        <div v-else-if="viewMode === 'pareto'" class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-1">
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div class="flex items-center gap-3 text-[11px] opacity-75">
              <span class="flex items-center gap-1"><i class="h-2.5 w-2.5 rounded-full bg-amber-500" />置顶</span>
              <span class="flex items-center gap-1"><i class="h-2.5 w-2.5 rounded-full bg-rose-500" />缺陷</span>
              <span class="flex items-center gap-1"><i class="h-2.5 w-2.5 rounded-full bg-indigo-500" />任务</span>
              <span class="flex items-center gap-1"><span class="inline-block h-0.5 w-4 border-t-2 border-dashed border-emerald-500" />帕累托前沿 ({{ paretoNodes.length }})</span>
            </div>
            <span class="text-[11px] opacity-55">越靠左上角 = 紧迫度越高、耗时越短（优先收割）</span>
          </div>

          <div class="rounded-2xl border border-slate-200/80 bg-white/95 p-3 shadow-xs dark:border-white/[0.08] dark:bg-[#14112d]/95">
            <svg :viewBox="`0 0 ${PARETO_W} ${PARETO_H}`" class="h-auto w-full select-none">
              <g class="stroke-slate-200/70 dark:stroke-white/[0.07]" stroke-width="1">
                <line
                  v-for="t in paretoChart.xTicks"
                  :key="`gx-${t.label}`"
                  :x1="t.x"
                  :y1="PARETO_PAD.top"
                  :x2="t.x"
                  :y2="PARETO_PAD.top + paretoChart.innerH"
                />
                <line
                  v-for="t in paretoChart.yTicks"
                  :key="`gy-${t.label}`"
                  :x1="PARETO_PAD.left"
                  :y1="t.y"
                  :x2="PARETO_PAD.left + paretoChart.innerW"
                  :y2="t.y"
                />
              </g>
              <line
                :x1="paretoChart.effortSplitX"
                :y1="PARETO_PAD.top"
                :x2="paretoChart.effortSplitX"
                :y2="PARETO_PAD.top + paretoChart.innerH"
                stroke="#94a3b8"
                stroke-dasharray="4 4"
                stroke-opacity="0.55"
              />
              <line
                :x1="PARETO_PAD.left"
                :y1="paretoChart.urgencySplitY"
                :x2="PARETO_PAD.left + paretoChart.innerW"
                :y2="paretoChart.urgencySplitY"
                stroke="#94a3b8"
                stroke-dasharray="4 4"
                stroke-opacity="0.55"
              />
              <polyline
                v-if="paretoChart.frontier"
                :points="paretoChart.frontier"
                fill="none"
                stroke="#10b981"
                stroke-width="2"
                stroke-dasharray="5 3"
                stroke-opacity="0.85"
              />
              <g class="fill-slate-500 dark:fill-slate-400">
                <text
                  v-for="t in paretoChart.xTicks"
                  :key="`tx-${t.label}`"
                  :x="t.x"
                  :y="PARETO_H - 18"
                  text-anchor="middle"
                  style="font-size: 10px; font-family: monospace"
                >
                  {{ t.label }}
                </text>
                <text
                  v-for="t in paretoChart.yTicks"
                  :key="`ty-${t.label}`"
                  :x="PARETO_PAD.left - 8"
                  :y="t.y + 3"
                  text-anchor="end"
                  style="font-size: 10px; font-family: monospace"
                >
                  {{ t.label }}
                </text>
                <text
                  :x="PARETO_PAD.left + paretoChart.innerW / 2"
                  :y="PARETO_H - 3"
                  text-anchor="middle"
                  style="font-size: 11px; font-weight: 600"
                >
                  剩余工时 (h) →
                </text>
                <text
                  :x="14"
                  :y="PARETO_PAD.top + paretoChart.innerH / 2"
                  text-anchor="middle"
                  :transform="`rotate(-90 14 ${PARETO_PAD.top + paretoChart.innerH / 2})`"
                  style="font-size: 11px; font-weight: 600"
                >
                  紧迫度 ↑
                </text>
              </g>
              <g v-for="p in paretoChart.points" :key="p.node.item.objectId">
                <circle
                  :cx="p.x"
                  :cy="p.y"
                  :r="activeId === p.node.item.objectId ? p.r + 3 : p.r"
                  :fill="p.node.pinned ? '#f59e0b' : p.node.defect ? '#f43f5e' : '#6366f1'"
                  :fill-opacity="activeId === p.node.item.objectId || hoveredId === p.node.item.objectId ? 1 : 0.78"
                  :stroke="p.node.isPareto ? '#10b981' : '#ffffff'"
                  :stroke-width="p.node.isPareto ? 2.5 : 1.5"
                  class="cursor-pointer transition-all duration-150"
                  @mouseenter="hoveredId = p.node.item.objectId"
                  @mouseleave="hoveredId = null"
                  @click="activeId = p.node.item.objectId"
                />
                <text
                  v-if="p.node.isPareto || p.node.pinned || activeId === p.node.item.objectId"
                  :x="p.x + p.r + 4"
                  :y="p.y + 3"
                  class="pointer-events-none fill-slate-700 dark:fill-slate-200"
                  style="font-size: 10px; font-family: monospace; font-weight: 600"
                >
                  #{{ p.node.rank }} {{ p.node.item.key.split('-').pop() }}
                </text>
              </g>
            </svg>
          </div>
        </div>

        <!-- MODE 4: Capacity Batch Planning View -->
        <div v-else class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-1">
          <div
            v-for="batch in capacityBatches"
            :key="batch.dayIndex"
            class="rounded-2xl border border-slate-200/80 bg-white/95 p-3.5 shadow-xs dark:border-white/[0.08] dark:bg-[#14112d]/95"
          >
            <div class="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <Badge :variant="batch.dayIndex === 1 ? 'indigo' : batch.dayIndex <= 3 ? 'secondary' : 'outline'" class="!text-[11px]">
                  {{ batch.title }}
                </Badge>
                <span class="font-mono text-[11px] opacity-60">{{ batch.targetDate }}</span>
                <span class="font-mono text-[11px] font-semibold tabular-nums">{{ batch.hours }}h</span>
                <span class="text-[11px] opacity-55">
                  · 缺陷 {{ batch.defects }} / 任务 {{ batch.tasks }}
                </span>
              </div>
              <Button
                v-if="batch.dayIndex <= 3 && batch.nodes.length"
                :variant="batch.dayIndex === 1 ? 'primary' : 'secondary'"
                size="sm"
                icon="i-lucide-calendar-plus"
                class="!h-7 !px-2.5 !text-[11px]"
                @click="planBatchToDate(batch.nodes, batch.targetDate)"
              >
                整批排入 {{ batch.dayIndex === 1 ? '今日' : batch.targetDate.slice(5) }}
              </Button>
            </div>
            <div class="grid grid-cols-1 gap-1.5 md:grid-cols-2 xl:grid-cols-3">
              <div
                v-for="n in batch.nodes"
                :key="n.item.objectId"
                class="flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-xs transition-colors"
                :class="
                  activeId === n.item.objectId
                    ? 'border-indigo-400 bg-indigo-50/60 dark:border-indigo-500/50 dark:bg-indigo-500/12'
                    : 'border-slate-200/70 bg-slate-50/40 hover:border-indigo-300 dark:border-white/[0.06] dark:bg-white/[0.02]'
                "
                @click="activeId = n.item.objectId"
              >
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5 font-mono text-[10px]">
                    <span class="font-bold text-indigo-600 dark:text-indigo-300">#{{ n.rank }}</span>
                    <span class="opacity-60">{{ n.item.key }}</span>
                    <span v-if="n.pinned" class="text-amber-500">置顶</span>
                    <span v-else-if="n.eevdfEligible" class="text-rose-500">老化</span>
                  </div>
                  <div class="mt-0.5 truncate font-medium">{{ n.item.name || n.item.key }}</div>
                </div>
                <span class="shrink-0 font-mono text-[11px] font-semibold tabular-nums">{{ n.effort }}h</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- RIGHT PANEL: Tabbed (Task Info | Single-Spine Presets) -->
      <aside
        class="flex min-h-0 flex-col overflow-hidden border-t border-slate-200/80 bg-white/90 lg:border-t-0 lg:border-l dark:border-white/[0.07] dark:bg-[#120f29]/90"
      >
        <div class="shrink-0 border-b border-slate-200/75 px-3.5 py-2 dark:border-white/[0.07]">
          <SegmentedControl v-model="rightTab" class="w-full" :options="RIGHT_TAB_OPTIONS" />
        </div>

        <div class="min-h-0 flex-1 overflow-y-auto p-3.5">
          <!-- TAB 1: Selected Item Brief -->
          <template v-if="rightTab === 'info'">
            <template v-if="activeNode">
              <div class="flex items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span
                    class="rounded-md px-1.5 py-0.5 font-mono text-xs font-bold text-white tabular-nums"
                    :class="
                      activeNode.pinned
                        ? 'bg-amber-500'
                        : activeNode.eevdfEligible
                          ? 'bg-rose-500'
                          : 'bg-indigo-500'
                    "
                  >
                    #{{ activeNode.rank }}
                  </span>
                  <Badge :variant="QUADRANT_META[activeNode.quadrant].badgeVariant" class="!text-[10px]">
                    {{ QUADRANT_META[activeNode.quadrant].label }}
                  </Badge>
                  <Badge
                    v-if="activeNode.eevdfEligible"
                    :variant="activeNode.agingSeverity === 'decide_now' ? 'destructive' : 'warning'"
                    class="!text-[10px]"
                  >
                    EEVDF 老化优先
                  </Badge>
                  <Badge v-if="activeNode.isPareto" variant="success" class="!text-[10px]">
                    帕累托前沿
                  </Badge>
                </div>
                <Tooltip content="在 AITOP 打开原单详情">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    icon="i-lucide-external-link"
                    class="!h-6 !w-6"
                    @click="emit('openExternal', activeNode.item.key)"
                  />
                </Tooltip>
              </div>

              <h3 class="mt-2 text-sm font-semibold leading-snug text-slate-900 dark:text-slate-100">
                {{ activeNode.item.name || activeNode.item.key }}
              </h3>

              <!-- Plain-Chinese "Why Ranked #N" Verdict Box -->
              <div
                v-if="activeReasons.length"
                class="mt-2 rounded-xl border border-indigo-200/70 bg-indigo-50/55 px-2.5 py-2 dark:border-indigo-500/25 dark:bg-indigo-500/10"
              >
                <div class="mb-1 flex items-center justify-between text-[10px] font-semibold text-indigo-700 dark:text-indigo-300">
                  <span>为什么排第 #{{ activeNode.rank }}</span>
                  <span class="font-mono tabular-nums">权重 {{ activeNode.valueWeight }} · WSPT {{ activeNode.wspt }}</span>
                </div>
                <ul class="space-y-0.5 text-[11px] leading-snug text-slate-700 dark:text-slate-200">
                  <li v-for="(r, i) in activeReasons" :key="i" class="flex items-start gap-1.5">
                    <i class="i-lucide-check-circle-2 mt-0.5 h-3 w-3 shrink-0 text-indigo-500" />
                    <span>{{ r }}</span>
                  </li>
                </ul>
              </div>

              <!-- Key Item & Schedule Facts (Zero Deadline Narrative) -->
              <dl class="mt-2.5 divide-y divide-slate-200/60 rounded-xl border border-slate-200/75 bg-slate-50/50 px-2.5 text-[11px] dark:divide-white/[0.06] dark:border-white/[0.08] dark:bg-white/[0.02]">
                <div class="flex items-center justify-between gap-2 py-1.5">
                  <dt class="opacity-60">编号 / 状态</dt>
                  <dd class="font-mono font-medium">
                    {{ activeNode.item.key }} · {{ activeNode.item.status }}
                  </dd>
                </div>
                <div class="flex items-center justify-between gap-2 py-1.5">
                  <dt class="opacity-60">调度层级</dt>
                  <dd class="font-medium">
                    {{
                      activeNode.tier === 0
                        ? `第 1 层 · AMAN 置顶 (#${activeNode.pinIndex + 1})`
                        : activeNode.tier === 1
                          ? '第 2 层 · EEVDF 老化优先'
                          : '第 3 层 · WSPT 性价比'
                    }}
                  </dd>
                </div>
                <div class="flex items-center justify-between gap-2 py-1.5">
                  <dt class="opacity-60">工时进度</dt>
                  <dd class="font-mono font-medium tabular-nums">
                    已完 {{ activeNode.item.doneHours ?? 0 }}h / 计划 {{ activeNode.item.planHours ?? '-' }}h · 剩 {{ activeNode.effort }}h
                  </dd>
                </div>
                <div class="flex items-center justify-between gap-2 py-1.5">
                  <dt class="opacity-60">本地排期</dt>
                  <dd class="font-mono font-medium tabular-nums">
                    {{ activeNode.entry ? `${activeNode.entry.date.slice(5)} · ${activeNode.entry.appetite}h` : '未排期' }}
                  </dd>
                </div>
                <div class="flex items-center justify-between gap-2 py-1.5">
                  <dt class="opacity-60">按序预计落位</dt>
                  <dd class="font-mono font-medium tabular-nums">
                    累计 {{ activeNode.cumHours }}h（第 {{ Math.max(1, Math.ceil(activeNode.cumHours / GOAL.dailyPlannableHours)) }} 工作日）
                  </dd>
                </div>
              </dl>

              <!-- Direct Action Buttons -->
              <div class="mt-2.5 grid grid-cols-2 gap-1.5">
                <Button
                  variant="primary"
                  size="sm"
                  icon="i-lucide-calendar-check"
                  class="!h-7 !rounded-lg !text-[11px]"
                  @click="emit('planTo', { objectId: activeNode.item.objectId, date: todayStr })"
                >
                  排到今天
                </Button>
                <Button
                  :variant="activeNode.pinned ? 'secondary' : 'outline'"
                  size="sm"
                  :icon="activeNode.pinned ? 'i-lucide-pin-off' : 'i-lucide-pin'"
                  class="!h-7 !rounded-lg !text-[11px]"
                  @click="togglePin(activeNode.item.objectId)"
                >
                  {{ activeNode.pinned ? '取消置顶' : '锁定置顶' }}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  icon="i-lucide-arrow-up-right"
                  class="!h-7 !rounded-lg !text-[11px]"
                  @click="emit('openInWorkspace', activeNode.item.objectId)"
                >
                  去工作台处理
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  icon="i-lucide-moon-star"
                  class="!h-7 !rounded-lg border border-slate-200/80 !text-[11px] dark:border-white/[0.08]"
                  @click="emit('toggleSnooze', activeNode.item.objectId)"
                >
                  本地挂起
                </Button>
              </div>

              <!-- Score Factor Breakdown (3 Factors, Zero Deadline) -->
              <div class="mt-3 space-y-1.5 border-t border-slate-200/70 pt-2.5 text-[11px] dark:border-white/[0.07]">
                <div class="text-[10px] font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                  单脊柱评分构成（价值权重 ÷ 剩余工时）
                </div>
                <div class="flex items-center justify-between gap-2">
                  <span class="truncate opacity-75">严重度/类型 · {{ activeNode.item.severity || activeNode.item.itemType }}</span>
                  <span class="shrink-0 font-mono font-semibold text-rose-600 tabular-nums dark:text-rose-400">
                    +{{ activeNode.severityPart }}
                  </span>
                </div>
                <div class="flex items-center justify-between gap-2">
                  <span class="truncate opacity-75">EEVDF 老化 · 在办 {{ activeNode.ageDays }} 天</span>
                  <span class="shrink-0 font-mono font-semibold text-amber-600 tabular-nums dark:text-amber-400">
                    {{ activeNode.eevdfEligible ? '已获优先资格' : `+${activeNode.agingPart}` }}
                  </span>
                </div>
                <div class="flex items-center justify-between gap-2">
                  <span class="truncate opacity-75">状态/推进 · {{ activeNode.item.status }}</span>
                  <span class="shrink-0 font-mono font-semibold text-indigo-600 tabular-nums dark:text-indigo-300">
                    +{{ activeNode.statePart }}
                  </span>
                </div>
                <div class="flex items-center justify-between gap-2 border-t border-slate-200/60 pt-1 dark:border-white/[0.06]">
                  <span class="truncate font-medium">WSPT 最终分（{{ activeNode.valueWeight }} ÷ {{ activeNode.effort }}h）</span>
                  <span class="shrink-0 font-mono font-bold text-indigo-600 tabular-nums dark:text-indigo-300">
                    {{ activeNode.wspt }}
                  </span>
                </div>
              </div>
            </template>
            <Empty
              v-else
              icon="i-lucide-mouse-pointer-click"
              title="点选左侧任意任务"
              description="此处将展示单脊柱排序依据与原单事实"
              class="py-12"
            />
          </template>

          <!-- TAB 2: 3 Opinionated Presets + Single-Spine Explanation + Quadrant Filter -->
          <template v-else>
            <div>
              <div class="mb-1.5 text-[10px] font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                全站决策预设（实时同步工作台与 10 日排期）
              </div>

              <div class="space-y-1.5">
                <button
                  v-for="preset in Object.values(PRIORITY_PRESETS)"
                  :key="preset.key"
                  type="button"
                  class="w-full rounded-xl border px-3 py-2 text-left transition-colors"
                  :class="
                    priorityPreset === preset.key
                      ? 'border-indigo-500 bg-indigo-50/75 dark:border-indigo-400 dark:bg-indigo-500/15'
                      : 'border-slate-200/80 bg-slate-50/50 hover:border-slate-300 dark:border-white/[0.08] dark:bg-white/[0.02]'
                  "
                  @click="selectPreset(preset.key)"
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {{ preset.label }}
                    </span>
                    <i
                      v-if="priorityPreset === preset.key"
                      class="i-lucide-check-circle-2 h-3.5 w-3.5 text-indigo-500"
                    />
                  </div>
                  <p class="mt-0.5 text-[11px] leading-snug opacity-65">
                    {{ preset.desc }}
                  </p>
                </button>
              </div>

              <div class="mt-3 rounded-xl border border-slate-200/75 bg-slate-50/60 p-2.5 text-[11px] leading-relaxed dark:border-white/[0.08] dark:bg-white/[0.02]">
                <div class="mb-1 flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                  <i class="i-lucide-git-branch h-3.5 w-3.5 text-indigo-500" />
                  <span>三层唯一排序脊柱</span>
                </div>
                <ol class="list-decimal space-y-0.5 pl-4 opacity-75">
                  <li><strong>AMAN 人工置顶</strong>：置顶顺序绝对优先</li>
                  <li><strong>EEVDF 老化资格</strong>：超 P85 持续滞回项防饿死</li>
                  <li><strong>WSPT 性价比</strong>：价值/严重度 ÷ 剩余工时</li>
                </ol>
              </div>
            </div>

            <!-- Quadrant Quick Filter Cards -->
            <div class="mt-3.5 border-t border-slate-200/75 pt-3 dark:border-white/[0.07]">
              <div class="mb-1.5 text-[10px] font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                四象限分布（点击筛选）
              </div>
              <div class="grid grid-cols-2 gap-1.5">
                <button
                  v-for="q in (['Q1', 'Q2', 'Q3', 'Q4'] as const)"
                  :key="q"
                  type="button"
                  class="rounded-xl border px-2.5 py-1.5 text-left transition-colors"
                  :class="
                    quadrantFilter === q
                      ? 'border-indigo-500 bg-indigo-500/10'
                      : 'border-slate-200/80 bg-slate-50/60 hover:border-slate-300 dark:border-white/[0.08] dark:bg-white/[0.02]'
                  "
                  @click="toggleQuadrant(q)"
                >
                  <div class="text-[11px] font-semibold" :class="QUADRANT_META[q].tone">
                    {{ QUADRANT_META[q].label }}
                  </div>
                  <div class="mt-0.5 font-mono text-[10px] opacity-65 tabular-nums">
                    {{ quadrantCounts[q].count }} 条 · {{ quadrantCounts[q].hours }}h
                  </div>
                </button>
              </div>
            </div>
          </template>
        </div>
      </aside>
    </div>
  </div>
</template>
