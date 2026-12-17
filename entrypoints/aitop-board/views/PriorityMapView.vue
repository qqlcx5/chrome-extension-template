<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import dayjs from 'dayjs';
import { Badge, Button, Empty, SegmentedControl, Select, Slider, Switch, Tooltip } from '@/components/ui';
import type { AitopItem, PlanEntry } from '@/types/aitop';
import type { AgingInfo } from '@/services/aitop/flowMetrics';
import { remainingHours } from '@/services/aitop/goal';
import { isDefect, itemAgeDays } from '@/services/aitop/plan';

type ViewMode = 'quadrant' | 'ladder';
type SortModel = 'wsjf' | 'urgency' | 'quickest' | 'aging';
type KindFilter = 'all' | 'defect' | 'task';
type QuadrantKey = 'all' | 'Q1' | 'Q2' | 'Q3' | 'Q4';
type WeightPresetKey = 'balanced' | 'firefight' | 'clearance' | 'antiAging';

interface ScoredNode {
  item: AitopItem;
  entry?: PlanEntry;
  rank: number;
  pinned: boolean;
  pinIndex: number;
  defect: boolean;
  effort: number;
  hasEstimate: boolean;
  ageDays: number;
  isAging: boolean;
  severityScore: number;
  agingScore: number;
  stateScore: number;
  deadlineScore: number;
  urgency: number;
  wsjf: number;
  quadrant: Exclude<QuadrantKey, 'all'>;
  isPareto: boolean;
  x: number;
  y: number;
  r: number;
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
const sortModel = ref<SortModel>('wsjf');

const RIGHT_TAB_OPTIONS = [
  { value: 'info', label: '任务信息', icon: 'i-lucide-file-text' },
  { value: 'strategy', label: '排序策略', icon: 'i-lucide-sliders-horizontal' },
];
const kindFilter = ref<KindFilter>('all');
const quadrantFilter = ref<QuadrantKey>('all');
const paretoOnlyHighlight = ref(false);
const activeId = ref<string | null>(props.selectedItemId ?? null);
const hoveredId = ref<string | null>(null);

// === 1. 空管 AMAN 人工锁定置顶（Freeze Horizon，持久化到 localStorage） ===
const PINS_STORAGE_KEY = 'aitop-board-priority-pins-v1';
function loadPins(): string[] {
  try {
    const raw = localStorage.getItem(PINS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
const pinnedIds = ref<string[]>(loadPins());
watch(
  pinnedIds,
  (list) => {
    try {
      localStorage.setItem(PINS_STORAGE_KEY, JSON.stringify(list));
    } catch {
      /* ignore */
    }
  },
  { deep: true },
);

function togglePin(objectId: string) {
  const idx = pinnedIds.value.indexOf(objectId);
  if (idx >= 0) {
    pinnedIds.value = pinnedIds.value.filter((id) => id !== objectId);
  } else {
    pinnedIds.value = [...pinnedIds.value, objectId];
  }
}

function movePin(objectId: string, delta: -1 | 1) {
  const idx = pinnedIds.value.indexOf(objectId);
  if (idx < 0) return;
  const next = idx + delta;
  if (next < 0 || next >= pinnedIds.value.length) return;
  const arr = [...pinnedIds.value];
  const [moved] = arr.splice(idx, 1);
  if (moved) arr.splice(next, 0, moved);
  pinnedIds.value = arr;
}

// === 2. LineUp 多准则决策（MCDA）实时权重 + 策略预设 ===
const WEIGHT_PRESETS: Record<
  WeightPresetKey,
  { label: string; wSev: number; wAge: number; wState: number; wDue: number; model: SortModel }
> = {
  balanced: { label: '均衡实战', wSev: 35, wAge: 25, wState: 25, wDue: 15, model: 'wsjf' },
  firefight: { label: '线上救火', wSev: 55, wAge: 5, wState: 25, wDue: 15, model: 'urgency' },
  clearance: { label: '清库存快打', wSev: 25, wAge: 20, wState: 35, wDue: 20, model: 'quickest' },
  antiAging: { label: '专治滞留', wSev: 15, wAge: 50, wState: 15, wDue: 20, model: 'aging' },
};

const weightPreset = ref<WeightPresetKey>('balanced');
const wSeverity = ref<number[]>([35]);
const wAging = ref<number[]>([25]);
const wState = ref<number[]>([25]);
const wDeadline = ref<number[]>([15]);

function applyPreset(key: WeightPresetKey) {
  weightPreset.value = key;
  const p = WEIGHT_PRESETS[key];
  wSeverity.value = [p.wSev];
  wAging.value = [p.wAge];
  wState.value = [p.wState];
  wDeadline.value = [p.wDue];
  sortModel.value = p.model;
}

const PRESET_OPTIONS = [
  { value: 'balanced', label: '均衡实战' },
  { value: 'firefight', label: '线上救火' },
  { value: 'clearance', label: '清库存' },
  { value: 'antiAging', label: '治滞留' },
];

const VIEW_OPTIONS = [
  { value: 'quadrant', label: '四象限矩阵', icon: 'i-lucide-layout-grid' },
  { value: 'ladder', label: '排序阶梯图', icon: 'i-lucide-bar-chart-horizontal' },
];

const SORT_OPTIONS = [
  { value: 'wsjf', label: 'WSJF 性价比' },
  { value: 'urgency', label: '综合紧迫度' },
  { value: 'quickest', label: '最快收尾' },
  { value: 'aging', label: '滞留最久' },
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
    desc: '高紧迫 + 短耗时，性价比最高，优先清掉快速释放价值',
    badgeVariant: 'success',
    tone: 'text-emerald-700 dark:text-emerald-300',
  },
  Q2: {
    label: '核心攻坚',
    desc: '高紧迫 + 长耗时，需整块专注或拆子阶段推进',
    badgeVariant: 'warning',
    tone: 'text-amber-700 dark:text-amber-300',
  },
  Q3: {
    label: '顺手清零',
    desc: '低紧迫 + 短耗时，适合碎片时间或插单缓冲带顺手清空',
    badgeVariant: 'indigo',
    tone: 'text-indigo-700 dark:text-indigo-300',
  },
  Q4: {
    label: '拆解/挂起',
    desc: '投入大但当下不紧迫，处于帕累托劣势区，建议拆分或批量挂起',
    badgeVariant: 'secondary',
    tone: 'text-slate-600 dark:text-slate-400',
  },
};

// SVG 画布坐标系
const SVG_W = 860;
const SVG_H = 500;
const PAD_L = 56;
const PAD_R = 26;
const PAD_T = 26;
const PAD_B = 42;
const PLOT_W = SVG_W - PAD_L - PAD_R;
const PLOT_H = SVG_H - PAD_T - PAD_B;
const EFFORT_SPLIT = 8;
const URGENCY_SPLIT = 48;

function effortToRatio(hours: number): number {
  const clamped = Math.max(0.5, Math.min(48, hours));
  return Math.log2(clamped / 0.5) / Math.log2(48 / 0.5);
}

const SPLIT_X = PAD_L + effortToRatio(EFFORT_SPLIT) * PLOT_W;
const SPLIT_Y = PAD_T + (1 - URGENCY_SPLIT / 100) * PLOT_H;

const X_TICKS = [1, 2, 4, 8, 16, 32];
const Y_TICKS = [20, 40, 60, 80, 100];

function hashOffset(str: string, salt: number): number {
  let h = salt;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) & 0xffff;
  }
  return ((h % 1000) / 1000 - 0.5) * 2;
}

const normalizedWeights = computed(() => {
  const s = wSeverity.value[0] ?? 35;
  const a = wAging.value[0] ?? 25;
  const st = wState.value[0] ?? 25;
  const d = wDeadline.value[0] ?? 15;
  const sum = Math.max(1, s + a + st + d);
  return {
    sev: Math.round((s / sum) * 100),
    age: Math.round((a / sum) * 100),
    state: Math.round((st / sum) * 100),
    due: Math.round((d / sum) * 100),
    sevRatio: s / sum,
    ageRatio: a / sum,
    stateRatio: st / sum,
    dueRatio: d / sum,
  };
});

const allScored = computed<ScoredNode[]>(() => {
  const today = dayjs(props.todayStr);
  const w = normalizedWeights.value;

  const filtered = props.items.filter((item) => {
    if (kindFilter.value === 'defect') return isDefect(item);
    if (kindFilter.value === 'task') return !isDefect(item);
    return true;
  });

  // 计算当前池的最大在办天数，用对数平滑避免 30d+ 老单全部封顶同分
  const maxAgeInPool = Math.max(30, ...filtered.map((i) => itemAgeDays(i) ?? 0));

  const raw = filtered.map((item) => {
    const entry = props.planMap[item.objectId];
    const defect = isDefect(item);
    const rem = remainingHours(item);
    const hasEstimate = rem !== null && rem > 0;
    const effort = hasEstimate ? rem : Math.max(1, item.planHours ?? 4);
    const ageDays = itemAgeDays(item) ?? 0;
    const aging = props.agingMap?.get(item.objectId);
    const isAging = !!aging?.isAging;
    const pinIndex = pinnedIds.value.indexOf(item.objectId);
    const pinned = pinIndex >= 0;

    // 1. 严重度 / 类别分 [0, 1]
    let sevNorm = defect ? 0.52 : 0.32;
    if (item.severity === '致命') sevNorm = 1;
    else if (item.severity === '严重') sevNorm = 0.8;
    else if (item.severity === '一般') sevNorm = 0.45;
    else if (item.severity === '轻微') sevNorm = 0.22;

    // 2. 滞留老化连续对数分 [0, 1]（3d vs 31d vs 98d vs 184d 明显拉开梯度）
    const ageNorm = Math.min(1, (Math.log1p(ageDays) / Math.log1p(maxAgeInPool)) * 0.82 + (isAging ? 0.18 : 0));

    // 3. 状态 / 推进度 / 被顶加权 [0, 1]
    const progressRatio =
      item.planHours && item.planHours > 0 && item.doneHours && item.doneHours > 0
        ? Math.min(0.2, (item.doneHours / item.planHours) * 0.2)
        : 0;
    let stateNorm = 0.25 + progressRatio;
    if (entry?.lane === 'resume') {
      stateNorm = Math.min(1, 0.78 + Math.min(0.22, (entry.bumpedCount || 1) * 0.1));
    } else if (entry?.date === props.todayStr) {
      stateNorm = Math.min(1, 0.68 + progressRatio);
    } else if (item.statusType === 'InProgress' || /进行中|处理中|修复中/.test(item.status)) {
      stateNorm = Math.min(1, 0.56 + progressRatio);
    } else if (item.statusType === 'Start' || /待开始|待处理/.test(item.status)) {
      stateNorm = 0.36;
    }

    // 4. 原单计划到期连续衰减分 [0, 1]（超期越久越靠前，未设则 0）
    let dueNorm = 0;
    if (item.planEnd) {
      const diffDays = dayjs(item.planEnd).diff(today, 'day');
      if (diffDays <= 0) {
        dueNorm = Math.min(1, 0.65 + Math.min(0.35, Math.log1p(Math.abs(diffDays)) / Math.log1p(180) * 0.35));
      } else if (diffDays <= 3) {
        dueNorm = 0.6;
      } else if (diffDays <= 7) {
        dueNorm = 0.4;
      } else if (diffDays <= 14) {
        dueNorm = 0.2;
      }
    }

    // 按实时 MCDA 权重合成各分项贡献（总分 0-100）
    const severityScore = Math.round(sevNorm * w.sevRatio * 100);
    const agingScore = Math.round(ageNorm * w.ageRatio * 100);
    const stateScore = Math.round(stateNorm * w.stateRatio * 100);
    const deadlineScore = Math.round(dueNorm * w.dueRatio * 100);
    const urgency = Math.max(8, Math.min(98, severityScore + agingScore + stateScore + deadlineScore));
    const wsjf = Math.round((urgency / Math.pow(Math.max(1, effort), 0.65)) * 10) / 10;

    const quadrant: Exclude<QuadrantKey, 'all'> =
      urgency >= URGENCY_SPLIT
        ? effort <= EFFORT_SPLIT
          ? 'Q1'
          : 'Q2'
        : effort <= EFFORT_SPLIT
          ? 'Q3'
          : 'Q4';

    const jx = hashOffset(item.objectId, 17) * 14;
    const jy = hashOffset(item.objectId, 53) * 10;
    const x = Math.max(PAD_L + 16, Math.min(SVG_W - PAD_R - 16, PAD_L + effortToRatio(effort) * PLOT_W + jx));
    const y = Math.max(PAD_T + 16, Math.min(SVG_H - PAD_B - 16, PAD_T + (1 - urgency / 100) * PLOT_H + jy));
    const r = Math.max(10, Math.min(20, 9 + Math.sqrt(effort) * 2.1));

    return {
      item,
      entry,
      rank: 0,
      pinned,
      pinIndex,
      defect,
      effort,
      hasEstimate,
      ageDays,
      isAging,
      severityScore,
      agingScore,
      stateScore,
      deadlineScore,
      urgency,
      wsjf,
      quadrant,
      isPareto: false,
      x,
      y,
      r,
      cumHours: 0,
    };
  });

  // === 3. 金融量化：数学计算帕累托有效前沿（Pareto Efficient Frontier） ===
  // 若不存在另一任务同时满足「耗时 <= 当前 且 紧迫度 >= 当前」且至少一项严格更优，则该任务位于有效前沿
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

  // 排序：人工锁定置顶（AMAN Freeze Horizon）永远排在最前，其余按所选排序模型排
  raw.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.pinned && b.pinned) return a.pinIndex - b.pinIndex;
    if (sortModel.value === 'wsjf') return b.wsjf - a.wsjf || b.urgency - a.urgency;
    if (sortModel.value === 'urgency') return b.urgency - a.urgency || a.effort - b.effort;
    if (sortModel.value === 'quickest') return a.effort - b.effort || b.urgency - a.urgency;
    return b.ageDays - a.ageDays || b.urgency - a.urgency;
  });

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
const paretoNodes = computed(() =>
  visibleNodes.value
    .filter((n) => n.isPareto)
    .sort((a, b) => a.x - b.x || a.y - b.y),
);

// 帕累托有效前沿折线
const paretoPathPoints = computed(() =>
  paretoNodes.value.map((n) => `${n.x.toFixed(1)},${n.y.toFixed(1)}`).join(' '),
);

// Top 8 推荐执行序列航路
const topPathPoints = computed(() =>
  visibleNodes.value
    .slice(0, 8)
    .map((n) => `${n.x.toFixed(1)},${n.y.toFixed(1)}`)
    .join(' '),
);

// === 4. 急诊分诊批量路由：计算 Top 8h 批次 & Q4 可挂起批次 ===
const top8hBatch = computed(() => {
  const picked: ScoredNode[] = [];
  let sum = 0;
  for (const n of visibleNodes.value) {
    if (picked.length > 0 && sum + n.effort > 8.5) break;
    picked.push(n);
    sum = Math.round((sum + n.effort) * 10) / 10;
    if (sum >= 8) break;
  }
  return { items: picked, hours: sum };
});

const q4BatchIds = computed(() =>
  allScored.value.filter((n) => n.quadrant === 'Q4' && !n.pinned).map((n) => n.item.objectId),
);

const quadrantBuckets = computed(() => {
  const map: Record<Exclude<QuadrantKey, 'all'>, ScoredNode[]> = {
    Q1: [],
    Q2: [],
    Q3: [],
    Q4: [],
  };
  for (const n of visibleNodes.value) {
    if (paretoOnlyHighlight.value && !n.isPareto && !n.pinned) continue;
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
  const reasons: string[] = [];
  if (n.pinned) reasons.push(`已人工锁定置顶（第 ${n.pinIndex + 1} 位）`);
  if (n.isPareto) reasons.push('位于帕累托前沿（同耗时下紧迫度最高）');
  if (n.item.severity === '致命' || n.item.severity === '严重') reasons.push(`${n.item.severity}级缺陷，需优先处置`);
  if (n.entry?.lane === 'resume') reasons.push(`曾被插单顶出 ${n.entry.bumpedCount || 1} 次，待优先恢复`);
  if (n.isAging) reasons.push(`在办已达 ${n.ageDays} 天，超过历史 P85 周期`);
  else if (n.ageDays >= 30) reasons.push(`已积压在办 ${n.ageDays} 天`);
  if (n.item.planEnd) {
    const diff = dayjs(n.item.planEnd).diff(dayjs(props.todayStr), 'day');
    if (diff < 0) reasons.push(`原计划 ${n.item.planEnd.slice(5)} 已超期 ${Math.abs(diff)} 天`);
    else if (diff <= 3) reasons.push(`距原计划截止仅剩 ${diff} 天`);
  }
  if (n.effort <= 4) reasons.push(`剩余仅 ${n.effort}h，适合快速收尾清零`);
  return reasons.slice(0, 4);
});

const activeOverdueDays = computed<number | null>(() => {
  const planEnd = activeNode.value?.item.planEnd;
  if (!planEnd) return null;
  const diff = dayjs(planEnd).diff(dayjs(props.todayStr), 'day');
  return diff < 0 ? Math.abs(diff) : null;
});

function isFreezeHorizonBoundary(idx: number): boolean {
  if (idx === 0) return false;
  const prev = visibleNodes.value[idx - 1];
  const cur = visibleNodes.value[idx];
  return !!prev?.pinned && !cur?.pinned;
}

function watermarkBefore(idx: number): string | null {
  if (idx === 0) return null;
  const prevNode = visibleNodes.value[idx - 1];
  const curNode = visibleNodes.value[idx];
  if (!prevNode || !curNode) return null;
  const prev = prevNode.cumHours;
  const cur = curNode.cumHours;
  if (prev < 8 && cur >= 8) return 'Day 1 · 8h 清空水位线';
  if (prev < 16 && cur >= 16) return 'Day 2 · 16h 清空水位线';
  if (prev < 40 && cur >= 40) return '本周 · 40h 清空水位线';
  return null;
}

function toggleQuadrant(q: Exclude<QuadrantKey, 'all'>) {
  quadrantFilter.value = quadrantFilter.value === q ? 'all' : q;
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-hidden bg-slate-50/40 dark:bg-[#0d0b1e]">
    <!-- Top Control Strip (Clean Single Row, Zero Wrapping) -->
    <div
      class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-white/85 px-4 py-2 dark:border-white/[0.07] dark:bg-[#120f29]/85"
    >
      <div class="flex flex-wrap items-center gap-2">
        <SegmentedControl v-model="viewMode" class="!w-auto" :options="VIEW_OPTIONS" />

        <div class="w-[134px] shrink-0">
          <Select
            v-model="sortModel"
            :options="SORT_OPTIONS"
            class="!h-8 w-full !rounded-lg !text-xs"
          />
        </div>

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
        <span class="mr-1 font-mono text-xs opacity-60">
          {{ visibleNodes.length }} 条 · {{ totalRemainingHours }}h
        </span>
        <Tooltip content="按当前排序（尊重置顶项与实时权重），一键将前 8h 批次排入今天">
          <Button
            variant="primary"
            size="sm"
            icon="i-lucide-zap"
            class="!h-7 !rounded-lg !text-[11px]"
            :disabled="!top8hBatch.items.length"
            @click="emit('batchPlanToday', top8hBatch.items.map((n) => n.item.objectId))"
          >
            前 {{ top8hBatch.items.length }} 条 ({{ top8hBatch.hours }}h) 排入今日
          </Button>
        </Tooltip>
        <Tooltip content="一键将 Q4 低紧迫大单批量本地挂起（不影响 AITOP），瞬间清空视野噪音">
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

    <!-- Main Split: Left Visual Map (~72%) + Right Decision & MCDA Weight Console (340px) -->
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

        <!-- MODE 1: Collision-Free 2x2 Spatial Quadrant Decision Matrix -->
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
            <!-- Quadrant Header -->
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
                    {{ q === 'Q1' || q === 'Q3' ? '≤8h' : '>8h' }} · {{ q === 'Q1' || q === 'Q2' ? '高紧迫' : '低紧迫' }}
                  </span>
                </div>
              </div>
              <span class="shrink-0 font-mono text-[11px] font-semibold opacity-70 tabular-nums">
                {{ quadrantBuckets[q].length }} 条 · {{ quadrantCounts[q].hours }}h
              </span>
            </header>

            <!-- Quadrant Cards (Zero Overlap, 100% Readable) -->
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
                      : 'border-slate-200/70 bg-slate-50/45 hover:border-slate-300 dark:border-white/[0.07] dark:bg-white/[0.02]'
                "
                @click="activeId = n.item.objectId"
              >
                <span
                  class="flex h-5 w-6 shrink-0 items-center justify-center rounded-md font-mono text-[10px] font-bold"
                  :class="
                    n.pinned
                      ? 'bg-amber-500 text-white'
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
                  <div class="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] opacity-60">
                    <span>{{ n.item.key }}</span>
                    <span>· 紧迫 {{ n.urgency }}</span>
                    <span>· WSJF {{ n.wsjf }}</span>
                    <Badge v-if="n.isPareto" variant="success" class="!px-1 !py-0 !text-[9px]">前沿</Badge>
                  </div>
                </div>

                <div class="flex shrink-0 items-center gap-1">
                  <span class="font-mono text-[11px] font-semibold tabular-nums opacity-75">{{ n.effort }}h</span>
                  <Tooltip :content="n.pinned ? '取消置顶锁定' : '锁定置顶'">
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

        <!-- MODE 2: LineUp Visual Priority Ladder + AMAN Freeze Horizon + Capacity Watermarks -->
        <div
          v-else
          class="min-h-0 flex-1 overflow-y-auto rounded-2xl border border-slate-200/80 bg-white/90 p-3.5 shadow-xs dark:border-white/[0.08] dark:bg-[#14112d]/90"
        >
          <div class="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div class="flex flex-wrap items-center gap-3 opacity-80">
              <span class="flex items-center gap-1"><span class="h-2 w-2 rounded-xs bg-rose-500" />严重度 ({{ normalizedWeights.sev }}%)</span>
              <span class="flex items-center gap-1"><span class="h-2 w-2 rounded-xs bg-amber-500" />滞留老化 ({{ normalizedWeights.age }}%)</span>
              <span class="flex items-center gap-1"><span class="h-2 w-2 rounded-xs bg-indigo-500" />状态/被顶 ({{ normalizedWeights.state }}%)</span>
              <span class="flex items-center gap-1"><span class="h-2 w-2 rounded-xs bg-emerald-500" />计划到期 ({{ normalizedWeights.due }}%)</span>
            </div>
            <span class="opacity-55">
              {{ pinnedCount ? `已人工锁定置顶 ${pinnedCount} 条` : '点击右侧图钉可将任务锁定在冻结线之上' }}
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
                  AMAN 人工冻结线（以上顺序已锁定，以下随权重动态重排）
                </span>
                <div class="h-px flex-1 border-t-2 border-dashed border-amber-400/70" />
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
                      : 'border-slate-200/70 bg-slate-50/40 hover:border-slate-300 dark:border-white/[0.07] dark:bg-white/[0.02]'
                "
                @click="activeId = n.item.objectId"
              >
                <!-- Rank Badge -->
                <span
                  class="flex h-6 w-7 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold"
                  :class="
                    n.pinned
                      ? 'bg-amber-500 text-white'
                      : n.rank <= 3
                        ? 'bg-indigo-500 text-white'
                        : 'bg-slate-200/70 text-slate-700 dark:bg-white/[0.08] dark:text-slate-200'
                  "
                >
                  #{{ n.rank }}
                </span>

                <!-- Title + Badges -->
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
                    <Badge v-if="n.isPareto" variant="success" class="!px-1.5 !py-0 !text-[9px]">
                      帕累托最优
                    </Badge>
                  </div>
                </div>

                <!-- LineUp Stacked Score Bar -->
                <div class="hidden w-36 shrink-0 sm:block">
                  <div class="flex h-2 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/[0.08]">
                    <div class="bg-rose-500 transition-all duration-150" :style="{ width: `${n.severityScore}%` }" />
                    <div class="bg-amber-500 transition-all duration-150" :style="{ width: `${n.agingScore}%` }" />
                    <div class="bg-indigo-500 transition-all duration-150" :style="{ width: `${n.stateScore}%` }" />
                    <div class="bg-emerald-500 transition-all duration-150" :style="{ width: `${n.deadlineScore}%` }" />
                  </div>
                  <div class="mt-0.5 flex items-center justify-between font-mono text-[10px] opacity-60">
                    <span>紧迫 {{ n.urgency }}</span>
                    <span>WSJF {{ n.wsjf }}</span>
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
                  <Tooltip :content="n.pinned ? '取消置顶锁定' : 'AMAN 锁定置顶（不受权重重排影响）'">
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
      </div>

      <!-- RIGHT PANEL: Tabbed (Default: Task Info | Strategy & Weights) -->
      <aside
        class="flex min-h-0 flex-col overflow-hidden border-t border-slate-200/80 bg-white/90 lg:border-t-0 lg:border-l dark:border-white/[0.07] dark:bg-[#120f29]/90"
      >
        <div class="shrink-0 border-b border-slate-200/75 px-3.5 py-2 dark:border-white/[0.07]">
          <SegmentedControl v-model="rightTab" class="w-full" :options="RIGHT_TAB_OPTIONS" />
        </div>

        <div class="min-h-0 flex-1 overflow-y-auto p-3.5">
        <!-- TAB 1 (Default): Selected Item Human-Readable Brief -->
        <template v-if="rightTab === 'info'">
        <template v-if="activeNode">
          <div class="flex items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <span
                class="rounded-md px-1.5 py-0.5 font-mono text-xs font-bold text-white"
                :class="activeNode.pinned ? 'bg-amber-500' : 'bg-indigo-500'"
              >
                #{{ activeNode.rank }}
              </span>
              <Badge :variant="QUADRANT_META[activeNode.quadrant].badgeVariant" class="!text-[10px]">
                {{ QUADRANT_META[activeNode.quadrant].label }}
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
              <span class="font-mono">紧迫 {{ activeNode.urgency }} · WSJF {{ activeNode.wsjf }}</span>
            </div>
            <ul class="space-y-0.5 text-[11px] leading-snug text-slate-700 dark:text-slate-200">
              <li v-for="(r, i) in activeReasons" :key="i" class="flex items-start gap-1.5">
                <i class="i-lucide-check-circle-2 mt-0.5 h-3 w-3 shrink-0 text-indigo-500" />
                <span>{{ r }}</span>
              </li>
            </ul>
          </div>

          <!-- Key Original & Schedule Facts -->
          <dl class="mt-2.5 divide-y divide-slate-200/60 rounded-xl border border-slate-200/75 bg-slate-50/50 px-2.5 text-[11px] dark:divide-white/[0.06] dark:border-white/[0.08] dark:bg-white/[0.02]">
            <div class="flex items-center justify-between gap-2 py-1.5">
              <dt class="opacity-60">编号 / 状态</dt>
              <dd class="font-mono font-medium">
                {{ activeNode.item.key }} · {{ activeNode.item.status }}
              </dd>
            </div>
            <div class="flex items-center justify-between gap-2 py-1.5">
              <dt class="opacity-60">原单计划</dt>
              <dd class="font-mono font-medium tabular-nums">
                <template v-if="activeNode.item.planStart || activeNode.item.planEnd">
                  <span>{{ activeNode.item.planStart?.slice(5) ?? '-' }} ~ {{ activeNode.item.planEnd?.slice(5) ?? '-' }}</span>
                  <span v-if="activeOverdueDays" class="ml-1 text-amber-600 dark:text-amber-400">
                    (超{{ activeOverdueDays }}天)
                  </span>
                </template>
                <span v-else class="opacity-50">未设置</span>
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
                累计 {{ activeNode.cumHours }}h（第 {{ Math.max(1, Math.ceil(activeNode.cumHours / 8)) }} 天）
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

          <!-- Score Factor Breakdown (With Context & Max Weight) -->
          <div class="mt-3 space-y-1.5 border-t border-slate-200/70 pt-2.5 text-[11px] dark:border-white/[0.07]">
            <div class="text-[10px] font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
              得分构成（实际得分 / 权重上限）
            </div>
            <div class="flex items-center justify-between gap-2">
              <span class="truncate opacity-75">严重度 · {{ activeNode.item.severity || activeNode.item.itemType }}</span>
              <span class="shrink-0 font-mono font-semibold text-rose-600 dark:text-rose-400">
                {{ activeNode.severityScore }} / {{ normalizedWeights.sev }}
              </span>
            </div>
            <div class="flex items-center justify-between gap-2">
              <span class="truncate opacity-75">滞留老化 · 在办 {{ activeNode.ageDays }} 天</span>
              <span class="shrink-0 font-mono font-semibold text-amber-600 dark:text-amber-400">
                {{ activeNode.agingScore }} / {{ normalizedWeights.age }}
              </span>
            </div>
            <div class="flex items-center justify-between gap-2">
              <span class="truncate opacity-75">推进状态 · {{ activeNode.item.status }}</span>
              <span class="shrink-0 font-mono font-semibold text-indigo-600 dark:text-indigo-300">
                {{ activeNode.stateScore }} / {{ normalizedWeights.state }}
              </span>
            </div>
            <div class="flex items-center justify-between gap-2">
              <span class="truncate opacity-75">计划到期 · {{ activeNode.item.planEnd?.slice(5) || '未设' }}</span>
              <span class="shrink-0 font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                {{ activeNode.deadlineScore }} / {{ normalizedWeights.due }}
              </span>
            </div>
          </div>
        </template>
        <Empty
          v-else
          icon="i-lucide-mouse-pointer-click"
          title="点选左侧任意任务"
          description="此处将展示排序依据与原单详情"
          class="py-12"
        />
        </template>

        <!-- TAB 2: Compact Live MCDA Weight Controls + Quadrant Distribution -->
        <template v-else>
        <div>
          <div class="mb-1.5 text-[10px] font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
            排序策略与权重（拖动实时重排）
          </div>

          <SegmentedControl
            :model-value="weightPreset"
            :options="PRESET_OPTIONS"
            class="w-full"
            @update:model-value="(v) => v && applyPreset(v as WeightPresetKey)"
          />

          <div class="mt-2.5 space-y-1.5 text-[11px]">
            <div class="grid grid-cols-[56px_minmax(0,1fr)_34px] items-center gap-2">
              <span class="opacity-70">严重度</span>
              <Slider v-model="wSeverity" :min="0" :max="100" :step="5" accent="orange" />
              <span class="text-right font-mono text-[10px] font-semibold text-rose-600 dark:text-rose-400">{{ normalizedWeights.sev }}%</span>
            </div>
            <div class="grid grid-cols-[56px_minmax(0,1fr)_34px] items-center gap-2">
              <span class="opacity-70">滞留老化</span>
              <Slider v-model="wAging" :min="0" :max="100" :step="5" accent="orange" />
              <span class="text-right font-mono text-[10px] font-semibold text-amber-600 dark:text-amber-400">{{ normalizedWeights.age }}%</span>
            </div>
            <div class="grid grid-cols-[56px_minmax(0,1fr)_34px] items-center gap-2">
              <span class="opacity-70">状态被顶</span>
              <Slider v-model="wState" :min="0" :max="100" :step="5" accent="purple" />
              <span class="text-right font-mono text-[10px] font-semibold text-indigo-600 dark:text-indigo-300">{{ normalizedWeights.state }}%</span>
            </div>
            <div class="grid grid-cols-[56px_minmax(0,1fr)_34px] items-center gap-2">
              <span class="opacity-70">原单到期</span>
              <Slider v-model="wDeadline" :min="0" :max="100" :step="5" accent="green" />
              <span class="text-right font-mono text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">{{ normalizedWeights.due }}%</span>
            </div>
          </div>
        </div>

        <!-- Section 3: Quadrant Quick Filter Cards -->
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
