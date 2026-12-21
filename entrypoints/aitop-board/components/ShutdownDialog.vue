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
} from '@/components/ui';
import type { AitopItem } from '@/types/aitop';
import { isDefect, itemLoggedOn, type DayLoad } from '@/services/aitop/plan';
import type { ReconcileItem } from '@/services/aitop/writable';
import { GIT_TODAY_CMD, parseCommitMatches } from '../utils/exportText';

export interface ShutdownCockedItem {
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
  writingAll: boolean;
  localHoursOf: (objectId: string) => number;
  cockedItems?: ShutdownCockedItem[];
}>();

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void;
  (e: 'log', payload: { objectId: string; delta: number }): void;
  (e: 'planToday', objectId: string): void;
  (e: 'planTomorrow', objectId: string): void;
  (e: 'postponeAllUnlogged', objectIds: string[]): void;
  (e: 'transition', item: AitopItem): void;
  (e: 'writeRow', row: ReconcileItem): void;
  (e: 'dismissRow', row: ReconcileItem): void;
  (e: 'writeAll'): void;
  (e: 'uncock', objectId: string): void;
  (e: 'uncockAll'): void;
  (e: 'copyKeys'): void;
  (e: 'copyAiPrompt'): void;
  (e: 'copyReport'): void;
}>();

const tab = ref<'summary' | 'commits'>('summary');
const commitText = ref('');
const copiedCmd = ref(false);

watch(
  () => props.open,
  (val) => {
    if (val) tab.value = 'summary';
  },
);

const TAB_OPTIONS = [
  { value: 'summary', label: '今日核对与批量写回', icon: 'i-lucide-sunset' },
  { value: 'commits', label: 'Git 提交辅助填报', icon: 'i-lucide-git-commit-horizontal' },
];

const itemById = computed(() => new Map(props.allItems.map((i) => [i.objectId, i])));
const gapRows = computed(() => props.reconcileRows.filter((r) => r.gap > 0));
const writableRows = computed(() => gapRows.value.filter((r) => r.check.ok));
const totalGap = computed(() => Math.round(gapRows.value.reduce((s, r) => s + r.gap, 0) * 10) / 10);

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
      class="!flex !max-h-[min(680px,calc(100vh-2rem))] !w-[min(660px,calc(100vw-2rem))] !max-w-none !flex-col !gap-0 !overflow-hidden !border-slate-200 !bg-white !p-0 dark:!border-[#292556] dark:!bg-[#151230]"
    >
      <!-- Header -->
      <header class="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-3 dark:border-white/[0.08]">
        <div>
          <DialogTitle class="flex items-center gap-2 text-sm font-semibold">
            <i class="i-lucide-sunset h-4 w-4 text-amber-500" />
            <span>每日收工与批量写回 · {{ todayStr }}</span>
          </DialogTitle>
          <DialogDescription class="mt-0.5 text-[11px] opacity-60">
            补记今日未登工时或顺延明天 → 批量写回 AITOP → 一键复制日报
          </DialogDescription>
        </div>
        <DialogClose as-child>
          <Button variant="ghost" size="icon-sm" icon="i-lucide-x" />
        </DialogClose>
      </header>

      <!-- Tab Switcher + Today Metrics -->
      <div class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/75 bg-slate-50/75 px-4 py-2 dark:border-white/[0.07] dark:bg-white/[0.02]">
        <SegmentedControl
          :model-value="tab"
          class="!w-auto"
          :options="TAB_OPTIONS"
          @update:model-value="(v) => v && (tab = v as 'summary' | 'commits')"
        />
        <div class="flex items-center gap-2 font-mono text-[11px] opacity-75 tabular-nums">
          <span>已排 {{ todayLoad.planned }}h</span>
          <span>· 本地 {{ todayLoad.localLogged }}h</span>
          <span>· AITOP {{ todayLoad.aitopLogged }}h</span>
        </div>
      </div>

      <!-- Body -->
      <div class="flex-1 overflow-y-auto p-4">
        <div v-if="tab === 'summary'" class="space-y-3.5">
          <!-- 0. Cocked Strips (only shown when present) -->
          <section
            v-if="cockedItems && cockedItems.length > 0"
            class="rounded-xl border border-amber-300/70 bg-amber-50/50 p-3 dark:border-amber-500/30 dark:bg-amber-500/[0.07]"
          >
            <div class="mb-2 flex items-center justify-between gap-2">
              <span class="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-200">
                <i class="i-lucide-bookmark-check h-3.5 w-3.5 text-amber-500" />
                <span>歪斜锚点待归位 ({{ cockedItems.length }})</span>
              </span>
              <Button
                v-if="cockedItems.length > 1"
                variant="secondary"
                size="sm"
                icon="i-lucide-check-check"
                class="!h-6 !rounded-md !px-2 !text-[10px]"
                @click="emit('uncockAll')"
              >
                全部归位
              </Button>
            </div>
            <div class="space-y-1.5">
              <div
                v-for="c in cockedItems"
                :key="c.objectId"
                class="flex items-center justify-between gap-2 rounded-lg border border-amber-200/70 bg-white px-2.5 py-1.5 dark:border-amber-500/20 dark:bg-[#161333]"
              >
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5 font-mono text-[10px]">
                    <span class="opacity-65">{{ c.item?.key ?? c.objectId }}</span>
                    <span v-if="c.nextAction" class="truncate font-sans text-amber-700 dark:text-amber-300">
                      ↳ {{ c.nextAction }}
                    </span>
                  </div>
                  <p class="mt-0.5 truncate text-xs font-medium">{{ c.item?.name ?? '未知事项' }}</p>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    class="!h-6 !px-1.5 !text-[10px]"
                    @click="emit('planTomorrow', c.objectId)"
                  >
                    留明天
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    class="!h-6 !px-2 !text-[10px]"
                    @click="emit('uncock', c.objectId)"
                  >
                    归位
                  </Button>
                </div>
              </div>
            </div>
          </section>

          <!-- 1. Today unlogged items -->
          <section class="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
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
                class="!h-6 !rounded-md !px-2 !text-[10px]"
                @click="emit('postponeAllUnlogged', unloggedToday.map((i) => i.objectId))"
              >
                全部顺延明天
              </Button>
            </div>

            <div v-if="unloggedToday.length" class="space-y-1.5">
              <div
                v-for="item in unloggedToday"
                :key="item.objectId"
                class="flex items-center justify-between gap-2 rounded-lg border border-slate-200/70 bg-white px-2.5 py-1.5 dark:border-white/[0.08] dark:bg-[#161333]"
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
                  <Button
                    variant="secondary"
                    size="sm"
                    class="!h-6 !px-1.5 font-mono !text-[10px]"
                    @click="emit('log', { objectId: item.objectId, delta: 0.5 })"
                  >
                    +0.5h
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    class="!h-6 !px-1.5 font-mono !text-[10px]"
                    @click="emit('log', { objectId: item.objectId, delta: 1 })"
                  >
                    +1h
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    class="!h-6 !px-1.5 !text-[10px]"
                    @click="emit('planTomorrow', item.objectId)"
                  >
                    明天
                  </Button>
                </div>
              </div>
            </div>
            <p v-else class="text-xs text-emerald-600 dark:text-emerald-400">
              今日已排事项均已记录工时。
            </p>
          </section>

          <!-- 2. Pending writeback reconciliation -->
          <section class="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
            <div class="mb-2 flex items-center justify-between gap-2">
              <span class="flex items-center gap-1.5 text-xs font-semibold">
                <i class="i-lucide-cloud-upload h-3.5 w-3.5 text-indigo-500" />
                <span>待写回 AITOP ({{ gapRows.length }} 条 · 差 {{ totalGap }}h)</span>
              </span>
              <Button
                v-if="writableRows.length > 0"
                variant="primary"
                size="sm"
                icon="i-lucide-cloud-upload"
                class="!h-6 !rounded-md !px-2.5 !text-[10px]"
                :disabled="writingAll"
                @click="emit('writeAll')"
              >
                {{ writingAll ? '写回中…' : `全部写回 (${writableRows.length})` }}
              </Button>
            </div>

            <div v-if="gapRows.length" class="space-y-1.5">
              <div
                v-for="row in gapRows"
                :key="`${row.date}-${row.objectId}`"
                class="flex items-center justify-between gap-2 rounded-lg border border-slate-200/70 bg-white px-2.5 py-1.5 dark:border-white/[0.08] dark:bg-[#161333]"
              >
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                    <span class="opacity-60">{{ row.date }}</span>
                    <span class="font-semibold">{{ row.key }}</span>
                    <span class="text-amber-600 dark:text-amber-400">
                      本地 {{ row.local }}h / AITOP {{ row.remote }}h (差 +{{ row.gap }}h)
                    </span>
                  </div>
                  <p class="mt-0.5 truncate text-xs">{{ row.name }}</p>
                  <p v-if="!row.check.ok" class="mt-0.5 text-[10px] text-rose-500">
                    {{ row.check.reason }}
                  </p>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <Button
                    v-if="!row.check.ok && itemById.get(row.objectId)"
                    variant="secondary"
                    size="sm"
                    class="!h-6 !border-amber-300/80 !bg-amber-50 !px-1.5 !text-[10px] !text-amber-700 dark:!border-amber-500/35 dark:!bg-amber-500/15 dark:!text-amber-300"
                    @click="emit('transition', itemById.get(row.objectId)!)"
                  >
                    扭状态
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    class="!h-6 !px-1.5 !text-[10px] opacity-70"
                    @click="emit('dismissRow', row)"
                  >
                    忽略
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    class="!h-6 !px-2 !text-[10px]"
                    :disabled="!row.check.ok || row.writing"
                    @click="emit('writeRow', row)"
                  >
                    {{ row.writing ? '…' : '写回' }}
                  </Button>
                </div>
              </div>
            </div>
            <p v-else class="text-xs text-emerald-600 dark:text-emerald-400">
              本地工时与 AITOP 已完全对齐。
            </p>
          </section>

          <!-- 3. Export actions -->
          <section class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
            <span class="text-xs font-semibold">一键导出今日成果</span>
            <div class="flex flex-wrap items-center gap-1.5">
              <Button variant="secondary" size="sm" icon="i-lucide-copy" class="!h-7 !text-[11px]" @click="emit('copyKeys')">
                复制 Key 清单
              </Button>
              <Button variant="secondary" size="sm" icon="i-lucide-file-text" class="!h-7 !text-[11px]" @click="emit('copyReport')">
                复制今日日报
              </Button>
              <Button variant="secondary" size="sm" icon="i-lucide-sparkles" class="!h-7 !text-[11px]" @click="emit('copyAiPrompt')">
                复制 AI 核查
              </Button>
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
          <Textarea
            v-model="commitText"
            :rows="5"
            placeholder="粘贴 git log 输出（含如 ANTA-12345 单号），自动识别并快捷记工时…"
          />
          <div v-if="commitMatches.length" class="space-y-1.5">
            <div
              v-for="m in commitMatches"
              :key="m.key"
              class="flex items-center justify-between gap-2 rounded-lg border border-slate-200/75 bg-white px-3 py-2 dark:border-white/[0.08] dark:bg-[#161333]"
            >
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5 font-mono text-[11px]">
                  <span class="font-semibold text-indigo-600 dark:text-indigo-300">{{ m.key }}</span>
                  <Badge variant="secondary" class="!px-1 !py-0 !text-[9px]">{{ m.commits.length }} 次提交</Badge>
                </div>
                <p class="mt-0.5 truncate text-xs">{{ m.item?.name ?? m.commits[0] }}</p>
              </div>
              <div v-if="m.item" class="flex shrink-0 items-center gap-1">
                <Button variant="secondary" size="sm" class="!h-6 !px-1.5 font-mono !text-[10px]" @click="emit('log', { objectId: m.item.objectId, delta: 0.5 })">
                  +0.5h
                </Button>
                <Button variant="secondary" size="sm" class="!h-6 !px-1.5 font-mono !text-[10px]" @click="emit('log', { objectId: m.item.objectId, delta: 1 })">
                  +1h
                </Button>
                <Button variant="ghost" size="sm" class="!h-6 !px-1.5 !text-[10px]" @click="emit('planToday', m.item.objectId)">
                  排今天
                </Button>
              </div>
            </div>
          </div>
          <Empty
            v-else-if="commitText.trim()"
            icon="i-lucide-search-x"
            title="未识别到已知单号"
            description="请确认提交信息中包含完整的 AITOP 单号（如 ANTA-12345）"
          />
        </div>
      </div>

      <footer class="flex shrink-0 items-center justify-end gap-2 border-t border-slate-200/80 px-4 py-2.5 dark:border-white/[0.08]">
        <Button variant="secondary" size="sm" @click="emit('update:open', false)">完成</Button>
      </footer>
    </DialogContent>
  </DialogRoot>
</template>
