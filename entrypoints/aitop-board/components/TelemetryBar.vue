<script lang="ts" setup>
import { computed } from 'vue';
import { Button, Kbd, Progress, Tooltip } from '@/components/ui';
import { GOAL, type Clearance, type TodayProgress } from '@/services/aitop/goal';
import { RULES, type PlanAlert, type WipStatus } from '@/services/aitop/plan';
import type { AitopItem } from '@/types/aitop';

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
  writeFailedCount?: number;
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

const targetLinePct = computed(() =>
  props.progress.max ? Math.min(100, (GOAL.dailyHours / props.progress.max) * 100) : 80,
);

const barAccent = computed(() =>
  props.progress.over ? 'rose' : props.progress.stretch ? 'orange' : 'indigo',
);

const wipOver = computed(() => props.wip.overTask || props.wip.overDefect);
const wipTotal = computed(() => props.wip.tasks + props.wip.defects);
const wipCap = computed(() => RULES.wipTask + RULES.wipDefect);
</script>

<template>
  <div
    class="flex h-9 shrink-0 flex-nowrap items-center justify-between gap-3 overflow-x-auto border-b border-slate-200/75 bg-slate-50/80 px-3.5 text-[11px] whitespace-nowrap [&::-webkit-scrollbar]:hidden dark:border-white/[0.06] dark:bg-[#14112c]/75"
  >
    <!-- Left: Today Progress + Open Pool + Kind Filter Pills -->
    <div class="flex shrink-0 items-center gap-3">
      <Tooltip
        :content="
          restToday
            ? '今天已标记为休息日'
            : `今日目标 ${GOAL.dailyHours}h（软上限 ${GOAL.dailyMax}h）；已排 ${progress.planned}h，已登记 ${progress.logged}h`
        "
      >
        <button
          type="button"
          class="flex items-center gap-2 rounded-md px-1 py-0.5 transition-colors hover:bg-slate-200/60 dark:hover:bg-white/[0.06]"
          @click="emit('goToday')"
        >
          <span class="text-slate-500 dark:text-slate-400">今日</span>
          <div class="relative w-20">
            <Progress :model-value="pct" :accent="barAccent" class="!h-1.5" />
            <span
              v-if="!restToday"
              class="pointer-events-none absolute inset-y-0 w-px bg-slate-500/70 dark:bg-slate-300/60"
              :style="{ left: `${targetLinePct}%` }"
            />
          </div>
          <span
            class="font-mono font-semibold tabular-nums"
            :class="
              progress.over
                ? 'text-rose-600 dark:text-rose-400'
                : progress.stretch
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-700 dark:text-slate-200'
            "
          >
            {{ restToday ? '休息日' : `${progress.planned}/${GOAL.dailyHours}h` }}
          </span>
          <span class="hidden font-mono text-slate-400 tabular-nums md:inline dark:text-slate-500">
            · 实 {{ progress.logged }}h
          </span>
        </button>
      </Tooltip>

      <span class="hidden h-3 w-px bg-slate-200 dark:bg-white/10 sm:inline-block" />

      <!-- Open Pool Summary + Clickable Defect/Task Pills -->
      <div class="hidden items-center gap-2 sm:flex">
        <span class="font-mono text-slate-500 tabular-nums dark:text-slate-400">
          在办 <strong class="text-slate-700 dark:text-slate-200">{{ clearance.count }}</strong> · 剩
          {{ clearance.hours }}h
          <span v-if="clearance.workdays > 0" class="opacity-70">≈{{ clearance.workdays }}天</span>
        </span>

        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-full bg-rose-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-rose-600 transition-colors hover:bg-rose-500/20 dark:text-rose-300"
          title="筛选待排期里的缺陷"
          @click="emit('filterKind', 'defect')"
        >
          <i class="i-lucide-bug h-2.5 w-2.5" />
          缺陷 {{ defectCount }}
        </button>
        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-full bg-indigo-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-indigo-600 transition-colors hover:bg-indigo-500/20 dark:text-indigo-300"
          title="筛选待排期里的任务"
          @click="emit('filterKind', 'task')"
        >
          <i class="i-lucide-check-square h-2.5 w-2.5" />
          任务 {{ taskCount }}
        </button>
      </div>

      <span class="hidden h-3 w-px bg-slate-200 dark:bg-white/10 xl:inline-block" />

      <Tooltip :content="`同时在做建议上限：任务 ${wip.tasks}/${RULES.wipTask}，缺陷 ${wip.defects}/${RULES.wipDefect}`">
        <div class="hidden items-center gap-1 xl:flex">
          <span class="text-slate-500 dark:text-slate-400">在制</span>
          <span
            class="font-mono font-semibold tabular-nums"
            :class="wipOver ? 'text-amber-600 dark:text-amber-400' : 'text-slate-600 dark:text-slate-300'"
          >
            {{ wipTotal }}/{{ wipCap }}
          </span>
        </div>
      </Tooltip>
    </div>

    <!-- Right: Actionable Alerts + Next Up + Command + Sync -->
    <div class="flex shrink-0 items-center gap-1.5">
      <Button
        v-if="!restToday && progress.over"
        variant="ghost"
        size="sm"
        icon="i-lucide-flame"
        class="shrink-0 whitespace-nowrap !h-6 !rounded-md !bg-rose-500/14 !px-2 font-mono !text-[11px] !text-rose-700 tabular-nums hover:!bg-rose-500/22 dark:!text-rose-300"
        @click="emit('goToday')"
      >
        超 {{ GOAL.dailyMax }}h
      </Button>

      <Button
        v-if="(writeFailedCount ?? 0) > 0"
        variant="ghost"
        size="sm"
        icon="i-lucide-alert-octagon"
        class="shrink-0 whitespace-nowrap !h-6 !rounded-md !bg-rose-500/14 !px-2 font-mono !text-[11px] !text-rose-700 tabular-nums hover:!bg-rose-500/22 dark:!text-rose-300"
        @click="emit('openReconcile')"
      >
        写回失败 {{ writeFailedCount }}
      </Button>

      <Button
        v-if="blockedCount > 0"
        variant="ghost"
        size="sm"
        icon="i-lucide-git-branch"
        class="shrink-0 whitespace-nowrap !h-6 !rounded-md !bg-amber-500/12 !px-2 !text-[11px] !text-amber-700 tabular-nums hover:!bg-amber-500/20 dark:!text-amber-300"
        @click="emit('filterBlocked')"
      >
        {{ blockedCount }} 待流转
      </Button>

      <Button
        v-if="bumped.length > 0"
        variant="ghost"
        size="sm"
        icon="i-lucide-alert-circle"
        class="shrink-0 whitespace-nowrap !h-6 !rounded-md !bg-amber-500/12 !px-2 !text-[11px] !text-amber-700 tabular-nums hover:!bg-amber-500/20 dark:!text-amber-300"
        @click="emit('filterBumped')"
      >
        {{ bumped.length }} 已抢占待排
      </Button>

      <Button
        v-if="unlogged.length > 0"
        variant="ghost"
        size="sm"
        icon="i-lucide-clock"
        class="shrink-0 whitespace-nowrap !h-6 !rounded-md !bg-amber-500/12 !px-2 !text-[11px] !text-amber-700 tabular-nums hover:!bg-amber-500/20 dark:!text-amber-300"
        @click="emit('goToday')"
      >
        {{ unlogged.length }} 未记工时
      </Button>

      <Button
        v-if="gapCount > 0"
        variant="ghost"
        size="sm"
        icon="i-lucide-cloud-upload"
        class="shrink-0 whitespace-nowrap !h-6 !rounded-md !bg-amber-500/12 !px-2 !text-[11px] !text-amber-700 tabular-nums hover:!bg-amber-500/20 dark:!text-amber-300"
        @click="emit('openReconcile')"
      >
        差 {{ totalGapHours }}h 待写回
      </Button>

      <Tooltip
        v-if="nextUp.item"
        :content="`推荐下一条：${nextUp.item.key} ${nextUp.item.name}${nextUp.reasons.length ? `（${nextUp.reasons.join(' · ')}）` : ''}`"
      >
        <Button
          variant="ghost"
          size="sm"
          icon="i-lucide-arrow-right-circle"
          class="hidden shrink-0 whitespace-nowrap !h-6 !rounded-md !bg-indigo-500/10 !px-2 font-mono !text-[11px] !text-indigo-700 hover:!bg-indigo-500/18 xl:inline-flex dark:!text-indigo-300"
          @click="emit('focusNext')"
        >
          下一条 {{ nextUp.item.key }}
        </Button>
      </Tooltip>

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
