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
  ifThen?: string;
}

export interface ShutdownAgingItem {
  item: AitopItem;
  agingDays: number;
  severityLabel: string;
  rootCauseLabel: string;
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
  agingItems?: ShutdownAgingItem[];
  sealedToday?: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void;
  (e: 'log', payload: { objectId: string; delta: number }): void;
  (e: 'planToday', objectId: string): void;
  (e: 'planTomorrow', objectId: string): void;
  (e: 'transition', item: AitopItem): void;
  (e: 'writeRow', row: ReconcileItem): void;
  (e: 'dismissRow', row: ReconcileItem): void;
  (e: 'writeAll'): void;
  (e: 'uncock', objectId: string): void;
  (e: 'uncockAll'): void;
  (e: 'sealDay'): void;
  (e: 'copyKeys'): void;
  (e: 'copyAiPrompt'): void;
  (e: 'copyReport'): void;
}>();

const tab = ref<'ritual' | 'commits'>('ritual');
const commitText = ref('');
const copiedCmd = ref(false);
const keptForTomorrowIds = ref<Set<string>>(new Set());

watch(
  () => props.open,
  (val) => {
    if (val) {
      tab.value = 'ritual';
    }
  },
);

const TAB_OPTIONS = [
  { value: 'ritual', label: '10 秒 3 步收口', icon: 'i-lucide-sunset' },
  { value: 'commits', label: 'Git 提交辅助填报', icon: 'i-lucide-git-commit-horizontal' },
];

const cockedList = computed(() => props.cockedItems ?? []);
const agingList = computed(() => props.agingItems ?? []);

const gapRows = computed(() => props.reconcileRows.filter((r) => r.gap > 0));
const writableRows = computed(() => gapRows.value.filter((r) => r.check.ok));
const totalGap = computed(() => Math.round(gapRows.value.reduce((s, r) => s + r.gap, 0) * 10) / 10);

const unloggedToday = computed(() =>
  props.todayItems.filter(
    (i) => props.localHoursOf(i.objectId) <= 0 && itemLoggedOn(i, props.todayStr) <= 0,
  ),
);

const step1PendingCount = computed(
  () => cockedList.value.filter((c) => !keptForTomorrowIds.value.has(c.objectId)).length + agingList.value.length,
);

const step2PendingCount = computed(() => unloggedToday.value.length + gapRows.value.length);

const commitMatches = computed(() => parseCommitMatches(commitText.value, props.allItems));

function keepForTomorrow(objectId: string) {
  const next = new Set(keptForTomorrowIds.value);
  next.add(objectId);
  keptForTomorrowIds.value = next;
  emit('planTomorrow', objectId);
}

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
            <span>晚间 10 秒收口（End-Turn）· {{ todayStr }}</span>
            <Badge v-if="sealedToday" variant="success" class="!px-1.5 !py-0 !text-[10px]">
              今日已封口
            </Badge>
          </DialogTitle>
          <DialogDescription class="mt-0.5 text-[11px] opacity-60">
            ① 歪斜锚点归位或留待明早 → ② 一键补记 & 平账写回 → ③ 收工封口，安心下班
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
          @update:model-value="(v) => v && (tab = v as 'ritual' | 'commits')"
        />
        <div class="flex items-center gap-2 font-mono text-[11px] opacity-75 tabular-nums">
          <span>已排 {{ todayLoad.planned }}h</span>
          <span>· 本地 {{ todayLoad.localLogged }}h</span>
          <span>· AITOP {{ todayLoad.aitopLogged }}h</span>
        </div>
      </div>

      <!-- Body -->
      <div class="flex-1 overflow-y-auto p-4">
        <!-- TAB 1: 10-Second 3-Step Evening Shutdown Ritual -->
        <div v-if="tab === 'ritual'" class="space-y-3.5">
          <!-- STEP 1: Cocked Strips & Aging / Suspended Items -->
          <section class="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
            <div class="mb-2 flex items-center justify-between gap-2">
              <span class="flex items-center gap-1.5 text-xs font-semibold">
                <span class="flex h-4 w-4 items-center justify-center rounded-full bg-amber-500/15 font-mono text-[10px] font-bold text-amber-600 dark:text-amber-300">
                  1
                </span>
                <span>扫一眼歪斜锚点与老化项</span>
              </span>
              <div class="flex items-center gap-1.5">
                <Button
                  v-if="cockedList.length > 1"
                  variant="ghost"
                  size="sm"
                  icon="i-lucide-check-check"
                  class="!h-6 !px-1.5 !text-[10px]"
                  @click="emit('uncockAll')"
                >
                  一键全部归位
                </Button>
                <Badge :variant="step1PendingCount ? 'warning' : 'secondary'" class="font-mono !text-[10px] tabular-nums">
                  {{ step1PendingCount ? `${step1PendingCount} 项待确认` : '桌面整洁' }}
                </Badge>
              </div>
            </div>

            <!-- Cocked Strips -->
            <div v-if="cockedList.length" class="space-y-1.5">
              <div
                v-for="c in cockedList"
                :key="c.objectId"
                class="flex items-center justify-between gap-2 rounded-lg border-l-2 border-amber-400 bg-white/90 px-2.5 py-1.5 text-xs dark:bg-black/20"
              >
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <i class="i-lucide-bookmark h-3 w-3 shrink-0 text-amber-500" />
                    <span class="shrink-0 font-mono text-[10px] opacity-60 tabular-nums">
                      {{ c.item?.key ?? c.objectId.slice(0, 8) }}
                    </span>
                    <span class="truncate font-medium">{{ c.item?.name || '歪斜锚点事项' }}</span>
                    <Badge
                      v-if="keptForTomorrowIds.has(c.objectId)"
                      variant="secondary"
                      class="shrink-0 !px-1.5 !py-0 !text-[9px]"
                    >
                      已留待明早
                    </Badge>
                  </div>
                  <p v-if="c.nextAction" class="mt-0.5 truncate pl-4 text-[10px] opacity-65">
                    下一步：{{ c.nextAction }}
                    <span v-if="c.ifThen" class="opacity-75"> · 若阻断：{{ c.ifThen }}</span>
                  </p>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <Button
                    v-if="!keptForTomorrowIds.has(c.objectId)"
                    variant="secondary"
                    size="sm"
                    icon="i-lucide-sunrise"
                    class="!h-6 !rounded-md !px-1.5 !text-[10px]"
                    @click="keepForTomorrow(c.objectId)"
                  >
                    保留到明早
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon="i-lucide-corner-down-left"
                    class="!h-6 !rounded-md !px-1.5 !text-[10px]"
                    @click="emit('uncock', c.objectId)"
                  >
                    归位
                  </Button>
                </div>
              </div>
            </div>

            <!-- Aging Items Needing Today Close -->
            <div v-if="agingList.length" class="mt-2 space-y-1.5">
              <div
                v-for="a in agingList"
                :key="a.item.objectId"
                class="flex items-center justify-between gap-2 rounded-lg bg-white/85 px-2.5 py-1.5 text-xs dark:bg-black/20"
              >
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <i class="i-lucide-hourglass h-3 w-3 shrink-0 text-amber-500" />
                    <span class="shrink-0 font-mono text-[10px] opacity-60 tabular-nums">{{ a.item.key }}</span>
                    <span class="truncate font-medium">{{ a.item.name }}</span>
                  </div>
                  <p class="mt-0.5 truncate pl-4 text-[10px] opacity-60 tabular-nums">
                    在办 {{ a.agingDays }} 天 · {{ a.rootCauseLabel }}
                  </p>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <Button
                    variant="secondary"
                    size="sm"
                    icon="i-lucide-sunrise"
                    class="!h-6 !rounded-md !px-1.5 !text-[10px]"
                    @click="emit('planTomorrow', a.item.objectId)"
                  >
                    移明早
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon="i-lucide-git-branch"
                    class="!h-6 !rounded-md !px-1.5 !text-[10px]"
                    @click="emit('transition', a.item)"
                  >
                    扭状态
                  </Button>
                </div>
              </div>
            </div>

            <p v-if="!cockedList.length && !agingList.length" class="text-[11px] opacity-55">
              当前没有挂起的歪斜锚点或滞留项，上下文已清爽归位。
            </p>
          </section>

          <!-- STEP 2: One-Click Quick Log & Remote Reconcile (Suspense) -->
          <section class="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
            <div class="mb-2 flex items-center justify-between gap-2">
              <span class="flex items-center gap-1.5 text-xs font-semibold">
                <span class="flex h-4 w-4 items-center justify-center rounded-full bg-indigo-500/15 font-mono text-[10px] font-bold text-indigo-600 dark:text-indigo-300">
                  2
                </span>
                <span>一键补记 & 平账写回 AITOP</span>
              </span>
              <div class="flex items-center gap-1.5">
                <Button
                  v-if="writableRows.length > 0"
                  variant="primary"
                  size="sm"
                  icon="i-lucide-cloud-upload"
                  class="!h-6 !rounded-md !px-2 !text-[10px]"
                  :disabled="writingAll"
                  @click="emit('writeAll')"
                >
                  {{ writingAll ? '写回中…' : `一键写回全部 (${writableRows.length})` }}
                </Button>
                <Badge :variant="step2PendingCount ? 'warning' : 'secondary'" class="font-mono !text-[10px] tabular-nums">
                  {{
                    gapRows.length
                      ? `差 ${totalGap}h (${gapRows.length} 条)`
                      : unloggedToday.length
                        ? `${unloggedToday.length} 条待补记`
                        : '已平账'
                  }}
                </Badge>
              </div>
            </div>

            <!-- Unlogged Today -->
            <div v-if="unloggedToday.length" class="mb-2 space-y-1.5">
              <div class="text-[10px] font-medium opacity-55">今日已排但尚未记工时</div>
              <div
                v-for="item in unloggedToday"
                :key="item.objectId"
                class="flex items-center justify-between gap-2 rounded-lg bg-white/90 px-2.5 py-1.5 text-xs dark:bg-black/20"
              >
                <div class="flex min-w-0 items-center gap-1.5">
                  <span
                    class="h-2 w-2 shrink-0 rounded-full"
                    :class="isDefect(item) ? 'bg-rose-500' : 'bg-indigo-500'"
                  />
                  <span class="shrink-0 font-mono text-[10px] opacity-60 tabular-nums">{{ item.key }}</span>
                  <span class="truncate font-medium">{{ item.name || item.key }}</span>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <Button
                    v-for="h in [0.5, 1, 2]"
                    :key="h"
                    variant="secondary"
                    size="sm"
                    class="!h-6 !rounded-md !px-1.5 font-mono !text-[10px] tabular-nums"
                    @click="emit('log', { objectId: item.objectId, delta: h })"
                  >
                    +{{ h }}h
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon="i-lucide-git-branch"
                    class="!h-6 !rounded-md !px-1.5 !text-[10px]"
                    @click="emit('transition', item)"
                  >
                    扭状态
                  </Button>
                </div>
              </div>
            </div>

            <!-- Suspense Diffs -->
            <div v-if="gapRows.length" class="space-y-1.5">
              <div class="text-[10px] font-medium opacity-55">本地与 AITOP 工时差异（Suspense）</div>
              <div
                v-for="p in gapRows"
                :key="`${p.date}-${p.objectId}`"
                class="flex items-center justify-between gap-2 rounded-lg bg-white/90 px-2.5 py-1.5 text-xs dark:bg-black/20"
              >
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5 font-mono text-[10px] opacity-60 tabular-nums">
                    <span>{{ p.date }}</span>
                    <span>{{ p.key }}</span>
                    <span class="text-amber-600 dark:text-amber-400">差 {{ p.gap }}h</span>
                  </div>
                  <p class="truncate text-xs font-medium">{{ p.name }}</p>
                  <p v-if="!p.check.ok" class="truncate text-[10px] text-amber-600 dark:text-amber-400">
                    {{ p.check.reason }}
                  </p>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    icon="i-lucide-eraser"
                    class="!h-6 !rounded-md !px-1.5 !text-[10px]"
                    @click="emit('dismissRow', p)"
                  >
                    忽略
                  </Button>
                  <Button
                    v-if="p.check.ok"
                    variant="primary"
                    size="sm"
                    icon="i-lucide-cloud-upload"
                    class="!h-6 !rounded-md !px-2 font-mono !text-[10px] tabular-nums"
                    :disabled="p.writing || writingAll"
                    @click="emit('writeRow', p)"
                  >
                    {{ p.writing ? '…' : `写 ${p.local}h` }}
                  </Button>
                </div>
              </div>
            </div>

            <p v-if="!unloggedToday.length && !gapRows.length" class="text-[11px] opacity-55">
              今日工时均已记录且与 AITOP 完全平账。
            </p>
          </section>

          <!-- STEP 3: Optional Export + Explicit End-Turn Seal -->
          <section class="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
            <div class="mb-2 flex items-center justify-between gap-2">
              <span class="flex items-center gap-1.5 text-xs font-semibold">
                <span class="flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500/15 font-mono text-[10px] font-bold text-emerald-600 dark:text-emerald-300">
                  3
                </span>
                <span>收工封口与日报导出</span>
              </span>
              <span class="text-[10px] opacity-55">未完成项会平稳延续至明早，无需焦虑</span>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex flex-wrap gap-1.5">
                <Button variant="secondary" size="sm" icon="i-lucide-copy" class="!h-7 !text-[11px]" @click="emit('copyKeys')">
                  复制 Key 清单
                </Button>
                <Button variant="secondary" size="sm" icon="i-lucide-sparkles" class="!h-7 !text-[11px]" @click="emit('copyAiPrompt')">
                  AI 核查 Prompt
                </Button>
                <Button variant="secondary" size="sm" icon="i-lucide-file-text" class="!h-7 !text-[11px]" @click="emit('copyReport')">
                  复制今日日报
                </Button>
              </div>
            </div>
          </section>
        </div>

        <!-- TAB 2: Git Commit Assisted Time Logging -->
        <div v-else class="space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-[11px] dark:border-white/[0.08] dark:bg-white/[0.03]">
            <span class="font-mono opacity-75">{{ GIT_TODAY_CMD }}</span>
            <Button variant="secondary" size="sm" icon="i-lucide-copy" class="!h-6 !text-[10px]" @click="copyGitCmd">
              {{ copiedCmd ? '已复制命令' : '复制 git 命令' }}
            </Button>
          </div>

          <Textarea
            v-model="commitText"
            :rows="4"
            placeholder="把今天的 git log / MR / 群聊记录粘贴到这里，自动识别类似 application-148-1890 的单号并匹配看板事项…"
          />

          <div v-if="commitMatches.length" class="space-y-1.5">
            <div class="text-[11px] font-semibold opacity-70 tabular-nums">识别到 {{ commitMatches.length }} 个关联单号</div>
            <div
              v-for="m in commitMatches"
              :key="m.key"
              class="rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5 text-xs dark:border-white/[0.08] dark:bg-white/[0.03]"
            >
              <div class="flex items-center justify-between gap-2">
                <div class="flex min-w-0 items-center gap-1.5">
                  <span class="font-mono text-[11px] font-semibold tabular-nums">{{ m.key }}</span>
                  <Badge v-if="m.item" :variant="isDefect(m.item) ? 'destructive' : 'indigo'" class="!px-1 !py-0 !text-[9px]">
                    {{ m.item.status }}
                  </Badge>
                  <Badge v-else variant="secondary" class="!px-1 !py-0 !text-[9px]">不在当前看板</Badge>
                </div>

                <div v-if="m.item" class="flex shrink-0 items-center gap-1">
                  <Button
                    variant="secondary"
                    size="sm"
                    class="!h-6 !px-1.5 !text-[10px]"
                    @click="emit('planToday', m.item.objectId)"
                  >
                    排今日
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    class="!h-6 !px-1.5 font-mono !text-[10px] tabular-nums"
                    @click="emit('log', { objectId: m.item.objectId, delta: 1 })"
                  >
                    +1h
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    class="!h-6 !px-1.5 font-mono !text-[10px] tabular-nums"
                    @click="emit('log', { objectId: m.item.objectId, delta: 2 })"
                  >
                    +2h
                  </Button>
                </div>
              </div>

              <p v-if="m.item" class="mt-1 truncate font-medium">{{ m.item.name }}</p>
              <div class="mt-1 space-y-0.5 font-mono text-[10px] opacity-60">
                <p v-for="c in m.commits.slice(0, 2)" :key="c" class="truncate">• {{ c }}</p>
              </div>
            </div>
          </div>

          <Empty
            v-else
            icon="i-lucide-git-commit-horizontal"
            title="粘贴提交记录即可自动匹配单号"
            description="支持识别 application-148-1890 等单号，一键排进今日并补登工时"
          />
        </div>
      </div>

      <!-- Footer: Explicit End-Turn Seal -->
      <footer class="flex shrink-0 items-center justify-between gap-2 border-t border-slate-200/80 px-4 py-3 dark:border-white/[0.08]">
        <Button variant="ghost" size="sm" @click="emit('update:open', false)">稍后再说</Button>
        <div class="flex items-center gap-2">
          <Button
            v-if="writableRows.length > 0"
            variant="secondary"
            size="sm"
            icon="i-lucide-cloud-upload"
            :disabled="writingAll"
            @click="emit('writeAll')"
          >
            {{ writingAll ? '写回中…' : `先平账 (${writableRows.length})` }}
          </Button>
          <Button
            variant="primary"
            size="sm"
            icon="i-lucide-shield-check"
            @click="emit('sealDay')"
          >
            收工封口
          </Button>
        </div>
      </footer>
    </DialogContent>
  </DialogRoot>
</template>
