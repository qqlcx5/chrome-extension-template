<script lang="ts" setup>
import { Tooltip } from '@/components/ui';
import type { MainTab } from './TopNav.vue';

defineProps<{
  activeTab: MainTab;
  reconcileActive?: boolean;
  gapCount: number;
  loading: boolean;
  isDark: boolean;
  isCacheStale: boolean;
  hasError: boolean;
  source: 'page' | 'proxy' | 'none';
}>();

const emit = defineEmits<{
  (e: 'update:activeTab', v: MainTab): void;
  (e: 'openReconcile'): void;
  (e: 'openShutdown'): void;
  (e: 'openPalette'): void;
  (e: 'refresh'): void;
  (e: 'toggleDark'): void;
  (e: 'openSettings'): void;
  (e: 'openBoard'): void;
}>();

const NAVS: Array<{ key: MainTab; label: string; icon: string }> = [
  { key: 'workspace', label: '工作台', icon: 'i-lucide-columns-3' },
  { key: 'blueprint', label: '任务规划蓝图', icon: 'i-lucide-map' },
  { key: 'priority', label: '可视化排序图', icon: 'i-lucide-arrow-down-wide-narrow' },
  { key: 'calendar', label: '日历排期', icon: 'i-lucide-calendar-range' },
  { key: 'insights', label: '洞察复盘', icon: 'i-lucide-bar-chart-3' },
];
</script>

<template>
  <aside
    class="hidden h-full w-[52px] shrink-0 flex-col items-center justify-between border-r border-slate-200/80 bg-slate-50/90 py-2.5 lg:flex dark:border-white/[0.07] dark:bg-[#0c0a1d]"
  >
    <!-- Top: Brand + Primary Navigation -->
    <div class="flex flex-col items-center gap-2">
      <Tooltip content="AITOP 个人研发指挥舱" side="right">
        <div
          class="mb-1 flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-500 text-white shadow-xs"
        >
          <i class="i-lucide-layers h-4 w-4" />
        </div>
      </Tooltip>

      <Tooltip v-for="n in NAVS" :key="n.key" :content="n.label" side="right">
        <button
          type="button"
          class="relative flex h-9 w-9 items-center justify-center rounded-xl transition-colors"
          :class="
            activeTab === n.key && !reconcileActive
              ? 'bg-indigo-500/15 text-indigo-600 dark:bg-indigo-500/25 dark:text-indigo-300'
              : 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100'
          "
          @click="emit('update:activeTab', n.key)"
        >
          <span
            v-if="activeTab === n.key && !reconcileActive"
            class="absolute bottom-2 left-0 top-2 w-[3px] rounded-r-full bg-indigo-500"
          />
          <i :class="n.icon" class="h-[18px] w-[18px]" />
        </button>
      </Tooltip>

      <Tooltip :content="gapCount > 0 ? `工时对账（${gapCount} 条待写回）` : '工时对账'" side="right">
        <button
          type="button"
          class="relative flex h-9 w-9 items-center justify-center rounded-xl transition-colors"
          :class="
            reconcileActive
              ? 'bg-indigo-500/15 text-indigo-600 dark:bg-indigo-500/25 dark:text-indigo-300'
              : gapCount > 0
                ? 'text-amber-600 hover:bg-amber-500/15 dark:text-amber-400'
                : 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100'
          "
          @click="emit('openReconcile')"
        >
          <span
            v-if="reconcileActive"
            class="absolute bottom-2 left-0 top-2 w-[3px] rounded-r-full bg-indigo-500"
          />
          <i class="i-lucide-scale h-[18px] w-[18px]" />
          <span
            v-if="gapCount > 0"
            class="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 font-mono text-[9px] font-bold text-white"
          >
            {{ gapCount > 9 ? '9+' : gapCount }}
          </span>
        </button>
      </Tooltip>

      <Tooltip content="每日收工 · 批量写回与日报导出" side="right">
        <button
          type="button"
          class="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-indigo-500/15 hover:text-indigo-600 dark:text-slate-400 dark:hover:bg-indigo-500/20 dark:hover:text-indigo-300"
          @click="emit('openShutdown')"
        >
          <i class="i-lucide-sunset h-[18px] w-[18px]" />
        </button>
      </Tooltip>
    </div>

    <!-- Bottom: Command + Sync + Utilities -->
    <div class="flex flex-col items-center gap-1.5">
      <Tooltip content="全局命令面板 (Ctrl/Cmd + K)" side="right">
        <button
          type="button"
          class="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
          @click="emit('openPalette')"
        >
          <i class="i-lucide-command h-4 w-4" />
        </button>
      </Tooltip>

      <Tooltip :content="loading ? '同步中…' : '同步 AITOP 数据 (R)'" side="right">
        <button
          type="button"
          class="relative flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 disabled:opacity-50 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
          :disabled="loading"
          @click="emit('refresh')"
        >
          <i class="i-lucide-refresh-cw h-4 w-4" :class="loading ? 'animate-spin text-indigo-500' : ''" />
          <span
            class="absolute bottom-1 right-1 h-1.5 w-1.5 rounded-full"
            :class="
              hasError
                ? 'bg-rose-500'
                : isCacheStale
                  ? 'bg-amber-500'
                  : source === 'page'
                    ? 'bg-emerald-500'
                    : 'bg-slate-400'
            "
          />
        </button>
      </Tooltip>

      <Tooltip :content="isDark ? '切换浅色模式' : '切换深色模式'" side="right">
        <button
          type="button"
          class="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
          @click="emit('toggleDark')"
        >
          <i :class="isDark ? 'i-lucide-sun' : 'i-lucide-moon'" class="h-4 w-4" />
        </button>
      </Tooltip>

      <Tooltip content="数据源与账号设置" side="right">
        <button
          type="button"
          class="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
          @click="emit('openSettings')"
        >
          <i class="i-lucide-settings-2 h-4 w-4" />
        </button>
      </Tooltip>

      <Tooltip content="打开 AITOP 网页看板" side="right">
        <button
          type="button"
          class="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
          @click="emit('openBoard')"
        >
          <i class="i-lucide-external-link h-4 w-4" />
        </button>
      </Tooltip>
    </div>
  </aside>
</template>
