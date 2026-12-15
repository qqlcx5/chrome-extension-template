<script lang="ts" setup>
import { computed, ref } from 'vue';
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

const props = defineProps<{
  open: boolean;
  todayStr: string;
  todayLoad: DayLoad;
  todayItems: AitopItem[];
  allItems: AitopItem[];
  reconcileRows: ReconcileItem[];
  writingAll: boolean;
  localHoursOf: (objectId: string) => number;
}>();

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void;
  (e: 'log', payload: { objectId: string; delta: number }): void;
  (e: 'planToday', objectId: string): void;
  (e: 'transition', item: AitopItem): void;
  (e: 'writeRow', row: ReconcileItem): void;
  (e: 'dismissRow', row: ReconcileItem): void;
  (e: 'writeAll'): void;
  (e: 'copyKeys'): void;
  (e: 'copyAiPrompt'): void;
  (e: 'copyReport'): void;
}>();

const tab = ref<'ritual' | 'commits'>('ritual');
const commitText = ref('');
const copiedCmd = ref(false);

const TAB_OPTIONS = [
  { value: 'ritual', label: '晚间收工核对', icon: 'i-lucide-sunset' },
  { value: 'commits', label: 'Git 提交辅助填报', icon: 'i-lucide-git-commit-horizontal' },
];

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
      class="!flex !max-h-[min(640px,calc(100vh-2rem))] !w-[min(640px,calc(100vw-2rem))] !max-w-none !flex-col !gap-0 !overflow-hidden !border-slate-200 !bg-white !p-0 dark:!border-[#292556] dark:!bg-[#151230]"
    >
      <!-- Header -->
      <header class="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-3 dark:border-white/[0.08]">
        <div>
          <DialogTitle class="flex items-center gap-2 text-sm font-semibold">
            <i class="i-lucide-sunset h-4 w-4 text-indigo-500" />
            <span>今日收工模式 · {{ todayStr }}</span>
          </DialogTitle>
          <DialogDescription class="mt-0.5 text-[11px] opacity-60">
            10 秒核对未记工时、一键写回 AITOP、按 Git 提交防漏记，或导出今日清单给 AI 核实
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
        <!-- TAB 1: Evening Shutdown Ritual -->
        <div v-if="tab === 'ritual'" class="space-y-4">
          <!-- Step 1: Unlogged Today Items -->
          <section class="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
            <div class="mb-2 flex items-center justify-between">
              <span class="flex items-center gap-1.5 text-xs font-semibold">
                <i class="i-lucide-clock-alert h-3.5 w-3.5 text-amber-500" />
                1. 今日已排但尚未记工时
              </span>
              <Badge :variant="unloggedToday.length ? 'warning' : 'success'" class="font-mono !text-[10px]">
                {{ unloggedToday.length ? `${unloggedToday.length} 条待补记` : '全部已记' }}
              </Badge>
            </div>

            <div v-if="unloggedToday.length" class="space-y-1.5">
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
                  <span class="shrink-0 font-mono text-[10px] opacity-60">{{ item.key }}</span>
                  <span class="truncate font-medium">{{ item.name || item.key }}</span>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <Button
                    v-for="h in [0.5, 1, 2]"
                    :key="h"
                    variant="secondary"
                    size="sm"
                    class="!h-6 !rounded-md !px-1.5 font-mono !text-[10px]"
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
            <p v-else class="text-[11px] opacity-55">今天排入的事项都已经记录了工时。</p>
          </section>

          <!-- Step 2: Pending Writebacks -->
          <section class="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
            <div class="mb-2 flex items-center justify-between">
              <span class="flex items-center gap-1.5 text-xs font-semibold">
                <i class="i-lucide-cloud-upload h-3.5 w-3.5 text-indigo-500" />
                2. 本地与 AITOP 工时差异
              </span>
              <Badge :variant="gapRows.length ? 'warning' : 'success'" class="font-mono !text-[10px]">
                {{ gapRows.length ? `差 ${totalGap}h (${gapRows.length} 条)` : '已全部对齐' }}
              </Badge>
            </div>

            <div v-if="gapRows.length" class="space-y-1.5">
              <div
                v-for="p in gapRows"
                :key="`${p.date}-${p.objectId}`"
                class="flex items-center justify-between gap-2 rounded-lg bg-white/90 px-2.5 py-1.5 text-xs dark:bg-black/20"
              >
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5 font-mono text-[10px] opacity-60">
                    <span>{{ p.date }}</span>
                    <span>{{ p.key }}</span>
                    <span class="text-rose-600 dark:text-rose-400">差 {{ p.gap }}h</span>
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
                    class="!h-6 !rounded-md !px-2 !text-[10px]"
                    :disabled="p.writing || writingAll"
                    @click="emit('writeRow', p)"
                  >
                    {{ p.writing ? '…' : `写 ${p.local}h` }}
                  </Button>
                </div>
              </div>
            </div>
            <p v-else class="text-[11px] opacity-55">所有本地工时已与 AITOP 完美对齐，可以安心收工。</p>
          </section>

          <!-- Step 3: Export for AI / Standup -->
          <section class="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
            <div class="mb-2 text-xs font-semibold">3. 一键导出今日清单（给 AI 核实 / 写日报）</div>
            <div class="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" icon="i-lucide-copy" class="!h-7 !text-[11px]" @click="emit('copyKeys')">
                复制今日 Key + 标题
              </Button>
              <Button variant="secondary" size="sm" icon="i-lucide-sparkles" class="!h-7 !text-[11px]" @click="emit('copyAiPrompt')">
                复制 AI 核查 Prompt
              </Button>
              <Button variant="secondary" size="sm" icon="i-lucide-file-text" class="!h-7 !text-[11px]" @click="emit('copyReport')">
                复制今日日报
              </Button>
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
            <div class="text-[11px] font-semibold opacity-70">识别到 {{ commitMatches.length }} 个关联单号</div>
            <div
              v-for="m in commitMatches"
              :key="m.key"
              class="rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5 text-xs dark:border-white/[0.08] dark:bg-white/[0.03]"
            >
              <div class="flex items-center justify-between gap-2">
                <div class="flex min-w-0 items-center gap-1.5">
                  <span class="font-mono text-[11px] font-semibold">{{ m.key }}</span>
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
                    class="!h-6 !px-1.5 font-mono !text-[10px]"
                    @click="emit('log', { objectId: m.item.objectId, delta: 1 })"
                  >
                    +1h
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    class="!h-6 !px-1.5 font-mono !text-[10px]"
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

      <!-- Footer -->
      <footer class="flex shrink-0 items-center justify-between gap-2 border-t border-slate-200/80 px-4 py-3 dark:border-white/[0.08]">
        <Button variant="ghost" size="sm" @click="emit('update:open', false)">关闭</Button>
        <Button
          v-if="writableRows.length > 0"
          variant="primary"
          size="sm"
          icon="i-lucide-cloud-upload"
          :disabled="writingAll"
          @click="emit('writeAll')"
        >
          {{ writingAll ? '批量写回中…' : `一键写回全部 (${writableRows.length} 条)` }}
        </Button>
      </footer>
    </DialogContent>
  </DialogRoot>
</template>
