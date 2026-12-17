<script lang="ts" setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import dayjs from 'dayjs';
import interact from 'interactjs';
import { Badge } from '@/components/ui';
import { lunarLabel } from '@/utils/lunar';
import type { AitopItem, DayItem, PlanEntry } from '@/types/aitop';
import {
  entryEndDate,
  isDefect,
  type DayLoad,
  type MonthCell,
} from '@/services/aitop/plan';
import { GOAL } from '@/services/aitop/goal';

const props = defineProps<{
  cells: MonthCell[];
  loads: Record<string, DayLoad>;
  counts: Record<string, number>;
  gaps: Record<string, number>;
  interrupts: Record<string, number>;
  totals: { planned: number; aitop: number; local: number; gap: number; interrupts: number };
  dayItems: Record<string, DayItem[]>;
  spanEntries: Array<{ item: AitopItem; entry: PlanEntry }>;
  restDays: string[];
  selected: string;
  todayStr: string;
  kindFilter?: 'all' | 'defect' | 'task';
}>();

const emit = defineEmits<{
  (e: 'select', date: string): void;
  (e: 'openDay', date: string): void;
  (e: 'shiftInterval', payload: { objectId: string; startDelta: number; endDelta: number }): void;
  (e: 'openItem', objectId: string): void;
}>();

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const MAX_VISIBLE_LANES = 3;

const rootRef = ref<HTMLElement | null>(null);
let recentlyDraggedAt = 0;

const isToday = (d: string) => d === props.todayStr;
const isSelected = (d: string) => d === props.selected;
const isRest = (d: string) => props.restDays.includes(d);
const load = (d: string) => props.loads[d];

function isWeekend(date: string): boolean {
  const day = dayjs(date).day();
  return day === 0 || day === 6;
}

const defectBarPct = (d: string) => {
  if (isRest(d) || props.kindFilter === 'task') return 0;
  const h = (props.dayItems[d] ?? []).filter((i) => i.planned && i.defect).reduce((s, i) => s + i.appetite, 0);
  return Math.min(100, (h / GOAL.dailyMax) * 100);
};
const taskBarPct = (d: string) => {
  if (isRest(d) || props.kindFilter === 'defect') return 0;
  const used = defectBarPct(d);
  const h = (props.dayItems[d] ?? []).filter((i) => i.planned && !i.defect).reduce((s, i) => s + i.appetite, 0);
  return Math.min(100 - used, (h / GOAL.dailyMax) * 100);
};
const loggedOnlyBarPct = (d: string) => {
  if (isRest(d)) return 0;
  if ((load(d)?.planned ?? 0) > 0) return 0;
  const h = load(d)?.aitopLogged ?? 0;
  return h > 0 ? Math.min(100, (h / GOAL.dailyMax) * 100) : 0;
};

/** 某天有实填工时但未被本地排期横条覆盖的事项（用于历史月份如 11 月展示真实工作记录） */
function loggedOnlyItems(d: string, row: WeekRowData): DayItem[] {
  const col = row.days.findIndex((x) => x.date === d) + 1;
  const hasPlannedBarsOnDay =
    col > 0 && row.visibleBars.some((b) => col >= b.startCol && col < b.startCol + b.spanCols);
  if (hasPlannedBarsOnDay) return [];
  const items = (props.dayItems[d] ?? []).filter((i) => {
    if (props.kindFilter === 'defect' && !i.defect) return false;
    if (props.kindFilter === 'task' && i.defect) return false;
    return !i.planned && i.logged > 0;
  });
  return items;
}

interface MonthBar {
  item: AitopItem;
  entry: PlanEntry;
  defect: boolean;
  startCol: number; // 1..7
  spanCols: number; // 1..7
  contLeft: boolean;
  contRight: boolean;
  lane: number; // 0..n
}

interface WeekRowData {
  key: string;
  days: MonthCell[];
  bars: MonthBar[];
  visibleBars: MonthBar[];
  overflowByDate: Record<string, number>;
}

const filteredSpanEntries = computed(() => {
  if (props.kindFilter === 'defect') return props.spanEntries.filter((e) => isDefect(e.item));
  if (props.kindFilter === 'task') return props.spanEntries.filter((e) => !isDefect(e.item));
  return props.spanEntries;
});

/** 将月网格切分为周行，并在每行用贪心区间排布算法生成 Google/Notion Calendar 风格的连续跨天横条 */
const weekRows = computed<WeekRowData[]>(() => {
  const rows: WeekRowData[] = [];
  for (let w = 0; w < props.cells.length; w += 7) {
    const days = props.cells.slice(w, w + 7);
    if (days.length < 7) continue;
    const weekStart = days[0]!.date;
    const weekEnd = days[6]!.date;

    const intersecting = filteredSpanEntries.value
      .filter(({ entry }) => entry.date <= weekEnd && entryEndDate(entry) >= weekStart)
      .map(({ item, entry }) => {
        const end = entryEndDate(entry);
        const clampedStart = entry.date < weekStart ? weekStart : entry.date;
        const clampedEnd = end > weekEnd ? weekEnd : end;
        const startIdx = Math.max(0, days.findIndex((c) => c.date === clampedStart));
        const endIdx = Math.max(startIdx, days.findIndex((c) => c.date === clampedEnd));
        return {
          item,
          entry,
          defect: isDefect(item),
          startCol: startIdx + 1,
          spanCols: endIdx - startIdx + 1,
          contLeft: entry.date < weekStart,
          contRight: end > weekEnd,
        };
      })
      .sort((a, b) => a.startCol - b.startCol || b.spanCols - a.spanCols);

    // 贪心分配泳道：不重叠的跨天横条共享同一行
    const laneEndCols: number[] = [];
    const bars: MonthBar[] = intersecting.map((bar) => {
      let lane = laneEndCols.findIndex((endCol) => endCol < bar.startCol);
      if (lane === -1) {
        lane = laneEndCols.length;
        laneEndCols.push(bar.startCol + bar.spanCols - 1);
      } else {
        laneEndCols[lane] = bar.startCol + bar.spanCols - 1;
      }
      return { ...bar, lane };
    });

    const visibleBars = bars.filter((b) => b.lane < MAX_VISIBLE_LANES);
    const overflowByDate: Record<string, number> = {};
    for (let i = 0; i < 7; i++) {
      const col = i + 1;
      const hiddenCount = bars.filter(
        (b) => b.lane >= MAX_VISIBLE_LANES && col >= b.startCol && col < b.startCol + b.spanCols,
      ).length;
      if (hiddenCount > 0) overflowByDate[days[i]!.date] = hiddenCount;
    }

    rows.push({
      key: weekStart,
      days,
      bars,
      visibleBars,
      overflowByDate,
    });
  }
  return rows;
});

function handleBarClick(objectId: string) {
  if (Date.now() - recentlyDraggedAt < 220) return;
  emit('openItem', objectId);
}

// interactjs 绑定：支持月视图 2D 拖拽（横向跨天 + 纵向跨周）与左右边缘拖拉伸缩跨度
const boundEls = new Set<HTMLElement>();

function gridMetrics() {
  const root = rootRef.value;
  const colW = Math.max(60, (root?.clientWidth ?? 700) / 7);
  const firstRow = root?.querySelector<HTMLElement>('[data-month-week-row]');
  const rowH = Math.max(96, firstRow?.clientHeight ?? 118);
  return { colW, rowH };
}

function unbindAll() {
  for (const el of boundEls) interact(el).unset();
  boundEls.clear();
}

function bindInteractBars() {
  unbindAll();
  const root = rootRef.value;
  if (!root) return;

  root.querySelectorAll<HTMLElement>('[data-month-bar]').forEach((el) => {
    const objectId = el.dataset.monthBar;
    if (!objectId) return;
    boundEls.add(el);

    let dx = 0;
    let dy = 0;
    let leftDx = 0;
    let rightDx = 0;

    interact(el)
      .draggable({
        ignoreFrom: '.m-handle',
        listeners: {
          start() {
            dx = 0;
            dy = 0;
            el.style.zIndex = '40';
            el.style.opacity = '0.9';
          },
          move(event) {
            dx += event.dx;
            dy += event.dy;
            el.style.transform = `translate(${dx}px, ${dy}px)`;
          },
          end() {
            const { colW, rowH } = gridMetrics();
            const dayDelta = Math.round(dx / colW) + Math.round(dy / rowH) * 7;
            el.style.transform = '';
            el.style.zIndex = '';
            el.style.opacity = '';
            if (Math.abs(dx) > 4 || Math.abs(dy) > 4) recentlyDraggedAt = Date.now();
            if (dayDelta !== 0) {
              emit('shiftInterval', { objectId, startDelta: dayDelta, endDelta: dayDelta });
            }
          },
        },
      })
      .resizable({
        edges: { left: '.m-handle-l', right: '.m-handle-r', top: false, bottom: false },
        listeners: {
          start() {
            leftDx = 0;
            rightDx = 0;
            el.style.zIndex = '40';
          },
          move(event) {
            if (event.edges?.left) {
              leftDx += event.deltaRect.left;
              el.style.transform = `translateX(${leftDx}px)`;
              el.style.width = `${Math.max(28, event.rect.width)}px`;
            } else if (event.edges?.right) {
              rightDx += event.deltaRect.right;
              el.style.width = `${Math.max(28, event.rect.width)}px`;
            }
          },
          end() {
            const { colW } = gridMetrics();
            const startDelta = Math.round(leftDx / colW);
            const endDelta = Math.round(rightDx / colW);
            el.style.transform = '';
            el.style.width = '';
            el.style.zIndex = '';
            if (Math.abs(leftDx) > 4 || Math.abs(rightDx) > 4) recentlyDraggedAt = Date.now();
            if (startDelta !== 0 || endDelta !== 0) {
              emit('shiftInterval', { objectId, startDelta, endDelta });
            }
          },
        },
      });
  });
}

onMounted(() => void nextTick(bindInteractBars));
watch(weekRows, () => void nextTick(bindInteractBars));
onBeforeUnmount(unbindAll);
</script>

<template>
  <div
    ref="rootRef"
    class="flex flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white dark:border-white/[0.08] dark:bg-[#151230]"
  >
    <!-- Sticky Weekday Header -->
    <div class="sticky top-0 z-20 grid shrink-0 grid-cols-7 border-b border-slate-200/80 bg-slate-50/95 text-center text-[11px] font-medium opacity-75 backdrop-blur-xs dark:border-white/[0.07] dark:bg-[#120f29]/95">
      <div v-for="(w, idx) in WEEKDAYS" :key="w" class="py-2" :class="idx >= 5 ? 'opacity-65' : ''">
        {{ w }}
      </div>
    </div>

    <!-- Week Rows (Each row has 7 background day cells + spanning interval bar overlay) -->
    <div class="divide-y divide-slate-200/75 dark:divide-white/[0.08]">
      <div
        v-for="row in weekRows"
        :key="row.key"
        data-month-week-row
        class="relative min-h-[124px]"
      >
        <!-- Layer 1: 7 Day Background Cells -->
        <div class="grid min-h-[124px] grid-cols-7 divide-x divide-slate-200/75 dark:divide-white/[0.08]">
          <div
            v-for="c in row.days"
            :key="c.date"
            class="flex cursor-pointer flex-col justify-between p-1.5 transition-colors"
            :class="[
              isSelected(c.date)
                ? 'bg-indigo-50/75 ring-1 ring-inset ring-indigo-500/60 dark:bg-indigo-500/[0.15]'
                : isWeekend(c.date) || isRest(c.date)
                  ? 'bg-slate-50/85 hover:bg-slate-100/70 dark:bg-[#110e26] dark:hover:bg-[#171334]'
                  : 'bg-white hover:bg-slate-50/70 dark:bg-[#151230] dark:hover:bg-[#1b173c]',
              !c.inMonth ? 'opacity-40' : '',
            ]"
            @click="emit('select', c.date)"
          >
            <!-- Top Row: Day number + lunar + badges -->
            <div class="flex items-center justify-between gap-1">
              <div class="flex min-w-0 items-center gap-1">
                <span
                  class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-bold tabular-nums"
                  :class="isToday(c.date) ? 'bg-indigo-500 text-white' : ''"
                >
                  {{ dayjs(c.date).format('D') }}
                </span>
                <span class="truncate text-[9px] opacity-45">{{ lunarLabel(c.date) }}</span>
              </div>
              <div class="flex shrink-0 items-center gap-0.5">
                <span
                  v-if="interrupts[c.date]"
                  class="h-1.5 w-1.5 rounded-full bg-rose-500"
                  :title="`插单 ${interrupts[c.date]} 次`"
                />
                <span
                  v-if="gaps[c.date] && gaps[c.date]! > 0"
                  class="h-1.5 w-1.5 rounded-full bg-amber-500"
                  :title="`待补登 ${gaps[c.date]}h`"
                />
                <Badge v-if="isRest(c.date)" variant="secondary" class="shrink-0 whitespace-nowrap !px-1 !py-0 !text-[9px]">
                  休
                </Badge>
              </div>
            </div>

            <!-- Spacer reserved for spanning interval bars (or logged-only items on historical months) -->
            <div class="flex h-[68px] flex-col gap-0.5 overflow-hidden pt-0.5">
              <button
                v-for="li in loggedOnlyItems(c.date, row).slice(0, 3)"
                :key="li.objectId"
                type="button"
                class="flex h-5 w-full cursor-pointer items-center gap-1 rounded-md border-0 border-l-2 border-l-emerald-500 bg-emerald-500/12 px-1.5 text-left text-[10px] font-medium text-emerald-800 transition-colors hover:bg-emerald-500/22 dark:bg-emerald-500/20 dark:text-emerald-100"
                :title="`${li.key} ${li.name}（实填 ${li.logged}h）`"
                @click.stop="emit('openItem', li.objectId)"
              >
                <span class="min-w-0 flex-1 truncate">{{ li.name || li.key }}</span>
                <span class="shrink-0 font-mono text-[9px] opacity-75">{{ li.logged }}h</span>
              </button>
            </div>

            <!-- Bottom: Overflow Pill + Dual-Color Stacked Capacity Bar -->
            <div class="shrink-0">
              <div class="mb-0.5 flex items-center justify-between">
                <button
                  v-if="row.overflowByDate[c.date] || loggedOnlyItems(c.date, row).length > 3"
                  type="button"
                  class="inline-flex items-center rounded bg-slate-200/80 px-1 py-0 font-mono text-[9px] font-medium text-slate-700 hover:bg-indigo-500 hover:text-white dark:bg-white/10 dark:text-slate-200"
                  @click.stop="emit('openDay', c.date)"
                >
                  +{{ row.overflowByDate[c.date] || (loggedOnlyItems(c.date, row).length - 3) }} 条
                </button>
                <span v-else />
              </div>

              <div class="relative flex h-1 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/10">
                <div class="h-full bg-rose-500 transition-all duration-200" :style="{ width: `${defectBarPct(c.date)}%` }" />
                <div class="h-full bg-indigo-500 transition-all duration-200" :style="{ width: `${taskBarPct(c.date)}%` }" />
                <div class="h-full bg-emerald-500/80 transition-all duration-200" :style="{ width: `${loggedOnlyBarPct(c.date)}%` }" />
                <span v-if="!isRest(c.date)" class="absolute inset-y-0 w-px bg-slate-500/70 dark:bg-white/50" style="left: 80%" />
              </div>
              <div class="mt-0.5 flex items-center justify-between font-mono text-[9px] tabular-nums opacity-65">
                <span
                  :class="
                    load(c.date)?.over
                      ? 'font-semibold text-rose-600 dark:text-rose-400'
                      : load(c.date)?.stretch
                        ? 'font-semibold text-amber-600 dark:text-amber-400'
                        : ''
                  "
                >
                  排 {{ load(c.date)?.planned ?? 0 }}h
                </span>
                <span>实 {{ load(c.date)?.aitopLogged ?? 0 }}h</span>
              </div>
            </div>
          </div>
        </div>

        <!-- Layer 2: Continuous Spanning Interval Bars Overlay -->
        <div
          v-if="row.visibleBars.length"
          class="pointer-events-none absolute inset-x-0 top-[27px] z-10 grid grid-cols-7 gap-x-1 gap-y-1 px-1"
          style="grid-auto-rows: 20px"
        >
          <div
            v-for="bar in row.visibleBars"
            :key="`${row.key}-${bar.item.objectId}`"
            :data-month-bar="bar.item.objectId"
            class="pointer-events-auto relative flex h-5 cursor-grab touch-none select-none items-center gap-1 px-1.5 text-[10px] font-medium leading-none shadow-2xs transition-colors active:cursor-grabbing"
            :class="[
              bar.defect
                ? 'bg-rose-500/18 text-rose-800 hover:bg-rose-500/28 dark:bg-rose-500/28 dark:text-rose-100'
                : 'bg-indigo-500/18 text-indigo-800 hover:bg-indigo-500/28 dark:bg-indigo-500/28 dark:text-indigo-100',
              bar.contLeft ? 'rounded-l-none' : 'rounded-l-md border-l-2',
              bar.contRight ? 'rounded-r-none' : 'rounded-r-md',
              !bar.contLeft && (bar.defect ? 'border-l-rose-500' : 'border-l-indigo-500'),
            ]"
            :style="{
              gridColumn: `${bar.startCol} / span ${bar.spanCols}`,
              gridRow: bar.lane + 1,
            }"
            :title="`${bar.item.key} ${bar.item.name}（${bar.entry.appetite}h）· 可拖拽跨日/跨周平移或拖拉左右边缘改跨度`"
            @click.stop="handleBarClick(bar.item.objectId)"
          >
            <span class="m-handle m-handle-l absolute bottom-0 left-0 top-0 w-1.5 cursor-ew-resize" />
            <i v-if="bar.contLeft" class="i-lucide-chevron-left h-2.5 w-2.5 shrink-0 opacity-70" />
            <span class="min-w-0 flex-1 truncate">{{ bar.item.name || bar.item.key }}</span>
            <span class="shrink-0 font-mono text-[9px] opacity-70">{{ bar.entry.appetite }}h</span>
            <i v-if="bar.contRight" class="i-lucide-chevron-right h-2.5 w-2.5 shrink-0 opacity-70" />
            <span class="m-handle m-handle-r absolute bottom-0 right-0 top-0 w-1.5 cursor-ew-resize" />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
