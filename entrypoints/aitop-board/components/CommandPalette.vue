<script lang="ts" setup>
import { computed, nextTick, ref, watch } from 'vue';
import {
  Badge,
  Button,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
  Input,
  Kbd,
} from '@/components/ui';
import type { AitopItem } from '@/types/aitop';
import { isDefect } from '@/services/aitop/plan';
import { remainingHours } from '@/services/aitop/goal';

const props = defineProps<{
  open: boolean;
  items: AitopItem[];
}>();

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void;
  (e: 'selectItem', objectId: string): void;
  (e: 'planToday', objectId: string): void;
  (e: 'transition', item: AitopItem): void;
  (e: 'openExternal', key: string): void;
  (e: 'command', cmd: string): void;
}>();

const query = ref('');
const activeIndex = ref(0);
const inputWrapRef = ref<HTMLElement | null>(null);

interface CmdAction {
  id: string;
  label: string;
  hint: string;
  icon: string;
  keywords: string;
}

const COMMANDS: CmdAction[] = [
  { id: 'copy-keys', label: '复制今日 Key + 标题清单（给 AI 核实）', hint: 'application-148-xxxx 标题', icon: 'i-lucide-copy', keywords: '复制 copy key 今日 ai 核实' },
  { id: 'copy-ai-prompt', label: '复制今日 AI 核查 Prompt', hint: '含缺陷/任务分组与原单链接', icon: 'i-lucide-sparkles', keywords: '复制 copy ai prompt 核查 排查' },
  { id: 'open-shutdown', label: '打开「晚间 10 秒收工 & Git 辅助」', hint: '批量写回 / 补记 / 解析 git log', icon: 'i-lucide-sunset', keywords: '收工 下班 git commit 写回 shutdown' },
  { id: 'plan-fcs', label: '平准排 2 周（FCS 有限产能）', hint: '每天 ≤8h，缺陷 2h + 研发 6h', icon: 'i-lucide-calendar-check', keywords: 'fcs 排期 自动 平准 schedule' },
  { id: 'fill-today', label: '补满今日 8h', hint: '按优先级自动补齐今日剩余容量', icon: 'i-lucide-sparkles', keywords: '今天 补满 today fill' },
  { id: 'clear-plans', label: '清空所有排期', hint: '重置日历排期，保留工时记录', icon: 'i-lucide-trash-2', keywords: '清空 重置 clear reset' },
  { id: 'refresh', label: '同步 AITOP 最新数据', hint: '快捷键 R', icon: 'i-lucide-refresh-cw', keywords: '刷新 同步 sync refresh' },
  { id: 'tab-workspace', label: '切换到「工作台」', hint: '三栏主工作台', icon: 'i-lucide-columns-3', keywords: '工作台 workspace' },
  { id: 'tab-calendar', label: '切换到「日历排期」', hint: '周/月双轨甘特日历', icon: 'i-lucide-calendar-range', keywords: '日历 周 月 calendar' },
  { id: 'tab-insights', label: '切换到「洞察复盘」', hint: '趋势 / 热力 / 缺陷任务对比', icon: 'i-lucide-bar-chart-3', keywords: '洞察 复盘 图表 insights' },
  { id: 'open-reconcile', label: '打开「工时对账」', hint: '查看本地与 AITOP 差异并写回', icon: 'i-lucide-scale', keywords: '对账 写回 工时 reconcile' },
  { id: 'toggle-dark', label: '切换深色 / 浅色模式', hint: '外观主题', icon: 'i-lucide-moon', keywords: '深色 浅色 主题 dark light' },
  { id: 'open-settings', label: '打开数据源设置', hint: '工号 / 空间 Key', icon: 'i-lucide-settings-2', keywords: '设置 settings' },
];

const matchedCommands = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return COMMANDS.slice(0, 6);
  return COMMANDS.filter((c) => `${c.label} ${c.hint} ${c.keywords}`.toLowerCase().includes(q));
});

const matchedItems = computed(() => {
  const q = query.value.trim().toLowerCase();
  const pool = q
    ? props.items.filter((i) => `${i.key} ${i.name} ${i.itemType} ${i.status}`.toLowerCase().includes(q))
    : props.items;
  return pool.slice(0, 8);
});

type PaletteRow = { kind: 'cmd'; cmd: CmdAction } | { kind: 'item'; item: AitopItem };

const flatRows = computed<PaletteRow[]>(() => [
  ...matchedItems.value.map((item): PaletteRow => ({ kind: 'item', item })),
  ...matchedCommands.value.map((cmd): PaletteRow => ({ kind: 'cmd', cmd })),
]);

watch(
  () => props.open,
  async (val) => {
    if (!val) return;
    query.value = '';
    activeIndex.value = 0;
    await nextTick();
    inputWrapRef.value?.querySelector('input')?.focus();
  },
);

watch(query, () => {
  activeIndex.value = 0;
});

function close() {
  emit('update:open', false);
}

function runRow(row: PaletteRow) {
  if (row.kind === 'cmd') {
    emit('command', row.cmd.id);
  } else {
    emit('selectItem', row.item.objectId);
  }
  close();
}

function onKeydown(e: KeyboardEvent) {
  if (!flatRows.value.length) return;
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    activeIndex.value = (activeIndex.value + 1) % flatRows.value.length;
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    activeIndex.value = (activeIndex.value - 1 + flatRows.value.length) % flatRows.value.length;
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const row = flatRows.value[activeIndex.value];
    if (row) runRow(row);
  }
}
</script>

<template>
  <DialogRoot :open="open" @update:open="emit('update:open', $event)">
    <DialogContent
      class="!top-[14%] !flex !max-h-[min(520px,calc(100vh-4rem))] !w-[min(580px,calc(100vw-2rem))] !max-w-none !-translate-y-0 !flex-col !gap-0 !overflow-hidden !border-slate-200/90 !bg-white/95 !p-0 !shadow-2xl backdrop-blur-xl dark:!border-white/[0.12] dark:!bg-[#14112c]/95"
      @keydown="onKeydown"
    >
      <DialogTitle class="sr-only">全局命令面板</DialogTitle>
      <DialogDescription class="sr-only">搜索事项或执行工作台快捷命令</DialogDescription>

      <!-- Search Input -->
      <div ref="inputWrapRef" class="flex shrink-0 items-center gap-2 border-b border-slate-200/80 px-3.5 py-2.5 dark:border-white/[0.08]">
        <Input
          v-model="query"
          icon="i-lucide-search"
          placeholder="输入单号、标题，或输入命令（如：平准、同步、对账）…"
          clearable
          class="!h-9 !border-0 !bg-transparent !text-sm !shadow-none focus:!ring-0"
        />
        <Kbd class="shrink-0 !text-[10px]">Esc</Kbd>
      </div>

      <!-- Results -->
      <div class="flex-1 overflow-y-auto p-2">
        <!-- Items Section -->
        <div v-if="matchedItems.length" class="mb-2">
          <div class="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider opacity-50">
            在办事项 ({{ matchedItems.length }})
          </div>
          <div class="space-y-0.5">
            <div
              v-for="(item, idx) in matchedItems"
              :key="item.objectId"
              class="flex cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-xs transition-colors"
              :class="
                activeIndex === idx
                  ? 'bg-indigo-500/12 text-slate-900 dark:bg-indigo-500/22 dark:text-white'
                  : 'hover:bg-slate-100/80 dark:hover:bg-white/[0.05]'
              "
              @mouseenter="activeIndex = idx"
              @click="runRow({ kind: 'item', item })"
            >
              <span
                class="h-2 w-2 shrink-0 rounded-full"
                :class="isDefect(item) ? 'bg-rose-500' : 'bg-indigo-500'"
              />
              <span class="shrink-0 font-mono text-[11px] opacity-65">{{ item.key }}</span>
              <span class="min-w-0 flex-1 truncate font-medium">{{ item.name || item.key }}</span>
              <Badge variant="secondary" class="shrink-0 !px-1.5 !py-0 !text-[9px]">{{ item.status }}</Badge>
              <span v-if="remainingHours(item) !== null" class="shrink-0 font-mono text-[10px] opacity-60">
                {{ remainingHours(item) }}h
              </span>
              <div class="flex shrink-0 items-center gap-1" @click.stop>
                <Button
                  variant="secondary"
                  size="sm"
                  class="!h-5 !rounded !px-1.5 !text-[10px]"
                  @click="
                    emit('planToday', item.objectId);
                    close();
                  "
                >
                  排今天
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  icon="i-lucide-git-branch"
                  class="!h-5 !w-5"
                  title="扭转状态"
                  @click="
                    emit('transition', item);
                    close();
                  "
                />
                <Button
                  variant="ghost"
                  size="icon-sm"
                  icon="i-lucide-external-link"
                  class="!h-5 !w-5"
                  title="打开原详情"
                  @click="
                    emit('openExternal', item.key);
                    close();
                  "
                />
              </div>
            </div>
          </div>
        </div>

        <!-- Global Commands Section -->
        <div v-if="matchedCommands.length">
          <div class="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider opacity-50">
            快捷命令
          </div>
          <div class="space-y-0.5">
            <div
              v-for="(cmd, cIdx) in matchedCommands"
              :key="cmd.id"
              class="flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs transition-colors"
              :class="
                activeIndex === matchedItems.length + cIdx
                  ? 'bg-indigo-500/12 text-slate-900 dark:bg-indigo-500/22 dark:text-white'
                  : 'hover:bg-slate-100/80 dark:hover:bg-white/[0.05]'
              "
              @mouseenter="activeIndex = matchedItems.length + cIdx"
              @click="runRow({ kind: 'cmd', cmd })"
            >
              <div class="flex min-w-0 items-center gap-2">
                <i :class="cmd.icon" class="h-3.5 w-3.5 shrink-0 text-indigo-500 dark:text-indigo-300" />
                <span class="truncate font-medium">{{ cmd.label }}</span>
              </div>
              <span class="shrink-0 text-[11px] opacity-55">{{ cmd.hint }}</span>
            </div>
          </div>
        </div>

        <div v-if="!flatRows.length" class="py-10 text-center text-xs opacity-50">
          没有匹配的事项或命令
        </div>
      </div>

      <!-- Footer Hint -->
      <div class="flex shrink-0 items-center justify-between border-t border-slate-200/80 bg-slate-50/80 px-3.5 py-1.5 text-[10px] opacity-60 dark:border-white/[0.07] dark:bg-black/20">
        <span>↑/↓ 选择 · Enter 执行</span>
        <span>Ctrl / Cmd + K 随时呼出</span>
      </div>
    </DialogContent>
  </DialogRoot>
</template>
