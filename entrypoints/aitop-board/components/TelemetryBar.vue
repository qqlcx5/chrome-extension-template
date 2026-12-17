<script lang="ts" setup>
import { computed } from 'vue';
import { Button, Kbd, Progress, Tooltip } from '@/components/ui';
import { GOAL, type Clearance, type TodayProgress } from '@/services/aitop/goal';
import { RULES, type PlanAlert, type WipStatus } from '@/services/aitop/plan';
import type { AitopItem } from '@/types/aitop';

const HEALTHY_DAILY_HOURS = 6.5;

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

const pct = computed(() => {
  if (props.restToday || !props.progress.max) return 0;
  return Math.min(100, (props.progress.planned / props.progress.max) * 100);
});

const healthyLinePct = computed(() =>
  props.progress.max ? Math.min(100, (HEALTHY_DAILY_HOURS / props.progress.max) * 100) : 65,
);

const healthyHeadroom = computed(() =>
  Math.round((HEALTHY_DAILY_HOURS - props.progress.planned) * 10) / 10,
);

const barAccent = computed(() =>
  props.progress.over
    ? 'rose'
    : props.progress.planned > HEALTHY_DAILY_HOURS
      ? 'orange'
      : 'indigo',
);

const wipOver = computed(() => props.wip.overTask || props.wip.overDefect);
</script>

<template>
  <div
    class="flex h-9 shrink-0 flex-nowrap items-center justify-between gap-3 overflow-x-auto border-b border-slate-200/75 bg-slate-50/80 px-3.5 text-[11px] whitespace-nowrap [&::-webkit-scrollbar]:hidden dark:border-white/[0.06] dark:bg-[#14112c]/75"
  >
    <!-- Left: Dark Cockpit — Today Healthy Budget + WIP Only -->
    <div class="flex shrink-0 items-center gap-3">
      <Tooltip
        :content="
          restToday
            ? '今天已标记为休息日'
            : `60/40 缓冲法则：深度执行健康线 ${HEALTHY_DAILY_HOURS}h，日上限 ${GOAL.dailyHours}h；今日已登记 ${progress.logged}h`
        "
      >
        <div class="flex items-center gap-2">
          <span class="opacity-60">今日健康预算</span>
          <div class="relative w-24">
            <Progress :model-value="pct" :accent="barAccent" class="!h-1.5" />
            <span
              v-if="!restToday"
              class="absolute inset-y-0 w-px bg-emerald-500/90 dark:bg-emerald-400/80"
              :style="{ left: `${healthyLinePct}%` }"
              title="6.5h 健康深度执行线"
            />
          </div>
          <span
            class="font-mono font-semibold tabular-nums"
            :class="
              progress.over
                ? 'text-rose-600 dark:text-rose-400'
                : progress.planned > HEALTHY_DAILY_HOURS
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-800 dark:text-slate-100'
            "
          >
            {{ restToday ? '休息日' : `${progress.planned}/${HEALTHY_DAILY_HOURS}h` }}
          </span>
          <span
            v-if="!restToday"
            class="hidden font-mono text-[10px] tabular-nums sm:inline"
            :class="healthyHeadroom >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'"
          >
            {{ healthyHeadroom >= 0 ? `余 +${healthyHeadroom}h` : `超 ${Math.abs(healthyHeadroom)}h` }}
          </span>
          <span class="hidden font-mono opacity-50 tabular-nums md:inline">· 已登 {{ progress.logged }}h</span>
        </div>
      </Tooltip>

      <span class="hidden h-3 w-px bg-slate-200 dark:bg-white/10 md:inline-block" />

      <Tooltip
        :content="`同时在做上限：任务 ${wip.tasks}/${RULES.wipTask}，缺陷 ${wip.defects}/${RULES.wipDefect}。聚焦单线推进更快`"
      >
        <div class="hidden items-center gap-1.5 md:flex">
          <span class="opacity-60">WIP</span>
          <span
            class="font-mono font-semibold tabular-nums"
            :class="wipOver ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'"
          >
            {{ wip.tasks + wip.defects }}/{{ RULES.wipTask + RULES.wipDefect }}
          </span>
        </div>
      </Tooltip>
    </div>

    <!-- Right: Dark Cockpit Exceptions (Only appear when actionable) + Command + Sync -->
    <div class="flex shrink-0 items-center gap-1.5">
      <Button
        v-if="unlogged.length > 0"
        variant="ghost"
        size="sm"
        icon="i-lucide-clock-alert"
        class="shrink-0 whitespace-nowrap !h-6 !rounded-md !bg-amber-500/12 !px-2 !text-[11px] !text-amber-700 hover:!bg-amber-500/20 dark:!text-amber-300"
        @click="emit('goToday')"
      >
        今日 {{ unlogged.length }} 条未记工时
      </Button>

      <Button
        v-if="gapCount > 0"
        variant="ghost"
        size="sm"
        icon="i-lucide-scale"
        class="shrink-0 whitespace-nowrap !h-6 !rounded-md !bg-indigo-500/12 !px-2 !text-[11px] !text-indigo-700 hover:!bg-indigo-500/20 dark:!text-indigo-300"
        @click="emit('openReconcile')"
      >
        差 {{ totalGapHours }}h 待写回
      </Button>

      <Button
        v-if="blockedCount > 0"
        variant="ghost"
        size="sm"
        icon="i-lucide-git-branch"
        class="shrink-0 whitespace-nowrap !h-6 !rounded-md !bg-amber-500/10 !px-2 !text-[11px] !text-amber-700 hover:!bg-amber-500/20 dark:!text-amber-300"
        @click="emit('filterBlocked')"
      >
        {{ blockedCount }} 待扭转
      </Button>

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
        class="hidden h-7 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200/80 bg-white/80 px-2 font-mono text-[10px] transition-colors hover:bg-slate-100 lg:inline-flex dark:border-white/[0.08] dark:bg-white/[0.04] dark:hover:bg-white/[0.08]"
        :class="isCacheStale ? 'text-amber-600 dark:text-amber-300' : 'opacity-70'"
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
