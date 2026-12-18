<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { Button, Kbd, Progress, Tooltip } from '@/components/ui';
import { GOAL, type Clearance, type TodayProgress } from '@/services/aitop/goal';
import { RULES, type PlanAlert, type WipStatus } from '@/services/aitop/plan';
import { foldAgingByRootCause, type AgingInfo } from '@/services/aitop/flowMetrics';
import type { AitopItem } from '@/types/aitop';
import { useFocusTimer } from '../composables/useFocusTimer';

const TIMER_STORAGE_KEY = 'aitop-board-focus-timer-v1';
const FOCUS_TIMER_EVENT = 'aitop:focus-timer-changed';

const props = defineProps<{
  progress: TodayProgress;
  clearance: Clearance;
  wip: WipStatus;
  restToday: boolean;
  nextUp: { item: AitopItem | null; reasons: string[]; needsTransition: boolean };
  blockedCount: number;
  defectCount: number;
  taskCount: number;
  bumped: PlanAlert[];
  unlogged: PlanAlert[];
  gapCount: number;
  totalGapHours: number;
  cacheAgeLabel?: string;
  isCacheStale?: boolean;
  loading?: boolean;
  /** 可选：Wave 1 老化雷达映射（供三级告警显影与根因折叠） */
  agingMap?: Map<string, AgingInfo>;
  /** 可选：写回失败条数（触发红色决策级告警） */
  writeFailedCount?: number;
  /** 可选：外部覆盖心流计时运行态（万尺静默） */
  focusRunning?: boolean;
}>();

const emit = defineEmits<{
  (e: 'focusNext'): void;
  (e: 'filterBlocked'): void;
  (e: 'filterBumped'): void;
  (e: 'filterKind', kind: 'defect' | 'task'): void;
  (e: 'goToday'): void;
  (e: 'openReconcile'): void;
  (e: 'openPalette'): void;
  (e: 'refresh'): void;
}>();

// === 万尺静默（Sterile Cockpit）：接入 useFocusTimer 并跨组件实时同步 ===
const focusTimer = useFocusTimer();
const storageFocusRunning = ref(false);
const sterileExpanded = ref(false);

function readFocusRunningFromStorage(): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    const raw = localStorage.getItem(TIMER_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { startedAt?: number | null };
    return Boolean(parsed?.startedAt);
  } catch {
    return false;
  }
}

function syncFocusState() {
  storageFocusRunning.value = readFocusRunningFromStorage();
}

let focusPoll: ReturnType<typeof setInterval> | null = null;
const onStorageEvent = (e: StorageEvent) => {
  if (e.key === TIMER_STORAGE_KEY) syncFocusState();
};

onMounted(() => {
  syncFocusState();
  if (typeof window !== 'undefined') {
    window.addEventListener(FOCUS_TIMER_EVENT, syncFocusState);
    window.addEventListener('storage', onStorageEvent);
    focusPoll = setInterval(syncFocusState, 1000);
  }
});

onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener(FOCUS_TIMER_EVENT, syncFocusState);
    window.removeEventListener('storage', onStorageEvent);
  }
  if (focusPoll) clearInterval(focusPoll);
});

const isSterileCockpit = computed(
  () => Boolean(props.focusRunning || focusTimer.isRunning.value || storageFocusRunning.value),
);

watch(isSterileCockpit, (active) => {
  if (!active) sterileExpanded.value = false;
});

// === 暗舱容量基准：7h 可排期 + 1h 插单缓冲 + 10h 软上限 ===
const pct = computed(() => {
  if (props.restToday || !props.progress.max) return 0;
  return Math.min(100, (props.progress.planned / props.progress.max) * 100);
});

const plannableLinePct = computed(() =>
  props.progress.max ? Math.min(100, (GOAL.dailyPlannableHours / props.progress.max) * 100) : 70,
);

const bufferEndPct = computed(() =>
  props.progress.max ? Math.min(100, (GOAL.dailyHours / props.progress.max) * 100) : 80,
);

const plannableHeadroom = computed(
  () => Math.round((GOAL.dailyPlannableHours - props.progress.planned) * 10) / 10,
);

const inBufferOrStretch = computed(
  () => !props.restToday && !props.progress.over && props.progress.planned > GOAL.dailyPlannableHours,
);

// 暗舱哲学：正常态保持中性暗沉，仅在吃缓冲/弹性或超限时显色
const barAccent = computed(() =>
  props.progress.over ? 'rose' : inBufferOrStretch.value ? 'orange' : 'indigo',
);

const wipOver = computed(() => props.wip.overTask || props.wip.overDefect);
const wipTotal = computed(() => props.wip.tasks + props.wip.defects);
const wipCap = computed(() => RULES.wipTask + RULES.wipDefect);

// === 三级老化告警折叠（decide_now / today_close / mild） ===
const foldedAging = computed(() => (props.agingMap ? foldAgingByRootCause(props.agingMap) : []));

const decideNowAging = computed(() => foldedAging.value.filter((g) => g.severity === 'decide_now'));
const todayCloseAging = computed(() => foldedAging.value.filter((g) => g.severity === 'today_close'));
const mildAging = computed(() => foldedAging.value.filter((g) => g.severity === 'mild'));

const decideNowAgingCount = computed(() => decideNowAging.value.reduce((s, g) => s + g.count, 0));
const todayCloseAgingCount = computed(() => todayCloseAging.value.reduce((s, g) => s + g.count, 0));
const mildAgingCount = computed(() => mildAging.value.reduce((s, g) => s + g.count, 0));

const decideNowAgingHint = computed(() =>
  decideNowAging.value
    .map((g) => `${g.rootCauseLabel} ×${g.count}（最长 ${g.maxAgingDays}d）`)
    .join('；'),
);

const todayCloseAgingHint = computed(() =>
  todayCloseAging.value
    .map((g) => `${g.rootCauseLabel} ×${g.count}（最长 ${g.maxAgingDays}d）`)
    .join('；'),
);

const mildAgingHint = computed(() =>
  mildAging.value
    .map((g) => `${g.rootCauseLabel} ×${g.count}（最长 ${g.maxAgingDays}d）`)
    .join('；'),
);

// 非紧急提示药丸计数（万尺静默时折叠为单一角标 `已静默 N`）
const silencedPillCount = computed(() => {
  let n = 0;
  if (props.unlogged.length > 0) n += 1;
  if (props.gapCount > 0) n += 1;
  if (props.blockedCount > 0) n += 1;
  if (todayCloseAgingCount.value > 0) n += 1;
  if (mildAgingCount.value > 0) n += 1;
  if (wipOver.value) n += 1;
  return n;
});

const showNonUrgentPills = computed(() => !isSterileCockpit.value || sterileExpanded.value);
</script>

<template>
  <div
    class="flex h-9 shrink-0 flex-nowrap items-center justify-between gap-3 overflow-x-auto border-b border-slate-200/75 bg-slate-50/80 px-3.5 text-[11px] whitespace-nowrap [&::-webkit-scrollbar]:hidden dark:border-white/[0.06] dark:bg-[#14112c]/75"
  >
    <!-- Left: Dark Cockpit — Neutral When Healthy, Color Only on Exception -->
    <div class="flex shrink-0 items-center gap-3">
      <Tooltip
        :content="
          restToday
            ? '今天已标记为休息日'
            : `平准排期 ${GOAL.dailyPlannableHours}h + ${GOAL.interruptBufferHours}h 插单缓冲槽（基准 ${GOAL.dailyHours}h / 软上限 ${GOAL.dailyMax}h）；今日已登记 ${progress.logged}h`
        "
      >
        <div class="flex items-center gap-2">
          <span class="text-slate-500 dark:text-slate-400">今日容量</span>
          <div class="relative w-24">
            <Progress :model-value="pct" :accent="barAccent" class="!h-1.5" />
            <!-- 7h~8h 插单缓冲区间 -->
            <span
              v-if="!restToday"
              class="pointer-events-none absolute inset-y-0 bg-amber-400/20 dark:bg-amber-300/15"
              :style="{ left: `${plannableLinePct}%`, width: `${bufferEndPct - plannableLinePct}%` }"
            />
            <!-- 7h 可排期基准线（中性暗舱线，无刺眼绿标） -->
            <span
              v-if="!restToday"
              class="pointer-events-none absolute inset-y-0 w-px bg-slate-500/75 dark:bg-slate-300/65"
              :style="{ left: `${plannableLinePct}%` }"
              :title="`${GOAL.dailyPlannableHours}h 平准排期线`"
            />
          </div>
          <span
            class="font-mono font-semibold tabular-nums"
            :class="
              progress.over
                ? 'text-rose-600 dark:text-rose-400'
                : inBufferOrStretch
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-700 dark:text-slate-200'
            "
          >
            {{ restToday ? '休息日' : `${progress.planned}/${GOAL.dailyPlannableHours}h` }}
          </span>
          <span
            v-if="!restToday"
            class="hidden font-mono text-[10px] tabular-nums sm:inline"
            :class="
              progress.over
                ? 'text-rose-600 dark:text-rose-400'
                : plannableHeadroom < 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-500 dark:text-slate-400'
            "
          >
            {{ plannableHeadroom >= 0 ? `余 +${plannableHeadroom}h` : `超 ${Math.abs(plannableHeadroom)}h` }}
          </span>
          <span class="hidden font-mono text-slate-400 tabular-nums md:inline dark:text-slate-500">
            · 已登 {{ progress.logged }}h
          </span>
        </div>
      </Tooltip>

      <span class="hidden h-3 w-px bg-slate-200 dark:bg-white/10 md:inline-block" />

      <Tooltip
        :content="`同时在做上限：任务 ${wip.tasks}/${RULES.wipTask}，缺陷 ${wip.defects}/${RULES.wipDefect}。正常态保持暗舱静默，超限时琥珀预警`"
      >
        <div class="hidden items-center gap-1.5 md:flex">
          <span class="text-slate-500 dark:text-slate-400">WIP</span>
          <span
            class="font-mono font-semibold tabular-nums"
            :class="wipOver ? 'text-amber-600 dark:text-amber-400' : 'text-slate-700 dark:text-slate-200'"
          >
            {{ wipTotal }}/{{ wipCap }}
          </span>
        </div>
      </Tooltip>
    </div>

    <!-- Right: 3-Tier Dark Cockpit Exceptions + Sterile Cockpit + Command + Sync -->
    <div class="flex shrink-0 items-center gap-1.5">
      <!-- TIER 1 (RED · 此刻需决策): Always visible even in Sterile Cockpit -->
      <Tooltip
        v-if="!restToday && progress.over"
        :content="`今日排期 ${progress.planned}h 已超过 ${GOAL.dailyMax}h 软上限，建议立即移出或顺延部分任务`"
      >
        <Button
          variant="ghost"
          size="sm"
          icon="i-lucide-flame"
          class="shrink-0 whitespace-nowrap !h-6 !rounded-md !bg-rose-500/14 !px-2 font-mono !text-[11px] !text-rose-700 tabular-nums hover:!bg-rose-500/22 dark:!text-rose-300"
          @click="emit('goToday')"
        >
          超 {{ GOAL.dailyMax }}h
        </Button>
      </Tooltip>

      <Tooltip
        v-if="(writeFailedCount ?? 0) > 0"
        content="存在工时写回失败项，需此刻核查处理"
      >
        <Button
          variant="ghost"
          size="sm"
          icon="i-lucide-alert-octagon"
          class="shrink-0 whitespace-nowrap !h-6 !rounded-md !bg-rose-500/14 !px-2 font-mono !text-[11px] !text-rose-700 tabular-nums hover:!bg-rose-500/22 dark:!text-rose-300"
          @click="emit('openReconcile')"
        >
          写回失败 {{ writeFailedCount }}
        </Button>
      </Tooltip>

      <Tooltip
        v-if="decideNowAgingCount > 0"
        :content="`需此刻决策老化项：${decideNowAgingHint}`"
      >
        <Button
          variant="ghost"
          size="sm"
          icon="i-lucide-siren"
          class="shrink-0 whitespace-nowrap !h-6 !rounded-md !bg-rose-500/14 !px-2 font-mono !text-[11px] !text-rose-700 tabular-nums hover:!bg-rose-500/22 dark:!text-rose-300"
          @click="emit('focusNext')"
        >
          需决策 {{ decideNowAgingCount }}
        </Button>
      </Tooltip>

      <!-- STERILE COCKPIT (万尺静默): Collapse non-urgent pills while focus timer runs -->
      <Tooltip
        v-if="isSterileCockpit && silencedPillCount > 0"
        :content="
          sterileExpanded
            ? '心流万尺静默已临时展开，点击重新折叠非紧急提示'
            : `心流计时运行中：已自动静默 ${silencedPillCount} 项非紧急提示，点击可临时展开查看`
        "
      >
        <Button
          variant="ghost"
          size="sm"
          :icon="sterileExpanded ? 'i-lucide-eye-off' : 'i-lucide-bell-off'"
          class="shrink-0 whitespace-nowrap !h-6 !rounded-md border border-slate-200/80 !bg-slate-200/50 !px-2 font-mono !text-[10px] !text-slate-600 tabular-nums hover:!bg-slate-200/80 dark:border-white/[0.1] dark:!bg-white/[0.06] dark:!text-slate-300 dark:hover:!bg-white/[0.12]"
          @click="sterileExpanded = !sterileExpanded"
        >
          {{ sterileExpanded ? '收起静默' : `已静默 ${silencedPillCount}` }}
        </Button>
      </Tooltip>

      <!-- TIER 2 (AMBER · 今日收口处理) & TIER 3 (CYAN/WHITE · 轻度老化) -->
      <template v-if="showNonUrgentPills">
        <Button
          v-if="unlogged.length > 0"
          variant="ghost"
          size="sm"
          icon="i-lucide-clock-alert"
          class="shrink-0 whitespace-nowrap !h-6 !rounded-md !bg-amber-500/12 !px-2 !text-[11px] !text-amber-700 tabular-nums hover:!bg-amber-500/20 dark:!text-amber-300"
          @click="emit('goToday')"
        >
          今日 {{ unlogged.length }} 条未记工时
        </Button>

        <Button
          v-if="gapCount > 0"
          variant="ghost"
          size="sm"
          icon="i-lucide-scale"
          class="shrink-0 whitespace-nowrap !h-6 !rounded-md !bg-amber-500/12 !px-2 !text-[11px] !text-amber-700 tabular-nums hover:!bg-amber-500/20 dark:!text-amber-300"
          @click="emit('openReconcile')"
        >
          差 {{ totalGapHours }}h 待写回
        </Button>

        <Button
          v-if="blockedCount > 0"
          variant="ghost"
          size="sm"
          icon="i-lucide-git-branch"
          class="shrink-0 whitespace-nowrap !h-6 !rounded-md !bg-amber-500/12 !px-2 !text-[11px] !text-amber-700 tabular-nums hover:!bg-amber-500/20 dark:!text-amber-300"
          @click="emit('filterBlocked')"
        >
          {{ blockedCount }} 待扭转
        </Button>

        <Tooltip
          v-if="todayCloseAgingCount > 0"
          :content="`今日收口处理老化项：${todayCloseAgingHint}`"
        >
          <Button
            variant="ghost"
            size="sm"
            icon="i-lucide-hourglass"
            class="shrink-0 whitespace-nowrap !h-6 !rounded-md !bg-amber-500/12 !px-2 font-mono !text-[11px] !text-amber-700 tabular-nums hover:!bg-amber-500/20 dark:!text-amber-300"
            @click="emit('focusNext')"
          >
            今日收口 {{ todayCloseAgingCount }}
          </Button>
        </Tooltip>

        <Tooltip
          v-if="wipOver"
          :content="`WIP 超限（任务 ${wip.tasks}/${RULES.wipTask}，缺陷 ${wip.defects}/${RULES.wipDefect}），建议先收口再开新项`"
        >
          <Button
            variant="ghost"
            size="sm"
            icon="i-lucide-layers"
            class="shrink-0 whitespace-nowrap !h-6 !rounded-md !bg-amber-500/12 !px-2 font-mono !text-[11px] !text-amber-700 tabular-nums hover:!bg-amber-500/20 dark:!text-amber-300"
            @click="emit('goToday')"
          >
            WIP 预警 {{ wipTotal }}/{{ wipCap }}
          </Button>
        </Tooltip>

        <!-- TIER 3 (CYAN/WHITE · 轻度老化) -->
        <Tooltip
          v-if="mildAgingCount > 0"
          :content="`轻度老化（滞回观察中）：${mildAgingHint}`"
        >
          <Button
            variant="ghost"
            size="sm"
            icon="i-lucide-radar"
            class="shrink-0 whitespace-nowrap !h-6 !rounded-md !bg-cyan-500/10 !px-2 font-mono !text-[11px] !text-cyan-700 tabular-nums hover:!bg-cyan-500/18 dark:!bg-cyan-400/10 dark:!text-cyan-200 dark:hover:!bg-cyan-400/18"
            @click="emit('focusNext')"
          >
            轻度老化 {{ mildAgingCount }}
          </Button>
        </Tooltip>
      </template>

      <button
        type="button"
        class="hidden h-7 shrink-0 items-center gap-2 rounded-lg border border-slate-200/90 bg-white px-2.5 text-[11px] text-slate-500 transition-colors hover:border-slate-300 hover:text-slate-800 lg:inline-flex dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-slate-300 dark:hover:bg-white/[0.08]"
        @click="emit('openPalette')"
      >
        <i class="i-lucide-search h-3.5 w-3.5 opacity-60" />
        <span>搜索或命令…</span>
        <Kbd class="!text-[9px] opacity-70">⌘K</Kbd>
      </button>

      <button
        v-if="cacheAgeLabel"
        type="button"
        class="hidden h-7 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200/80 bg-white/80 px-2 font-mono text-[10px] tabular-nums transition-colors hover:bg-slate-100 lg:inline-flex dark:border-white/[0.08] dark:bg-white/[0.04] dark:hover:bg-white/[0.08]"
        :class="isCacheStale ? 'text-amber-600 dark:text-amber-300' : 'text-slate-500 dark:text-slate-400'"
        :disabled="loading"
        title="点击或按 R 键同步最新数据"
        @click="emit('refresh')"
      >
        <i class="i-lucide-refresh-cw h-3 w-3" :class="loading ? 'animate-spin text-indigo-500' : ''" />
        <span>{{ loading ? '同步中…' : cacheAgeLabel }}</span>
      </button>
    </div>
  </div>
</template>
