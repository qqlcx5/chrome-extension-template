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

const targetPct = computed(() =>
  props.progress.max ? (props.progress.target / props.progress.max) * 100 : 80,
);

const barAccent = computed(() =>
  props.progress.over ? 'rose' : props.progress.stretch ? 'orange' : 'indigo',
);

const wipOver = computed(() => props.wip.overTask || props.wip.overDefect);
</script>

<template>
  <div
    class="flex h-9 shrink-0 flex-nowrap items-center justify-between gap-3 overflow-x-auto border-b border-slate-200/75 bg-slate-50/80 px-3.5 text-[11px] whitespace-nowrap [&::-webkit-scrollbar]:hidden dark:border-white/[0.06] dark:bg-[#14112c]/75"
  >
    <!-- Left: Compact Telemetry Strip -->
    <div class="flex shrink-0 items-center gap-3">
      <!-- Today 8h Meter -->
      <Tooltip
        :content="
          restToday
            ? '今天已标记为休息日'
            : `目标 ${GOAL.dailyHours}h，软上限 ${GOAL.dailyMax}h；今日已登记 ${progress.logged}h`
        "
      >
        <div class="flex items-center gap-2">
          <span class="opacity-60">今日</span>
          <div class="relative w-20">
            <Progress :model-value="pct" :accent="barAccent" class="!h-1.5" />
            <span
              v-if="!restToday"
              class="absolute inset-y-0 w-px bg-slate-500/70 dark:bg-white/60"
              :style="{ left: `${targetPct}%` }"
            />
          </div>
          <span
            class="font-mono font-semibold tabular-nums"
            :class="
              progress.over
                ? 'text-rose-600 dark:text-rose-400'
                : progress.stretch
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-800 dark:text-slate-100'
            "
          >
            {{ restToday ? '休息日' : `${progress.planned}/${progress.target}h` }}
          </span>
          <span class="hidden font-mono opacity-55 tabular-nums sm:inline">已登 {{ progress.logged }}h</span>
        </div>
      </Tooltip>

      <span class="h-3 w-px bg-slate-200 dark:bg-white/10" />

      <!-- Clearance + Clickable Defect/Task Split Pill -->
      <Tooltip
        :content="`名下在办 ${clearance.count} 条（缺陷 ${defectCount} / 任务 ${taskCount}），剩余估时 ${clearance.hours}h，预计 ${clearance.workdays} 个工作日清空`"
      >
        <div class="flex items-center gap-1.5">
          <span class="opacity-60">在办</span>
          <span class="font-mono font-semibold tabular-nums">{{ clearance.count }}</span>
          <span class="font-mono opacity-55 tabular-nums">
            · 剩 {{ clearance.hours }}h ≈ {{ clearance.workdays }}d
          </span>
        </div>
      </Tooltip>

      <div class="hidden items-center gap-1 lg:flex">
        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-md bg-rose-500/10 px-1.5 py-0.5 font-mono text-[10px] text-rose-700 transition-colors hover:bg-rose-500/20 dark:text-rose-300"
          title="点击只看待排期里的缺陷"
          @click="emit('filterKind', 'defect')"
        >
          <span class="h-1.5 w-1.5 rounded-full bg-rose-500" />
          缺陷 {{ defectCount }}
        </button>
        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-md bg-indigo-500/10 px-1.5 py-0.5 font-mono text-[10px] text-indigo-700 transition-colors hover:bg-indigo-500/20 dark:text-indigo-300"
          title="点击只看待排期里的任务"
          @click="emit('filterKind', 'task')"
        >
          <span class="h-1.5 w-1.5 rounded-full bg-indigo-500" />
          任务 {{ taskCount }}
        </button>
      </div>

      <span class="hidden h-3 w-px bg-slate-200 dark:bg-white/10 md:inline-block" />

      <!-- WIP -->
      <Tooltip
        :content="`同时在做上限：任务 ${wip.tasks}/${RULES.wipTask}，缺陷 ${wip.defects}/${RULES.wipDefect}。并行越多收尾越慢`"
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

    <!-- Right: Andon Exception Pills (Only visible when actionable) -->
    <div class="flex shrink-0 items-center gap-1.5">
      <Button
        v-if="blockedCount > 0"
        variant="ghost"
        size="sm"
        icon="i-lucide-git-branch"
        class="shrink-0 whitespace-nowrap !h-6 !rounded-md !bg-amber-500/12 !px-2 !text-[11px] !text-amber-700 hover:!bg-amber-500/20 dark:!text-amber-300"
        @click="emit('filterBlocked')"
      >
        {{ blockedCount }} 条待扭转
      </Button>

      <Button
        v-if="bumped.length > 0"
        variant="ghost"
        size="sm"
        icon="i-lucide-rotate-ccw"
        class="shrink-0 whitespace-nowrap !h-6 !rounded-md !bg-rose-500/12 !px-2 !text-[11px] !text-rose-700 hover:!bg-rose-500/20 dark:!text-rose-300"
        @click="emit('filterBumped')"
      >
        {{ bumped.length }} 条被顶太久
      </Button>

      <Button
        v-if="unlogged.length > 0"
        variant="ghost"
        size="sm"
        icon="i-lucide-clock-alert"
        class="shrink-0 whitespace-nowrap !h-6 !rounded-md !bg-amber-500/10 !px-2 !text-[11px] !text-amber-700 hover:!bg-amber-500/20 dark:!text-amber-300"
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
        v-if="nextUp.item"
        variant="ghost"
        size="sm"
        icon="i-lucide-sparkles"
        class="shrink-0 whitespace-nowrap !h-6 !max-w-[200px] !rounded-md !bg-slate-200/70 !px-2 !text-[11px] hover:!bg-slate-200 dark:!bg-white/[0.08] dark:hover:!bg-white/[0.14]"
        @click="emit('focusNext')"
      >
        <span class="truncate">下一条：{{ nextUp.item.key }}</span>
      </Button>

      <!-- Desktop Unified Command Palette Trigger + Sync Freshness (>=1024px replaces TopNav) -->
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
