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
  DatePicker,
  Empty,
  HoursInput,
  SegmentedControl,
  Select,
  Switch,
  Tooltip,
} from '@/components/ui';
import type { SegmentOption } from '@/components/ui/SegmentedControl.vue';
import type { AitopItem } from '@/types/aitop';
import { isClosed, isDefect } from '@/services/aitop/plan';
import { isStatusBlocked, MAX_DAILY_HOURS, requiredStatus } from '@/services/aitop/writable';
import { roundHours } from '@/services/aitop/hours';
import { SOLUTION_OPTIONS } from '@/services/aitop/transition';
import type {
  BatchActionMode,
  BatchWorkflowConfig,
  BatchWorkflowItemResult,
} from '../composables/useBoardActions';

type RowState = {
  status: 'idle' | 'running' | 'ok' | 'fail';
  steps?: Array<{ label: string; ok: boolean; detail?: string }>;
  message?: string;
};

const MODE_OPTIONS: SegmentOption[] = [
  { value: 'pipeline', label: '一键流水线', icon: 'i-lucide-zap' },
  { value: 'active', label: '扭转开工', icon: 'i-lucide-play' },
  { value: 'log', label: '记录工时', icon: 'i-lucide-clock' },
  { value: 'complete', label: '切换完成', icon: 'i-lucide-check-circle-2' },
];

const QUICK_HOURS = [0.2, 0.5, 1, 2, 4];

const HOURS_MODE_OPTIONS: SegmentOption[] = [
  { value: 'add', label: '累加 (+)' },
  { value: 'set', label: '覆盖 (=)' },
];

const props = defineProps<{
  open: boolean;
  initialMode?: BatchActionMode;
  items: AitopItem[];
  defaultDate: string;
  todayStr: string;
  localHoursOf?: (objectId: string, date: string) => number;
  runItem: (item: AitopItem, config: BatchWorkflowConfig) => Promise<BatchWorkflowItemResult>;
}>();

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void;
  (e: 'openExternal', key: string): void;
  (e: 'selectItem', objectId: string): void;
  (e: 'notify', msg: string, type?: 'success' | 'info' | 'warning' | 'error'): void;
  (e: 'done', summary: { ok: number; total: number; mode: BatchActionMode }): void;
}>();

const mode = ref<BatchActionMode>('pipeline');
const excludedIds = ref<Set<string>>(new Set());
const rowStates = ref<Record<string, RowState>>({});
const runningAll = ref(false);

// 可组合配置
const pipeToActive = ref(true);
const pipeLogHours = ref(true);
const pipeToClosing = ref(true);
const hoursDate = ref(props.todayStr);
const hoursValue = ref(0.5);
const hoursMode = ref<'add' | 'set'>('add');
const writeHoursRemote = ref(true);
const logAutoActivate = ref(true);
const solution = ref('已解决');

watch(
  () => props.open,
  (val) => {
    if (!val) return;
    excludedIds.value = new Set();
    rowStates.value = {};
    runningAll.value = false;
    mode.value = props.initialMode ?? 'pipeline';
    // 默认日期不允许超过今天
    hoursDate.value = props.defaultDate && props.defaultDate <= props.todayStr ? props.defaultDate : props.todayStr;
    if (hoursValue.value <= 0) hoursValue.value = 0.5;
    solution.value = '已解决';
    pipeToActive.value = true;
    pipeLogHours.value = true;
    pipeToClosing.value = true;
    writeHoursRemote.value = true;
    logAutoActivate.value = true;
  },
);

const hasDefect = computed(() => props.items.some((i) => isDefect(i)));
const blockedCount = computed(() => props.items.filter((i) => !isClosed(i) && isStatusBlocked(i)).length);
const closedCount = computed(() => props.items.filter((i) => isClosed(i)).length);

const activeTargets = computed(() =>
  props.items.filter((i) => !excludedIds.value.has(i.objectId) && rowStates.value[i.objectId]?.status !== 'ok'),
);

const effectiveConfig = computed<BatchWorkflowConfig>(() => {
  const safeDate = hoursDate.value && hoursDate.value <= props.todayStr ? hoursDate.value : props.todayStr;
  if (mode.value === 'active') {
    return {
      toActive: true,
      logHours: false,
      hoursDate: safeDate,
      hoursValue: 0,
      hoursMode: 'add',
      writeHoursRemote: false,
      toClosing: false,
      solution: solution.value,
    };
  }
  if (mode.value === 'log') {
    return {
      toActive: writeHoursRemote.value && logAutoActivate.value,
      logHours: true,
      hoursDate: safeDate,
      hoursValue: roundHours(Number(hoursValue.value) || 0),
      hoursMode: hoursMode.value,
      writeHoursRemote: writeHoursRemote.value,
      toClosing: false,
      solution: solution.value,
    };
  }
  if (mode.value === 'complete') {
    return {
      toActive: false,
      logHours: false,
      hoursDate: safeDate,
      hoursValue: 0,
      hoursMode: 'add',
      writeHoursRemote: false,
      toClosing: true,
      solution: solution.value,
    };
  }
  return {
    toActive: pipeToActive.value,
    logHours: pipeLogHours.value,
    hoursDate: safeDate,
    hoursValue: roundHours(Number(hoursValue.value) || 0),
    hoursMode: hoursMode.value,
    writeHoursRemote: writeHoursRemote.value,
    toClosing: pipeToClosing.value,
    solution: solution.value,
  };
});

const canExecute = computed(() => {
  if (runningAll.value || activeTargets.value.length === 0) return false;
  const cfg = effectiveConfig.value;
  if (!cfg.toActive && !cfg.logHours && !cfg.toClosing) return false;
  if (cfg.logHours && (!cfg.hoursDate || cfg.hoursDate > props.todayStr || cfg.hoursValue <= 0)) return false;
  return true;
});

const showHoursPanel = computed(
  () => mode.value === 'log' || (mode.value === 'pipeline' && pipeLogHours.value),
);
const showSolutionPanel = computed(
  () => hasDefect.value && (mode.value === 'complete' || (mode.value === 'pipeline' && pipeToClosing.value)),
);

const primaryButtonLabel = computed(() => {
  if (runningAll.value) return '批量执行中…';
  const n = activeTargets.value.length;
  if (mode.value === 'active') return `一键扭转开工 (${n})`;
  if (mode.value === 'log') return `${writeHoursRemote.value ? '记录并写回工时' : '批量记录本地工时'} (${n})`;
  if (mode.value === 'complete') return `一键切换完成 (${n})`;
  return `一键执行流水线 (${n})`;
});

const headerDescription = computed(() => {
  if (mode.value === 'active') {
    return '将处于「待处理/未开始」的事项流转至可登记工时状态（自动补齐实际开始/计划时间）。';
  }
  if (mode.value === 'log') {
    return '支持 0.1h 精度批量累加或覆盖登记工时，可同步写回 AITOP（禁止未来日期）。';
  }
  if (mode.value === 'complete') {
    return '将选中项批量扭转至「已处理/已解决/已完成」等收尾状态，自动补齐解决方案与实际完成时间。';
  }
  return '可自由组合「扭转开工 → 记录/写回工时 → 切换完成」，一次点击逐条完成闭环。';
});

function toggleExclude(objectId: string) {
  const next = new Set(excludedIds.value);
  if (next.has(objectId)) next.delete(objectId);
  else next.add(objectId);
  excludedIds.value = next;
}

function setMode(val: unknown) {
  if (runningAll.value) return;
  if (val === 'active' || val === 'log' || val === 'complete' || val === 'pipeline') {
    mode.value = val;
    rowStates.value = {};
  }
}

async function runSingle(item: AitopItem): Promise<boolean> {
  rowStates.value = { ...rowStates.value, [item.objectId]: { status: 'running' } };
  const res = await props.runItem(item, effectiveConfig.value);
  rowStates.value = {
    ...rowStates.value,
    [item.objectId]: res.ok
      ? { status: 'ok', steps: res.steps }
      : { status: 'fail', steps: res.steps, message: res.reason ?? '执行失败' },
  };
  return res.ok;
}

async function runBatch() {
  const targets = [...activeTargets.value];
  if (!targets.length) return;
  runningAll.value = true;
  let okCount = 0;
  for (const item of targets) {
    if (await runSingle(item)) okCount++;
  }
  runningAll.value = false;
  emit('done', { ok: okCount, total: targets.length, mode: mode.value });
  emit(
    'notify',
    `批量操作完成：成功 ${okCount}/${targets.length} 条`,
    okCount === targets.length ? 'success' : 'warning',
  );
}

function itemLocalHours(objectId: string): number {
  const safeDate = hoursDate.value && hoursDate.value <= props.todayStr ? hoursDate.value : props.todayStr;
  return props.localHoursOf ? roundHours(props.localHoursOf(objectId, safeDate)) : 0;
}
</script>

<template>
  <DialogRoot :open="open" @update:open="emit('update:open', $event)">
    <DialogContent
      class="!flex !max-h-[min(700px,calc(100vh-2rem))] !w-[min(680px,calc(100vw-2rem))] !max-w-none !flex-col !gap-0 !overflow-hidden !border-slate-200 !bg-white !p-0 dark:!border-[#292556] dark:!bg-[#151230]"
    >
      <header class="shrink-0 border-b border-slate-200/80 px-4 pt-3.5 pb-3 dark:border-white/[0.08]">
        <div class="flex items-start justify-between gap-2">
          <div>
            <DialogTitle class="flex items-center gap-2 text-sm font-semibold">
              <i class="i-lucide-layers h-4 w-4 text-indigo-500" />
              <span>批量处理中心</span>
              <Badge variant="indigo" class="font-mono !px-1.5 !py-0 !text-[10px]">
                共 {{ items.length }} 条
              </Badge>
              <Badge v-if="blockedCount > 0" variant="warning" class="font-mono !px-1.5 !py-0 !text-[10px]">
                {{ blockedCount }} 待开工
              </Badge>
              <Badge v-if="closedCount > 0" variant="success" class="font-mono !px-1.5 !py-0 !text-[10px]">
                {{ closedCount }} 已完成
              </Badge>
            </DialogTitle>
            <DialogDescription class="mt-0.5 text-[11px] opacity-65">
              {{ headerDescription }}
            </DialogDescription>
          </div>
          <DialogClose as-child>
            <Button variant="ghost" size="icon-sm" icon="i-lucide-x" :disabled="runningAll" />
          </DialogClose>
        </div>

        <div class="mt-3">
          <SegmentedControl
            :model-value="mode"
            :options="MODE_OPTIONS"
            :disabled="runningAll"
            @update:model-value="setMode"
          />
        </div>
      </header>

      <!-- 配置区 -->
      <section class="shrink-0 space-y-2.5 border-b border-slate-200/70 bg-slate-50/70 px-4 py-3 dark:border-white/[0.08] dark:bg-white/[0.02]">
        <!-- 流水线步骤开关 -->
        <div v-if="mode === 'pipeline'" class="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
          <label class="flex cursor-pointer items-center gap-2">
            <Switch v-model="pipeToActive" size="sm" :disabled="runningAll" />
            <span class="font-medium">1. 阻塞项先扭转开工</span>
          </label>
          <label class="flex cursor-pointer items-center gap-2">
            <Switch v-model="pipeLogHours" size="sm" :disabled="runningAll" />
            <span class="font-medium">2. 记录工时</span>
          </label>
          <label class="flex cursor-pointer items-center gap-2">
            <Switch v-model="pipeToClosing" size="sm" :disabled="runningAll" />
            <span class="font-medium">3. 切换完成/已解决</span>
          </label>
        </div>

        <!-- 工时配置面板 -->
        <div
          v-if="showHoursPanel"
          class="space-y-2.5 rounded-xl border border-indigo-200/70 bg-white/90 px-3 py-2.5 dark:border-indigo-500/25 dark:bg-[#191538]"
        >
          <!-- 第 1 行：日期 + 工时 + 模式 -->
          <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div class="flex items-center gap-1.5">
              <span class="shrink-0 text-[11px] opacity-65">日期</span>
              <DatePicker
                v-model="hoursDate"
                :max="todayStr"
                :clearable="false"
                :disabled="runningAll"
                class="!w-[134px]"
              />
            </div>

            <div class="flex items-center gap-1.5">
              <span class="shrink-0 text-[11px] opacity-65">工时</span>
              <HoursInput
                v-model="hoursValue"
                size="sm"
                :step="0.1"
                :min="0.1"
                :max="MAX_DAILY_HOURS"
                :disabled="runningAll"
                aria-label="批量工时"
                class="!w-[104px]"
              />
            </div>

            <div class="ml-auto flex shrink-0 items-center gap-1.5">
              <span class="text-[11px] opacity-65">方式</span>
              <SegmentedControl
                :model-value="hoursMode"
                :options="HOURS_MODE_OPTIONS"
                size="sm"
                :disabled="runningAll"
                class="!w-[136px]"
                @update:model-value="(v) => (hoursMode = v === 'set' ? 'set' : 'add')"
              />
            </div>
          </div>

          <!-- 第 2 行：快选预设 + 写回选项 -->
          <div class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/60 pt-2 text-[11px] dark:border-white/[0.06]">
            <div class="flex items-center gap-1.5">
              <span class="shrink-0 opacity-65">快选</span>
              <div class="flex items-center gap-1">
                <button
                  v-for="preset in QUICK_HOURS"
                  :key="preset"
                  type="button"
                  class="rounded-md px-2 py-0.5 font-mono text-[10.5px] transition-colors"
                  :class="
                    hoursValue === preset
                      ? 'bg-indigo-500 font-semibold text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-white/[0.08] dark:text-slate-300 dark:hover:bg-white/[0.14]'
                  "
                  :disabled="runningAll"
                  @click="hoursValue = preset"
                >
                  {{ preset }}h
                </button>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              <label class="flex cursor-pointer items-center gap-1.5">
                <Switch v-model="writeHoursRemote" size="sm" :disabled="runningAll" />
                <span>立即写回 AITOP</span>
              </label>
              <label
                v-if="mode === 'log' && writeHoursRemote"
                class="flex cursor-pointer items-center gap-1.5"
              >
                <Switch v-model="logAutoActivate" size="sm" :disabled="runningAll" />
                <span>阻塞项先扭转开工</span>
              </label>
            </div>
          </div>
        </div>

        <!-- 缺陷解决方案配置 -->
        <div
          v-if="showSolutionPanel"
          class="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200/80 bg-white/90 px-3 py-2 text-[11px] dark:border-amber-500/25 dark:bg-[#191538]"
        >
          <span class="shrink-0 font-medium opacity-75">缺陷解决方案</span>
          <div class="flex flex-1 flex-wrap items-center gap-1">
            <button
              v-for="opt in SOLUTION_OPTIONS"
              :key="opt.value"
              type="button"
              class="rounded-md px-2 py-0.5 text-[10px] transition-colors"
              :class="
                solution === opt.value
                  ? 'bg-indigo-500 font-medium text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-white/[0.08] dark:text-slate-200'
              "
              :disabled="runningAll"
              @click="solution = opt.value"
            >
              {{ opt.label }}
            </button>
          </div>
          <Select
            v-model="solution"
            :options="SOLUTION_OPTIONS"
            :disabled="runningAll"
            placeholder="解决方案"
            class="!w-[116px]"
          />
        </div>
      </section>

      <!-- 待处理队列 -->
      <div class="flex-1 overflow-y-auto p-4">
        <div v-if="items.length" class="space-y-2">
          <div
            v-for="item in items"
            :key="item.objectId"
            class="flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 transition-all"
            :class="
              rowStates[item.objectId]?.status === 'ok'
                ? 'border-emerald-300/70 bg-emerald-50/55 dark:border-emerald-500/30 dark:bg-emerald-500/10'
                : rowStates[item.objectId]?.status === 'fail'
                  ? 'border-rose-300/75 bg-rose-50/55 dark:border-rose-500/30 dark:bg-rose-500/10'
                  : excludedIds.has(item.objectId)
                    ? 'border-slate-200/60 bg-slate-50/40 opacity-50 dark:border-white/[0.06] dark:bg-white/[0.02]'
                    : 'border-slate-200/85 bg-white dark:border-white/[0.09] dark:bg-[#191538]'
            "
          >
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
                <button
                  type="button"
                  class="font-mono font-semibold text-indigo-600 hover:underline dark:text-indigo-300"
                  @click="emit('selectItem', item.objectId); emit('update:open', false)"
                >
                  {{ item.key }}
                </button>
                <Badge :variant="isDefect(item) ? 'destructive' : 'indigo'" class="!px-1.5 !py-0 !text-[9px]">
                  {{ item.itemType }}
                </Badge>
                <span class="font-mono text-[10px] opacity-65">
                  {{ item.status }}
                  <template v-if="mode === 'active' && isStatusBlocked(item)">
                    → <strong class="text-amber-700 dark:text-amber-300">{{ requiredStatus(item) ?? '进行中' }}</strong>
                  </template>
                  <template v-else-if="showHoursPanel && itemLocalHours(item.objectId) > 0">
                    · 当日草稿 {{ itemLocalHours(item.objectId) }}h
                  </template>
                </span>
              </div>
              <p class="mt-0.5 truncate text-xs font-medium">{{ item.name }}</p>

              <!-- 步骤进度徽标 -->
              <div v-if="rowStates[item.objectId]?.steps?.length" class="mt-1.5 flex flex-wrap items-center gap-1">
                <Badge
                  v-for="(step, idx) in rowStates[item.objectId]?.steps"
                  :key="idx"
                  :variant="step.ok ? 'success' : 'destructive'"
                  class="!px-1.5 !py-0 !text-[9px]"
                  :title="step.detail"
                >
                  {{ step.label }}
                </Badge>
              </div>
              <p
                v-if="rowStates[item.objectId]?.message"
                class="mt-1 text-[11px] text-rose-600 dark:text-rose-400"
              >
                {{ rowStates[item.objectId]?.message }}
              </p>
            </div>

            <div class="flex shrink-0 items-center gap-1">
              <template v-if="rowStates[item.objectId]?.status === 'ok'">
                <Badge variant="success" class="!px-2 !py-0.5 !text-[10px]">已完成</Badge>
              </template>
              <template v-else-if="rowStates[item.objectId]?.status === 'running'">
                <Badge variant="indigo" class="!px-2 !py-0.5 !text-[10px]">执行中…</Badge>
              </template>
              <template v-else>
                <Button
                  v-if="!excludedIds.has(item.objectId)"
                  variant="secondary"
                  size="sm"
                  class="!h-6 !rounded-md !px-2 !text-[10px]"
                  :disabled="!canExecute"
                  @click="runSingle(item)"
                >
                  单条执行
                </Button>
                <Tooltip content="在 AITOP 原页打开">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    icon="i-lucide-external-link"
                    class="!h-6 !w-6 opacity-60 hover:opacity-100"
                    @click="emit('openExternal', item.key)"
                  />
                </Tooltip>
                <Tooltip :content="excludedIds.has(item.objectId) ? '重新纳入本次批量处理' : '本次先排除这条'">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    :icon="excludedIds.has(item.objectId) ? 'i-lucide-rotate-ccw' : 'i-lucide-x'"
                    class="!h-6 !w-6 opacity-60 hover:opacity-100"
                    :disabled="runningAll"
                    @click="toggleExclude(item.objectId)"
                  />
                </Tooltip>
              </template>
            </div>
          </div>
        </div>

        <Empty
          v-else
          icon="i-lucide-inbox"
          title="没有选中的事项"
          description="先在列表勾选需要批量处理的 Bug 或任务。"
          class="py-10"
        />
      </div>

      <footer class="flex shrink-0 items-center justify-between gap-2 border-t border-slate-200/80 bg-slate-50/70 px-4 py-3 dark:border-white/[0.08] dark:bg-white/[0.02]">
        <span class="text-[11px] opacity-65">
          本次将处理 <strong>{{ activeTargets.length }}</strong> 条
          <template v-if="excludedIds.size > 0">（已排除 {{ excludedIds.size }} 条）</template>
          <template v-if="showHoursPanel && writeHoursRemote"> · 自动双请求同步总工时</template>
        </span>
        <div class="flex items-center gap-2">
          <Button variant="ghost" size="sm" :disabled="runningAll" @click="emit('update:open', false)">关闭</Button>
          <Button
            variant="primary"
            size="sm"
            :icon="mode === 'complete' ? 'i-lucide-check-circle-2' : mode === 'log' ? 'i-lucide-clock' : 'i-lucide-zap'"
            :disabled="!canExecute"
            @click="runBatch"
          >
            {{ primaryButtonLabel }}
          </Button>
        </div>
      </footer>
    </DialogContent>
  </DialogRoot>
</template>
