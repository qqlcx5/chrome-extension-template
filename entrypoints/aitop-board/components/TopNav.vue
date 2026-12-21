<script lang="ts" setup>
import { computed, ref } from 'vue';
import dayjs from 'dayjs';
import { Badge, Button, Input, Kbd, SegmentedControl, Tooltip } from '@/components/ui';

export type MainTab = 'workspace' | 'table' | 'blueprint' | 'priority' | 'calendar' | 'insights';

const props = defineProps<{
  popup?: boolean;
  activeTab: MainTab;
  searchQuery: string;
  source: 'page' | 'proxy' | 'none';
  sourceLabel: string;
  syncedAt: number;
  cacheAgeLabel: string;
  isCacheStale: boolean;
  hasError: boolean;
  loading: boolean;
  isDark: boolean;
  gapCount: number;
}>();

const emit = defineEmits<{
  (e: 'update:activeTab', v: MainTab): void;
  (e: 'update:searchQuery', v: string): void;
  (e: 'refresh'): void;
  (e: 'toggleDark'): void;
  (e: 'openSettings'): void;
  (e: 'openBoard'): void;
  (e: 'openFullPage'): void;
  (e: 'openReconcile'): void;
}>();

const NAV_OPTIONS = computed(() =>
  props.popup
    ? [
        { value: 'workspace', label: '工作台', icon: 'i-lucide-columns-3' },
        { value: 'table', label: '表格', icon: 'i-lucide-table-2' },
        { value: 'calendar', label: '日历', icon: 'i-lucide-calendar-days' },
        { value: 'insights', label: '复盘', icon: 'i-lucide-bar-chart-3' },
      ]
    : [
        { value: 'workspace', label: '工作台', icon: 'i-lucide-columns-3' },
        { value: 'table', label: '表格工作台', icon: 'i-lucide-table-2' },
        { value: 'blueprint', label: '规划蓝图', icon: 'i-lucide-map' },
        { value: 'priority', label: '排序图', icon: 'i-lucide-arrow-down-wide-narrow' },
        { value: 'calendar', label: '日历排期', icon: 'i-lucide-calendar-days' },
        { value: 'insights', label: '洞察复盘', icon: 'i-lucide-bar-chart-3' },
      ],
);

const searchWrapRef = ref<HTMLElement | null>(null);

function focusSearch() {
  const el = searchWrapRef.value?.querySelector('input');
  el?.focus();
  el?.select();
}

defineExpose({ focusSearch });
</script>

<template>
  <header
    class="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white/85 px-3 backdrop-blur-md lg:hidden dark:border-white/[0.08] dark:bg-[#100e24]/90"
  >
    <!-- Left: Brand + Primary Navigation -->
    <div class="flex min-w-0 items-center gap-2.5">
      <div class="flex items-center gap-1.5">
        <div
          class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300"
        >
          <i class="i-lucide-layers h-4 w-4" />
        </div>
        <span class="hidden text-[13px] font-semibold tracking-tight lg:inline">AITOP 工作台</span>
      </div>

      <SegmentedControl
        :model-value="activeTab"
        class="!w-auto"
        :options="NAV_OPTIONS"
        @update:model-value="(v) => v && emit('update:activeTab', v as MainTab)"
      />
    </div>

    <!-- Center: Global Search (with clean right padding so / badge never overlaps text) -->
    <div v-if="activeTab === 'workspace'" ref="searchWrapRef" class="relative hidden max-w-[260px] flex-1 lg:block">
      <Input
        :model-value="searchQuery"
        icon="i-lucide-search"
        placeholder="搜索编号、标题、状态…"
        clearable
        class="!h-8 !rounded-lg !pr-7 !text-xs"
        @update:model-value="emit('update:searchQuery', String($event ?? ''))"
      />
      <Kbd
        v-if="!searchQuery"
        class="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 !text-[10px] opacity-55"
      >
        /
      </Kbd>
    </div>

    <!-- Right: Telemetry & Utilities -->
    <div class="flex shrink-0 items-center gap-1.5">
      <Tooltip
        v-if="gapCount > 0"
        :content="`有 ${gapCount} 条本地工时与 AITOP 存在差异，点击打开工时对账`"
      >
        <Button
          variant="secondary"
          size="sm"
          icon="i-lucide-cloud-upload"
          class="!h-7 !rounded-lg !border-amber-300/80 !bg-amber-50 !px-2 !text-[11px] !text-amber-700 hover:!bg-amber-100 dark:!border-amber-500/35 dark:!bg-amber-500/15 dark:!text-amber-300"
          @click="emit('openReconcile')"
        >
          待写回 {{ gapCount }}
        </Button>
      </Tooltip>

      <Tooltip
        :content="
          loading
            ? '正在后台同步 AITOP 事项与工时…'
            : syncedAt
              ? `本地缓存优先（${sourceLabel} · 同步于 ${dayjs(syncedAt).format('MM-DD HH:mm:ss')}）。点击或按 R 键手动同步最新数据`
              : '点击或按 R 键同步 AITOP 数据'
        "
      >
        <Button
          variant="secondary"
          size="sm"
          class="!h-7 !gap-1.5 !rounded-lg !px-2 !text-[11px]"
          :class="
            hasError
              ? '!border-rose-300/80 !bg-rose-50 !text-rose-700 dark:!border-rose-500/35 dark:!bg-rose-500/15 dark:!text-rose-300'
              : isCacheStale
                ? '!border-amber-300/80 !bg-amber-50 !text-amber-700 dark:!border-amber-500/35 dark:!bg-amber-500/15 dark:!text-amber-300'
                : ''
          "
          :disabled="loading"
          @click="emit('refresh')"
        >
          <span
            class="h-1.5 w-1.5 shrink-0 rounded-full"
            :class="
              loading
                ? 'animate-pulse bg-indigo-500'
                : hasError
                  ? 'bg-rose-500'
                  : isCacheStale
                    ? 'bg-amber-500'
                    : source === 'page'
                      ? 'bg-emerald-500'
                      : 'bg-slate-400'
            "
          />
          <span class="hidden font-mono text-[10px] sm:inline">
            {{ loading ? '同步中…' : isCacheStale ? `${cacheAgeLabel} · 同步` : cacheAgeLabel }}
          </span>
          <i class="i-lucide-refresh-cw h-3 w-3 opacity-70" :class="loading ? 'animate-spin' : ''" />
        </Button>
      </Tooltip>

      <Tooltip content="数据源与账号设置">
        <Button variant="ghost" size="icon-sm" icon="i-lucide-settings-2" @click="emit('openSettings')" />
      </Tooltip>

      <Tooltip :content="isDark ? '切换浅色模式' : '切换深色模式'">
        <Button
          variant="ghost"
          size="icon-sm"
          :icon="isDark ? 'i-lucide-sun' : 'i-lucide-moon'"
          @click="emit('toggleDark')"
        />
      </Tooltip>

      <Tooltip v-if="popup" content="在新标签页打开完整三栏全屏工作台">
        <Button
          variant="primary"
          size="sm"
          icon="i-lucide-maximize-2"
          class="!h-7 !rounded-lg !px-2 !text-[11px]"
          @click="emit('openFullPage')"
        >
          全屏
        </Button>
      </Tooltip>

      <Tooltip v-else content="打开 AITOP 缺陷看板">
        <Button variant="ghost" size="icon-sm" icon="i-lucide-external-link" @click="emit('openBoard')" />
      </Tooltip>
    </div>
  </header>
</template>
