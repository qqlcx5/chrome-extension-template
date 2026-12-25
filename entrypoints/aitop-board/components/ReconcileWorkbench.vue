<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import {
  Badge,
  Button,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
  Empty,
  SegmentedControl,
  Textarea,
  Tooltip,
} from '@/components/ui';
import type { AitopItem } from '@/types/aitop';
import { isClosed, isDefect, itemLoggedOn, type DayLoad } from '@/services/aitop/plan';
import { isStatusBlocked, requiredStatus, type ReconcileItem } from '@/services/aitop/writable';
import { GIT_TODAY_CMD, parseCommitMatches } from '../utils/exportText';

export interface WorkbenchCockedItem {
  objectId: string;
  item?: AitopItem;
  nextAction?: string;
}

const props = defineProps<{
  open: boolean;
  todayStr: string;
  todayLoad: DayLoad;
  todayItems: AitopItem[];
  allItems: AitopItem[];
  reconcileRows: ReconcileItem[];
  hoursAvailable: boolean;
  writingAll: boolean;
  batchRunning?: boolean;
  copied?: boolean;
  localHoursOf: (objectId: string) => number;
  cockedItems?: WorkbenchCockedItem[];
}>();

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void;
  (e: 'log', payload: { objectId: string; delta: number }): void;
  (e: 'planToday', objectId: string): void;
  (e: 'planTomorrow', objectId: string): void;
  (e: 'postponeAllUnlogged', objectIds: string[]): void;
  (e: 'writeRow', row: ReconcileItem): void;
  (e: 'transitionAndWriteRow', row: ReconcileItem): void;
  (e: 'batchTransitionAndWrite', rows: ReconcileItem[]): void;
  (e: 'dismissRow', row: ReconcileItem): void;
  (e: 'writeAll'): void;
  (e: 'uncock', objectId: string): void;
  (e: 'uncockAll'): void;
  (e: 'openExternal', key: string): void;
  (e: 'selectItem', objectId: string): void;
  (e: 'copyPending'): void;
  (e: 'copyKeys'): void;
  (e: 'copyAiPrompt'): void;
  (e: 'copyReport'): void;
}>();

const tab = ref<'ledger' | 'commits'>('ledger');
const commitText = ref('');
const copiedCmd = ref(false);

watch(
  () => props.open,
  (val) => {
    if (val) tab.value = 'ledger';
  },
);

const TAB_OPTIONS = computed(() => [
  {
    value: 'ledger',
    label: gapRows.value.length ? `总账对账与收工 (${gapRows.value.length})` : '总账对账与收工',
    icon: 'i-lucide-scale',
  },
  { value: 'commits', label: 'Git 提交辅助填报', icon: 'i-lucide-git-commit-horizontal' },
]);

const itemById = computed(() => new Map(props.allItems.map((i) => [i.objectId, i])));

// 3 Root-Cause Buckets + Separate Closed-Item Residual Drafts
const allGapRows = computed(() => props.reconcileRows.filter((r) => r.gap > 0));
const closedDraftRows = computed(() =>
  allGapRows.value.filter((r) => {
    const item = itemById.value.get(r.objectId);
    return Boolean(item && isClosed(item));
  }),
);
const gapRows = computed(() =>
  allGapRows.value.filter((r) => {
    const item = itemById.value.get(r.objectId);
    return !item || !isClosed(item);
  }),
);
const totalGap = computed(() => Math.round(gapRows.value.reduce((s, r) => s + r.gap, 0) * 10) / 10);

const readyRows = computed(() => gapRows.value.filter((r) => r.check.ok));
const statusBlockedRows = computed(() =>
  gapRows.value.filter((r) => {
    if (r.check.ok) return false;
    const item = itemById.value.get(r.objectId);
    return Boolean(item && isStatusBlocked(item));
  }),
);
const otherBlockedRows = computed(() => {
  const statusIds = new Set(statusBlockedRows.value.map((r) => `${r.date}-${r.objectId}`));
  return gapRows.value.filter((r) => !r.check.ok && !statusIds.has(`${r.date}-${r.objectId}`));
});

function clearAllClosedDrafts() {
  for (const row of closedDraftRows.value) {
    emit('dismissRow', row);
  }
}

const unloggedToday = computed(() =>
  props.todayItems.filter(
    (i) => props.localHoursOf(i.objectId) <= 0 && itemLoggedOn(i, props.todayStr) <= 0,
  ),
);

const commitMatches = computed(() => parseCommitMatches(commitText.value, props.allItems));

async function copyGitCmd() {
  await navigator.clipboard.writeText(GIT_TODAY_CMD);
  copiedCmd.value = true;
  setTimeout(() => (copiedCmd.value = false), 1500);
}
</script>

<template>
  <DialogRoot :open="open" @update:open="emit('update:open', $event)">
    <DialogContent
      class="!flex !max-h-[min(760px,calc(100vh-2rem))] !w-[min(820px,calc(100vw-2rem))] !max-w-none !flex-col !gap-0 !overflow-hidden !border-slate-200 !bg-white !p-0 dark:!border-[#292556] dark:!bg-[#151230]"
    >
      <!-- Header -->
      <header class="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-3.5 dark:border-white/[0.08]">
        <div>
          <DialogTitle class="flex items-center gap-2 text-sm font-semibold">
            <i class="i-lucide-scale h-4 w-4 text-indigo-500" />
            <span>工时对账与每日收工台 · {{ todayStr }}</span>
            <Badge v-if="gapRows.length > 0" variant="warning" class="font-mono !px-2 !py-0 !text-[10px]">
              差 +{{ totalGap }}h ({{ gapRows.length }} 条)
            </Badge>
            <Badge v-else variant="success" class="!px-2 !py-0 !text-[10px]">账目已平</Badge>
          </DialogTitle>
          <DialogDescription class="mt-0.5 text-[11px] opacity-65">
            按根因自动分桶：可直接写回 / 状态受阻一键扭转并写回 / 规则拦截核查
          </DialogDescription>
        </div>
        <DialogClose as-child>
          <Button variant="ghost" size="icon-sm" icon="i-lucide-x" />
        </DialogClose>
      </header>

      <!-- KPI + Tab Bar -->
      <div class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/75 bg-slate-50/80 px-5 py-2 dark:border-white/[0.07] dark:bg-white/[0.02]">
        <SegmentedControl
          :model-value="tab"
          class="!w-auto"
          :options="TAB_OPTIONS"
          @update:model-value="(v) => v && (tab = v as 'ledger' | 'commits')"
        />
        <div class="flex items-center gap-3 font-mono text-[11px] tabular-nums">
          <span class="opacity-75">今日排 <strong>{{ todayLoad.planned }}h</strong></span>
          <span class="text-indigo-600 dark:text-indigo-300">本地 <strong>{{ todayLoad.localLogged }}h</strong></span>
          <span class="text-emerald-600 dark:text-emerald-400">AITOP <strong>{{ todayLoad.aitopLogged }}h</strong></span>
        </div>
      </div>

      <!-- Body -->
      <div class="flex-1 overflow-y-auto p-5">
        <div v-if="tab === 'ledger'" class="space-y-4">
          <p
            v-if="!hoursAvailable"
            class="rounded-xl border border-amber-300/70 bg-amber-50/70 px-3.5 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
          >
            当前尚未拉取到 AITOP 远端工时明细，对账差额可能偏大，建议先同步一次数据。
          </p>

          <!-- Bucket A: Ready to Write Back -->
          <section class="rounded-xl border border-emerald-200/80 bg-emerald-50/35 p-3.5 dark:border-emerald-500/25 dark:bg-emerald-500/[0.05]">
            <div class="mb-2.5 flex items-center justify-between gap-2">
              <div class="flex items-center gap-2 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                <i class="i-lucide-check-circle-2 h-4 w-4 text-emerald-500" />
                <span>可直接写回 AITOP ({{ readyRows.length }} 条)</span>
              </div>
              <div class="flex items-center gap-1.5">
                <Button
                  v-if="gapRows.length > 0"
                  variant="ghost"
                  size="sm"
                  :icon="copied ? 'i-lucide-check' : 'i-lucide-copy'"
                  class="!h-7 !px-2 !text-[11px]"
                  @click="emit('copyPending')"
                >
                  {{ copied ? '已复制明细' : '复制对账单' }}
                </Button>
                <Button
                  v-if="readyRows.length > 0"
                  variant="primary"
                  size="sm"
                  icon="i-lucide-cloud-upload"
                  class="!h-7 !px-3 !text-[11px]"
                  :disabled="writingAll || batchRunning"
                  @click="emit('writeAll')"
                >
                  {{ writingAll ? '批量写回中…' : `一键全部写回 (${readyRows.length})` }}
                </Button>
              </div>
            </div>

            <div v-if="readyRows.length" class="space-y-1.5">
              <div
                v-for="row in readyRows"
                :key="`${row.date}-${row.objectId}`"
                class="flex items-center justify-between gap-3 rounded-lg border border-emerald-200/70 bg-white px-3 py-2 dark:border-white/[0.08] dark:bg-[#171336]"
              >
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                    <span class="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] dark:bg-white/[0.08]">{{ row.date }}</span>
                    <button
                      type="button"
                      class="font-semibold text-indigo-600 hover:underline dark:text-indigo-300"
                      @click="emit('selectItem', row.objectId); emit('update:open', false)"
                    >
                      {{ row.key }}
                    </button>
                    <span class="text-slate-500 dark:text-slate-400">本地 {{ row.local }}h vs AITOP {{ row.remote }}h</span>
                    <Badge variant="success" class="font-mono !px-1.5 !py-0 !text-[10px]">+{{ row.gap }}h</Badge>
                    <Badge v-if="!row.fresh" variant="secondary" class="!px-1 !py-0 !text-[9px]">隔天补记</Badge>
                  </div>
                  <p class="mt-0.5 truncate text-xs font-medium">{{ row.name }}</p>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <Button variant="ghost" size="sm" class="!h-6 !px-1.5 !text-[10px] opacity-65" @click="emit('dismissRow', row)">
                    忽略
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    class="!h-6 !px-2.5 !text-[10px]"
                    :disabled="row.writing || writingAll"
                    @click="emit('writeRow', row)"
                  >
                    {{ row.writing ? '…' : '写回' }}
                  </Button>
                </div>
              </div>
            </div>
            <p v-else class="text-xs opacity-65">暂无待直接写回的差额记录。</p>
          </section>

          <!-- Bucket B: Status-Blocked -> Auto Transition + Write Back Pipeline -->
          <section
            v-if="statusBlockedRows.length > 0"
            class="rounded-xl border border-amber-300/75 bg-amber-50/45 p-3.5 dark:border-amber-500/30 dark:bg-amber-500/[0.06]"
          >
            <div class="mb-2.5 flex items-center justify-between gap-2">
              <div class="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-200">
                <i class="i-lucide-git-branch h-4 w-4 text-amber-500" />
                <span>状态受阻 · 需先扭转再写回 ({{ statusBlockedRows.length }} 条)</span>
              </div>
              <Button
                variant="primary"
                size="sm"
                icon="i-lucide-zap"
                class="!h-7 !px-3 !text-[11px]"
                :disabled="batchRunning || writingAll"
                @click="emit('batchTransitionAndWrite', statusBlockedRows)"
              >
                {{ batchRunning ? '执行中…' : `一键推进并写回 (${statusBlockedRows.length})` }}
              </Button>
            </div>
            <div class="space-y-1.5">
              <div
                v-for="row in statusBlockedRows"
                :key="`${row.date}-${row.objectId}`"
                class="flex items-center justify-between gap-3 rounded-lg border border-amber-200/80 bg-white px-3 py-2 dark:border-amber-500/20 dark:bg-[#171336]"
              >
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                    <span class="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] dark:bg-white/[0.08]">{{ row.date }}</span>
                    <span class="font-semibold">{{ row.key }}</span>
                    <span class="text-amber-700 dark:text-amber-300">
                      {{ itemById.get(row.objectId)?.status }} → {{ itemById.get(row.objectId) ? requiredStatus(itemById.get(row.objectId)!) : '处理中' }}
                    </span>
                    <Badge variant="warning" class="font-mono !px-1.5 !py-0 !text-[10px]">+{{ row.gap }}h</Badge>
                  </div>
                  <p class="mt-0.5 truncate text-xs font-medium">{{ row.name }}</p>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <Button variant="ghost" size="sm" class="!h-6 !px-1.5 !text-[10px] opacity-65" @click="emit('dismissRow', row)">
                    忽略
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    class="!h-6 !border-amber-300 !bg-amber-50 !px-2 !text-[10px] !text-amber-800 dark:!border-amber-500/35 dark:!bg-amber-500/15 dark:!text-amber-200"
                    :disabled="batchRunning || row.writing"
                    @click="emit('transitionAndWriteRow', row)"
                  >
                    扭并写回
                  </Button>
                </div>
              </div>
            </div>
          </section>

          <!-- Bucket C: Other Rule / Permission Blocked -->
          <section
            v-if="otherBlockedRows.length > 0"
            class="rounded-xl border border-rose-200/80 bg-rose-50/40 p-3.5 dark:border-rose-500/25 dark:bg-rose-500/[0.05]"
          >
            <div class="mb-2 flex items-center gap-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
              <i class="i-lucide-shield-alert h-4 w-4 text-rose-500" />
              <span>规则或权限拦截 ({{ otherBlockedRows.length }} 条)</span>
            </div>
            <div class="space-y-1.5">
              <div
                v-for="row in otherBlockedRows"
                :key="`${row.date}-${row.objectId}`"
                class="flex items-center justify-between gap-3 rounded-lg border border-rose-200/70 bg-white px-3 py-2 dark:border-rose-500/20 dark:bg-[#171336]"
              >
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-2 font-mono text-[11px]">
                    <span>{{ row.date }}</span>
                    <span class="font-semibold">{{ row.key }}</span>
                    <span class="text-rose-600 dark:text-rose-400">本地 {{ row.local }}h / AITOP {{ row.remote }}h</span>
                  </div>
                  <p class="mt-0.5 truncate text-xs">{{ row.name }}</p>
                  <p class="mt-0.5 text-[11px] text-rose-600 dark:text-rose-400">{{ row.check.reason }}</p>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <Tooltip content="打开 AITOP 原单处理">
                    <Button variant="ghost" size="icon-sm" icon="i-lucide-external-link" class="!h-6 !w-6" @click="emit('openExternal', row.key)" />
                  </Tooltip>
                  <Button variant="ghost" size="sm" class="!h-6 !px-2 !text-[10px]" @click="emit('dismissRow', row)">
                    忽略差额
                  </Button>
                </div>
              </div>
            </div>
          </section>

          <!-- Bucket C2: Closed / Resolved Residual Local Drafts (never reopen automatically) -->
          <section
            v-if="closedDraftRows.length > 0"
            class="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-white/[0.08] dark:bg-white/[0.02]"
          >
            <div class="mb-2 flex items-center justify-between gap-2">
              <div class="flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
                <i class="i-lucide-archive h-4 w-4 text-slate-400" />
                <span>已完结事项残留草稿 ({{ closedDraftRows.length }} 条 · 不会自动重开)</span>
              </div>
              <Button variant="ghost" size="sm" class="!h-6 !px-2 !text-[10px]" @click="clearAllClosedDrafts">
                一键清理残留
              </Button>
            </div>
            <div class="space-y-1">
              <div
                v-for="row in closedDraftRows"
                :key="`${row.date}-${row.objectId}`"
                class="flex items-center justify-between gap-3 rounded-lg border border-slate-200/60 bg-white/80 px-3 py-1.5 text-[11px] dark:border-white/[0.06] dark:bg-[#171336]/70"
              >
                <div class="min-w-0 flex-1 truncate">
                  <span class="mr-2 font-mono text-[10px] text-slate-400">{{ row.date }}</span>
                  <span class="mr-2 font-mono font-semibold">{{ row.key }}</span>
                  <span class="mr-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-white/[0.08] dark:text-slate-300">
                    {{ itemById.get(row.objectId)?.status }}
                  </span>
                  <span class="text-slate-500 dark:text-slate-400">{{ row.name }}</span>
                </div>
                <div class="flex shrink-0 items-center gap-1.5">
                  <span class="font-mono text-[10px] text-slate-400">+{{ row.gap }}h</span>
                  <Button variant="ghost" size="sm" class="!h-5 !px-1.5 !text-[10px]" @click="emit('dismissRow', row)">
                    清理
                  </Button>
                </div>
              </div>
            </div>
          </section>

          <!-- Bucket D: Today Unlogged Planned Items -->
          <section class="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3.5 dark:border-white/[0.08] dark:bg-white/[0.02]">
            <div class="mb-2 flex items-center justify-between gap-2">
              <span class="flex items-center gap-1.5 text-xs font-semibold">
                <i class="i-lucide-clock h-3.5 w-3.5 text-amber-500" />
                <span>今日已排但未记工时 ({{ unloggedToday.length }})</span>
              </span>
              <Button
                v-if="unloggedToday.length > 0"
                variant="secondary"
                size="sm"
                icon="i-lucide-calendar-arrow-up"
                class="!h-6 !px-2 !text-[10px]"
                @click="emit('postponeAllUnlogged', unloggedToday.map((i) => i.objectId))"
              >
                未记工时全部顺延
              </Button>
            </div>
            <div v-if="unloggedToday.length" class="space-y-1.5">
              <div
                v-for="item in unloggedToday"
                :key="item.objectId"
                class="flex items-center justify-between gap-2 rounded-lg border border-slate-200/70 bg-white px-2.5 py-1.5 dark:border-white/[0.08] dark:bg-[#171336]"
              >
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5 font-mono text-[10px]">
                    <span class="opacity-65">{{ item.key }}</span>
                    <Badge :variant="isDefect(item) ? 'destructive' : 'indigo'" class="!px-1 !py-0 !text-[9px]">
                      {{ item.itemType }}
                    </Badge>
                    <span class="opacity-55">{{ item.status }}</span>
                  </div>
                  <p class="mt-0.5 truncate text-xs font-medium">{{ item.name }}</p>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <Button variant="secondary" size="sm" class="!h-6 !px-1.5 font-mono !text-[10px]" @click="emit('log', { objectId: item.objectId, delta: 0.5 })">+0.5h</Button>
                  <Button variant="secondary" size="sm" class="!h-6 !px-1.5 font-mono !text-[10px]" @click="emit('log', { objectId: item.objectId, delta: 1 })">+1h</Button>
                  <Button variant="ghost" size="sm" class="!h-6 !px-1.5 !text-[10px]" @click="emit('planTomorrow', item.objectId)">明天</Button>
                </div>
              </div>
            </div>
            <p v-else class="text-xs opacity-65">今日已排事项均已记录工时。</p>
          </section>

          <!-- Bucket E: Cocked Strips (if any) -->
          <section
            v-if="cockedItems && cockedItems.length > 0"
            class="rounded-xl border border-amber-300/60 bg-amber-50/40 p-3 dark:border-amber-500/25 dark:bg-amber-500/[0.05]"
          >
            <div class="mb-2 flex items-center justify-between gap-2">
              <span class="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-200">
                <i class="i-lucide-bookmark-check h-3.5 w-3.5 text-amber-500" />
                <span>待续断点待恢复 ({{ cockedItems.length }})</span>
              </span>
              <Button v-if="cockedItems.length > 1" variant="secondary" size="sm" class="!h-6 !px-2 !text-[10px]" @click="emit('uncockAll')">
                全部恢复
              </Button>
            </div>
            <div class="space-y-1.5">
              <div
                v-for="c in cockedItems"
                :key="c.objectId"
                class="flex items-center justify-between gap-2 rounded-lg border border-amber-200/70 bg-white px-2.5 py-1.5 dark:border-amber-500/20 dark:bg-[#171336]"
              >
                <div class="min-w-0 flex-1">
                  <span class="font-mono text-[10px] opacity-65">{{ c.item?.key ?? c.objectId }}</span>
                  <span v-if="c.nextAction" class="ml-2 text-[11px] text-amber-700 dark:text-amber-300">↳ {{ c.nextAction }}</span>
                  <p class="truncate text-xs font-medium">{{ c.item?.name ?? '未知事项' }}</p>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <Button variant="ghost" size="sm" class="!h-6 !px-1.5 !text-[10px]" @click="emit('planTomorrow', c.objectId)">留明天</Button>
                  <Button variant="secondary" size="sm" class="!h-6 !px-2 !text-[10px]" @click="emit('uncock', c.objectId)">恢复</Button>
                </div>
              </div>
            </div>
          </section>
        </div>

        <!-- TAB 2: Git Commit Assisted Time Logging -->
        <div v-else class="space-y-3">
          <div class="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs dark:border-white/[0.08] dark:bg-white/[0.03]">
            <span class="opacity-75">在项目终端运行命令，把今天的提交记录贴到下方自动匹配单号：</span>
            <Button variant="secondary" size="sm" icon="i-lucide-terminal" class="!h-7 shrink-0 !text-[11px]" @click="copyGitCmd">
              {{ copiedCmd ? '已复制命令' : '复制 git 命令' }}
            </Button>
          </div>
          <Textarea v-model="commitText" :rows="5" placeholder="粘贴 git log 输出（含如 application-148-1234 单号），自动识别并快捷记工时…" />
          <div v-if="commitMatches.length" class="space-y-1.5">
            <div
              v-for="m in commitMatches"
              :key="m.key"
              class="flex items-center justify-between gap-2 rounded-lg border border-slate-200/75 bg-white px-3 py-2 dark:border-white/[0.08] dark:bg-[#171336]"
            >
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5 font-mono text-[11px]">
                  <span class="font-semibold text-indigo-600 dark:text-indigo-300">{{ m.key }}</span>
                  <Badge variant="secondary" class="!px-1 !py-0 !text-[9px]">{{ m.commits.length }} 次提交</Badge>
                </div>
                <p class="mt-0.5 truncate text-xs">{{ m.item?.name ?? m.commits[0] }}</p>
              </div>
              <div v-if="m.item" class="flex shrink-0 items-center gap-1">
                <Button variant="secondary" size="sm" class="!h-6 !px-1.5 font-mono !text-[10px]" @click="emit('log', { objectId: m.item.objectId, delta: 0.5 })">+0.5h</Button>
                <Button variant="secondary" size="sm" class="!h-6 !px-1.5 font-mono !text-[10px]" @click="emit('log', { objectId: m.item.objectId, delta: 1 })">+1h</Button>
                <Button variant="ghost" size="sm" class="!h-6 !px-1.5 !text-[10px]" @click="emit('planToday', m.item.objectId)">排今天</Button>
              </div>
            </div>
          </div>
          <Empty
            v-else-if="commitText.trim()"
            icon="i-lucide-search-x"
            title="未识别到已知单号"
            description="请确认提交信息中包含完整的 AITOP 单号"
          />
        </div>
      </div>

      <!-- Footer: Export & Close -->
      <footer class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 bg-slate-50/70 px-5 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.02]">
        <div class="flex flex-wrap items-center gap-1.5">
          <Button variant="secondary" size="sm" icon="i-lucide-copy" class="!h-7 !text-[11px]" @click="emit('copyKeys')">复制 Key</Button>
          <Button variant="secondary" size="sm" icon="i-lucide-file-text" class="!h-7 !text-[11px]" @click="emit('copyReport')">复制日报</Button>
          <Button variant="secondary" size="sm" icon="i-lucide-sparkles" class="!h-7 !text-[11px]" @click="emit('copyAiPrompt')">复制 AI 核查</Button>
        </div>
        <Button variant="secondary" size="sm" @click="emit('update:open', false)">完成</Button>
      </footer>
    </DialogContent>
  </DialogRoot>
</template>
