<script lang="ts" setup>
import { computed, ref } from 'vue';
import dayjs from 'dayjs';
import { Badge, Button, Empty, Input, Progress, SegmentedControl, Tooltip } from '@/components/ui';
import type { AitopItem, PlanEntry } from '@/types/aitop';
import { remainingHours } from '@/services/aitop/goal';
import { entryEndDate, isClosed, isDefect } from '@/services/aitop/plan';
import { isStatusBlocked } from '@/services/aitop/writable';

type BlueprintMode = 'storymap' | 'pipeline' | 'matrix' | 'roadmap';
type HorizonKey = 'all' | 'thisWeek' | 'nextWeek' | 'unplanned' | 'done';

interface BlueprintCard {
  item: AitopItem;
  entry?: PlanEntry;
  theme: string;
  defect: boolean;
  closed: boolean;
  blocked: boolean;
  hours: number;
  horizon: Exclude<HorizonKey, 'all'>;
  pipelineStage: 'unplanned' | 'ready' | 'doing' | 'done';
}

interface ThemeSwimlane {
  theme: string;
  totalCount: number;
  doneCount: number;
  openHours: number;
  progressPct: number;
  unplanned: BlueprintCard[];
  thisWeek: BlueprintCard[];
  nextWeek: BlueprintCard[];
  done: BlueprintCard[];
}

const props = defineProps<{
  openItems: AitopItem[];
  doneItems: AitopItem[];
  planMap: Record<string, PlanEntry>;
  todayStr: string;
  tomorrowStr: string;
}>();

const emit = defineEmits<{
  (e: 'planTo', payload: { objectId: string; date: string }): void;
  (e: 'batchPlanTo', payload: { objectIds: string[]; date: string; label: string }): void;
  (e: 'unplan', objectId: string): void;
  (e: 'transition', item: AitopItem): void;
  (e: 'openInWorkspace', objectId: string): void;
  (e: 'openExternal', key: string): void;
  (e: 'planBySchedule'): void;
  (e: 'navigateTab', tab: 'priority' | 'workspace'): void;
  (e: 'openShutdown'): void;
}>();

const mode = ref<BlueprintMode>('storymap');
const horizonFilter = ref<HorizonKey>('all');
const query = ref('');

const MODE_OPTIONS = [
  { value: 'storymap', label: '主题泳道蓝图', icon: 'i-lucide-map' },
  { value: 'pipeline', label: '四阶推进流水线', icon: 'i-lucide-kanban' },
  { value: 'matrix', label: '主题矩阵', icon: 'i-lucide-grid-3x3' },
  { value: 'roadmap', label: '时间轴路线', icon: 'i-lucide-gantt-chart' },
];

// 计算本周五/周日与下周一/下周日
const weekBounds = computed(() => {
  const today = dayjs(props.todayStr);
  const dow = today.day(); // 0=Sun..6=Sat
  const monday = today.subtract(dow === 0 ? 6 : dow - 1, 'day');
  const thisWeekEnd = monday.add(6, 'day').format('YYYY-MM-DD');
  const nextWeekStart = monday.add(7, 'day').format('YYYY-MM-DD');
  const nextWeekEnd = monday.add(13, 'day').format('YYYY-MM-DD');
  return {
    thisWeekStart: monday.format('YYYY-MM-DD'),
    thisWeekEnd,
    nextWeekStart,
    nextWeekEnd,
  };
});

/** 从标题【...】/[...] / 前缀 / 版本 智能提取归属主题，让 60+ 散乱单据瞬间成体系 */
function extractTheme(item: AitopItem): string {
  const name = (item.name || '').trim();
  const bracket = name.match(/^[【\[]([^】\]]+)[】\]]/);
  if (bracket?.[1]) return bracket[1].trim();

  const dash = name.match(/^([^-—:：]{2,18}?)\s*[-—:：]\s+/);
  if (dash?.[1]) return dash[1].trim();

  if (item.version) return item.version;
  return isDefect(item) ? '线上与测试缺陷' : '常规研发事项';
}

const allCards = computed<BlueprintCard[]>(() => {
  const { thisWeekEnd, nextWeekStart, nextWeekEnd } = weekBounds.value;
  const kw = query.value.trim().toLowerCase();

  // 合并在办与近 14 天已完成（按 objectId 去重）
  const map = new Map<string, AitopItem>();
  for (const i of props.openItems) map.set(i.objectId, i);
  for (const i of props.doneItems) {
    if (!map.has(i.objectId)) map.set(i.objectId, i);
  }

  const out: BlueprintCard[] = [];
  for (const item of map.values()) {
    const theme = extractTheme(item);
    if (kw) {
      const hay = `${item.key} ${item.name} ${theme} ${item.status}`.toLowerCase();
      if (!hay.includes(kw)) continue;
    }

    const entry = props.planMap[item.objectId];
    const closed = isClosed(item);
    const defect = isDefect(item);
    const blocked = !closed && isStatusBlocked(item);
    const rem = remainingHours(item);
    const hours = closed ? (item.doneHours ?? item.planHours ?? 0) : (entry?.appetite ?? rem ?? item.planHours ?? 4);

    let horizon: Exclude<HorizonKey, 'all'> = 'unplanned';
    if (closed) {
      horizon = 'done';
    } else if (entry && entry.lane !== 'resume') {
      const start = entry.date;
      const end = entryEndDate(entry);
      if (start <= thisWeekEnd && end >= props.todayStr) {
        horizon = 'thisWeek';
      } else if (start >= nextWeekStart && start <= nextWeekEnd) {
        horizon = 'nextWeek';
      } else if (end < props.todayStr) {
        horizon = 'thisWeek';
      } else {
        horizon = 'unplanned';
      }
    }

    let pipelineStage: BlueprintCard['pipelineStage'] = 'unplanned';
    if (closed) {
      pipelineStage = 'done';
    } else if (item.statusType === 'InProgress' || /进行中|处理中|修复中/.test(item.status)) {
      pipelineStage = 'doing';
    } else if (entry && entry.lane !== 'resume') {
      pipelineStage = 'ready';
    } else {
      pipelineStage = 'unplanned';
    }

    out.push({
      item,
      entry,
      theme,
      defect,
      closed,
      blocked,
      hours: Math.round(hours * 10) / 10,
      horizon,
      pipelineStage,
    });
  }
  return out;
});

const summary = computed(() => {
  const s = {
    thisWeek: { count: 0, hours: 0 },
    nextWeek: { count: 0, hours: 0 },
    unplanned: { count: 0, hours: 0 },
    done: { count: 0, hours: 0 },
  };
  for (const c of allCards.value) {
    s[c.horizon].count++;
    s[c.horizon].hours = Math.round((s[c.horizon].hours + c.hours) * 10) / 10;
  }
  return s;
});

const filteredCards = computed(() =>
  horizonFilter.value === 'all'
    ? allCards.value
    : allCards.value.filter((c) => c.horizon === horizonFilter.value),
);

// === 视角 1：按主题聚类成井井有条的 Story Map 泳道 ===
const swimlanes = computed<ThemeSwimlane[]>(() => {
  const groups = new Map<string, BlueprintCard[]>();
  for (const c of filteredCards.value) {
    const list = groups.get(c.theme) ?? [];
    list.push(c);
    groups.set(c.theme, list);
  }

  const lanes: ThemeSwimlane[] = [];
  for (const [theme, list] of groups.entries()) {
    const unplanned = list.filter((c) => c.horizon === 'unplanned');
    const thisWeek = list.filter((c) => c.horizon === 'thisWeek');
    const nextWeek = list.filter((c) => c.horizon === 'nextWeek');
    const done = list.filter((c) => c.horizon === 'done');
    const openHours = Math.round(
      [...unplanned, ...thisWeek, ...nextWeek].reduce((s, c) => s + c.hours, 0) * 10,
    ) / 10;
    const totalCount = list.length;
    const doneCount = done.length;
    const progressPct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

    lanes.push({
      theme,
      totalCount,
      doneCount,
      openHours,
      progressPct,
      unplanned,
      thisWeek,
      nextWeek,
      done,
    });
  }

  // 有本周主攻项的主题排最前，其次按在办条数倒序
  return lanes.sort((a, b) => {
    const aActive = a.thisWeek.length > 0 ? 1 : 0;
    const bActive = b.thisWeek.length > 0 ? 1 : 0;
    if (aActive !== bActive) return bActive - aActive;
    const aOpen = a.totalCount - a.doneCount;
    const bOpen = b.totalCount - b.doneCount;
    return bOpen - aOpen || b.totalCount - a.totalCount;
  });
});

// === 视角 2：四阶推进流水线 ===
const pipelineColumns = computed(() => [
  {
    key: 'unplanned' as const,
    title: '① 待规划储备',
    subtitle: '尚未排进日程',
    icon: 'i-lucide-inbox',
    tone: 'text-slate-600 dark:text-slate-300',
    border: 'border-slate-200/80 dark:border-white/[0.08]',
    cards: filteredCards.value.filter((c) => c.pipelineStage === 'unplanned'),
  },
  {
    key: 'ready' as const,
    title: '② 已排待开工',
    subtitle: '已排期，需扭状态开工',
    icon: 'i-lucide-flag',
    tone: 'text-amber-700 dark:text-amber-300',
    border: 'border-amber-300/70 dark:border-amber-500/30',
    cards: filteredCards.value.filter((c) => c.pipelineStage === 'ready'),
  },
  {
    key: 'doing' as const,
    title: '③ 正在推进中',
    subtitle: '已开工正在研发/修复',
    icon: 'i-lucide-play-circle',
    tone: 'text-indigo-700 dark:text-indigo-300',
    border: 'border-indigo-300/75 dark:border-indigo-500/35',
    cards: filteredCards.value.filter((c) => c.pipelineStage === 'doing'),
  },
  {
    key: 'done' as const,
    title: '④ 近 14 天已交付',
    subtitle: '已收尾成果',
    icon: 'i-lucide-check-circle-2',
    tone: 'text-emerald-700 dark:text-emerald-300',
    border: 'border-emerald-300/70 dark:border-emerald-500/30',
    cards: filteredCards.value.filter((c) => c.pipelineStage === 'done'),
  },
]);

function sumHours(cards: BlueprintCard[]): number {
  return Math.round(cards.reduce((s, c) => s + c.hours, 0) * 10) / 10;
}

function toggleHorizon(key: Exclude<HorizonKey, 'all'>) {
  horizonFilter.value = horizonFilter.value === key ? 'all' : key;
}

function planLaneUnplanned(lane: ThemeSwimlane, targetDate: string, label: string) {
  const ids = lane.unplanned.slice(0, 6).map((c) => c.item.objectId);
  if (!ids.length) return;
  emit('batchPlanTo', { objectIds: ids, date: targetDate, label: `${lane.theme} (${ids.length}条) → ${label}` });
}

// === 视角 3：主题 × 周期热力矩阵 ===
function matrixCellClass(count: number, tone: 'indigo' | 'amber' | 'slate' | 'emerald'): string {
  if (count <= 0) return 'opacity-35';
  if (tone === 'indigo') {
    return count >= 4
      ? 'bg-indigo-500/20 text-indigo-800 dark:bg-indigo-500/25 dark:text-indigo-200 font-semibold'
      : 'bg-indigo-500/10 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300';
  }
  if (tone === 'amber') {
    return count >= 4
      ? 'bg-amber-500/20 text-amber-800 dark:bg-amber-500/25 dark:text-amber-200 font-semibold'
      : 'bg-amber-500/10 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300';
  }
  if (tone === 'emerald') {
    return count >= 4
      ? 'bg-emerald-500/20 text-emerald-800 dark:bg-emerald-500/25 dark:text-emerald-200 font-semibold'
      : 'bg-emerald-500/10 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300';
  }
  return count >= 4
    ? 'bg-slate-200/80 text-slate-800 dark:bg-white/[0.12] dark:text-slate-100 font-semibold'
    : 'bg-slate-100/80 text-slate-700 dark:bg-white/[0.06] dark:text-slate-300';
}

// === 视角 4：时间轴路线图（按 14 天日程桶映射条形跨度） ===
const roadmapDays = computed(() => {
  const start = dayjs(weekBounds.value.thisWeekStart);
  return Array.from({ length: 14 }, (_, i) => {
    const d = start.add(i, 'day');
    return {
      date: d.format('YYYY-MM-DD'),
      label: d.format('MM/DD'),
      weekday: ['日', '一', '二', '三', '四', '五', '六'][d.day()],
      isWeekend: d.day() === 0 || d.day() === 6,
      isToday: d.format('YYYY-MM-DD') === props.todayStr,
    };
  });
});

function roadmapBarStyle(card: BlueprintCard): { left: string; width: string } | null {
  if (!card.entry || card.closed) return null;
  const start = dayjs(weekBounds.value.thisWeekStart);
  const end = start.add(13, 'day');
  const s = dayjs(card.entry.date);
  const e = dayjs(entryEndDate(card.entry));
  if (e.isBefore(start, 'day') || s.isAfter(end, 'day')) return null;
  const clampedStart = s.isBefore(start, 'day') ? start : s;
  const clampedEnd = e.isAfter(end, 'day') ? end : e;
  const leftIdx = clampedStart.diff(start, 'day');
  const span = Math.max(1, clampedEnd.diff(clampedStart, 'day') + 1);
  return {
    left: `${(leftIdx / 14) * 100}%`,
    width: `${(span / 14) * 100}%`,
  };
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-hidden bg-slate-50/45 dark:bg-[#0d0b1e]">
    <!-- Top Header & Mode Switcher -->
    <div
      class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-white/85 px-4 py-2 dark:border-white/[0.07] dark:bg-[#120f29]/85"
    >
      <div class="flex flex-wrap items-center gap-2">
        <SegmentedControl v-model="mode" class="!w-auto" :options="MODE_OPTIONS" />

        <div class="w-[210px]">
          <Input
            v-model="query"
            icon="i-lucide-search"
            placeholder="过滤主题、标题、Key…"
            clearable
            class="!h-8 !rounded-lg !text-xs"
          />
        </div>

        <Badge
          v-if="horizonFilter !== 'all'"
          variant="indigo"
          class="cursor-pointer !px-2 !py-0.5 !text-[11px]"
          @click="horizonFilter = 'all'"
        >
          已筛选阶段 · 点此显示全部 ×
        </Badge>
      </div>

      <div class="flex items-center gap-2">
        <span class="font-mono text-xs opacity-60 tabular-nums">
          {{ swimlanes.length }} 个主题工作流 · 共 {{ filteredCards.length }} 条
        </span>
        <Button
          variant="secondary"
          size="sm"
          icon="i-lucide-arrow-right"
          class="!h-7 !rounded-lg !text-[11px]"
          @click="emit('planBySchedule')"
        >
          前往排期审阅定日程
        </Button>
      </div>
    </div>

    <!-- Unidirectional 5-Stage Flow Spine -->
    <div
      class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 bg-slate-50/80 px-4 py-1.5 text-[11px] dark:border-white/[0.06] dark:bg-white/[0.015]"
    >
      <div class="flex flex-wrap items-center gap-1 text-slate-500 dark:text-slate-400">
        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
          @click="emit('navigateTab', 'priority')"
        >
          <i class="i-lucide-arrow-down-wide-narrow h-3 w-3" />
          <span>排序图定序</span>
        </button>
        <i class="i-lucide-chevron-right h-3 w-3 opacity-40" />
        <span class="inline-flex items-center gap-1 rounded-md bg-indigo-500/12 px-2 py-0.5 font-semibold text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300">
          <i class="i-lucide-map h-3 w-3" />
          <span>蓝图定范围</span>
        </span>
        <i class="i-lucide-chevron-right h-3 w-3 opacity-40" />
        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
          @click="emit('planBySchedule')"
        >
          <i class="i-lucide-calendar-check h-3 w-3" />
          <span>排期审阅定日程</span>
        </button>
        <i class="i-lucide-chevron-right h-3 w-3 opacity-40" />
        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
          @click="emit('navigateTab', 'workspace')"
        >
          <i class="i-lucide-columns-3 h-3 w-3" />
          <span>工作台定执行</span>
        </button>
        <i class="i-lucide-chevron-right h-3 w-3 opacity-40" />
        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
          @click="emit('openShutdown')"
        >
          <i class="i-lucide-sunset h-3 w-3" />
          <span>收工定回写</span>
        </button>
      </div>
      <span class="hidden text-[10px] opacity-50 xl:inline">本视图专注圈定本周/下周范围，日程落盘统一走排期审阅</span>
    </div>

    <!-- Global 4-Horizon Visual Progress Strip (Now / Next / Later / Shipped) -->
    <div class="grid shrink-0 grid-cols-2 gap-2.5 border-b border-slate-200/75 bg-white/60 px-4 py-3 lg:grid-cols-4 dark:border-white/[0.06] dark:bg-white/[0.015]">
      <button
        type="button"
        class="rounded-xl border px-3 py-2 text-left transition-all"
        :class="
          horizonFilter === 'thisWeek'
            ? 'border-indigo-500 bg-indigo-50/85 ring-2 ring-indigo-500/20 dark:bg-indigo-500/15'
            : 'border-slate-200/80 bg-white hover:border-indigo-300 dark:border-white/[0.08] dark:bg-[#14112d]'
        "
        @click="toggleHorizon('thisWeek')"
      >
        <div class="flex items-center justify-between text-[11px]">
          <span class="flex items-center gap-1.5 font-semibold text-indigo-600 dark:text-indigo-300">
            <i class="i-lucide-flame h-3.5 w-3.5" />
            本周主攻 (Now)
          </span>
          <span class="font-mono font-bold tabular-nums">{{ summary.thisWeek.count }} 条</span>
        </div>
        <div class="mt-1.5 flex items-center justify-between font-mono text-[10px] opacity-65 tabular-nums">
          <span>{{ summary.thisWeek.hours }}h / 40h</span>
          <span>{{ Math.min(100, Math.round((summary.thisWeek.hours / 40) * 100)) }}%</span>
        </div>
        <Progress :model-value="Math.min(100, Math.round((summary.thisWeek.hours / 40) * 100))" class="mt-1 !h-1.5" />
      </button>

      <button
        type="button"
        class="rounded-xl border px-3 py-2 text-left transition-all"
        :class="
          horizonFilter === 'nextWeek'
            ? 'border-amber-500 bg-amber-50/85 ring-2 ring-amber-500/20 dark:bg-amber-500/15'
            : 'border-slate-200/80 bg-white hover:border-amber-300 dark:border-white/[0.08] dark:bg-[#14112d]'
        "
        @click="toggleHorizon('nextWeek')"
      >
        <div class="flex items-center justify-between text-[11px]">
          <span class="flex items-center gap-1.5 font-semibold text-amber-600 dark:text-amber-300">
            <i class="i-lucide-fast-forward h-3.5 w-3.5" />
            下周推进 (Next)
          </span>
          <span class="font-mono font-bold tabular-nums">{{ summary.nextWeek.count }} 条</span>
        </div>
        <div class="mt-1.5 flex items-center justify-between font-mono text-[10px] opacity-65 tabular-nums">
          <span>{{ summary.nextWeek.hours }}h / 40h</span>
          <span>{{ Math.min(100, Math.round((summary.nextWeek.hours / 40) * 100)) }}%</span>
        </div>
        <Progress :model-value="Math.min(100, Math.round((summary.nextWeek.hours / 40) * 100))" class="mt-1 !h-1.5" />
      </button>

      <button
        type="button"
        class="rounded-xl border px-3 py-2 text-left transition-all"
        :class="
          horizonFilter === 'unplanned'
            ? 'border-slate-500 bg-slate-100/90 ring-2 ring-slate-400/25 dark:bg-white/[0.08]'
            : 'border-slate-200/80 bg-white hover:border-slate-300 dark:border-white/[0.08] dark:bg-[#14112d]'
        "
        @click="toggleHorizon('unplanned')"
      >
        <div class="flex items-center justify-between text-[11px]">
          <span class="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
            <i class="i-lucide-layers h-3.5 w-3.5" />
            待规划储备 (Later)
          </span>
          <span class="font-mono font-bold tabular-nums">{{ summary.unplanned.count }} 条</span>
        </div>
        <div class="mt-1.5 flex items-center justify-between font-mono text-[10px] opacity-65 tabular-nums">
          <span>剩 {{ summary.unplanned.hours }}h</span>
          <span>约 {{ Math.ceil(summary.unplanned.hours / 8) }} 个工作日</span>
        </div>
        <Progress :model-value="summary.unplanned.count ? 100 : 0" class="mt-1 !h-1.5 opacity-40" />
      </button>

      <button
        type="button"
        class="rounded-xl border px-3 py-2 text-left transition-all"
        :class="
          horizonFilter === 'done'
            ? 'border-emerald-500 bg-emerald-50/85 ring-2 ring-emerald-500/20 dark:bg-emerald-500/15'
            : 'border-slate-200/80 bg-white hover:border-emerald-300 dark:border-white/[0.08] dark:bg-[#14112d]'
        "
        @click="toggleHorizon('done')"
      >
        <div class="flex items-center justify-between text-[11px]">
          <span class="flex items-center gap-1.5 font-semibold text-emerald-600 dark:text-emerald-300">
            <i class="i-lucide-check-circle-2 h-3.5 w-3.5" />
            近 14 天已交付
          </span>
          <span class="font-mono font-bold tabular-nums">{{ summary.done.count }} 条</span>
        </div>
        <div class="mt-1.5 flex items-center justify-between font-mono text-[10px] opacity-65 tabular-nums">
          <span>交付 {{ summary.done.hours }}h</span>
          <span>闭环成果</span>
        </div>
        <Progress :model-value="100" class="mt-1 !h-1.5" />
      </button>
    </div>

    <!-- Main Visual Body -->
    <div class="min-h-0 flex-1 overflow-y-auto p-4">
      <Empty
        v-if="!filteredCards.length"
        icon="i-lucide-map"
        title="暂无匹配的规划事项"
        description="清空搜索词或取消阶段筛选即可查看完整规划蓝图"
        class="py-16"
      />

      <!-- MODE 1: Theme Swimlanes × Now / Next / Later / Done Story Map -->
      <div v-else-if="mode === 'storymap'" class="space-y-4">
        <section
          v-for="lane in swimlanes"
          :key="lane.theme"
          class="overflow-hidden rounded-2xl border border-slate-200/80 bg-white/90 shadow-xs dark:border-white/[0.08] dark:bg-[#14112d]/90"
        >
          <!-- Theme Swimlane Header -->
          <header class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/75 bg-slate-50/70 px-4 py-2.5 dark:border-white/[0.07] dark:bg-white/[0.025]">
            <div class="flex min-w-0 items-center gap-2.5">
              <div class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-500/12 text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300">
                <i class="i-lucide-folder-kanban h-4 w-4" />
              </div>
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <h3 class="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {{ lane.theme }}
                  </h3>
                  <Badge variant="secondary" class="font-mono !px-1.5 !py-0 !text-[10px] tabular-nums">
                    {{ lane.doneCount }} / {{ lane.totalCount }} 已完成 ({{ lane.progressPct }}%)
                  </Badge>
                  <span v-if="lane.openHours > 0" class="font-mono text-[11px] opacity-60 tabular-nums">
                    剩余 {{ lane.openHours }}h
                  </span>
                </div>
              </div>
            </div>

            <div class="flex items-center gap-2">
              <div class="hidden w-28 sm:block">
                <Progress :model-value="lane.progressPct" class="!h-1.5" />
              </div>
              <Tooltip v-if="lane.unplanned.length" content="将该主题下未排期任务（最多 6 条）一键排入今天">
                <Button
                  variant="secondary"
                  size="sm"
                  icon="i-lucide-calendar-plus"
                  class="!h-6 !rounded-md !px-2 !text-[10px]"
                  @click="planLaneUnplanned(lane, todayStr, '本周')"
                >
                  整组排入本周
                </Button>
              </Tooltip>
              <Tooltip v-if="lane.unplanned.length" content="将该主题下未排期任务（最多 6 条）一键排入下周一">
                <Button
                  variant="ghost"
                  size="sm"
                  icon="i-lucide-fast-forward"
                  class="!h-6 !rounded-md border border-slate-200/80 !px-2 !text-[10px] dark:border-white/[0.08]"
                  @click="planLaneUnplanned(lane, weekBounds.nextWeekStart, '下周')"
                >
                  排入下周
                </Button>
              </Tooltip>
            </div>
          </header>

          <!-- 4-Column Horizontal Story Map Grid inside Each Theme -->
          <div class="grid grid-cols-1 divide-y divide-slate-200/60 md:grid-cols-4 md:divide-x md:divide-y-0 dark:divide-white/[0.06]">
            <!-- Col 1: Unplanned -->
            <div class="p-3">
              <div class="mb-2 flex items-center justify-between text-[11px] font-medium opacity-60">
                <span>待规划 ({{ lane.unplanned.length }})</span>
                <span class="font-mono text-[10px] tabular-nums">{{ sumHours(lane.unplanned) }}h</span>
              </div>
              <div class="space-y-1.5">
                <div
                  v-for="c in lane.unplanned"
                  :key="c.item.objectId"
                  class="group rounded-xl border border-slate-200/75 bg-slate-50/50 p-2 transition-colors hover:border-indigo-300 dark:border-white/[0.07] dark:bg-white/[0.02]"
                >
                  <div
                    class="cursor-pointer text-xs font-medium leading-snug text-slate-800 hover:text-indigo-600 dark:text-slate-100 dark:hover:text-indigo-300"
                    @click="emit('openInWorkspace', c.item.objectId)"
                  >
                    {{ c.item.name || c.item.key }}
                  </div>
                  <div class="mt-1.5 flex items-center justify-between gap-1 font-mono text-[10px] opacity-65">
                    <span>{{ c.item.key }} · {{ c.hours }}h</span>
                    <div class="flex items-center gap-1">
                      <button
                        type="button"
                        class="rounded bg-indigo-500/12 px-1.5 py-0.5 text-[10px] font-medium text-indigo-600 hover:bg-indigo-500/20 dark:text-indigo-300"
                        @click="emit('planTo', { objectId: c.item.objectId, date: todayStr })"
                      >
                        排本周
                      </button>
                      <button
                        type="button"
                        class="rounded bg-slate-200/70 px-1.5 py-0.5 text-[10px] hover:bg-slate-300/70 dark:bg-white/[0.08]"
                        @click="emit('planTo', { objectId: c.item.objectId, date: weekBounds.nextWeekStart })"
                      >
                        下周
                      </button>
                    </div>
                  </div>
                </div>
                <p v-if="!lane.unplanned.length" class="py-3 text-center text-[10px] opacity-35">—</p>
              </div>
            </div>

            <!-- Col 2: This Week (Now) -->
            <div class="bg-indigo-50/20 p-3 dark:bg-indigo-500/[0.03]">
              <div class="mb-2 flex items-center justify-between text-[11px] font-semibold text-indigo-600 dark:text-indigo-300">
                <span>本周主攻 ({{ lane.thisWeek.length }})</span>
                <span class="font-mono text-[10px] tabular-nums">{{ sumHours(lane.thisWeek) }}h</span>
              </div>
              <div class="space-y-1.5">
                <div
                  v-for="c in lane.thisWeek"
                  :key="c.item.objectId"
                  class="rounded-xl border border-indigo-200/80 bg-white p-2 shadow-2xs transition-colors hover:border-indigo-400 dark:border-indigo-500/30 dark:bg-[#181436]"
                >
                  <div
                    class="cursor-pointer text-xs font-medium leading-snug text-slate-900 hover:text-indigo-600 dark:text-slate-100"
                    @click="emit('openInWorkspace', c.item.objectId)"
                  >
                    {{ c.item.name || c.item.key }}
                  </div>
                  <div class="mt-1.5 flex items-center justify-between gap-1 font-mono text-[10px]">
                    <span class="opacity-65">{{ c.entry?.date.slice(5) }} · {{ c.hours }}h</span>
                    <div class="flex items-center gap-1">
                      <button
                        v-if="c.blocked"
                        type="button"
                        class="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
                        @click="emit('transition', c.item)"
                      >
                        扭状态
                      </button>
                      <button
                        type="button"
                        class="rounded px-1 py-0.5 text-[10px] opacity-55 hover:bg-rose-500/10 hover:text-rose-600 hover:opacity-100"
                        title="移出排期"
                        @click="emit('unplan', c.item.objectId)"
                      >
                        移出
                      </button>
                    </div>
                  </div>
                </div>
                <p v-if="!lane.thisWeek.length" class="py-3 text-center text-[10px] opacity-35">—</p>
              </div>
            </div>

            <!-- Col 3: Next Week (Next) -->
            <div class="bg-amber-50/15 p-3 dark:bg-amber-500/[0.02]">
              <div class="mb-2 flex items-center justify-between text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                <span>下周推进 ({{ lane.nextWeek.length }})</span>
                <span class="font-mono text-[10px] tabular-nums">{{ sumHours(lane.nextWeek) }}h</span>
              </div>
              <div class="space-y-1.5">
                <div
                  v-for="c in lane.nextWeek"
                  :key="c.item.objectId"
                  class="rounded-xl border border-amber-200/80 bg-white p-2 transition-colors hover:border-amber-400 dark:border-amber-500/25 dark:bg-[#181436]"
                >
                  <div
                    class="cursor-pointer text-xs font-medium leading-snug text-slate-800 hover:text-indigo-600 dark:text-slate-100"
                    @click="emit('openInWorkspace', c.item.objectId)"
                  >
                    {{ c.item.name || c.item.key }}
                  </div>
                  <div class="mt-1.5 flex items-center justify-between gap-1 font-mono text-[10px]">
                    <span class="opacity-65">{{ c.entry?.date.slice(5) }} · {{ c.hours }}h</span>
                    <button
                      type="button"
                      class="rounded bg-indigo-500/12 px-1.5 py-0.5 text-[10px] font-medium text-indigo-600 hover:bg-indigo-500/20 dark:text-indigo-300"
                      @click="emit('planTo', { objectId: c.item.objectId, date: todayStr })"
                    >
                      提前到本周
                    </button>
                  </div>
                </div>
                <p v-if="!lane.nextWeek.length" class="py-3 text-center text-[10px] opacity-35">—</p>
              </div>
            </div>

            <!-- Col 4: Done (Shipped) -->
            <div class="bg-emerald-50/15 p-3 dark:bg-emerald-500/[0.02]">
              <div class="mb-2 flex items-center justify-between text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                <span>已收尾 ({{ lane.done.length }})</span>
                <span class="font-mono text-[10px] tabular-nums">{{ sumHours(lane.done) }}h</span>
              </div>
              <div class="space-y-1.5">
                <div
                  v-for="c in lane.done"
                  :key="c.item.objectId"
                  class="rounded-xl border border-emerald-200/70 bg-white/75 p-2 opacity-80 transition-opacity hover:opacity-100 dark:border-emerald-500/20 dark:bg-white/[0.02]"
                >
                  <div
                    class="cursor-pointer text-xs leading-snug line-through decoration-emerald-500/40"
                    @click="emit('openExternal', c.item.key)"
                  >
                    {{ c.item.name || c.item.key }}
                  </div>
                  <div class="mt-1 font-mono text-[10px] opacity-55">
                    {{ c.item.key }} · {{ c.hours }}h
                  </div>
                </div>
                <p v-if="!lane.done.length" class="py-3 text-center text-[10px] opacity-35">—</p>
              </div>
            </div>
          </div>
        </section>
      </div>

      <!-- MODE 2: 4-Stage Pipeline Flow Board -->
      <div v-else-if="mode === 'pipeline'" class="grid h-full min-h-[480px] grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        <section
          v-for="col in pipelineColumns"
          :key="col.key"
          class="flex min-h-0 flex-col overflow-hidden rounded-2xl border bg-white/90 shadow-xs dark:bg-[#14112d]/90"
          :class="col.border"
        >
          <header class="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/70 px-3.5 py-2.5 dark:border-white/[0.07]">
            <div>
              <div class="flex items-center gap-1.5 text-xs font-semibold" :class="col.tone">
                <i :class="col.icon" class="h-3.5 w-3.5" />
                <span>{{ col.title }}</span>
              </div>
              <div class="mt-0.5 text-[10px] opacity-55">{{ col.subtitle }}</div>
            </div>
            <div class="text-right font-mono tabular-nums">
              <div class="text-xs font-bold">{{ col.cards.length }}</div>
              <div class="text-[10px] opacity-55">{{ sumHours(col.cards) }}h</div>
            </div>
          </header>

          <div class="min-h-0 flex-1 space-y-2 overflow-y-auto p-2.5">
            <div
              v-for="c in col.cards"
              :key="c.item.objectId"
              class="rounded-xl border border-slate-200/75 bg-slate-50/50 p-2.5 transition-colors hover:border-indigo-300 dark:border-white/[0.07] dark:bg-white/[0.02]"
            >
              <div class="flex items-center justify-between gap-1.5">
                <Badge variant="secondary" class="!px-1.5 !py-0 !text-[9px]">
                  {{ c.theme }}
                </Badge>
                <span class="font-mono text-[10px] font-semibold opacity-65 tabular-nums">{{ c.hours }}h</span>
              </div>
              <div
                class="mt-1.5 cursor-pointer text-xs font-medium leading-snug text-slate-900 hover:text-indigo-600 dark:text-slate-100"
                @click="emit('openInWorkspace', c.item.objectId)"
              >
                {{ c.item.name || c.item.key }}
              </div>
              <div class="mt-2 flex items-center justify-between gap-1.5 font-mono text-[10px]">
                <span class="opacity-55">{{ c.item.key }} · {{ c.item.status }}</span>
                <div class="flex items-center gap-1">
                  <button
                    v-if="col.key === 'unplanned'"
                    type="button"
                    class="rounded bg-indigo-500/12 px-1.5 py-0.5 font-medium text-indigo-600 hover:bg-indigo-500/20 dark:text-indigo-300"
                    @click="emit('planTo', { objectId: c.item.objectId, date: todayStr })"
                  >
                    排今天
                  </button>
                  <button
                    v-else-if="c.blocked"
                    type="button"
                    class="rounded bg-amber-500/15 px-1.5 py-0.5 font-medium text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
                    @click="emit('transition', c.item)"
                  >
                    开工扭转
                  </button>
                </div>
              </div>
            </div>

            <p v-if="!col.cards.length" class="py-10 text-center text-xs opacity-40">
              当前阶段暂无事项
            </p>
          </div>
        </section>
      </div>

      <!-- MODE 3: Theme × Horizon Heat Matrix -->
      <div
        v-else-if="mode === 'matrix'"
        class="overflow-x-auto rounded-2xl border border-slate-200/80 bg-white/95 shadow-xs dark:border-white/[0.08] dark:bg-[#14112d]/95"
      >
        <table class="w-full min-w-[760px] border-collapse text-xs">
          <thead>
            <tr class="border-b border-slate-200/80 bg-slate-50/90 text-[11px] font-semibold text-slate-600 dark:border-white/[0.07] dark:bg-white/[0.03] dark:text-slate-300">
              <th class="px-4 py-2.5 text-left">主题工作流</th>
              <th class="px-3 py-2.5 text-center">待规划</th>
              <th class="px-3 py-2.5 text-center">本周主攻</th>
              <th class="px-3 py-2.5 text-center">下周衔接</th>
              <th class="px-3 py-2.5 text-center">已收尾</th>
              <th class="px-3 py-2.5 text-right">剩余工时</th>
              <th class="w-[150px] px-3 py-2.5 text-left">交付进度</th>
              <th class="px-4 py-2.5 text-right">快捷动作</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-200/60 dark:divide-white/[0.05]">
            <tr
              v-for="lane in swimlanes"
              :key="lane.theme"
              class="transition-colors hover:bg-slate-50/70 dark:hover:bg-white/[0.02]"
            >
              <td class="px-4 py-2.5">
                <div class="font-semibold text-slate-900 dark:text-slate-100">{{ lane.theme }}</div>
                <div class="mt-0.5 text-[10px] opacity-55">共 {{ lane.totalCount }} 条</div>
              </td>
              <td class="px-2 py-2 text-center">
                <span class="inline-flex min-w-[72px] flex-col items-center rounded-lg px-2 py-1 font-mono text-[10px] tabular-nums" :class="matrixCellClass(lane.unplanned.length, 'slate')">
                  <span>{{ lane.unplanned.length }} 条</span>
                  <span class="opacity-75">{{ sumHours(lane.unplanned) }}h</span>
                </span>
              </td>
              <td class="px-2 py-2 text-center">
                <span class="inline-flex min-w-[72px] flex-col items-center rounded-lg px-2 py-1 font-mono text-[10px] tabular-nums" :class="matrixCellClass(lane.thisWeek.length, 'indigo')">
                  <span>{{ lane.thisWeek.length }} 条</span>
                  <span class="opacity-75">{{ sumHours(lane.thisWeek) }}h</span>
                </span>
              </td>
              <td class="px-2 py-2 text-center">
                <span class="inline-flex min-w-[72px] flex-col items-center rounded-lg px-2 py-1 font-mono text-[10px] tabular-nums" :class="matrixCellClass(lane.nextWeek.length, 'amber')">
                  <span>{{ lane.nextWeek.length }} 条</span>
                  <span class="opacity-75">{{ sumHours(lane.nextWeek) }}h</span>
                </span>
              </td>
              <td class="px-2 py-2 text-center">
                <span class="inline-flex min-w-[72px] flex-col items-center rounded-lg px-2 py-1 font-mono text-[10px] tabular-nums" :class="matrixCellClass(lane.done.length, 'emerald')">
                  <span>{{ lane.done.length }} 条</span>
                  <span class="opacity-75">{{ sumHours(lane.done) }}h</span>
                </span>
              </td>
              <td class="px-3 py-2.5 text-right font-mono font-semibold tabular-nums">
                {{ lane.openHours }}h
              </td>
              <td class="px-3 py-2.5">
                <div class="flex items-center gap-2">
                  <Progress :model-value="lane.progressPct" class="!h-1.5 flex-1" />
                  <span class="w-9 text-right font-mono text-[10px] opacity-65 tabular-nums">{{ lane.progressPct }}%</span>
                </div>
              </td>
              <td class="px-4 py-2.5 text-right">
                <div class="flex justify-end gap-1">
                  <Button
                    v-if="lane.unplanned.length"
                    variant="secondary"
                    size="sm"
                    class="!h-6 !px-2 !text-[10px]"
                    @click="planLaneUnplanned(lane, todayStr, '本周')"
                  >
                    排本周
                  </Button>
                  <Button
                    v-if="lane.unplanned.length"
                    variant="ghost"
                    size="sm"
                    class="!h-6 !px-2 !text-[10px]"
                    @click="planLaneUnplanned(lane, weekBounds.nextWeekStart, '下周')"
                  >
                    排下周
                  </Button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- MODE 4: 14-Day Timeline Roadmap -->
      <div
        v-else
        class="overflow-x-auto rounded-2xl border border-slate-200/80 bg-white/95 shadow-xs dark:border-white/[0.08] dark:bg-[#14112d]/95"
      >
        <div class="min-w-[900px]">
          <div class="grid grid-cols-[200px_1fr] border-b border-slate-200/80 bg-slate-50/90 dark:border-white/[0.07] dark:bg-white/[0.03]">
            <div class="px-4 py-2 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              主题 / 事项（近两周排期跨度）
            </div>
            <div class="grid grid-cols-14">
              <div
                v-for="d in roadmapDays"
                :key="d.date"
                class="border-l border-slate-200/50 py-1.5 text-center font-mono text-[10px] dark:border-white/[0.05]"
                :class="
                  d.isToday
                    ? 'bg-indigo-500/12 font-bold text-indigo-700 dark:text-indigo-300'
                    : d.isWeekend
                      ? 'bg-slate-100/70 opacity-50 dark:bg-white/[0.02]'
                      : 'opacity-70'
                "
              >
                <div>{{ d.label }}</div>
                <div class="text-[9px]">周{{ d.weekday }}</div>
              </div>
            </div>
          </div>

          <div v-for="lane in swimlanes" :key="lane.theme" class="border-b border-slate-200/60 last:border-b-0 dark:border-white/[0.05]">
            <div class="flex items-center justify-between bg-slate-50/50 px-4 py-1.5 text-[11px] font-semibold dark:bg-white/[0.02]">
              <span>{{ lane.theme }}</span>
              <span class="font-mono text-[10px] opacity-55 tabular-nums">
                在办 {{ lane.totalCount - lane.doneCount }} 条 · 剩 {{ lane.openHours }}h
              </span>
            </div>
            <div
              v-for="c in [...lane.thisWeek, ...lane.nextWeek, ...lane.unplanned.slice(0, 3)]"
              :key="c.item.objectId"
              class="grid grid-cols-[200px_1fr] items-center border-t border-slate-100/80 hover:bg-slate-50/60 dark:border-white/[0.04] dark:hover:bg-white/[0.02]"
            >
              <div class="flex min-w-0 items-center gap-1.5 px-4 py-2">
                <i
                  class="h-2 w-2 shrink-0 rounded-full"
                  :class="c.defect ? 'bg-rose-500' : c.blocked ? 'bg-amber-500' : c.entry ? 'bg-indigo-500' : 'bg-slate-300'"
                />
                <button
                  type="button"
                  class="truncate text-left text-xs hover:text-indigo-600 dark:hover:text-indigo-300"
                  @click="emit('openInWorkspace', c.item.objectId)"
                >
                  {{ c.item.name || c.item.key }}
                </button>
              </div>
              <div class="relative h-8 border-l border-slate-200/50 dark:border-white/[0.05]">
                <div class="pointer-events-none absolute inset-0 grid grid-cols-14">
                  <div
                    v-for="d in roadmapDays"
                    :key="d.date"
                    class="border-l border-slate-100/70 first:border-l-0 dark:border-white/[0.03]"
                    :class="d.isToday ? 'bg-indigo-500/[0.06]' : d.isWeekend ? 'bg-slate-100/40 dark:bg-white/[0.015]' : ''"
                  />
                </div>
                <Tooltip v-if="roadmapBarStyle(c)" :content="`${c.item.key} · ${c.entry?.date} ~ ${entryEndDate(c.entry!)} · ${c.hours}h`">
                  <button
                    type="button"
                    class="absolute top-1.5 flex h-5 items-center gap-1 overflow-hidden rounded-md px-2 font-mono text-[10px] font-medium text-white shadow-xs transition-opacity hover:opacity-90"
                    :class="c.defect ? 'bg-rose-500' : c.blocked ? 'bg-amber-500' : 'bg-indigo-500'"
                    :style="roadmapBarStyle(c)!"
                    @click="emit('openInWorkspace', c.item.objectId)"
                  >
                    <span class="truncate">{{ c.item.key }}</span>
                    <span class="shrink-0 opacity-85">{{ c.hours }}h</span>
                  </button>
                </Tooltip>
                <div v-else class="flex h-full items-center px-3 text-[10px] text-slate-400">
                  <span>未排进近两周</span>
                  <button
                    type="button"
                    class="ml-2 rounded bg-indigo-500/12 px-1.5 py-0.5 text-[10px] font-medium text-indigo-600 hover:bg-indigo-500/20 dark:text-indigo-300"
                    @click="emit('planTo', { objectId: c.item.objectId, date: todayStr })"
                  >
                    排今天
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
