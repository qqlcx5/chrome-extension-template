<script lang="ts" setup>
import { computed, reactive, ref, watch } from 'vue';
import dayjs from 'dayjs';
import DOMPurify from 'dompurify';
import { useEventListener } from '@vueuse/core';
import {
  Badge,
  Button,
  Checkbox,
  DropdownMenu,
  Empty,
  HoursInput,
  ImageLightbox,
  Input,
  SegmentedControl,
  Select,
  Skeleton,
  Tooltip,
  type DropdownGroup,
  type LightboxItem,
} from '@/components/ui';
import type { AitopItem } from '@/types/aitop';
import type { DayLoad } from '@/services/aitop/plan';
import { isClosed, isDefect, itemLoggedOn } from '@/services/aitop/plan';
import {
  fetchItemComments,
  fetchItemDetail,
  type AitopComment,
  type AitopItemDetail,
} from '@/services/aitop/source';
import type { WriteCheck } from '@/services/aitop/writable';
import type { BoardEntry, PlannedBoardEntry } from '../composables/useBoardPlan';
import type { CopyFormat } from '../utils/exportText';

type DeskTab = 'today' | 'all' | 'unplanned' | 'transition' | 'pending' | 'done';
type DeskKind = 'all' | 'defect' | 'task';
type DeskSort = 'smart' | 'key_desc' | 'hours_desc' | 'status';

const props = defineProps<{
  popup?: boolean;
  loading?: boolean;
  workspaceKey?: string;
  days: string[];
  weekLoads: Record<string, DayLoad>;
  gapByDate: Record<string, number>;
  restDays: string[];
  selectedDate: string;
  todayStr: string;
  tomorrowStr: string;
  selectedLoad: DayLoad;
  backlogAll: BoardEntry[];
  selectedDefects: PlannedBoardEntry[];
  selectedTasks: PlannedBoardEntry[];
  doneItems: AitopItem[];
  plannedIds: string[];
  planMap: Record<string, { date: string; endDate?: string; appetite?: number }>;
  selectedItemId: string | null;
  writingAll: boolean;
  gapCount?: number;
  batchRunning?: boolean;
  needsTransition: (item: AitopItem) => boolean;
  localHours: (objectId: string) => number;
  localHoursOfDate: (objectId: string, date: string) => number;
  remoteHours: (item: AitopItem) => number;
  writeCheck: (item: AitopItem, date: string, hours: number) => WriteCheck;
  isWriting: (objectId: string, date: string) => boolean;
  byId: Map<string, AitopItem>;
}>();

const emit = defineEmits<{
  (e: 'selectItem', id: string): void;
  (e: 'selectDate', date: string): void;
  (e: 'shiftWeek', delta: number): void;
  (e: 'goToday'): void;
  (e: 'planTo', payload: { objectId: string; date: string }): void;
  (e: 'unplan', objectId: string): void;
  (e: 'log', payload: { objectId: string; delta: number }): void;
  (e: 'setLocalHours', payload: { objectId: string; date: string; hours: number }): void;
  (e: 'write', objectId: string): void;
  (e: 'writeDateHours', payload: { objectId: string; date: string; hours: number }): void;
  (e: 'clearDateHours', payload: { objectId: string; date: string }): void;
  (e: 'transition', item: AitopItem): void;
  (e: 'openExternal', key: string): void;
  (e: 'copyKey', payload: { item: AitopItem; withTitle?: boolean }): void;
  (e: 'writeAll'): void;
  (e: 'refresh'): void;
  (e: 'openBatchTransition', items: AitopItem[]): void;
  (e: 'batchPlanDate', payload: { objectIds: string[]; date: string }): void;
  (e: 'batchLog', payload: { objectIds: string[]; delta: number }): void;
  (e: 'batchWrite', objectIds: string[]): void;
  (e: 'batchCopy', payload: { objectIds: string[]; mode: CopyFormat }): void;
}>();

// Local UI state
const activeDeskTab = ref<DeskTab>('today');
const kindFilter = ref<DeskKind>('all');
const sortBy = ref<DeskSort>('smart');
const searchText = ref('');
const fullTable = ref(false);
const checkedIds = ref<Set<string>>(new Set());
const searchWrapRef = ref<HTMLElement | null>(null);
const workspaceRef = ref<HTMLElement | null>(null);
const inspectorWidthPct = ref(42);
const draggingSplit = ref(false);

// Remote detail & comments cache per objectId
const detailCache = reactive<Record<string, AitopItemDetail | null>>({});
const commentsCache = reactive<Record<string, AitopComment[]>>({});
const detailLoading = reactive<Record<string, boolean>>({});
const detailError = reactive<Record<string, string>>({});

// Global Image Lightbox state
const lightboxOpen = ref(false);
const lightboxImages = ref<LightboxItem[]>([]);
const lightboxIndex = ref(0);

async function ensureDetail(objectId: string) {
  if (!objectId || (detailCache[objectId] !== undefined && commentsCache[objectId] !== undefined) || detailLoading[objectId]) return;
  detailLoading[objectId] = true;
  detailError[objectId] = '';
  try {
    const [dRes, cRes] = await Promise.all([
      fetchItemDetail(objectId),
      fetchItemComments(objectId),
    ]);
    if (dRes.ok && dRes.detail) {
      detailCache[objectId] = dRes.detail;
    } else {
      detailCache[objectId] = null;
      detailError[objectId] = dRes.error ?? '未能读取详细描述';
    }
    commentsCache[objectId] = cRes.ok && cRes.comments ? cRes.comments : [];
  } catch (err) {
    detailCache[objectId] = null;
    commentsCache[objectId] = [];
    detailError[objectId] = err instanceof Error ? err.message : '详情加载失败';
  } finally {
    detailLoading[objectId] = false;
  }
}

function reloadDetail(objectId: string) {
  delete detailCache[objectId];
  delete commentsCache[objectId];
  void ensureDetail(objectId);
}

function extractImagesFromHtml(html: string, fallbackName: string): LightboxItem[] {
  if (!html) return [];
  const tmp = document.createElement('div');
  tmp.innerHTML = html;
  return Array.from(tmp.querySelectorAll('img'))
    .map((img) => ({
      url: img.getAttribute('src') || '',
      name: img.getAttribute('alt') || fallbackName,
    }))
    .filter((it) => !!it.url);
}

function openLightboxWith(url: string, name?: string) {
  const it = selectedItem.value;
  if (!it) return;
  const list: LightboxItem[] = [];
  const seen = new Set<string>();
  const push = (item: LightboxItem) => {
    if (!item.url || seen.has(item.url)) return;
    seen.add(item.url);
    list.push(item);
  };
  for (const img of extractImagesFromHtml(sanitizedDescHtml.value, '描述图片')) push(img);
  for (const att of selectedImageAttachments.value) push({ url: att.url, name: att.name });
  for (const c of selectedComments.value) {
    for (const img of extractImagesFromHtml(c.safeHtml, `${c.author} 评论图片`)) push(img);
  }
  push({ url, name: name || '预览图片' });

  const idx = list.findIndex((x) => x.url === url);
  lightboxImages.value = list;
  lightboxIndex.value = idx >= 0 ? idx : 0;
  lightboxOpen.value = true;
}

function onRichHtmlClick(e: MouseEvent, fallbackName: string) {
  const target = e.target as HTMLElement | null;
  if (target?.tagName === 'IMG') {
    const img = target as HTMLImageElement;
    if (img.src) {
      e.preventDefault();
      openLightboxWith(img.src, img.alt || fallbackName);
    }
  }
}

// Unified deduped item pool
const allItems = computed<AitopItem[]>(() => {
  const seen = new Set<string>();
  const out: AitopItem[] = [];
  const push = (it: AitopItem) => {
    if (!seen.has(it.objectId)) {
      seen.add(it.objectId);
      out.push(it);
    }
  };
  for (const e of props.selectedDefects) push(e.item);
  for (const e of props.selectedTasks) push(e.item);
  for (const e of props.backlogAll) push(e.item);
  for (const it of props.doneItems) push(it);
  return out;
});

function totalHoursOf(it: AitopItem): number {
  const remote = (it.manHours ?? []).reduce((a, r) => a + (Number(r.hours) || 0), 0);
  const local = props.localHours(it.objectId);
  return Math.round(Math.max(remote, it.doneHours ?? 0, local) * 10) / 10;
}

function hasPendingWrite(it: AitopItem): boolean {
  const local = props.localHours(it.objectId);
  const remoteOnSelected = itemLoggedOn(it, props.selectedDate);
  if (local > 0 && local !== remoteOnSelected) return true;
  return false;
}

function plannedDateOf(it: AitopItem): string {
  return props.planMap[it.objectId]?.date ?? '';
}

function matchTab(it: AitopItem, tab: DeskTab): boolean {
  const pDate = plannedDateOf(it);
  if (tab === 'today') return pDate === props.selectedDate;
  if (tab === 'all') return !isClosed(it) || hasPendingWrite(it) || pDate === props.selectedDate;
  if (tab === 'unplanned') return !pDate && !isClosed(it);
  if (tab === 'transition') return props.needsTransition(it) && !isClosed(it);
  if (tab === 'pending') return hasPendingWrite(it);
  if (tab === 'done') return isClosed(it);
  return true;
}

const TABS = computed(() => [
  { id: 'today' as DeskTab, label: '今日待办', count: allItems.value.filter((i) => matchTab(i, 'today')).length },
  { id: 'all' as DeskTab, label: '全部在办', count: allItems.value.filter((i) => matchTab(i, 'all')).length },
  { id: 'unplanned' as DeskTab, label: '待排期', count: allItems.value.filter((i) => matchTab(i, 'unplanned')).length },
  { id: 'transition' as DeskTab, label: '待流转', count: allItems.value.filter((i) => matchTab(i, 'transition')).length },
  { id: 'pending' as DeskTab, label: '待写回', count: allItems.value.filter((i) => matchTab(i, 'pending')).length, warn: true },
  { id: 'done' as DeskTab, label: '已处理', count: allItems.value.filter((i) => matchTab(i, 'done')).length },
]);

const KIND_OPTIONS = [
  { value: 'all', label: '全部' },
  { value: 'defect', label: '缺陷' },
  { value: 'task', label: '任务' },
];

const SORT_OPTIONS = [
  { value: 'smart', label: '智能优先' },
  { value: 'key_desc', label: '单号倒序' },
  { value: 'hours_desc', label: '工时最多' },
  { value: 'status', label: '按状态' },
];

const filteredItems = computed<AitopItem[]>(() => {
  const q = searchText.value.trim().toLowerCase();
  const list = allItems.value.filter((it) => {
    if (!matchTab(it, activeDeskTab.value)) return false;
    if (kindFilter.value === 'defect' && !isDefect(it)) return false;
    if (kindFilter.value === 'task' && isDefect(it)) return false;
    if (q) {
      const hay = `${it.key} ${it.name} ${it.status} ${it.version ?? ''} ${it.defectType ?? ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const statusOrder = (s: string) => {
    if (s.includes('处理中') || s.includes('修复中') || s.includes('开发中')) return 0;
    if (s.includes('待') || s.includes('新建') || s.includes('打开')) return 1;
    return 2;
  };

  if (sortBy.value === 'smart') {
    list.sort((a, b) => {
      const pa = hasPendingWrite(a) ? -1 : 0;
      const pb = hasPendingWrite(b) ? -1 : 0;
      if (pa !== pb) return pa - pb;
      const sa = statusOrder(a.status);
      const sb = statusOrder(b.status);
      if (sa !== sb) return sa - sb;
      return b.key.localeCompare(a.key);
    });
  } else if (sortBy.value === 'key_desc') {
    list.sort((a, b) => b.key.localeCompare(a.key));
  } else if (sortBy.value === 'hours_desc') {
    list.sort((a, b) => totalHoursOf(b) - totalHoursOf(a));
  } else if (sortBy.value === 'status') {
    list.sort((a, b) => statusOrder(a.status) - statusOrder(b.status));
  }
  return list;
});

const selectedItem = computed<AitopItem | null>(() => {
  if (props.selectedItemId) {
    const match = props.byId.get(props.selectedItemId);
    if (match) return match;
  }
  return filteredItems.value[0] ?? null;
});

const selectedDetail = computed<AitopItemDetail | null>(() =>
  selectedItem.value ? detailCache[selectedItem.value.objectId] ?? null : null,
);

const selectedAttachments = computed(() => selectedDetail.value?.attachments ?? []);
const selectedImageAttachments = computed(() => selectedAttachments.value.filter((a) => a.isImage));
const selectedFileAttachments = computed(() => selectedAttachments.value.filter((a) => !a.isImage));

const selectedComments = computed(() => {
  const it = selectedItem.value;
  if (!it) return [];
  const raw = commentsCache[it.objectId] ?? [];
  return raw.map((c) => ({
    ...c,
    safeHtml: DOMPurify.sanitize(c.contentHtml || '', { ADD_ATTR: ['target', 'rel'] }),
    formattedTime: c.createdAt ? dayjs(c.createdAt).format('YYYY-MM-DD HH:mm') : '',
  }));
});

const sanitizedDescHtml = computed(() => {
  const raw = selectedDetail.value?.descriptionHtml ?? '';
  if (!raw.trim()) return '';
  return DOMPurify.sanitize(raw, {
    ADD_ATTR: ['target', 'rel'],
  });
});

watch(
  () => selectedItem.value?.objectId,
  (id) => {
    if (id) void ensureDetail(id);
  },
  { immediate: true },
);

// Daily work hour rows combining remote AITOP records + selected date local log
interface HourRow {
  date: string;
  local: number;
  remote: number;
  effective: number;
  pending: boolean;
}

const selectedHourRows = computed<HourRow[]>(() => {
  const it = selectedItem.value;
  if (!it) return [];
  const dates = new Set<string>();
  for (const r of it.manHours ?? []) {
    if (r.workDate) dates.add(r.workDate.slice(0, 10));
  }
  const localSel = props.localHoursOfDate(it.objectId, props.selectedDate);
  if (localSel > 0) dates.add(props.selectedDate);

  return [...dates]
    .sort((a, b) => b.localeCompare(a))
    .map((date) => {
      const local = props.localHoursOfDate(it.objectId, date);
      const remote = itemLoggedOn(it, date);
      const pending = local > 0 && local !== remote;
      return {
        date,
        local,
        remote,
        effective: pending ? local : remote,
        pending,
      };
    });
});

const todayLoggedTotal = computed(() =>
  Math.round(Math.max(props.selectedLoad.aitopLogged, props.selectedLoad.localLogged) * 10) / 10,
);

const filteredTotalHours = computed(() =>
  Math.round(filteredItems.value.reduce((a, it) => a + totalHoursOf(it), 0) * 10) / 10,
);

// Selection helpers
const allChecked = computed(
  () => filteredItems.value.length > 0 && filteredItems.value.every((i) => checkedIds.value.has(i.objectId)),
);

function toggleAllChecked() {
  const next = new Set(checkedIds.value);
  if (allChecked.value) {
    for (const i of filteredItems.value) next.delete(i.objectId);
  } else {
    for (const i of filteredItems.value) next.add(i.objectId);
  }
  checkedIds.value = next;
}

function toggleChecked(id: string) {
  const next = new Set(checkedIds.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  checkedIds.value = next;
}

function clearChecked() {
  checkedIds.value = new Set();
}

const checkedItemsList = computed<AitopItem[]>(() =>
  [...checkedIds.value].map((id) => props.byId.get(id)).filter((x): x is AitopItem => !!x),
);

function statusPillClass(it: AitopItem): string {
  if (isClosed(it)) return 'bg-emerald-500/12 text-emerald-700 ring-emerald-500/20 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-400/25';
  if (props.needsTransition(it)) return 'bg-sky-500/12 text-sky-700 ring-sky-500/20 dark:bg-sky-500/15 dark:text-sky-300 dark:ring-sky-400/25';
  return 'bg-amber-500/12 text-amber-700 ring-amber-500/20 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-400/25';
}

function planLabelOf(it: AitopItem): { text: string; tone: 'today' | 'other' | 'none' } {
  const d = plannedDateOf(it);
  if (!d) return { text: '未排期', tone: 'none' };
  if (d === props.todayStr) return { text: '今天', tone: 'today' };
  if (d === props.tomorrowStr) return { text: '明天', tone: 'other' };
  return { text: dayjs(d).format('M/D'), tone: 'other' };
}

function dayLabel(date: string): string {
  if (date === props.todayStr) return '今天';
  const map = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return map[dayjs(date).day()] ?? '';
}

function selectRow(it: AitopItem) {
  emit('selectItem', it.objectId);
  if (fullTable.value) fullTable.value = false;
}

const planDropdownGroups = computed<DropdownGroup[]>(() => {
  const it = selectedItem.value;
  if (!it) return [];
  return [
    {
      actions: [
        { label: '排入今天', icon: 'i-lucide-calendar-check', onSelect: () => emit('planTo', { objectId: it.objectId, date: props.todayStr }) },
        { label: '排入明天', icon: 'i-lucide-calendar-plus', onSelect: () => emit('planTo', { objectId: it.objectId, date: props.tomorrowStr }) },
        { label: `排入当前日 (${dayjs(props.selectedDate).format('M/D')})`, icon: 'i-lucide-calendar', onSelect: () => emit('planTo', { objectId: it.objectId, date: props.selectedDate }) },
      ],
    },
    ...(plannedDateOf(it)
      ? [{ actions: [{ label: '移出排期', icon: 'i-lucide-calendar-off', onSelect: () => emit('unplan', it.objectId) }] }]
      : []),
  ];
});

// Resizable splitter
function startSplitDrag(e: MouseEvent) {
  draggingSplit.value = true;
  e.preventDefault();
}

useEventListener(window, 'mousemove', (e: MouseEvent) => {
  if (!draggingSplit.value || !workspaceRef.value) return;
  const rect = workspaceRef.value.getBoundingClientRect();
  const rightPx = rect.right - e.clientX;
  inspectorWidthPct.value = Math.max(28, Math.min(60, (rightPx / rect.width) * 100));
});

useEventListener(window, 'mouseup', () => {
  draggingSplit.value = false;
});

// Keyboard shortcuts
useEventListener(window, 'keydown', (e: KeyboardEvent) => {
  const target = e.target as HTMLElement | null;
  const inInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable;
  if (e.key === '/' && !inInput && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const inp = searchWrapRef.value?.querySelector('input');
    if (inp) {
      e.preventDefault();
      inp.focus();
      inp.select();
    }
    return;
  }
  if (e.key === 'Escape' && !inInput && checkedIds.value.size) {
    clearChecked();
    return;
  }
  if (inInput || e.ctrlKey || e.metaKey || e.altKey) return;

  const list = filteredItems.value;
  if (!list.length) return;
  const curIdx = selectedItem.value ? list.findIndex((i) => i.objectId === selectedItem.value?.objectId) : -1;
  const cur = curIdx >= 0 ? list[curIdx] : null;

  if (e.key === 'ArrowDown' || e.key === 'j') {
    e.preventDefault();
    const next = list[Math.min(list.length - 1, curIdx + 1)];
    if (next) emit('selectItem', next.objectId);
  } else if (e.key === 'ArrowUp' || e.key === 'k') {
    e.preventDefault();
    const prev = list[Math.max(0, curIdx - 1)];
    if (prev) emit('selectItem', prev.objectId);
  } else if (e.key === 'c' && cur) {
    emit('copyKey', { item: cur });
  } else if (e.key === 'e' && cur) {
    emit('log', { objectId: cur.objectId, delta: 0.5 });
  } else if (e.key === 'x' && cur) {
    toggleChecked(cur.objectId);
  }
});

function copyDescText() {
  const html = selectedDetail.value?.descriptionHtml ?? '';
  const tmp = document.createElement('div');
  tmp.innerHTML = html;
  const text = (tmp.textContent ?? tmp.innerText ?? '').trim();
  if (!text) return;
  void navigator.clipboard?.writeText(text);
}

function copyAiPrompt(it: AitopItem) {
  emit('batchCopy', { objectIds: [it.objectId], mode: 'ai' });
}

const metadataFields = computed(() => {
  const it = selectedItem.value;
  const d = selectedDetail.value;
  if (!it) return [];
  return [
    { k: '所属系统', v: d?.belongSystem || '-' },
    { k: '缺陷类型', v: it.defectType || d?.taskType || '-' },
    { k: '严重程度', v: it.severity || '-' },
    { k: '修复版本', v: d?.fixVersion || '-', mono: true },
    { k: '所属版本', v: it.version || d?.version || '-', mono: true },
    { k: '迭代', v: d?.sprint || '-', mono: true },
    { k: '缺陷来源', v: d?.defectSource || '-' },
    { k: '环境', v: d?.environment || '-', mono: true },
    { k: '发生概率', v: d?.probability || '-' },
    { k: '发现方式', v: d?.discoveryMode || '-' },
    { k: '测试阶段', v: d?.testPhase || '-' },
    { k: '解决方案', v: d?.solution || '-' },
    { k: '计划开始', v: it.planStart?.slice(0, 10) || '-', mono: true },
    { k: '计划结束', v: it.planEnd?.slice(0, 10) || '-', mono: true },
    { k: '实际开始', v: it.actualStart?.slice(0, 10) || '-', mono: true },
    { k: '实际结束', v: it.actualEnd?.slice(0, 10) || '-', mono: true },
    { k: '修复人', v: d?.repairUser || d?.assignee || '-' },
    { k: '验收人', v: d?.verifier || d?.owner || '-' },
    { k: '创建人', v: d?.createdBy || '-' },
    { k: '重开次数', v: String(d?.reopenNumber ?? 0), mono: true },
  ];
});
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#f5f5f7] text-[#1d1d1f] dark:bg-[#0b0c10] dark:text-[#f5f5f7]">
    <!-- ===== 1. Single Translucent Apple-Style Topbar ===== -->
    <header class="flex h-12 shrink-0 items-center gap-3 border-b border-black/[0.06] bg-white/80 px-4 backdrop-blur-xl dark:border-white/[0.08] dark:bg-[#14151c]/80">
      <!-- Underline View Tabs -->
      <nav class="flex h-full min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]" aria-label="专注台视图">
        <button
          v-for="t in TABS"
          :key="t.id"
          type="button"
          class="relative flex h-full shrink-0 items-center gap-1.5 whitespace-nowrap border-0 bg-transparent px-2.5 text-[13px] transition-colors"
          :class="
            activeDeskTab === t.id
              ? 'font-semibold text-[#007aff] dark:text-[#409cff]'
              : 'font-medium text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100'
          "
          @click="activeDeskTab = t.id"
        >
          <span>{{ t.label }}</span>
          <span
            class="rounded-full px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums"
            :class="
              t.warn && t.count > 0
                ? 'bg-amber-500/15 font-semibold text-amber-700 dark:text-amber-300'
                : activeDeskTab === t.id
                  ? 'bg-[#007aff]/12 font-semibold text-[#007aff] dark:bg-[#0a84ff]/20 dark:text-[#5ac8fa]'
                  : 'bg-black/[0.045] text-neutral-500 dark:bg-white/[0.08] dark:text-neutral-400'
            "
          >
            {{ t.count }}
          </span>
          <span
            v-if="activeDeskTab === t.id"
            class="absolute bottom-0 left-2.5 right-2.5 h-[2px] rounded-t-full bg-[#007aff] dark:bg-[#0a84ff]"
          />
        </button>
      </nav>

      <!-- Right Controls -->
      <div class="ml-auto flex shrink-0 items-center gap-2">
        <div ref="searchWrapRef" class="w-[180px] sm:w-[220px]">
          <Input
            v-model="searchText"
            icon="i-lucide-search"
            placeholder="搜单号 / 标题 / 版本 (/)"
            clearable
            class="!h-8 !rounded-xl !border-black/[0.07] !bg-black/[0.035] !text-[12px] dark:!border-white/[0.09] dark:!bg-white/[0.06]"
          />
        </div>

        <!-- Today Load Capsule -->
        <div
          class="hidden h-8 items-center gap-2 rounded-xl border border-black/[0.06] bg-white/90 px-2.5 text-[11.5px] shadow-[0_1px_2px_rgba(0,0,0,0.03)] xl:flex dark:border-white/[0.08] dark:bg-white/[0.05]"
          title="当前日期已记工时 / 8h 目标"
        >
          <span class="font-mono font-semibold tabular-nums text-neutral-700 dark:text-neutral-200">
            {{ todayLoggedTotal }} / 8h
          </span>
          <span class="h-1.5 w-11 overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/[0.12]">
            <span
              class="block h-full rounded-full bg-[#007aff] transition-all duration-300 dark:bg-[#0a84ff]"
              :style="{ width: `${Math.min(100, (todayLoggedTotal / 8) * 100)}%` }"
            />
          </span>
        </div>

        <Tooltip :content="fullTable ? '切回左右分栏' : '展开全宽表格'">
          <Button
            :variant="fullTable ? 'primary' : 'ghost'"
            size="icon-sm"
            :icon="fullTable ? 'i-lucide-columns-2' : 'i-lucide-maximize-2'"
            class="!h-8 !w-8 !rounded-xl"
            @click="fullTable = !fullTable"
          />
        </Tooltip>

        <Tooltip content="同步 AITOP 最新数据">
          <Button
            variant="ghost"
            size="icon-sm"
            icon="i-lucide-refresh-cw"
            class="!h-8 !w-8 !rounded-xl"
            :class="loading ? '[&_i]:animate-spin' : ''"
            :disabled="loading"
            @click="emit('refresh')"
          />
        </Tooltip>
      </div>
    </header>

    <!-- ===== 2. Ultra-Clean Subbar (Type Segmented + 7-Day Selector + Sort) ===== -->
    <div class="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-black/[0.05] bg-[#f5f5f7]/90 px-4 dark:border-white/[0.06] dark:bg-[#0f1016]/90">
      <div class="flex min-w-0 items-center gap-2.5 overflow-x-auto [scrollbar-width:none]">
        <SegmentedControl
          v-model="kindFilter"
          :options="KIND_OPTIONS"
          class="!h-[30px] !w-[164px] shrink-0"
        />

        <span class="h-4 w-px shrink-0 bg-black/[0.08] dark:bg-white/[0.1]" />

        <div class="flex items-center gap-1">
          <Button variant="ghost" size="icon-sm" icon="i-lucide-chevron-left" class="!h-7 !w-7 !rounded-lg" @click="emit('shiftWeek', -1)" />
          <button
            v-for="d in days"
            :key="d"
            type="button"
            class="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-[11.5px] transition-all"
            :class="[
              selectedDate === d
                ? 'bg-white font-semibold text-[#007aff] shadow-[0_1px_3px_rgba(0,0,0,0.08)] ring-1 ring-black/[0.05] dark:bg-white/[0.12] dark:text-[#409cff] dark:ring-white/[0.08]'
                : 'text-neutral-500 hover:bg-black/[0.04] hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-white/[0.06] dark:hover:text-neutral-100',
              restDays.includes(d) && selectedDate !== d ? 'opacity-50' : '',
            ]"
            @click="emit('selectDate', d); activeDeskTab = 'today'"
          >
            <span>{{ dayLabel(d) }}</span>
            <span class="font-mono text-[10.5px] opacity-70">{{ dayjs(d).format('M/D') }}</span>
            <span v-if="(gapByDate[d] ?? 0) > 0" class="h-1.5 w-1.5 rounded-full bg-amber-500" />
          </button>
          <Button variant="ghost" size="icon-sm" icon="i-lucide-chevron-right" class="!h-7 !w-7 !rounded-lg" @click="emit('shiftWeek', 1)" />
        </div>
      </div>

      <div class="flex shrink-0 items-center gap-2">
        <div class="w-[116px]">
          <Select
            v-model="sortBy"
            :options="SORT_OPTIONS"
            trigger-class="!h-7 !rounded-lg !border-black/[0.07] !bg-white !px-2.5 !text-[11.5px] dark:!border-white/[0.09] dark:!bg-white/[0.06]"
          />
        </div>

        <Button
          v-if="(gapCount ?? 0) > 0"
          variant="secondary"
          size="sm"
          icon="i-lucide-cloud-upload"
          class="!h-7 !rounded-lg !border-amber-300/80 !bg-amber-50 !px-2.5 !text-[11.5px] !font-semibold !text-amber-700 hover:!bg-amber-100 dark:!border-amber-500/35 dark:!bg-amber-500/15 dark:!text-amber-300"
          :disabled="writingAll"
          @click="emit('writeAll')"
        >
          写回 {{ gapCount }} 条
        </Button>
      </div>
    </div>

    <!-- ===== 3. Resizable Master-Detail Workspace ===== -->
    <div ref="workspaceRef" class="relative flex min-h-0 flex-1 overflow-hidden">
      <!-- Left: Clean Crisp Wide Table -->
      <section class="relative flex min-h-0 min-w-[380px] flex-1 flex-col bg-white dark:bg-[#111218]">
        <div class="min-h-0 flex-1 overflow-auto pb-20">
          <table v-if="filteredItems.length" class="w-full table-fixed border-collapse">
            <thead class="sticky top-0 z-10 bg-[#fafafa]/95 backdrop-blur-md shadow-[inset_0_-1px_0_rgba(0,0,0,0.06)] dark:bg-[#161820]/95 dark:shadow-[inset_0_-1px_0_rgba(255,255,255,0.07)]">
              <tr class="h-9 text-left text-[11px] font-semibold tracking-wide text-neutral-500 dark:text-neutral-400">
                <th class="w-10 px-2.5 text-center">
                  <Checkbox :model-value="allChecked" class="!h-4 !w-4 !rounded-[5px]" @update:model-value="toggleAllChecked" />
                </th>
                <th class="min-w-[240px] px-2.5">标题</th>
                <th class="w-[178px] px-2.5">单号</th>
                <th class="w-[86px] px-2.5">状态</th>
                <th class="hidden w-[72px] px-2.5 xl:table-cell">排期</th>
                <th class="w-[92px] px-3 text-right">工时</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="it in filteredItems"
                :key="it.objectId"
                class="group cursor-pointer border-b border-black/[0.045] transition-colors dark:border-white/[0.05]"
                :class="[
                  selectedItem?.objectId === it.objectId
                    ? 'bg-[#007aff]/[0.065] dark:bg-[#0a84ff]/[0.14]'
                    : checkedIds.has(it.objectId)
                      ? 'bg-[#007aff]/[0.04] dark:bg-[#0a84ff]/[0.08]'
                      : 'hover:bg-black/[0.024] dark:hover:bg-white/[0.035]',
                ]"
                @click="selectRow(it)"
              >
                <td
                  class="px-2.5 text-center align-middle"
                  :class="selectedItem?.objectId === it.objectId ? 'shadow-[inset_3px_0_0_#007aff] dark:shadow-[inset_3px_0_0_#0a84ff]' : ''"
                  @click.stop="toggleChecked(it.objectId)"
                >
                  <Checkbox
                    :model-value="checkedIds.has(it.objectId)"
                    class="!h-4 !w-4 !rounded-[5px] transition-opacity"
                    :class="checkedIds.size > 0 || checkedIds.has(it.objectId) ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'"
                  />
                </td>

                <td class="px-2.5 py-2.5 align-middle">
                  <div class="flex items-start gap-2">
                    <span
                      class="mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px]"
                      :class="isDefect(it) ? 'bg-rose-500/12 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300' : 'bg-[#007aff]/12 text-[#007aff] dark:bg-[#0a84ff]/20 dark:text-[#5ac8fa]'"
                    >
                      <i :class="isDefect(it) ? 'i-lucide-bug' : 'i-lucide-check-square'" class="h-3 w-3" />
                    </span>

                    <div class="min-w-0 flex-1">
                      <p
                        class="line-clamp-2 text-[13px] leading-[1.42]"
                        :class="selectedItem?.objectId === it.objectId ? 'font-semibold text-[#1d1d1f] dark:text-white' : 'font-medium text-neutral-800 dark:text-neutral-200'"
                      >
                        {{ it.name }}
                      </p>
                      <div class="mt-0.5 flex items-center gap-1.5 text-[11px] text-neutral-400 dark:text-neutral-500">
                        <span v-if="it.version">{{ it.version }}</span>
                        <span v-if="it.version && it.defectType">·</span>
                        <span v-if="it.defectType">{{ it.defectType }}</span>
                        <span v-if="it.severity === '致命' || it.severity === '严重'" class="font-semibold text-rose-600 dark:text-rose-400">
                          · {{ it.severity }}
                        </span>
                      </div>
                    </div>

                    <!-- Subtle Hover Quick Actions -->
                    <div class="hidden shrink-0 items-center gap-0.5 rounded-lg border border-black/[0.06] bg-white/95 p-0.5 shadow-sm backdrop-blur-sm group-hover:inline-flex dark:border-white/[0.1] dark:bg-[#1e202b]">
                      <Tooltip content="复制单号 (C)">
                        <button
                          type="button"
                          class="flex h-6 w-6 items-center justify-center rounded-md text-neutral-500 hover:bg-black/[0.05] hover:text-[#007aff] dark:text-neutral-400 dark:hover:bg-white/[0.08]"
                          @click.stop="emit('copyKey', { item: it })"
                        >
                          <i class="i-lucide-copy h-3 w-3" />
                        </button>
                      </Tooltip>
                      <Tooltip :content="selectedDate > todayStr ? '不能登记超过今天的工时' : '今日记 +0.5h (E)'">
                        <button
                          type="button"
                          :disabled="selectedDate > todayStr"
                          class="flex h-6 items-center rounded-md px-1.5 font-mono text-[10.5px] font-semibold text-neutral-600 hover:bg-black/[0.05] hover:text-[#007aff] disabled:cursor-not-allowed disabled:opacity-35 dark:text-neutral-300 dark:hover:bg-white/[0.08]"
                          @click.stop="emit('log', { objectId: it.objectId, delta: 0.5 })"
                        >
                          +0.5
                        </button>
                      </Tooltip>
                    </div>
                  </div>
                </td>

                <td class="w-[178px] px-2.5 align-middle">
                  <button
                    type="button"
                    class="whitespace-nowrap rounded-md px-1.5 py-0.5 font-mono text-[11.5px] tracking-[-0.01em] text-neutral-500 transition-colors hover:bg-[#007aff]/10 hover:text-[#007aff] dark:text-neutral-400 dark:hover:bg-[#0a84ff]/20 dark:hover:text-[#5ac8fa]"
                    title="点击复制单号"
                    @click.stop="emit('copyKey', { item: it })"
                  >
                    {{ it.key }}
                  </button>
                </td>

                <td class="px-2.5 align-middle">
                  <span
                    class="inline-flex h-[22px] items-center rounded-md px-2 text-[11px] font-semibold ring-1 ring-inset"
                    :class="statusPillClass(it)"
                  >
                    {{ it.status }}
                  </span>
                </td>

                <td class="hidden px-2.5 align-middle xl:table-cell">
                  <span
                    class="text-[11.5px]"
                    :class="
                      planLabelOf(it).tone === 'today'
                        ? 'font-semibold text-[#007aff] dark:text-[#409cff]'
                        : planLabelOf(it).tone === 'none'
                          ? 'text-neutral-300 dark:text-neutral-600'
                          : 'text-neutral-500 dark:text-neutral-400'
                    "
                  >
                    {{ planLabelOf(it).text }}
                  </span>
                </td>

                <td class="px-3 text-right align-middle">
                  <span class="inline-flex items-center justify-end gap-1 font-mono text-[12px] tabular-nums">
                    <span
                      v-if="hasPendingWrite(it)"
                      class="h-1.5 w-1.5 rounded-full bg-amber-500"
                      title="有本地工时待写回 AITOP"
                    />
                    <span :class="totalHoursOf(it) > 0 ? 'font-semibold text-neutral-900 dark:text-white' : 'text-neutral-300 dark:text-neutral-600'">
                      {{ totalHoursOf(it) }}h
                    </span>
                    <span v-if="it.planHours" class="text-[10.5px] text-neutral-400">/{{ it.planHours }}</span>
                  </span>
                </td>
              </tr>
            </tbody>
          </table>

          <Empty
            v-else
            icon="i-lucide-inbox"
            title="当前视图没有匹配的事项"
            description="试试切换上方标签页，或清空搜索关键词"
            class="py-16"
          >
            <template #action>
              <Button variant="secondary" size="sm" @click="searchText = ''; kindFilter = 'all'; activeDeskTab = 'all'">
                查看全部在办
              </Button>
            </template>
          </Empty>
        </div>

        <!-- Subtle Footer Status Bar -->
        <div class="flex h-7 shrink-0 items-center justify-between border-t border-black/[0.05] bg-[#fafafa] px-3.5 text-[11px] text-neutral-400 dark:border-white/[0.06] dark:bg-[#14151c] dark:text-neutral-500">
          <span>共 {{ filteredItems.length }} 条 · 累计工时 {{ filteredTotalHours }}h</span>
          <div class="hidden items-center gap-3 sm:flex">
            <span><kbd class="rounded border border-black/10 bg-white px-1 font-mono text-[10px] dark:border-white/15 dark:bg-white/5">↑↓</kbd> 切换</span>
            <span><kbd class="rounded border border-black/10 bg-white px-1 font-mono text-[10px] dark:border-white/15 dark:bg-white/5">C</kbd> 复制</span>
            <span><kbd class="rounded border border-black/10 bg-white px-1 font-mono text-[10px] dark:border-white/15 dark:bg-white/5">E</kbd> +0.5h</span>
            <span><kbd class="rounded border border-black/10 bg-white px-1 font-mono text-[10px] dark:border-white/15 dark:bg-white/5">X</kbd> 勾选</span>
            <span><kbd class="rounded border border-black/10 bg-white px-1 font-mono text-[10px] dark:border-white/15 dark:bg-white/5">/</kbd> 搜索</span>
          </div>
        </div>

        <!-- Floating Apple-Style Batch Bar -->
        <div
          v-if="checkedIds.size > 0"
          class="absolute bottom-9 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-2xl border border-white/15 bg-[#1d1d1f]/92 px-3 py-1.5 text-white shadow-[0_12px_32px_rgba(0,0,0,0.28)] backdrop-blur-xl dark:border-black/10 dark:bg-white/92 dark:text-[#1d1d1f]"
        >
          <span class="mr-1 text-[12px] font-semibold">已选 {{ checkedIds.size }} 项</span>
          <span class="h-4 w-px bg-white/20 dark:bg-black/15" />
          <button type="button" class="rounded-lg bg-white/12 px-2.5 py-1 text-[11.5px] font-medium hover:bg-white/22 dark:bg-black/8 dark:hover:bg-black/15" @click="emit('batchPlanDate', { objectIds: [...checkedIds], date: todayStr })">排入今天</button>
          <button type="button" class="rounded-lg bg-white/12 px-2.5 py-1 text-[11.5px] font-medium hover:bg-white/22 dark:bg-black/8 dark:hover:bg-black/15" @click="emit('batchPlanDate', { objectIds: [...checkedIds], date: tomorrowStr })">排入明天</button>
          <button type="button" class="rounded-lg bg-white/12 px-2.5 py-1 text-[11.5px] font-medium hover:bg-white/22 dark:bg-black/8 dark:hover:bg-black/15" @click="emit('openBatchTransition', checkedItemsList)">批量流转</button>
          <button type="button" class="rounded-lg bg-white/12 px-2.5 py-1 text-[11.5px] font-medium hover:bg-white/22 dark:bg-black/8 dark:hover:bg-black/15" @click="emit('batchLog', { objectIds: [...checkedIds], delta: 0.5 })">+0.5h</button>
          <button type="button" class="rounded-lg bg-[#007aff] px-2.5 py-1 text-[11.5px] font-semibold text-white hover:bg-[#0066d6]" @click="emit('batchWrite', [...checkedIds])">写回 AITOP</button>
          <button type="button" class="rounded-lg bg-white/12 px-2.5 py-1 text-[11.5px] font-medium hover:bg-white/22 dark:bg-black/8 dark:hover:bg-black/15" @click="emit('batchCopy', { objectIds: [...checkedIds], mode: 'keys' })">复制 Key</button>
          <button type="button" class="rounded-lg px-2 py-1 text-[11.5px] opacity-75 hover:opacity-100" @click="clearChecked">取消</button>
        </div>
      </section>

      <!-- Draggable Splitter -->
      <div
        v-if="!fullTable"
        class="w-[5px] shrink-0 cursor-col-resize border-l border-black/[0.06] bg-transparent transition-colors hover:border-[#007aff] hover:bg-[#007aff]/10 dark:border-white/[0.08]"
        :class="draggingSplit ? '!border-[#007aff] !bg-[#007aff]/15' : ''"
        title="拖拽调整分栏宽度"
        @mousedown="startSplitDrag"
      />

      <!-- Right: Apple-HIG Persistent Detail Inspector -->
      <aside
        v-if="!fullTable"
        class="flex min-h-0 min-w-[360px] shrink-0 flex-col bg-[#f5f5f7] dark:bg-[#0d0e14]"
        :style="{ flex: `0 0 ${inspectorWidthPct}%` }"
      >
        <template v-if="selectedItem">
          <!-- Pinned Frosted Action Header -->
          <div class="shrink-0 border-b border-black/[0.06] bg-white/90 px-5 pb-3.5 pt-4 backdrop-blur-xl dark:border-white/[0.08] dark:bg-[#14151c]/90">
            <div class="mb-2 flex items-center justify-between gap-2">
              <div class="flex min-w-0 items-center gap-2">
                <span
                  class="flex h-5 w-5 shrink-0 items-center justify-center rounded-md"
                  :class="isDefect(selectedItem) ? 'bg-rose-500/12 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300' : 'bg-[#007aff]/12 text-[#007aff] dark:bg-[#0a84ff]/20 dark:text-[#5ac8fa]'"
                >
                  <i :class="isDefect(selectedItem) ? 'i-lucide-bug' : 'i-lucide-check-square'" class="h-3.5 w-3.5" />
                </span>
                <button
                  type="button"
                  class="rounded-md border border-[#007aff]/20 bg-[#007aff]/8 px-2 py-0.5 font-mono text-[11.5px] font-semibold text-[#007aff] transition-colors hover:bg-[#007aff]/15 dark:border-[#0a84ff]/30 dark:bg-[#0a84ff]/15 dark:text-[#5ac8fa]"
                  @click="emit('copyKey', { item: selectedItem })"
                >
                  {{ selectedItem.key }}
                </button>
                <Badge v-if="selectedItem.severity" :variant="selectedItem.severity === '致命' ? 'destructive' : selectedItem.severity === '严重' ? 'warning' : 'secondary'" class="!px-1.5 !py-0 !text-[10.5px]">
                  {{ selectedItem.severity }}
                </Badge>
              </div>

              <div class="flex shrink-0 items-center gap-1">
                <Button variant="ghost" size="sm" icon="i-lucide-sparkles" class="!h-7 !rounded-lg !px-2 !text-[11.5px]" @click="copyAiPrompt(selectedItem)">
                  AI 核查
                </Button>
                <Tooltip content="在 AITOP 打开原页面">
                  <Button variant="ghost" size="icon-sm" icon="i-lucide-external-link" class="!h-7 !w-7 !rounded-lg" @click="emit('openExternal', selectedItem.key)" />
                </Tooltip>
              </div>
            </div>

            <h2 class="mb-3 text-[15.5px] font-semibold leading-[1.45] tracking-[-0.01em] text-[#1d1d1f] dark:text-white">
              {{ selectedItem.name }}
            </h2>

            <!-- One-Click Action Strip -->
            <div class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                class="inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[11.5px] font-semibold ring-1 ring-inset transition-all active:scale-[0.98]"
                :class="statusPillClass(selectedItem)"
                title="点击流转状态"
                @click="emit('transition', selectedItem)"
              >
                <span>{{ selectedItem.status }}</span>
                <i class="i-lucide-arrow-right-left h-3 w-3 opacity-70" />
              </button>

              <!-- Global HoursInput (0.1 precision, blocked for future dates) -->
              <HoursInput
                :model-value="localHours(selectedItem.objectId) || itemLoggedOn(selectedItem, selectedDate)"
                size="sm"
                :step="0.1"
                :max="12"
                :disabled="selectedDate > todayStr"
                :title="selectedDate > todayStr ? '不能登记超过今天的工时' : undefined"
                aria-label="当日工时"
                class="!h-7"
                @update:model-value="(h) => emit('setLocalHours', { objectId: selectedItem!.objectId, date: selectedDate, hours: h })"
              />

              <Button
                :variant="hasPendingWrite(selectedItem) ? 'primary' : 'secondary'"
                size="sm"
                icon="i-lucide-cloud-upload"
                class="!h-7 !rounded-lg !px-2.5 !text-[11.5px]"
                :class="hasPendingWrite(selectedItem) ? '!bg-amber-500 hover:!bg-amber-600 !border-amber-500 !text-white' : ''"
                :disabled="isWriting(selectedItem.objectId, selectedDate)"
                @click="emit('write', selectedItem.objectId)"
              >
                {{ hasPendingWrite(selectedItem) ? '写回 AITOP' : '已同步' }}
              </Button>

              <div class="ml-auto">
                <DropdownMenu :groups="planDropdownGroups" align="end">
                  <template #trigger>
                    <Button variant="ghost" size="sm" icon="i-lucide-calendar" class="!h-7 !rounded-lg !px-2 !text-[11.5px]">
                      {{ planLabelOf(selectedItem).text }}
                    </Button>
                  </template>
                </DropdownMenu>
              </div>
            </div>
          </div>

          <!-- Apple-HIG Inset Grouped Scrollable Body -->
          <div class="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 pb-10">
            <!-- Section 1: Defect Description -->
            <section class="rounded-2xl border border-black/[0.05] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-white/[0.07] dark:bg-[#14151c]">
              <div class="mb-2.5 flex items-center justify-between">
                <h3 class="flex items-center gap-1.5 text-[12px] font-semibold text-neutral-900 dark:text-neutral-100">
                  <i class="i-lucide-file-text h-3.5 w-3.5 text-neutral-400" />
                  <span>{{ isDefect(selectedItem) ? '缺陷描述' : '任务说明' }}</span>
                </h3>
                <div class="flex items-center gap-1">
                  <Button v-if="sanitizedDescHtml" variant="ghost" size="sm" class="!h-6 !px-2 !text-[11px]" @click="copyDescText">
                    复制全文
                  </Button>
                  <Button variant="ghost" size="icon-sm" icon="i-lucide-rotate-cw" class="!h-6 !w-6" title="重新拉取详情" @click="reloadDetail(selectedItem.objectId)" />
                </div>
              </div>

              <div v-if="detailLoading[selectedItem.objectId]" class="space-y-2">
                <Skeleton class="h-4 w-3/4 rounded-md" />
                <Skeleton class="h-4 w-full rounded-md" />
                <Skeleton class="h-4 w-5/6 rounded-md" />
              </div>
              <div
                v-else-if="sanitizedDescHtml"
                class="desk-desc text-[12.5px] leading-[1.7] text-neutral-700 dark:text-neutral-300"
                @click="onRichHtmlClick($event, '描述图片')"
                v-html="sanitizedDescHtml"
              />
              <p v-else class="text-[12px] text-neutral-400">
                {{ detailError[selectedItem.objectId] || '暂无详细描述内容' }}
              </p>
            </section>

            <!-- Section 1.5: Attachments (Image Gallery + Files) -->
            <section
              v-if="selectedAttachments.length"
              class="rounded-2xl border border-black/[0.05] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-white/[0.07] dark:bg-[#14151c]"
            >
              <div class="mb-2.5 flex items-center justify-between">
                <h3 class="flex items-center gap-1.5 text-[12px] font-semibold text-neutral-900 dark:text-neutral-100">
                  <i class="i-lucide-paperclip h-3.5 w-3.5 text-neutral-400" />
                  <span>附件与截图 ({{ selectedAttachments.length }})</span>
                </h3>
              </div>

              <div v-if="selectedImageAttachments.length" class="mb-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                <div
                  v-for="att in selectedImageAttachments"
                  :key="att.uid"
                  class="group relative overflow-hidden rounded-xl border border-black/[0.06] bg-neutral-100/70 transition-all hover:border-[#007aff]/50 dark:border-white/[0.1] dark:bg-white/[0.04]"
                >
                  <button
                    type="button"
                    class="block w-full cursor-zoom-in text-left focus:outline-none"
                    @click="openLightboxWith(att.url, att.name)"
                  >
                    <img
                      :src="att.url"
                      :alt="att.name"
                      loading="lazy"
                      class="h-28 w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                    />
                  </button>
                  <div class="flex items-center justify-between gap-1.5 border-t border-black/[0.05] bg-white/95 px-2 py-1 text-[10.5px] dark:border-white/[0.07] dark:bg-[#1a1c26]/95">
                    <span class="truncate font-medium" :title="att.name">{{ att.name }}</span>
                    <a
                      :href="att.url"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="shrink-0 text-[#007aff] opacity-75 hover:opacity-100 dark:text-[#5ac8fa]"
                      title="在新标签打开原图"
                      @click.stop
                    >
                      <i class="i-lucide-external-link h-3 w-3" />
                    </a>
                  </div>
                </div>
              </div>

              <div v-if="selectedFileAttachments.length" class="space-y-1.5">
                <a
                  v-for="att in selectedFileAttachments"
                  :key="att.uid"
                  :href="att.url"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="flex items-center justify-between gap-2 rounded-xl border border-black/[0.06] bg-black/[0.02] px-3 py-2 text-[12px] transition-colors hover:border-[#007aff]/40 hover:bg-[#007aff]/[0.05] dark:border-white/[0.08] dark:bg-white/[0.03]"
                >
                  <div class="flex min-w-0 items-center gap-2">
                    <i class="i-lucide-file-down h-4 w-4 shrink-0 text-[#007aff] dark:text-[#5ac8fa]" />
                    <span class="truncate font-medium" :title="att.name">{{ att.name }}</span>
                    <Badge v-if="att.ext" variant="secondary" class="!px-1.5 !py-0 font-mono !text-[9.5px] uppercase">
                      {{ att.ext }}
                    </Badge>
                  </div>
                  <span class="flex shrink-0 items-center gap-1 text-[11px] text-[#007aff] dark:text-[#5ac8fa]">
                    <span>打开</span>
                    <i class="i-lucide-external-link h-3 w-3" />
                  </span>
                </a>
              </div>
            </section>

            <!-- Section 2: Daily Hours Breakdown -->
            <section class="rounded-2xl border border-black/[0.05] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-white/[0.07] dark:bg-[#14151c]">
              <div class="mb-2.5 flex items-center justify-between">
                <h3 class="flex items-center gap-1.5 text-[12px] font-semibold text-neutral-900 dark:text-neutral-100">
                  <i class="i-lucide-clock h-3.5 w-3.5 text-neutral-400" />
                  <span>完成用时（按日登记）</span>
                </h3>
                <Button variant="secondary" size="sm" icon="i-lucide-plus" class="!h-6 !rounded-lg !px-2 !text-[11px]" @click="emit('log', { objectId: selectedItem.objectId, delta: 0.5 })">
                  登记今日
                </Button>
              </div>

              <div class="mb-2 flex items-center justify-between rounded-xl bg-black/[0.025] px-3 py-2 text-[12px] dark:bg-white/[0.04]">
                <span class="text-neutral-500 dark:text-neutral-400">总完成时间 / 计划用时</span>
                <span class="font-mono tabular-nums">
                  <b class="text-[13px] text-neutral-900 dark:text-white">{{ totalHoursOf(selectedItem) }}h</b>
                  <span class="ml-1 text-neutral-400">/ {{ selectedItem.planHours ?? '-' }}h</span>
                </span>
              </div>

              <div v-if="selectedHourRows.length" class="divide-y divide-black/[0.05] overflow-hidden rounded-xl border border-black/[0.06] dark:divide-white/[0.06] dark:border-white/[0.08]">
                <div v-for="r in selectedHourRows" :key="r.date" class="flex items-center justify-between gap-2 px-3 py-2 text-[12px]">
                  <span class="font-mono text-neutral-700 dark:text-neutral-300">{{ r.date }}</span>
                  <div class="flex items-center gap-2">
                    <span
                      class="rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold"
                      :class="r.pending ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'"
                    >
                      {{ r.pending ? '待写回' : '已写回' }}
                    </span>
                    <HoursInput
                      :model-value="r.effective"
                      size="sm"
                      :step="0.1"
                      :max="12"
                      :show-unit="false"
                      aria-label="当日工时"
                      @update:model-value="(h) => emit('setLocalHours', { objectId: selectedItem!.objectId, date: r.date, hours: h })"
                    />
                    <span class="text-[11px] text-neutral-400">小时</span>
                    <Tooltip v-if="r.pending" content="写回当天工时">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        icon="i-lucide-cloud-upload"
                        class="!h-6 !w-6 !text-amber-600"
                        :disabled="isWriting(selectedItem.objectId, r.date)"
                        @click="emit('writeDateHours', { objectId: selectedItem.objectId, date: r.date, hours: r.local })"
                      />
                    </Tooltip>
                  </div>
                </div>
              </div>
              <p v-else class="py-2 text-center text-[11.5px] text-neutral-400">暂未登记工时，点击上方 +0.5h 或「登记今日」</p>
            </section>

            <!-- Section 3: Clean 2-Column Metadata Grid -->
            <section class="rounded-2xl border border-black/[0.05] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-white/[0.07] dark:bg-[#14151c]">
              <h3 class="mb-2 flex items-center gap-1.5 text-[12px] font-semibold text-neutral-900 dark:text-neutral-100">
                <i class="i-lucide-layout-grid h-3.5 w-3.5 text-neutral-400" />
                <span>基础属性与排期</span>
              </h3>
              <div class="grid grid-cols-1 gap-x-5 sm:grid-cols-2">
                <div
                  v-for="f in metadataFields"
                  :key="f.k"
                  class="grid grid-cols-[68px_minmax(0,1fr)] items-baseline gap-2 border-b border-black/[0.045] py-1.5 text-[12px] dark:border-white/[0.05]"
                >
                  <span class="truncate text-neutral-400 dark:text-neutral-500">{{ f.k }}</span>
                  <span
                    class="truncate font-medium text-neutral-800 dark:text-neutral-200"
                    :class="f.mono ? 'font-mono text-[11.5px]' : ''"
                    :title="f.v"
                  >
                    {{ f.v }}
                  </span>
                </div>
              </div>
            </section>

            <!-- Section 4: AITOP Comments (with image click-to-zoom) -->
            <section class="rounded-2xl border border-black/[0.05] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-white/[0.07] dark:bg-[#14151c]">
              <div class="mb-2.5 flex items-center justify-between">
                <h3 class="flex items-center gap-1.5 text-[12px] font-semibold text-neutral-900 dark:text-neutral-100">
                  <i class="i-lucide-message-square-text h-3.5 w-3.5 text-neutral-400" />
                  <span>AITOP 评论 ({{ selectedComments.length }})</span>
                </h3>
                <Button variant="ghost" size="icon-sm" icon="i-lucide-rotate-cw" class="!h-6 !w-6" title="刷新评论" @click="reloadDetail(selectedItem.objectId)" />
              </div>

              <div v-if="detailLoading[selectedItem.objectId]" class="space-y-2.5">
                <Skeleton class="h-12 w-full rounded-xl" />
                <Skeleton class="h-10 w-5/6 rounded-xl" />
              </div>

              <div v-else-if="selectedComments.length" class="space-y-2.5">
                <div
                  v-for="c in selectedComments"
                  :key="c.objectId"
                  class="rounded-xl border border-black/[0.05] bg-black/[0.018] p-3 dark:border-white/[0.06] dark:bg-white/[0.03]"
                >
                  <div class="mb-1.5 flex items-center justify-between gap-2">
                    <div class="flex min-w-0 items-center gap-2">
                      <span class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#007aff]/15 text-[10px] font-bold text-[#007aff] dark:bg-[#0a84ff]/25 dark:text-[#5ac8fa]">
                        {{ (c.author || '?').slice(0, 1) }}
                      </span>
                      <span class="truncate text-[12px] font-semibold text-neutral-800 dark:text-neutral-100">{{ c.author || '未知' }}</span>
                    </div>
                    <span class="shrink-0 font-mono text-[10.5px] text-neutral-400">{{ c.formattedTime }}</span>
                  </div>
                  <div
                    class="desk-desc pl-7 text-[12.5px] leading-[1.65] text-neutral-700 dark:text-neutral-300"
                    @click="onRichHtmlClick($event, `${c.author} 评论图片`)"
                    v-html="c.safeHtml"
                  />
                </div>
              </div>

              <p v-else class="py-2 text-center text-[11.5px] text-neutral-400">暂无评论</p>
            </section>
          </div>
        </template>

        <Empty v-else icon="i-lucide-panel-right" title="选择左侧一条事项" description="查看完整缺陷描述、按日工时明细与快捷流转操作" class="m-auto" />
      </aside>
    </div>

    <ImageLightbox
      v-model:open="lightboxOpen"
      v-model:index="lightboxIndex"
      :images="lightboxImages"
    />
  </div>
</template>

<style scoped>
.desk-desc :deep(p) {
  margin: 0 0 6px;
}
.desk-desc :deep(img) {
  max-width: 100%;
  border-radius: 10px;
  border: 1px solid rgba(0, 0, 0, 0.08);
  margin: 6px 0;
  cursor: zoom-in;
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}
.desk-desc :deep(img:hover) {
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12);
}
.desk-desc :deep(a) {
  color: #007aff;
  text-decoration: underline;
}
.desk-desc :deep(ol),
.desk-desc :deep(ul) {
  padding-left: 1.25rem;
  margin: 4px 0 8px;
}
</style>
