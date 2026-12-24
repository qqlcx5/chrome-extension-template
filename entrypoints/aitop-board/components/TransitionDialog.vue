<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import dayjs from 'dayjs';
import {
  Badge,
  Button,
  Checkbox,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
  Empty,
  HoursInput,
  Input,
  RadioGroupIndicator,
  RadioGroupItem,
  RadioGroupRoot,
  Select,
  Skeleton,
} from '@/components/ui';
import type { AitopItem } from '@/types/aitop';
import { isDefect } from '@/services/aitop/plan';
import { checkTransitions, fetchItemWorkflow } from '@/services/aitop/source';
import { toTransitionOptions, transitionsFrom, type TransitionOption } from '@/services/aitop/transition';

const props = defineProps<{
  open: boolean;
  item: AitopItem | null;
  /** 外部当前已记录的工时（合并本地与远端），优先作为完成用时默认值 */
  externalHours?: number;
  /** 写回工时要求的状态：能扭到它的流转标成「解锁写回」 */
  requiredStatus?: string;
  running?: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:open', value: boolean): void;
  (
    e: 'confirm',
    payload: {
      workflowId: string;
      option: TransitionOption;
      extraFields?: Record<string, number | string | string[]>;
    },
  ): void;
  (e: 'open-aitop'): void;
}>();

const SOLUTION_OPTIONS = [
  { value: '已解决', label: '已解决' },
  { value: '重复缺陷', label: '重复缺陷' },
  { value: '设计如此', label: '设计如此' },
  { value: '无法复现', label: '无法复现' },
  { value: '外部原因', label: '外部原因' },
  { value: '不予解决', label: '不予解决' },
  { value: '延期处理', label: '延期处理' },
  { value: '转需求', label: '转需求' },
];

const loading = ref(false);
const error = ref('');
const workflowId = ref('');
const options = ref<TransitionOption[]>([]);
const picked = ref('');
const solution = ref('已解决');
const completionHours = ref<string | number>('');

const pickedOption = computed(() => options.value.find((o) => o.id === picked.value) ?? null);
const showClosingFields = computed(() => !!pickedOption.value?.isClosing && !!props.item);
const itemIsDefect = computed(() => !!props.item && isDefect(props.item));

function defaultCompletionHours(item: AitopItem): string {
  if (props.externalHours != null && Number.isFinite(props.externalHours) && props.externalHours > 0) {
    return String(Math.round(props.externalHours * 10) / 10);
  }
  const loggedSum = Math.round((item.manHours ?? []).reduce((s, r) => s + r.hours, 0) * 10) / 10;
  if (loggedSum > 0) return String(loggedSum);
  if (item.doneHours != null && item.doneHours > 0) {
    return String(Math.round(item.doneHours * 10) / 10);
  }
  return '';
}

async function load() {
  const item = props.item;
  options.value = [];
  picked.value = '';
  workflowId.value = '';
  error.value = '';
  if (!item) return;
  solution.value = '已解决';
  completionHours.value = defaultCompletionHours(item);
  if (!item.statusId) {
    error.value = '没取到当前状态 ID，刷新看板后再试';
    return;
  }

  loading.value = true;
  const wf = await fetchItemWorkflow(item.objectId);
  if (!wf.ok || !wf.workflow) {
    error.value = wf.error ?? '取工作流失败';
    loading.value = false;
    return;
  }
  workflowId.value = wf.workflow.objectId;

  const mine = transitionsFrom(wf.workflow, item.statusId);
  const check = await checkTransitions(
    mine.map((t) => ({ itemId: item.objectId, workflowId: wf.workflow!.objectId, transitionId: t.id })),
  );
  options.value = toTransitionOptions(wf.workflow, item.statusId, check.results ?? {}, item.objectId);

  const best =
    options.value.find((o) => o.runnable && o.targetName === props.requiredStatus) ??
    options.value.find((o) => o.runnable);
  picked.value = best?.id ?? '';
  loading.value = false;
}

watch(
  () => props.open,
  (open) => {
    if (open) void load();
  },
);

function submit() {
  const option = pickedOption.value;
  if (!option?.runnable || !workflowId.value) return;

  let extraFields: Record<string, number | string | string[]> | undefined;
  if (option.isClosing) {
    extraFields = {
      Actual_end_time: Date.now(),
    };
    if (itemIsDefect.value && solution.value) {
      extraFields.solution = [solution.value];
    }
    const parsedHours = Number(completionHours.value);
    const rawHoursStr = String(completionHours.value ?? '').trim();
    if (rawHoursStr !== '' && Number.isFinite(parsedHours) && parsedHours >= 0) {
      extraFields.Completion_time = Math.round(parsedHours * 10) / 10;
    }
  }

  emit('confirm', { workflowId: workflowId.value, option, extraFields });
}

const efbSelfTested = ref(false);
const efbCopied = ref(false);

const selectedOptionObj = computed(() => options.value.find((o) => o.id === picked.value) ?? null);
const showEfbChecklist = computed(() => {
  const target = selectedOptionObj.value?.targetName || selectedOptionObj.value?.name || '';
  return /待测试|已解决|已完成|处理完成|已处理|关闭|验证|提测/.test(target);
});

const itemTodayLogged = computed(() => {
  if (!props.item) return 0;
  const today = dayjs().format('YYYY-MM-DD');
  return props.item.manHours
    .filter((r) => r.workDate === today)
    .reduce((s, r) => s + (r.hours || 0), 0);
});

async function copyEfbHandoffNote() {
  if (!props.item) return;
  const target = selectedOptionObj.value?.targetName || '待测试';
  const text = [
    `【提测 / 流转核对】${props.item.key} ${props.item.name}`,
    `- 流转：${props.item.status} → ${target}`,
    `- 今日已登工时：${itemTodayLogged.value}h`,
    `- 核心路径自测：${efbSelfTested.value ? '已完成 ✓' : '待补充'}`,
  ].join('\n');
  try {
    await navigator.clipboard.writeText(text);
    efbCopied.value = true;
    setTimeout(() => (efbCopied.value = false), 1600);
  } catch {}
}
</script>

<template>
  <DialogRoot :open="open" @update:open="emit('update:open', $event)">
    <DialogContent
      class="!flex !max-h-[min(600px,calc(100vh-2rem))] !w-[min(520px,calc(100vw-2rem))] !max-w-none !flex-col !gap-0 !overflow-hidden !border-slate-200 !bg-white !p-0 dark:!border-[#292556] dark:!bg-[#151230]"
    >
      <header class="flex shrink-0 items-start justify-between gap-2 border-b border-slate-100 px-4 pt-3.5 pb-2.5 dark:border-[#25204d]">
        <div class="min-w-0">
          <DialogTitle class="text-sm font-semibold">扭转状态</DialogTitle>
          <DialogDescription class="mt-0.5 text-[11px] opacity-60">
            只能选工作流里从当前状态出发的流转；确认后状态立刻写回 AITOP。
          </DialogDescription>
        </div>
        <DialogClose as-child>
          <Button variant="ghost" size="icon-sm" icon="i-lucide-x" />
        </DialogClose>
      </header>

      <div class="flex-1 overflow-y-auto px-4 py-3">
        <div v-if="item" class="qoder-sub px-3 py-2">
          <div class="font-mono text-[11px] opacity-60">{{ item.key }} · {{ item.itemType }}</div>
          <div class="truncate text-xs font-medium">{{ item.name || item.key }}</div>
          <div class="mt-1 text-[11px] opacity-60">
            当前「{{ item.status }}」
            <template v-if="requiredStatus"> · 写回工时要求「{{ requiredStatus }}」</template>
          </div>
          <p v-if="!item.actualStart" class="mt-1 text-[11px] text-indigo-600 dark:text-indigo-300">
            还没有实际开始时间，扭转前会自动补成现在
          </p>
        </div>

        <div v-if="loading" class="mt-2 flex flex-col gap-2">
          <Skeleton class="h-14 w-full" />
          <Skeleton class="h-14 w-full" />
        </div>

        <p v-else-if="error" class="mt-2 text-xs text-rose-600 dark:text-rose-400">{{ error }}</p>

        <RadioGroupRoot v-else-if="options.length" v-model="picked" class="mt-2 !gap-1.5">
          <label
            v-for="o in options"
            :key="o.id"
            class="flex items-start gap-2 rounded-xl border px-2.5 py-2 transition-colors"
            :class="[
              o.runnable ? 'cursor-pointer' : 'cursor-not-allowed opacity-60',
              picked === o.id
                ? 'border-indigo-500 bg-indigo-500/[0.06]'
                : 'border-slate-200 hover:bg-slate-50 dark:border-[#292556] dark:hover:bg-white/[0.04]',
            ]"
          >
            <RadioGroupItem
              :value="o.id"
              :disabled="!o.runnable"
              class="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-black/25 bg-white data-[state=checked]:border-indigo-500 data-[state=checked]:bg-indigo-500 dark:border-white/30 dark:bg-zinc-800"
            >
              <RadioGroupIndicator class="h-1.5 w-1.5 rounded-full bg-white" />
            </RadioGroupItem>
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="text-xs font-medium">{{ o.name }}</span>
                <i class="i-lucide-arrow-right text-[11px] opacity-40" />
                <span class="text-xs">{{ o.targetName }}</span>
                <Badge
                  v-if="requiredStatus && o.targetName === requiredStatus"
                  variant="success"
                  class="!px-1.5 !py-0 !text-[10px]"
                >
                  解锁写回
                </Badge>
              </div>
              <p v-if="!o.runnable && o.reason" class="mt-0.5 text-[11px] text-amber-600 dark:text-amber-400">
                {{ o.reason }}
              </p>
              <p v-else-if="o.hint" class="mt-0.5 text-[11px] text-indigo-600 dark:text-indigo-300">
                {{ o.hint }}
              </p>
            </div>
          </label>
        </RadioGroupRoot>

        <Empty
          v-else
          class="mt-2"
          icon="i-lucide-git-branch"
          title="当前状态没有可走的流转"
          description="要么已经到头，要么流转条件不归你；回 AITOP 页面里看工作流"
        >
          <Button variant="secondary" size="sm" icon="i-lucide-external-link" @click="emit('open-aitop')">
            打开 AITOP
          </Button>
        </Empty>

        <!-- 航空 EFB 流转前 3 秒防错检查单（提测 / 解决 / 完成类流转自动亮起） -->
        <div
          v-if="showEfbChecklist && item"
          class="mt-3 space-y-2 rounded-xl border border-amber-300/70 bg-amber-50/60 p-3 text-[11px] dark:border-amber-500/30 dark:bg-amber-500/10"
        >
          <div class="flex items-center justify-between">
            <span class="flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-200">
              <i class="i-lucide-clipboard-check h-3.5 w-3.5" />
              EFB 提测 / 收尾防错检查单
            </span>
            <Button
              variant="ghost"
              size="sm"
              :icon="efbCopied ? 'i-lucide-check' : 'i-lucide-copy'"
              class="!h-6 !rounded-md !px-1.5 !text-[10px]"
              @click="copyEfbHandoffNote"
            >
              {{ efbCopied ? '已复制' : '复制提测摘要' }}
            </Button>
          </div>
          <div class="space-y-1.5">
            <div class="flex items-center justify-between">
              <span class="opacity-80">1. 今日 AITOP 工时记录</span>
              <Badge :variant="itemTodayLogged > 0 ? 'success' : 'warning'" class="!px-1.5 !py-0 !text-[10px]">
                {{ itemTodayLogged > 0 ? `已写回 ${itemTodayLogged}h ✓` : '今日尚未写回工时' }}
              </Badge>
            </div>
            <label class="flex cursor-pointer items-center justify-between gap-2">
              <span class="opacity-80">2. 已完成核心路径自测 / 代码分支已确认</span>
              <Checkbox v-model="efbSelfTested" />
            </label>
          </div>
        </div>

        <!-- 收尾流转必填字段补齐（处理完成 / 已处理） -->
        <div
          v-if="showClosingFields"
          class="mt-3 space-y-2.5 rounded-xl border border-indigo-200/80 bg-indigo-50/60 p-3 dark:border-indigo-500/30 dark:bg-indigo-500/10"
        >
          <div class="flex items-center justify-between text-[11px]">
            <span class="font-semibold text-indigo-700 dark:text-indigo-300">收尾字段补齐（流转前自动写回 AITOP）</span>
            <span class="opacity-60">实际结束时间：此刻</span>
          </div>

          <div v-if="itemIsDefect">
            <div class="mb-1.5 text-[11px] opacity-70">解决方案（点击快选或下拉选择）</div>
            <div class="mb-2 flex flex-wrap gap-1">
              <button
                v-for="opt in SOLUTION_OPTIONS"
                :key="opt.value"
                type="button"
                class="rounded-md px-2 py-0.5 text-[11px] transition-colors"
                :class="
                  solution === opt.value
                    ? 'bg-indigo-500 font-medium text-white'
                    : 'bg-white/85 text-slate-700 hover:bg-white dark:bg-white/[0.08] dark:text-slate-200'
                "
                @click="solution = opt.value"
              >
                {{ opt.label }}
              </button>
            </div>
            <Select v-model="solution" :options="SOLUTION_OPTIONS" placeholder="选择解决方案" />
          </div>

          <div>
            <div class="mb-1 text-[11px] opacity-70">完成用时（小时）</div>
            <HoursInput
              v-model="completionHours"
              size="md"
              :step="0.1"
              :min="0"
              :max="240"
              placeholder="例如 2.3"
              aria-label="完成用时"
              class="w-full"
            />
          </div>
        </div>
      </div>

      <footer class="flex shrink-0 items-center justify-between gap-2 border-t border-slate-100 px-4 py-3 dark:border-[#25204d]">
        <Button variant="ghost" size="sm" @click="emit('update:open', false)">取消</Button>
        <Button
          variant="primary"
          size="sm"
          icon="i-lucide-git-branch"
          :disabled="!pickedOption?.runnable || running"
          @click="submit"
        >
          {{ running ? '扭转中…' : '确认扭转' }}
        </Button>
      </footer>
    </DialogContent>
  </DialogRoot>
</template>
