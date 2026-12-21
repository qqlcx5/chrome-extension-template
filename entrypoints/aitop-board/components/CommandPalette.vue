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

export type MnemonicCommand =
  | { type: 'log'; hours: number; mode: 'delta' | 'set' }
  | { type: 'bump'; hours: number }
  | { type: 'cock'; note?: string }
  | { type: 'shutdown' };

interface ParsedMnemonic {
  cmd: MnemonicCommand;
  badge: string;
  title: string;
  preview: string;
  icon: string;
  requiresSelection: boolean;
}

const props = defineProps<{
  open: boolean;
  popup?: boolean;
  items: AitopItem[];
  selectedItem?: AitopItem | null;
  selectedLocalHours?: number;
  selectedIsCocked?: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void;
  (e: 'selectItem', objectId: string): void;
  (e: 'planToday', objectId: string): void;
  (e: 'transition', item: AitopItem): void;
  (e: 'openExternal', key: string): void;
  (e: 'command', cmd: string): void;
  (e: 'mnemonic', payload: MnemonicCommand): void;
}>();

const query = ref('');
const activeIndex = ref(0);
const inputWrapRef = ref<HTMLElement | null>(null);

interface CmdAction {
  id: string;
  label: string;
  hint: string;
  shortcut: string;
  icon: string;
  keywords: string;
}

const COMMANDS: CmdAction[] = [
  {
    id: 'tab-workspace',
    label: '切换到「工作台」',
    hint: '双栏今日执行与详情',
    shortcut: 'Alt+1',
    icon: 'i-lucide-columns-3',
    keywords: '工作台 workspace 1',
  },
  {
    id: 'tab-table',
    label: '切换到「表格工作台」',
    hint: 'Linear 全宽表格 + 滑出详情抽屉',
    shortcut: 'Alt+2',
    icon: 'i-lucide-table-2',
    keywords: '表格 全宽 linear table 2',
  },
  {
    id: 'tab-blueprint',
    label: '切换到「任务规划蓝图」',
    hint: '主题泳道与四阶流水线（全屏）',
    shortcut: 'Alt+3',
    icon: 'i-lucide-map',
    keywords: '规划 蓝图 泳道 blueprint 3',
  },
  {
    id: 'tab-priority',
    label: '切换到「可视化排序图」',
    hint: '四象限紧迫度与人工置顶（全屏）',
    shortcut: 'Alt+4',
    icon: 'i-lucide-arrow-down-wide-narrow',
    keywords: '排序 优先级 象限 priority 4',
  },
  {
    id: 'tab-calendar',
    label: '切换到「日历排期」',
    hint: '周/月跨天排期与当日清单',
    shortcut: 'Alt+5',
    icon: 'i-lucide-calendar-range',
    keywords: '日历 周 月 甘特 calendar 5',
  },
  {
    id: 'tab-insights',
    label: '切换到「洞察复盘」',
    hint: '趋势 / 热力 / 缺陷任务对比',
    shortcut: 'Alt+6',
    icon: 'i-lucide-bar-chart-3',
    keywords: '洞察 复盘 图表 insights 6',
  },
  {
    id: 'open-insert-forecast',
    label: '打开「插单概率试算器」',
    hint: '蒙特卡洛 1000 次仿真评估交付日期（全屏）',
    shortcut: 'M C',
    icon: 'i-lucide-dice-5',
    keywords: '插单 试算 蒙特卡洛 forecast monte carlo',
  },
  {
    id: 'open-shutdown',
    label: '每日收工与批量写回',
    hint: '歪斜归位 / 补记未登工时 / 一键顺延 / 写回 AITOP',
    shortcut: 'shutdown',
    icon: 'i-lucide-sunset',
    keywords: '收工 收口 下班 git commit 写回 shutdown',
  },
  {
    id: 'open-reconcile',
    label: '打开「工时对账」',
    hint: '核对本地与 AITOP 差异并写回',
    shortcut: 'G R',
    icon: 'i-lucide-scale',
    keywords: '对账 写回 工时 reconcile suspense',
  },
  {
    id: 'refresh',
    label: '同步 AITOP 最新数据',
    hint: '拉取事项与工时明细',
    shortcut: 'R',
    icon: 'i-lucide-refresh-cw',
    keywords: '刷新 同步 sync refresh',
  },
  {
    id: 'plan-fcs',
    label: '平准排 2 周（Heijunka 7h+1h 缓冲）',
    hint: '缺陷 2h + 研发 5h，留 1h 插单槽',
    shortcut: 'H P',
    icon: 'i-lucide-calendar-check',
    keywords: 'fcs heijunka 排期 自动 平准 schedule',
  },
  {
    id: 'fill-today',
    label: '补满今日容量',
    hint: '按单脊柱优先级自动补齐今日剩余槽位',
    shortcut: 'F T',
    icon: 'i-lucide-sparkles',
    keywords: '今天 补满 today fill',
  },
  {
    id: 'copy-keys',
    label: '复制今日 Key + 标题清单',
    hint: '纯文本编号与标题列表',
    shortcut: 'C K',
    icon: 'i-lucide-copy',
    keywords: '复制 copy key 今日 ai 核实',
  },
  {
    id: 'copy-ai-prompt',
    label: '复制今日 AI 核查 Prompt',
    hint: '含缺陷/任务分组与原单链接',
    shortcut: 'C P',
    icon: 'i-lucide-wand-sparkles',
    keywords: '复制 copy ai prompt 核查 排查',
  },
  {
    id: 'clear-plans',
    label: '清空所有排期',
    hint: '重置日历排期，保留工时记录',
    shortcut: 'C X',
    icon: 'i-lucide-trash-2',
    keywords: '清空 重置 clear reset',
  },
  {
    id: 'toggle-dark',
    label: '切换深色 / 浅色模式',
    hint: '外观主题切换',
    shortcut: 'T D',
    icon: 'i-lucide-moon',
    keywords: '深色 浅色 主题 dark light',
  },
  {
    id: 'open-settings',
    label: '打开数据源与 WebDAV 设置',
    hint: '工号 / 空间 Key / 云备份',
    shortcut: ',',
    icon: 'i-lucide-settings-2',
    keywords: '设置 settings webdav',
  },
];

/**
 * Superhuman / Bloomberg 极简助记词解析器（<1ms 纯计算）：
 * - `log 1.5` / `log +0.5` / `log -0.5`
 * - `bump 2h` / `bump 2` / `bump`
 * - `cock` / `cock 断点备注`
 * - `shutdown`
 */
const parsedMnemonic = computed<ParsedMnemonic | null>(() => {
  const raw = query.value.trim();
  if (!raw) return null;

  const target = props.selectedItem;
  const targetTag = target ? `${target.key} · ${(target.name || '').slice(0, 22)}` : '当前未选中事项（请先在工作台选中）';

  // 1. log [+/-]N[h]
  const logMatch = raw.match(/^log\s+([+-]?)(\d+(?:\.\d+)?)h?$/i);
  if (logMatch) {
    const sign = logMatch[1];
    const num = Number(logMatch[2]);
    if (!Number.isFinite(num) || num < 0 || num > 24) return null;
    const mode: 'delta' | 'set' = sign === '+' || sign === '-' ? 'delta' : 'set';
    const signedHours = sign === '-' ? -num : num;
    const prev = props.selectedLocalHours ?? 0;
    const nextTotal =
      mode === 'delta'
        ? Math.max(0, Math.round((prev + signedHours) * 10) / 10)
        : Math.round(num * 10) / 10;

    return {
      cmd: { type: 'log', hours: signedHours, mode },
      badge: 'LOG',
      title:
        mode === 'delta'
          ? `乐观记工时 ${signedHours >= 0 ? `+${signedHours}` : signedHours}h`
          : `今日工时设为 ${nextTotal}h`,
      preview: target ? `${targetTag}（${prev}h → ${nextTotal}h）` : targetTag,
      icon: 'i-lucide-clock-plus',
      requiresSelection: true,
    };
  }

  // 2. bump [+]N[h] or plain `bump`
  const bumpMatch = raw.match(/^bump(?:\s+\+?(\d+(?:\.\d+)?)h?)?$/i);
  if (bumpMatch) {
    const num = bumpMatch[1] ? Number(bumpMatch[1]) : 0;
    if (!Number.isFinite(num) || num < 0 || num > 40) return null;
    return {
      cmd: { type: 'bump', hours: num },
      badge: 'BUMP',
      title: num > 0 ? `追加工时并顺延排期 +${num}h` : '顺延排期至明天',
      preview: target
        ? num > 0
          ? `${targetTag}（预计工时 +${num}h，并自动调整跨度）`
          : `${targetTag}（排期顺延到明天）`
        : targetTag,
      icon: 'i-lucide-fast-forward',
      requiresSelection: true,
    };
  }

  // 3. cock [optional next action note]
  const cockMatch = raw.match(/^cock(?:\s+(.+))?$/i);
  if (cockMatch && !props.popup) {
    const note = cockMatch[1]?.trim() || undefined;
    const willCock = note ? true : !props.selectedIsCocked;
    return {
      cmd: { type: 'cock', note },
      badge: 'COCK',
      title: willCock ? '设为歪斜锚点（保留断点）' : '归位歪斜锚点',
      preview: target ? (note ? `${targetTag} · 断点：${note}` : targetTag) : targetTag,
      icon: 'i-lucide-bookmark',
      requiresSelection: true,
    };
  }

  // 4. shutdown
  if (/^(shutdown|end-turn|endturn)$/i.test(raw)) {
    return {
      cmd: { type: 'shutdown' },
      badge: 'END',
      title: '打开每日收工与批量写回',
      preview: '补记未登工时 · 一键顺延明天 · 批量写回 AITOP',
      icon: 'i-lucide-sunset',
      requiresSelection: false,
    };
  }

  return null;
});

const matchedCommands = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return COMMANDS;
  return COMMANDS.filter((c) => `${c.label} ${c.hint} ${c.shortcut} ${c.keywords}`.toLowerCase().includes(q));
});

const matchedItems = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (parsedMnemonic.value) return [];
  const pool = q
    ? props.items.filter((i) => `${i.key} ${i.name} ${i.itemType} ${i.status}`.toLowerCase().includes(q))
    : props.items;
  return pool.slice(0, 6);
});

type PaletteRow =
  | { kind: 'mnemonic'; mnemonic: ParsedMnemonic }
  | { kind: 'cmd'; cmd: CmdAction }
  | { kind: 'item'; item: AitopItem };

const flatRows = computed<PaletteRow[]>(() => {
  const rows: PaletteRow[] = [];
  if (parsedMnemonic.value) {
    rows.push({ kind: 'mnemonic', mnemonic: parsedMnemonic.value });
  }
  rows.push(...matchedItems.value.map((item): PaletteRow => ({ kind: 'item', item })));
  rows.push(...matchedCommands.value.map((cmd): PaletteRow => ({ kind: 'cmd', cmd })));
  return rows;
});

const itemOffset = computed(() => (parsedMnemonic.value ? 1 : 0));
const cmdOffset = computed(() => itemOffset.value + matchedItems.value.length);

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
  if (row.kind === 'mnemonic') {
    if (row.mnemonic.requiresSelection && !props.selectedItem) return;
    emit('mnemonic', row.mnemonic.cmd);
    close();
    return;
  }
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
      class="!flex !max-h-[min(560px,calc(100vh-4rem))] !w-[min(620px,calc(100vw-2rem))] !max-w-none !flex-col !gap-0 !overflow-hidden !border-slate-200/90 !bg-white/95 !p-0 !shadow-2xl backdrop-blur-xl dark:!border-white/[0.12] dark:!bg-[#14112c]/95"
      @keydown="onKeydown"
    >
      <DialogTitle class="sr-only">全局命令面板</DialogTitle>
      <DialogDescription class="sr-only">搜索事项、切换视图或输入助记词命令快速执行</DialogDescription>

      <!-- Search Input -->
      <div ref="inputWrapRef" class="flex shrink-0 items-center gap-2 border-b border-slate-200/80 px-3.5 py-2.5 dark:border-white/[0.08]">
        <Input
          v-model="query"
          icon="i-lucide-terminal"
          placeholder="搜索单号/命令，或输入快捷指令：log 1.5 · bump 2h · shutdown"
          clearable
          class="!h-9 !border-0 !bg-transparent !text-sm !shadow-none focus:!ring-0"
        />
        <Kbd class="shrink-0 !text-[10px]">Esc</Kbd>
      </div>

      <!-- Mnemonic Quick Reference Strip -->
      <div
        v-if="!query.trim()"
        class="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-slate-200/60 bg-slate-50/70 px-3.5 py-1.5 text-[10px] text-slate-500 dark:border-white/[0.06] dark:bg-white/[0.02] dark:text-slate-400"
      >
        <span class="font-semibold opacity-75">助记词:</span>
        <button
          type="button"
          class="rounded bg-slate-200/70 px-1.5 py-0.5 font-mono transition-colors hover:bg-indigo-500/15 hover:text-indigo-600 dark:bg-white/[0.07] dark:hover:text-indigo-300"
          @click="query = 'log +0.5'"
        >
          log +0.5
        </button>
        <button
          type="button"
          class="rounded bg-slate-200/70 px-1.5 py-0.5 font-mono transition-colors hover:bg-indigo-500/15 hover:text-indigo-600 dark:bg-white/[0.07] dark:hover:text-indigo-300"
          @click="query = 'bump 2h'"
        >
          bump 2h
        </button>
        <button
          type="button"
          class="rounded bg-slate-200/70 px-1.5 py-0.5 font-mono transition-colors hover:bg-indigo-500/15 hover:text-indigo-600 dark:bg-white/[0.07] dark:hover:text-indigo-300"
          @click="query = 'shutdown'"
        >
          shutdown
        </button>
        <span v-if="selectedItem" class="ml-auto truncate font-mono opacity-65">
          目标: {{ selectedItem.key }}
        </span>
      </div>

      <!-- Results -->
      <div class="flex-1 overflow-y-auto p-2">
        <!-- Mnemonic Instant Execution Preview -->
        <div v-if="parsedMnemonic" class="mb-2">
          <div class="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-300">
            助记词实时预览 · Enter 立即执行
          </div>
          <div
            class="flex cursor-pointer items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 text-xs transition-colors"
            :class="[
              activeIndex === 0
                ? 'border-indigo-400/70 bg-indigo-500/12 text-slate-900 dark:border-indigo-400/40 dark:bg-indigo-500/20 dark:text-white'
                : 'border-slate-200/80 bg-slate-50/70 dark:border-white/[0.08] dark:bg-white/[0.03]',
              parsedMnemonic.requiresSelection && !selectedItem ? 'cursor-not-allowed opacity-55' : '',
            ]"
            @mouseenter="activeIndex = 0"
            @click="runRow({ kind: 'mnemonic', mnemonic: parsedMnemonic })"
          >
            <div class="flex min-w-0 items-center gap-2.5">
              <div class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-600 dark:bg-indigo-500/25 dark:text-indigo-300">
                <i :class="parsedMnemonic.icon" class="h-4 w-4" />
              </div>
              <div class="min-w-0">
                <div class="flex items-center gap-1.5">
                  <Badge variant="indigo" class="font-mono !px-1.5 !py-0 !text-[9px]">
                    {{ parsedMnemonic.badge }}
                  </Badge>
                  <span class="font-semibold">{{ parsedMnemonic.title }}</span>
                </div>
                <p class="mt-0.5 truncate font-mono text-[11px] opacity-70 tabular-nums">
                  {{ parsedMnemonic.preview }}
                </p>
              </div>
            </div>
            <Kbd class="shrink-0 !text-[10px]">Enter</Kbd>
          </div>
        </div>

        <!-- Items Section -->
        <div v-if="matchedItems.length" class="mb-2">
          <div class="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider opacity-50 tabular-nums">
            在办事项 ({{ matchedItems.length }})
          </div>
          <div class="space-y-0.5">
            <div
              v-for="(item, idx) in matchedItems"
              :key="item.objectId"
              class="flex cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-xs transition-colors"
              :class="
                activeIndex === itemOffset + idx
                  ? 'bg-indigo-500/12 text-slate-900 dark:bg-indigo-500/22 dark:text-white'
                  : 'hover:bg-slate-100/80 dark:hover:bg-white/[0.05]'
              "
              @mouseenter="activeIndex = itemOffset + idx"
              @click="runRow({ kind: 'item', item })"
            >
              <span
                class="h-2 w-2 shrink-0 rounded-full"
                :class="isDefect(item) ? 'bg-rose-500' : 'bg-indigo-500'"
              />
              <span class="shrink-0 font-mono text-[11px] opacity-65 tabular-nums">{{ item.key }}</span>
              <span class="min-w-0 flex-1 truncate font-medium">{{ item.name || item.key }}</span>
              <Badge variant="secondary" class="shrink-0 !px-1.5 !py-0 !text-[9px]">{{ item.status }}</Badge>
              <span v-if="remainingHours(item) !== null" class="shrink-0 font-mono text-[10px] opacity-60 tabular-nums">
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
            视图与快捷命令
          </div>
          <div class="space-y-0.5">
            <div
              v-for="(cmd, cIdx) in matchedCommands"
              :key="cmd.id"
              class="flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs transition-colors"
              :class="
                activeIndex === cmdOffset + cIdx
                  ? 'bg-indigo-500/12 text-slate-900 dark:bg-indigo-500/22 dark:text-white'
                  : 'hover:bg-slate-100/80 dark:hover:bg-white/[0.05]'
              "
              @mouseenter="activeIndex = cmdOffset + cIdx"
              @click="runRow({ kind: 'cmd', cmd })"
            >
              <div class="flex min-w-0 items-center gap-2">
                <i :class="cmd.icon" class="h-3.5 w-3.5 shrink-0 text-indigo-500 dark:text-indigo-300" />
                <span class="truncate font-medium">{{ cmd.label }}</span>
                <span class="hidden truncate text-[11px] opacity-45 sm:inline">{{ cmd.hint }}</span>
              </div>
              <Kbd class="shrink-0 font-mono !text-[10px] opacity-80">{{ cmd.shortcut }}</Kbd>
            </div>
          </div>
        </div>

        <div v-if="!flatRows.length" class="py-10 text-center text-xs opacity-50">
          没有匹配的事项或命令
        </div>
      </div>

      <!-- Footer Hint -->
      <div class="flex shrink-0 items-center justify-between border-t border-slate-200/80 bg-slate-50/80 px-3.5 py-1.5 text-[10px] opacity-65 dark:border-white/[0.07] dark:bg-black/20">
        <span>↑/↓ 选择 · Enter 执行 · 支持 log / bump / cock / shutdown</span>
        <span>Ctrl / Cmd + K</span>
      </div>
    </DialogContent>
  </DialogRoot>
</template>
