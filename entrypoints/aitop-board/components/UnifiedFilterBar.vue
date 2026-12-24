<script lang="ts" setup>
import { computed, ref } from 'vue';
import { useEventListener } from '@vueuse/core';
import {
  Badge,
  Button,
  DropdownMenu,
  Input,
  Popover,
  SegmentedControl,
  Select,
  Tooltip,
  type DropdownGroup,
} from '@/components/ui';
import {
  SAVED_VIEWS,
  type FacetOption,
  type WorkbenchGroupBy,
  type WorkbenchLayout,
  type WorkbenchPreset,
  type WorkbenchQueryState,
  type WorkbenchSort,
} from '../composables/useWorkbenchQuery';

const props = defineProps<{
  state: WorkbenchQueryState;
  presetCounts: Record<WorkbenchPreset, number>;
  facetOptions: {
    defectCount: number;
    taskCount: number;
    blockedCount: number;
    readyCount: number;
    statuses: FacetOption[];
    versions: FacetOption[];
    severities: FacetOption[];
  };
  activeFilterCount: number;
  hasActiveFilters: boolean;
  resultCount: number;
  plannedHours?: number;
  loggedHours?: number;
  gapCount?: number;
  writingAll?: boolean;
}>();

const emit = defineEmits<{
  (e: 'applyPreset', preset: WorkbenchPreset): void;
  (e: 'setLayout', layout: WorkbenchLayout): void;
  (e: 'updateText', text: string): void;
  (e: 'toggleKind', kind: 'defect' | 'task'): void;
  (e: 'toggleStatus', status: string): void;
  (e: 'toggleVersion', version: string): void;
  (e: 'toggleSeverity', severity: string): void;
  (e: 'toggleBlocked'): void;
  (e: 'toggleReadyToClose'): void;
  (e: 'updateSort', sort: WorkbenchSort): void;
  (e: 'updateGroupBy', groupBy: WorkbenchGroupBy): void;
  (e: 'resetFilters'): void;
  (e: 'writeAll'): void;
  (e: 'copyDay', mode: 'keys' | 'ai' | 'report'): void;
  (e: 'openShutdown'): void;
}>();

const searchContainerRef = ref<HTMLElement | null>(null);

useEventListener(window, 'keydown', (e: KeyboardEvent) => {
  const target = e.target as HTMLElement | null;
  const inInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable;
  if (e.key === '/' && !inInput && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const input = searchContainerRef.value?.querySelector('input');
    if (input) {
      e.preventDefault();
      input.focus();
      input.select();
    }
  }
});

const currentView = computed(
  () => SAVED_VIEWS.find((v) => v.id === props.state.preset) ?? SAVED_VIEWS[0]!,
);

const mobileViews = computed(() =>
  SAVED_VIEWS.filter((v) => {
    if (v.id === 'bumped' || v.id === 'snoozed') {
      return props.presetCounts[v.id] > 0 || props.state.preset === v.id;
    }
    return true;
  }),
);

const SORT_OPTIONS = [
  { value: 'smart', label: '智能优先' },
  { value: 'rem_asc', label: '剩余 ↑' },
  { value: 'rem_desc', label: '剩余 ↓' },
  { value: 'age_desc', label: '积压最久' },
];

const GROUP_OPTIONS = [
  { value: 'auto', label: '智能分组' },
  { value: 'kind', label: '按类型' },
  { value: 'status', label: '按状态' },
  { value: 'version', label: '按版本' },
  { value: 'none', label: '不分组' },
];

const LAYOUT_OPTIONS = [
  { value: 'split', label: '分栏', icon: 'i-lucide-columns-2' },
  { value: 'table', label: '表格', icon: 'i-lucide-table-2' },
];

const moreMenuGroups = computed<DropdownGroup[]>(() => [
  {
    actions: [
      { label: '复制当日 Key 清单', icon: 'i-lucide-copy', onSelect: () => emit('copyDay', 'keys') },
      { label: '复制当日日报', icon: 'i-lucide-file-text', onSelect: () => emit('copyDay', 'report') },
      { label: '复制 AI 核查 Prompt', icon: 'i-lucide-sparkles', onSelect: () => emit('copyDay', 'ai') },
    ],
  },
  {
    actions: [
      { label: '打开工时核对与日结', icon: 'i-lucide-scale', onSelect: () => emit('openShutdown') },
    ],
  },
]);

const popoverExtraCount = computed(() => {
  const f = props.state.facets;
  return (
    f.statuses.length +
    f.versions.length +
    f.severities.length +
    (f.onlyBlocked ? 1 : 0) +
    (f.onlyReadyToClose ? 1 : 0)
  );
});

interface ActiveChip {
  key: string;
  label: string;
  remove: () => void;
}

const activeChips = computed<ActiveChip[]>(() => {
  const chips: ActiveChip[] = [];
  const f = props.state.facets;
  for (const s of f.statuses) chips.push({ key: `status-${s}`, label: `状态：${s}`, remove: () => emit('toggleStatus', s) });
  for (const v of f.versions) chips.push({ key: `version-${v}`, label: `版本：${v}`, remove: () => emit('toggleVersion', v) });
  for (const sev of f.severities) chips.push({ key: `sev-${sev}`, label: `严重度：${sev}`, remove: () => emit('toggleSeverity', sev) });
  if (f.onlyBlocked) chips.push({ key: 'blocked', label: '仅待流转', remove: () => emit('toggleBlocked') });
  if (f.onlyReadyToClose) chips.push({ key: 'ready', label: '仅待关闭', remove: () => emit('toggleReadyToClose') });
  return chips;
});
</script>

<template>
  <header class="shrink-0 border-b border-slate-200/80 bg-white/95 dark:border-white/[0.07] dark:bg-[#120f29]/95">
    <!-- Single Slim 48px Workbench Header -->
    <div class="flex min-h-12 flex-wrap items-center justify-between gap-2 px-3 py-1.5 lg:flex-nowrap lg:px-4">
      <!-- Left: View Title + Compact Load Summary + Direct Defect/Task Quick Pills -->
      <div class="flex min-w-0 items-center gap-2">
        <div class="hidden items-center gap-2 lg:flex">
          <i :class="currentView.icon" class="h-4 w-4 shrink-0 text-indigo-500" />
          <h1 class="whitespace-nowrap text-[15px] font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {{ currentView.label }}
          </h1>
          <span class="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-slate-600 tabular-nums dark:bg-white/[0.07] dark:text-slate-300">
            {{ resultCount }}
          </span>
          <span
            v-if="state.preset === 'today' && (plannedHours ?? 0) > 0"
            class="hidden whitespace-nowrap font-mono text-[10.5px] text-slate-500 tabular-nums xl:inline dark:text-slate-400"
          >
            排 {{ plannedHours }}h · 实 {{ loggedHours ?? 0 }}h
          </span>
          <span class="mx-0.5 h-4 w-px bg-slate-200 dark:bg-white/10" />
        </div>

        <!-- Direct Defect / Task Quick Filters (always visible!) -->
        <button
          type="button"
          class="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 font-mono text-[11px] font-medium transition-colors"
          :class="
            state.facets.kinds.includes('defect')
              ? 'bg-rose-500 text-white shadow-2xs'
              : 'bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300'
          "
          title="筛选缺陷"
          @click="emit('toggleKind', 'defect')"
        >
          <i class="i-lucide-bug h-3 w-3" />
          <span>缺陷</span>
          <span class="tabular-nums">{{ facetOptions.defectCount }}</span>
        </button>

        <button
          type="button"
          class="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 font-mono text-[11px] font-medium transition-colors"
          :class="
            state.facets.kinds.includes('task')
              ? 'bg-indigo-500 text-white shadow-2xs'
              : 'bg-indigo-500/10 text-indigo-700 hover:bg-indigo-500/20 dark:text-indigo-300'
          "
          title="筛选任务"
          @click="emit('toggleKind', 'task')"
        >
          <i class="i-lucide-check-square h-3 w-3" />
          <span>任务</span>
          <span class="tabular-nums">{{ facetOptions.taskCount }}</span>
        </button>
      </div>

      <!-- Right: Search + Filter + Sort/Group + Layout Switcher + Primary Action -->
      <div class="flex min-w-0 flex-wrap items-center gap-1.5 lg:flex-nowrap">
        <div ref="searchContainerRef" class="w-[170px] sm:w-[210px] xl:w-[240px]">
          <Input
            :model-value="state.text"
            icon="i-lucide-search"
            placeholder="搜单号/标题… (/)"
            clearable
            class="!h-7 !rounded-lg !text-[11px]"
            @update:model-value="emit('updateText', String($event ?? ''))"
          />
        </div>

        <Popover side="bottom" align="end" class="!w-[320px] !p-3">
          <template #trigger>
            <Button
              :variant="popoverExtraCount > 0 ? 'primary' : 'secondary'"
              size="sm"
              icon="i-lucide-sliders-horizontal"
              class="!h-7 shrink-0 !rounded-lg !px-2 !text-[11px]"
            >
              筛选{{ popoverExtraCount > 0 ? ` (${popoverExtraCount})` : '' }}
            </Button>
          </template>

          <div class="space-y-3 text-xs">
            <div class="flex items-center justify-between">
              <span class="font-semibold text-slate-900 dark:text-slate-100">分面筛选</span>
              <button
                v-if="hasActiveFilters"
                type="button"
                class="text-[11px] text-indigo-600 hover:underline dark:text-indigo-300"
                @click="emit('resetFilters')"
              >
                重置全部
              </button>
            </div>

            <div class="space-y-1.5">
              <div class="text-[10.5px] font-medium opacity-60">快捷条件</div>
              <div class="flex flex-wrap gap-1">
                <button
                  type="button"
                  class="inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] transition-colors"
                  :class="
                    state.facets.onlyBlocked
                      ? 'border-amber-500 bg-amber-500 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-amber-300 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200'
                  "
                  @click="emit('toggleBlocked')"
                >
                  <span>仅待流转</span>
                  <span class="font-mono text-[10px] opacity-75">{{ facetOptions.blockedCount }}</span>
                </button>
                <button
                  type="button"
                  class="inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] transition-colors"
                  :class="
                    state.facets.onlyReadyToClose
                      ? 'border-emerald-600 bg-emerald-600 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-emerald-300 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200'
                  "
                  @click="emit('toggleReadyToClose')"
                >
                  <span>仅待关闭</span>
                  <span class="font-mono text-[10px] opacity-75">{{ facetOptions.readyCount }}</span>
                </button>
              </div>
            </div>

            <div v-if="facetOptions.statuses.length" class="space-y-1.5">
              <div class="text-[10.5px] font-medium opacity-60">状态</div>
              <div class="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                <button
                  v-for="s in facetOptions.statuses"
                  :key="s.value"
                  type="button"
                  class="inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[10.5px] transition-colors"
                  :class="
                    state.facets.statuses.includes(s.value)
                      ? 'border-indigo-500 bg-indigo-500 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200'
                  "
                  @click="emit('toggleStatus', s.value)"
                >
                  <span>{{ s.label }}</span>
                  <span class="font-mono text-[10px] opacity-70">{{ s.count }}</span>
                </button>
              </div>
            </div>

            <div v-if="facetOptions.severities.length" class="space-y-1.5">
              <div class="text-[10.5px] font-medium opacity-60">严重度</div>
              <div class="flex flex-wrap gap-1">
                <button
                  v-for="sev in facetOptions.severities"
                  :key="sev.value"
                  type="button"
                  class="inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[10.5px] transition-colors"
                  :class="
                    state.facets.severities.includes(sev.value)
                      ? 'border-rose-500 bg-rose-500 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-rose-300 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200'
                  "
                  @click="emit('toggleSeverity', sev.value)"
                >
                  <span>{{ sev.label }}</span>
                  <span class="font-mono text-[10px] opacity-70">{{ sev.count }}</span>
                </button>
              </div>
            </div>

            <div v-if="facetOptions.versions.length" class="space-y-1.5">
              <div class="text-[10.5px] font-medium opacity-60">版本</div>
              <div class="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                <button
                  v-for="ver in facetOptions.versions"
                  :key="ver.value"
                  type="button"
                  class="inline-flex h-6 items-center gap-1 rounded-md border px-2 font-mono text-[10.5px] transition-colors"
                  :class="
                    state.facets.versions.includes(ver.value)
                      ? 'border-indigo-500 bg-indigo-500 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200'
                  "
                  @click="emit('toggleVersion', ver.value)"
                >
                  <span class="max-w-[140px] truncate">{{ ver.label }}</span>
                  <span class="text-[10px] opacity-70">{{ ver.count }}</span>
                </button>
              </div>
            </div>

            <div class="border-t border-slate-200/70 pt-2 text-[10px] opacity-60 dark:border-white/[0.08]">
              搜索框支持前缀：<code class="rounded bg-slate-100 px-1 dark:bg-white/10">is:bug</code>
              <code class="ml-1 rounded bg-slate-100 px-1 dark:bg-white/10">is:blocked</code>
              <code class="ml-1 rounded bg-slate-100 px-1 dark:bg-white/10">s:处理中</code>
              <code class="ml-1 rounded bg-slate-100 px-1 dark:bg-white/10">v:版本</code>
            </div>
          </div>
        </Popover>

        <div class="hidden w-[108px] shrink-0 xl:block">
          <Select
            :model-value="state.sort"
            :options="SORT_OPTIONS"
            trigger-class="!h-7 !rounded-lg !px-2.5 !text-[11px] !whitespace-nowrap"
            @update:model-value="(v) => v && emit('updateSort', v as WorkbenchSort)"
          />
        </div>

        <div class="hidden w-[108px] shrink-0 2xl:block">
          <Select
            :model-value="state.groupBy"
            :options="GROUP_OPTIONS"
            trigger-class="!h-7 !rounded-lg !px-2.5 !text-[11px] !whitespace-nowrap"
            @update:model-value="(v) => v && emit('updateGroupBy', v as WorkbenchGroupBy)"
          />
        </div>

        <SegmentedControl
          :model-value="state.layout"
          class="!h-7 !w-auto shrink-0 whitespace-nowrap"
          :options="LAYOUT_OPTIONS"
          @update:model-value="(v) => v && emit('setLayout', v as WorkbenchLayout)"
        />

        <Button
          v-if="(gapCount ?? 0) > 0"
          variant="primary"
          size="sm"
          icon="i-lucide-cloud-upload"
          class="!h-7 shrink-0 !rounded-lg !px-2.5 !text-[11px] whitespace-nowrap"
          :disabled="writingAll"
          @click="emit('writeAll')"
        >
          {{ writingAll ? '写回中…' : `写回 (${gapCount})` }}
        </Button>

        <DropdownMenu :groups="moreMenuGroups" align="end">
          <template #trigger>
            <Button
              variant="ghost"
              size="icon-sm"
              icon="i-lucide-more-horizontal"
              class="!h-7 !w-7 shrink-0 rounded-lg border border-slate-200/80 dark:border-white/10"
            />
          </template>
        </DropdownMenu>
      </div>
    </div>

    <!-- Narrow / Popup View Switcher (<1024px only; desktop uses unified SidebarRail) -->
    <div class="flex flex-wrap items-center gap-1 border-t border-slate-200/55 px-3 py-1.5 lg:hidden dark:border-white/[0.05]">
      <button
        v-for="v in mobileViews"
        :key="v.id"
        type="button"
        class="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[10.5px] font-medium transition-colors"
        :class="
          state.preset === v.id
            ? 'bg-indigo-500 text-white'
            : 'bg-slate-100 text-slate-600 dark:bg-white/[0.06] dark:text-slate-300'
        "
        @click="emit('applyPreset', v.id)"
      >
        <span>{{ v.shortLabel }}</span>
        <span class="font-mono text-[9.5px] opacity-80">{{ presetCounts[v.id] }}</span>
      </button>
    </div>

    <!-- Active Extra Filter Chips (only when extra filters/search active) -->
    <div
      v-if="activeChips.length || state.text.trim() || state.facets.kinds.length"
      class="flex flex-wrap items-center gap-1.5 border-t border-slate-200/55 bg-slate-50/80 px-3 py-1 text-[10.5px] lg:px-4 dark:border-white/[0.05] dark:bg-white/[0.02]"
    >
      <Badge variant="secondary" class="font-mono !px-1.5 !py-0 !text-[10px]">
        命中 {{ resultCount }} 条
      </Badge>
      <span
        v-if="state.text.trim()"
        class="inline-flex items-center gap-1 rounded-full bg-indigo-500/10 px-2 py-0.5 text-indigo-700 dark:bg-indigo-400/20 dark:text-indigo-200"
      >
        <span>关键词：{{ state.text.trim() }}</span>
        <button type="button" class="opacity-65 hover:opacity-100" @click="emit('updateText', '')">
          <i class="i-lucide-x h-3 w-3" />
        </button>
      </span>
      <span
        v-for="chip in activeChips"
        :key="chip.key"
        class="inline-flex items-center gap-1 rounded-full bg-indigo-500/10 px-2 py-0.5 text-indigo-700 dark:bg-indigo-400/20 dark:text-indigo-200"
      >
        <span>{{ chip.label }}</span>
        <button type="button" class="opacity-65 hover:opacity-100" @click="chip.remove()">
          <i class="i-lucide-x h-3 w-3" />
        </button>
      </span>
      <button
        type="button"
        class="ml-auto text-[10.5px] text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-300"
        @click="emit('resetFilters')"
      >
        清空筛选
      </button>
    </div>
  </header>
</template>
