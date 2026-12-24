<script lang="ts" setup>
import { ref, watch } from 'vue';
import { Tooltip } from '@/components/ui';
import { SAVED_VIEWS, type WorkbenchPreset } from '../composables/useWorkbenchQuery';
import type { MainTab } from './TopNav.vue';

const props = defineProps<{
  activeTab: MainTab;
  activePreset?: WorkbenchPreset;
  presetCounts?: Record<WorkbenchPreset, number>;
  reconcileActive?: boolean;
  gapCount: number;
  loading: boolean;
  isDark: boolean;
  isCacheStale: boolean;
  hasError: boolean;
  source: 'page' | 'proxy' | 'none';
  cacheAgeLabel?: string;
}>();

const emit = defineEmits<{
  (e: 'update:activeTab', v: MainTab): void;
  (e: 'selectPreset', preset: WorkbenchPreset): void;
  (e: 'openReconcile'): void;
  (e: 'openShutdown'): void;
  (e: 'openPalette'): void;
  (e: 'refresh'): void;
  (e: 'toggleDark'): void;
  (e: 'openSettings'): void;
  (e: 'openBoard'): void;
}>();

const COLLAPSE_KEY = 'aitop-board:sidebar-collapsed';

function loadCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

const collapsed = ref(loadCollapsed());

watch(collapsed, (val) => {
  try {
    localStorage.setItem(COLLAPSE_KEY, val ? '1' : '0');
  } catch {}
});

const PRIMARY_NAVS: Array<{ key: MainTab; label: string; icon: string }> = [
  { key: 'desk', label: '专注台', icon: 'i-lucide-panel-right' },
  { key: 'table', label: '表格视图', icon: 'i-lucide-table-2' },
  { key: 'blueprint', label: '规划蓝图', icon: 'i-lucide-map' },
  { key: 'priority', label: '排序图', icon: 'i-lucide-arrow-down-wide-narrow' },
  { key: 'calendar', label: '日历排期', icon: 'i-lucide-calendar-range' },
  { key: 'insights', label: '洞察复盘', icon: 'i-lucide-bar-chart-3' },
];

function isViewVisible(id: WorkbenchPreset): boolean {
  if (id === 'bumped' || id === 'snoozed') {
    return (props.presetCounts?.[id] ?? 0) > 0 || props.activePreset === id;
  }
  return true;
}

function isWorkbenchActive(): boolean {
  return props.activeTab === 'workspace' && !props.reconcileActive;
}
</script>

<template>
  <aside
    class="hidden h-full shrink-0 flex-col justify-between border-r border-slate-200/80 bg-slate-50/90 transition-[width] duration-200 lg:flex dark:border-white/[0.07] dark:bg-[#0c0a1d]"
    :class="collapsed ? 'w-[54px]' : 'w-[208px]'"
  >
    <!-- Top Section -->
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
      <!-- Brand + Collapse -->
      <div
        class="flex h-12 shrink-0 items-center px-2.5"
        :class="collapsed ? 'justify-center' : 'justify-between gap-2'"
      >
        <div v-if="!collapsed" class="flex min-w-0 items-center gap-2">
          <div class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-500 text-white shadow-xs">
            <i class="i-lucide-layers h-4 w-4" />
          </div>
          <div class="min-w-0 leading-tight">
            <div class="truncate text-[12.5px] font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              AITOP 工作台
            </div>
            <div class="truncate font-mono text-[9.5px] opacity-50">
              {{ cacheAgeLabel || (source === 'page' ? '页面直连' : '本地缓存') }}
            </div>
          </div>
        </div>
        <Tooltip :content="collapsed ? '展开侧栏' : '收起侧栏'" side="right">
          <button
            type="button"
            class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
            @click="collapsed = !collapsed"
          >
            <i :class="collapsed ? 'i-lucide-panel-left-open' : 'i-lucide-panel-left-close'" class="h-4 w-4" />
          </button>
        </Tooltip>
      </div>

      <!-- Command Trigger -->
      <div class="shrink-0 px-2 pb-2">
        <Tooltip v-if="collapsed" content="全局搜索 / 命令 (Ctrl/Cmd+K)" side="right">
          <button
            type="button"
            class="mx-auto flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200/80 bg-white text-slate-500 shadow-2xs transition-colors hover:border-indigo-300 hover:text-indigo-600 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-400"
            @click="emit('openPalette')"
          >
            <i class="i-lucide-search h-3.5 w-3.5" />
          </button>
        </Tooltip>
        <button
          v-else
          type="button"
          class="flex h-8 w-full items-center justify-between gap-2 rounded-lg border border-slate-200/85 bg-white px-2.5 text-[11.5px] text-slate-500 shadow-2xs transition-colors hover:border-indigo-300 hover:text-slate-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-400 dark:hover:border-indigo-400/40 dark:hover:text-slate-200"
          @click="emit('openPalette')"
        >
          <span class="flex items-center gap-1.5">
            <i class="i-lucide-search h-3.5 w-3.5 opacity-75" />
            <span>搜索 / 命令…</span>
          </span>
          <kbd class="rounded bg-slate-100 px-1 py-0.5 font-mono text-[9.5px] opacity-70 dark:bg-white/10">⌘K</kbd>
        </button>
      </div>

      <!-- Scrollable Navigation Groups -->
      <div class="min-h-0 flex-1 space-y-3 overflow-y-auto px-2 py-1">
        <!-- Group 1: Saved Views (Workbench) -->
        <div>
          <div v-if="!collapsed" class="mb-1 px-2 text-[10px] font-semibold tracking-wider text-slate-400 uppercase dark:text-slate-500">
            视图
          </div>
          <div class="space-y-0.5">
            <template v-for="v in SAVED_VIEWS" :key="v.id">
              <Tooltip
                v-if="isViewVisible(v.id)"
                :content="collapsed ? `${v.label} (${presetCounts?.[v.id] ?? 0})` : v.description"
                side="right"
              >
                <button
                  type="button"
                  class="group relative flex w-full items-center rounded-lg transition-colors"
                  :class="[
                    collapsed ? 'h-8 justify-center px-0' : 'h-8 justify-between gap-2 px-2',
                    isWorkbenchActive() && activePreset === v.id
                      ? 'bg-indigo-500/14 font-semibold text-indigo-700 dark:bg-indigo-500/25 dark:text-indigo-200'
                      : 'text-slate-600 hover:bg-slate-200/65 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.07] dark:hover:text-slate-100',
                  ]"
                  @click="emit('selectPreset', v.id)"
                >
                  <span
                    v-if="isWorkbenchActive() && activePreset === v.id"
                    class="absolute bottom-1.5 left-0 top-1.5 w-[3px] rounded-r-full bg-indigo-500"
                  />
                  <span class="flex min-w-0 items-center gap-2">
                    <i
                      :class="[
                        v.icon,
                        v.warn && (presetCounts?.[v.id] ?? 0) > 0 && !(isWorkbenchActive() && activePreset === v.id)
                          ? 'text-amber-500'
                          : 'opacity-80',
                      ]"
                      class="h-4 w-4 shrink-0"
                    />
                    <span v-if="!collapsed" class="truncate text-[13px]">{{ v.label }}</span>
                  </span>
                  <span
                    v-if="!collapsed"
                    class="shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums"
                    :class="
                      isWorkbenchActive() && activePreset === v.id
                        ? 'bg-indigo-500/15 text-indigo-700 dark:bg-indigo-400/25 dark:text-indigo-200'
                        : v.warn && (presetCounts?.[v.id] ?? 0) > 0
                          ? 'bg-amber-500/15 font-semibold text-amber-700 dark:text-amber-300'
                          : 'text-slate-400 dark:text-slate-500'
                    "
                  >
                    {{ presetCounts?.[v.id] ?? 0 }}
                  </span>
                </button>
              </Tooltip>
            </template>
          </div>
        </div>

        <!-- Group 2: All Independent Views & Work Hours -->
        <div>
          <div v-if="!collapsed" class="mb-1 px-2 text-[10px] font-semibold tracking-wider text-slate-400 uppercase dark:text-slate-500">
            工作区视图
          </div>
          <div class="space-y-0.5">
            <Tooltip :content="gapCount > 0 ? `工时核对与日结（${gapCount} 条待提交）` : '工时核对与日结'" side="right">
              <button
                type="button"
                class="relative flex w-full items-center rounded-lg transition-colors"
                :class="[
                  collapsed ? 'h-8 justify-center px-0' : 'h-8 justify-between gap-2 px-2',
                  reconcileActive
                    ? 'bg-indigo-500/14 font-semibold text-indigo-700 dark:bg-indigo-500/25 dark:text-indigo-200'
                    : gapCount > 0
                      ? 'text-amber-700 hover:bg-amber-500/12 dark:text-amber-300'
                      : 'text-slate-600 hover:bg-slate-200/65 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.07] dark:hover:text-slate-100',
                ]"
                @click="emit('openReconcile')"
              >
                <span class="flex min-w-0 items-center gap-2">
                  <i class="i-lucide-scale h-4 w-4 shrink-0" />
                  <span v-if="!collapsed" class="truncate text-[13px]">工时核对</span>
                </span>
                <span
                  v-if="gapCount > 0 && !collapsed"
                  class="shrink-0 rounded-full bg-amber-500 px-1.5 py-0.5 font-mono text-[9.5px] font-bold leading-none text-white"
                >
                  {{ gapCount > 99 ? '99+' : gapCount }}
                </span>
                <span
                  v-if="gapCount > 0 && collapsed"
                  class="absolute right-1 top-1 h-2 w-2 rounded-full bg-amber-500"
                />
              </button>
            </Tooltip>

            <Tooltip v-for="n in PRIMARY_NAVS" :key="n.key" :content="n.label" side="right">
              <button
                type="button"
                class="relative flex w-full items-center rounded-lg transition-colors"
                :class="[
                  collapsed ? 'h-8 justify-center px-0' : 'h-8 gap-2 px-2',
                  activeTab === n.key && !reconcileActive
                    ? 'bg-indigo-500/14 font-semibold text-indigo-700 dark:bg-indigo-500/25 dark:text-indigo-200'
                    : 'text-slate-600 hover:bg-slate-200/65 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.07] dark:hover:text-slate-100',
                ]"
                @click="emit('update:activeTab', n.key)"
              >
                <span
                  v-if="activeTab === n.key && !reconcileActive"
                  class="absolute bottom-1.5 left-0 top-1.5 w-[3px] rounded-r-full bg-indigo-500"
                />
                <i :class="n.icon" class="h-4 w-4 shrink-0 opacity-85" />
                <span v-if="!collapsed" class="truncate text-[13px]">{{ n.label }}</span>
              </button>
            </Tooltip>
          </div>
        </div>
      </div>
    </div>

    <!-- Bottom Utility Footer -->
    <div
      class="shrink-0 border-t border-slate-200/75 p-2 dark:border-white/[0.07]"
      :class="collapsed ? 'flex flex-col items-center gap-1' : 'flex items-center justify-between gap-1'"
    >
      <Tooltip :content="loading ? '同步中…' : '同步 AITOP 数据 (R)'" side="right">
        <button
          type="button"
          class="relative flex h-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 disabled:opacity-50 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
          :class="collapsed ? 'w-8' : 'flex-1 gap-1.5 px-2 text-[11px]'"
          :disabled="loading"
          @click="emit('refresh')"
        >
          <i class="i-lucide-refresh-cw h-3.5 w-3.5" :class="loading ? 'animate-spin text-indigo-500' : ''" />
          <span v-if="!collapsed">{{ loading ? '同步中' : '同步' }}</span>
          <span
            class="h-1.5 w-1.5 rounded-full"
            :class="[
              collapsed ? 'absolute bottom-1 right-1' : '',
              hasError ? 'bg-rose-500' : isCacheStale ? 'bg-amber-500' : source === 'page' ? 'bg-emerald-500' : 'bg-slate-400',
            ]"
          />
        </button>
      </Tooltip>

      <div :class="collapsed ? 'flex flex-col gap-1' : 'flex items-center gap-0.5'">
        <Tooltip :content="isDark ? '浅色模式' : '深色模式'" side="top">
          <button
            type="button"
            class="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
            @click="emit('toggleDark')"
          >
            <i :class="isDark ? 'i-lucide-sun' : 'i-lucide-moon'" class="h-3.5 w-3.5" />
          </button>
        </Tooltip>
        <Tooltip content="设置" side="top">
          <button
            type="button"
            class="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
            @click="emit('openSettings')"
          >
            <i class="i-lucide-settings-2 h-3.5 w-3.5" />
          </button>
        </Tooltip>
        <Tooltip content="打开 AITOP 原看板" side="top">
          <button
            type="button"
            class="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
            @click="emit('openBoard')"
          >
            <i class="i-lucide-external-link h-3.5 w-3.5" />
          </button>
        </Tooltip>
      </div>
    </div>
  </aside>
</template>
