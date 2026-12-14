<script lang="ts" setup>
import { computed, ref } from 'vue';
import dayjs from 'dayjs';
import { Badge, Button, Empty, Input, Progress, SegmentedControl, Tooltip } from '@/components/ui';
import { lunarLabel } from '@/utils/lunar';
import type { AitopItem, DayItem, PlanEntry } from '@/types/aitop';
import type { DayLoad } from '@/services/aitop/plan';
import { GOAL } from '@/services/aitop/goal';
import WeekView from '../components/WeekView.vue';
import MonthView from '../components/MonthView.vue';

const props = defineProps<{
  anchor: string;
  selected: string;
  todayStr: string;
  days: string[];
  weekLoads: Record<string, DayLoad>;
  entriesByDay: Record<string, Array<{ item: AitopItem; entry: PlanEntry }>>;
  weekSpanEntries: Array<{ item: AitopItem; entry: PlanEntry }>;
  monthSpanEntries: Array<{ item: AitopItem; entry: PlanEntry }>;
  monthCells: Array<{ date: string; inMonth: boolean }>;
  monthLoads: Record<string, DayLoad>;
  planCounts: Record<string, number>;
  monthTotals: { planned: number; aitop: number; local: number; gap: number; interrupts: number };
  dayItems: Record<string, DayItem[]>;
  gapByDate: Record<string, number>;
  interruptByDate: Record<string, number>;
  restDays: string[];
  selectedRest: boolean;
}>();

const emit = defineEmits<{
  (e: 'select', date: string, syncMonth: boolean): void;
  (e: 'shift', delta: number, unit: 'week' | 'month'): void;
  (e: 'goToday'): void;
  (e: 'toggleRest'): void;
  (e: 'planBySchedule'): void;
  (e: 'clearPlans'): void;
  (e: 'dropItem', payload: { objectId: string; date: string }): void;
  (e: 'shiftInterval', payload: { objectId: string; startDelta: number; endDelta: number }): void;
  (e: 'adjustSpan', payload: { objectId: string; delta: number }): void;
  (e: 'openInWorkspace', date: string, itemId?: string): void;
  (e: 'openExternal', key: string): void;
}>();

const view = ref<'week' | 'month'>('week');
const kindFilter = ref<'all' | 'defect' | 'task'>('all');
const agendaDrawerOpen = ref(false);
const agendaSearch = ref('');
const VIEW_OPTIONS = [
  { value: 'week', label: '周视图', icon: 'i-lucide-calendar-days' },
  { value: 'month', label: '月视图', icon: 'i-lucide-calendar-range' },
];
const KIND_OPTIONS = [
  { value: 'all', label: '全部' },
  { value: 'defect', label: '缺陷', icon: 'i-lucide-bug' },
  { value: 'task', label: '任务', icon: 'i-lucide-check-square' },
];

const WEEKDAY_OF = ['日', '一', '二', '三', '四', '五', '六'];

const periodLabel = computed(() =>
  view.value === 'week'
    ? `${dayjs(props.days[0]).format('YYYY/MM/DD')} – ${dayjs(props.days[6]).format('MM/DD')}`
    : dayjs(props.anchor).format('YYYY 年 M 月'),
);

const periodSummary = computed(() => {
  if (view.value === 'month') return props.monthTotals;
  const sum = (pick: (d: string) => number) =>
    Math.round(props.days.reduce((a, d) => a + pick(d), 0) * 10) / 10;
  return {
    planned: sum((d) => props.weekLoads[d]?.planned ?? 0),
    aitop: sum((d) => props.weekLoads[d]?.aitopLogged ?? 0),
    local: sum((d) => props.weekLoads[d]?.localLogged ?? 0),
    gap: sum((d) => props.gapByDate[d] ?? 0),
    interrupts: sum((d) => props.interruptByDate[d] ?? 0),
  };
});

const selectedLoad = computed<DayLoad>(() => {
  return (
    props.weekLoads[props.selected] ??
    props.monthLoads[props.selected] ?? {
      date: props.selected,
      planned: 0,
      plannable: 0,
      buffer: 0,
      aitopLogged: 0,
      localLogged: 0,
      over: false,
      stretch: false,
      rest: props.selectedRest,
    }
  );
});

const selectedAgenda = computed(() => {
  const list = props.dayItems[props.selected] ?? [];
  const q = agendaSearch.value.trim().toLowerCase();
  if (!q) return list;
  return list.filter((i) => `${i.key} ${i.name} ${i.status}`.toLowerCase().includes(q));
});
const selectedAgendaTotal = computed(() => (props.dayItems[props.selected] ?? []).length);
const agendaDefects = computed(() => selectedAgenda.value.filter((i) => i.planned && i.defect));
const agendaTasks = computed(() => selectedAgenda.value.filter((i) => i.planned && !i.defect));
const agendaUnplanned = computed(() => selectedAgenda.value.filter((i) => !i.planned));

const selectedPct = computed(() =>
  props.selectedRest ? 0 : Math.min(100, (selectedLoad.value.planned / GOAL.dailyMax) * 100),
);
const selectedAccent = computed(() =>
  selectedLoad.value.over ? 'rose' : selectedLoad.value.stretch ? 'orange' : 'indigo',
);

function onSelect(date: string, openDrawer = false) {
  emit('select', date, view.value === 'month');
  if (openDrawer) agendaDrawerOpen.value = true;
}
</script>

<template>
  <div class="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[minmax(0,1fr)_330px]">
    <!-- Left: Full Calendar Canvas -->
    <section class="flex min-h-0 flex-col p-3.5">
      <!-- Unified Calendar Toolbar -->
      <div class="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-1.5">
          <Button variant="ghost" size="icon-sm" icon="i-lucide-chevron-left" @click="emit('shift', -1, view)" />
          <span class="min-w-[140px] text-center font-mono text-sm font-semibold tabular-nums">
            {{ periodLabel }}
          </span>
          <Button variant="ghost" size="icon-sm" icon="i-lucide-chevron-right" @click="emit('shift', 1, view)" />
          <Button variant="secondary" size="sm" class="!h-7 !rounded-lg !text-[11px]" @click="emit('goToday')">
            今天
          </Button>
          <SegmentedControl
            :model-value="view"
            class="!w-auto"
            :options="VIEW_OPTIONS"
            @update:model-value="(v) => (view = v === 'month' ? 'month' : 'week')"
          />
          <SegmentedControl
            :model-value="kindFilter"
            class="!w-auto"
            :options="KIND_OPTIONS"
            @update:model-value="(v) => v && (kindFilter = v as 'all' | 'defect' | 'task')"
          />
          <Tooltip content="有限产能平准排期（2 周滚动）：每天严格 ≤8h（缺陷 2h + 研发 6h），自动生成不重叠跨天区间">
            <Button
              variant="secondary"
              size="sm"
              icon="i-lucide-calendar-check"
              class="shrink-0 whitespace-nowrap !h-7 !rounded-lg !text-[11px]"
              @click="emit('planBySchedule')"
            >
              平准排 2 周
            </Button>
          </Tooltip>
          <Tooltip content="清空当前所有排期（保留工时记录），一键重置干净日历">
            <Button
              variant="ghost"
              size="sm"
              icon="i-lucide-trash-2"
              class="shrink-0 whitespace-nowrap !h-7 !rounded-lg !px-2 !text-[11px] opacity-75 hover:!opacity-100"
              @click="emit('clearPlans')"
            >
              清空
            </Button>
          </Tooltip>
          <Button
            variant="secondary"
            size="sm"
            icon="i-lucide-panel-right-open"
            class="shrink-0 whitespace-nowrap !h-7 !rounded-lg !text-[11px] lg:hidden"
            @click="agendaDrawerOpen = true"
          >
            当日 {{ selectedAgendaTotal }} 条
          </Button>
        </div>

        <!-- Period Summary + Legend -->
        <div class="flex flex-wrap items-center gap-3 text-[11px]">
          <div class="flex items-center gap-2 font-mono opacity-75 tabular-nums">
            <span>{{ view === 'week' ? '本周' : '本月' }} 排 {{ periodSummary.planned }}h</span>
            <span>· 实 {{ periodSummary.aitop }}h</span>
            <span v-if="periodSummary.gap > 0" class="text-amber-600 dark:text-amber-400">
              · 待写回 {{ periodSummary.gap }}h
            </span>
          </div>
          <div class="hidden items-center gap-2.5 opacity-65 xl:flex">
            <span class="flex items-center gap-1"><span class="h-2 w-2 rounded-full bg-rose-500" />缺陷</span>
            <span class="flex items-center gap-1"><span class="h-2 w-2 rounded-full bg-indigo-500" />任务</span>
            <span class="opacity-60">可跨日拖拽改期</span>
          </div>
        </div>
      </div>

      <!-- Main Grid -->
      <div class="min-h-0 flex-1 overflow-y-auto">
        <WeekView
          v-if="view === 'week'"
          :days="days"
          :loads="weekLoads"
          :entries="entriesByDay"
          :span-entries="weekSpanEntries"
          :day-items="dayItems"
          :gaps="gapByDate"
          :interrupts="interruptByDate"
          :rest-days="restDays"
          :selected="selected"
          :today-str="todayStr"
          :kind-filter="kindFilter"
          @select="(d) => onSelect(d, true)"
          @shift-interval="emit('shiftInterval', $event)"
          @adjust-span="emit('adjustSpan', $event)"
          @open-item="(id) => emit('openInWorkspace', selected, id)"
        />
        <MonthView
          v-else
          :cells="monthCells"
          :loads="monthLoads"
          :counts="planCounts"
          :gaps="gapByDate"
          :interrupts="interruptByDate"
          :totals="monthTotals"
          :day-items="dayItems"
          :span-entries="monthSpanEntries"
          :rest-days="restDays"
          :selected="selected"
          :today-str="todayStr"
          :kind-filter="kindFilter"
          @select="(d) => onSelect(d, false)"
          @open-day="(d) => onSelect(d, true)"
          @shift-interval="emit('shiftInterval', $event)"
          @open-item="(id) => emit('openInWorkspace', selected, id)"
        />
      </div>
    </section>

    <!-- Right: Day Agenda Rail (Desktop >=1024px) OR Slide-Over Drawer (<1024px Popup) -->
    <div
      v-if="agendaDrawerOpen"
      class="fixed inset-0 z-30 bg-black/25 backdrop-blur-[1px] lg:hidden"
      @click="agendaDrawerOpen = false"
    />
    <aside
      class="min-h-0 flex-col border-l border-slate-200/80 bg-white dark:border-white/[0.07] dark:bg-[#120f29] lg:static lg:z-auto lg:flex lg:bg-white/75 lg:dark:bg-[#120f29]/80"
      :class="agendaDrawerOpen ? 'fixed inset-y-0 right-0 z-40 flex w-[min(360px,90vw)] shadow-2xl' : 'hidden'"
    >
      <div class="shrink-0 border-b border-slate-200/75 p-3.5 dark:border-white/[0.07]">
        <div class="flex items-start justify-between gap-2">
          <div>
            <div class="flex items-center gap-1.5">
              <h3 class="text-sm font-semibold">
                {{ dayjs(selected).format('M 月 D 日') }} 周{{ WEEKDAY_OF[dayjs(selected).day()] }}
              </h3>
              <Badge v-if="selected === todayStr" variant="indigo" class="!px-1.5 !py-0 !text-[10px]">今天</Badge>
              <Badge v-if="selectedRest" variant="secondary" class="!px-1.5 !py-0 !text-[10px]">休息日</Badge>
            </div>
            <p class="mt-0.5 text-[11px] opacity-55">{{ lunarLabel(selected) }} · 共 {{ selectedAgendaTotal }} 条</p>
          </div>
          <div class="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              :icon="selectedRest ? 'i-lucide-sun' : 'i-lucide-moon'"
              class="shrink-0 whitespace-nowrap !h-7 !rounded-lg !px-2 !text-[11px]"
              @click="emit('toggleRest')"
            >
              {{ selectedRest ? '取消休息' : '设休息' }}
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              icon="i-lucide-x"
              class="lg:hidden"
              @click="agendaDrawerOpen = false"
            />
          </div>
        </div>

        <div v-if="selectedAgendaTotal > 6" class="mt-2">
          <Input
            v-model="agendaSearch"
            icon="i-lucide-search"
            placeholder="筛选当天事项…"
            clearable
            class="!h-7 !rounded-lg !text-xs"
          />
        </div>

        <!-- Day Capacity Summary -->
        <div class="mt-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5 dark:border-white/[0.08] dark:bg-white/[0.03]">
          <div class="flex items-center justify-between font-mono text-[11px] tabular-nums">
            <span>已排 {{ selectedLoad.planned }} / {{ selectedRest ? 0 : GOAL.dailyHours }}h</span>
            <span class="opacity-65">AITOP {{ selectedLoad.aitopLogged }}h · 本地 {{ selectedLoad.localLogged }}h</span>
          </div>
          <div class="relative mt-1.5">
            <Progress :model-value="selectedPct" :accent="selectedAccent" class="!h-1.5" />
            <span v-if="!selectedRest" class="absolute inset-y-0 w-px bg-slate-400/70 dark:bg-white/50" style="left: 80%" />
          </div>
        </div>

        <Button
          variant="primary"
          size="sm"
          icon="i-lucide-arrow-right"
          class="mt-2.5 w-full !h-8 !rounded-lg !text-xs"
          @click="emit('openInWorkspace', selected)"
        >
          在工作台处理这一天
        </Button>
      </div>

      <!-- Agenda Items (Defects vs Tasks Separated) -->
      <div class="flex-1 space-y-3.5 overflow-y-auto p-3.5">
        <div v-if="agendaDefects.length">
          <div class="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-rose-600 dark:text-rose-400">
            <span class="flex items-center gap-1"><i class="i-lucide-bug h-3.5 w-3.5" />缺陷修复</span>
            <span class="font-mono opacity-75">{{ agendaDefects.length }} 条</span>
          </div>
          <div class="space-y-1.5">
            <div
              v-for="d in agendaDefects"
              :key="d.objectId"
              class="group flex cursor-pointer items-center gap-2 rounded-xl border border-rose-200/70 bg-rose-50/60 px-2.5 py-2 transition-colors hover:bg-rose-50 dark:border-rose-500/25 dark:bg-rose-500/10"
              @click="emit('openInWorkspace', selected, d.objectId)"
            >
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5 font-mono text-[10px] opacity-60">
                  <span>{{ d.key }}</span>
                  <span>· {{ d.status }}</span>
                </div>
                <p class="mt-0.5 truncate text-xs font-medium">{{ d.name }}</p>
              </div>
              <span class="shrink-0 font-mono text-[11px] font-semibold opacity-75">{{ d.appetite }}h</span>
              <Tooltip content="在 AITOP 打开原详情页">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  icon="i-lucide-external-link"
                  class="!h-6 !w-6 opacity-50 hover:!opacity-100"
                  @click.stop="emit('openExternal', d.key)"
                />
              </Tooltip>
            </div>
          </div>
        </div>

        <div v-if="agendaTasks.length">
          <div class="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-indigo-600 dark:text-indigo-300">
            <span class="flex items-center gap-1"><i class="i-lucide-check-square h-3.5 w-3.5" />研发任务</span>
            <span class="font-mono opacity-75">{{ agendaTasks.length }} 条</span>
          </div>
          <div class="space-y-1.5">
            <div
              v-for="t in agendaTasks"
              :key="t.objectId"
              class="group flex cursor-pointer items-center gap-2 rounded-xl border border-indigo-200/70 bg-indigo-50/60 px-2.5 py-2 transition-colors hover:bg-indigo-50 dark:border-indigo-500/25 dark:bg-indigo-500/10"
              @click="emit('openInWorkspace', selected, t.objectId)"
            >
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5 font-mono text-[10px] opacity-60">
                  <span>{{ t.key }}</span>
                  <span>· {{ t.status }}</span>
                </div>
                <p class="mt-0.5 truncate text-xs font-medium">{{ t.name }}</p>
              </div>
              <span class="shrink-0 font-mono text-[11px] font-semibold opacity-75">{{ t.appetite }}h</span>
              <Tooltip content="在 AITOP 打开原详情页">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  icon="i-lucide-external-link"
                  class="!h-6 !w-6 opacity-50 hover:!opacity-100"
                  @click.stop="emit('openExternal', t.key)"
                />
              </Tooltip>
            </div>
          </div>
        </div>

        <div v-if="agendaUnplanned.length">
          <div class="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-amber-600 dark:text-amber-400">
            <span class="flex items-center gap-1"><i class="i-lucide-clock h-3.5 w-3.5" />有工时未排期</span>
            <span class="font-mono opacity-75">{{ agendaUnplanned.length }} 条</span>
          </div>
          <div class="space-y-1.5">
            <div
              v-for="u in agendaUnplanned"
              :key="u.objectId"
              class="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-amber-300/80 bg-amber-50/50 px-2.5 py-2 dark:border-amber-500/35 dark:bg-amber-500/10"
              @click="emit('openInWorkspace', selected, u.objectId)"
            >
              <div class="min-w-0 flex-1">
                <div class="font-mono text-[10px] opacity-60">{{ u.key }}</div>
                <p class="mt-0.5 truncate text-xs font-medium">{{ u.name }}</p>
              </div>
              <span class="shrink-0 font-mono text-[11px] font-semibold text-amber-700 dark:text-amber-300">{{ u.logged }}h</span>
              <Tooltip content="在 AITOP 打开原详情页">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  icon="i-lucide-external-link"
                  class="!h-6 !w-6 opacity-50 hover:!opacity-100"
                  @click.stop="emit('openExternal', u.key)"
                />
              </Tooltip>
            </div>
          </div>
        </div>

        <Empty
          v-if="!selectedAgenda.length"
          icon="i-lucide-calendar-check"
          title="当天暂无事项"
          description="可拖动其他日期卡片到此日，或点上方按钮去工作台排期"
        />
      </div>
    </aside>
  </div>
</template>
