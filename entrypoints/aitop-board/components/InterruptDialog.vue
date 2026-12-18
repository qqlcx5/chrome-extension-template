<script lang="ts" setup>
import { computed, reactive, ref, watch } from 'vue';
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
  Input,
  RadioGroupIndicator,
  RadioGroupItem,
  RadioGroupRoot,
  Select,
  Textarea,
} from '@/components/ui';
import type { AitopItem, Handoff, PlanEntry, Priority, TriageAnswers } from '@/types/aitop';
import { GOAL } from '@/services/aitop/goal';
import {
  EMPTY_TRIAGE,
  TRIAGE_QUESTIONS,
  rankCandidates,
  triagePriority,
  triageScore,
} from '@/services/aitop/triage';
import { useCockedStrips } from '../composables/useCockedStrips';

const props = defineProps<{
  open: boolean;
  incoming: AitopItem | null;
  candidates: Array<{ item: AitopItem; entry: PlanEntry }>;
  /** 今天已经排了多少小时 */
  todayPlanned: number;
}>();

const emit = defineEmits<{
  (e: 'update:open', value: boolean): void;
  (
    e: 'confirm',
    payload: {
      priority: Priority;
      bumpedObjectId: string;
      nextStep: string;
      appetite: number;
      triage: TriageAnswers;
      score: number;
      handoff?: Handoff;
    },
  ): void;
}>();

const { cock, isOverSoftLimit, cockedCount } = useCockedStrips();

const answers = reactive<TriageAnswers>({ ...EMPTY_TRIAGE });
const priority = ref<string>('P1');
const priorityTouched = ref(false);
const bumped = ref('');
const nextStep = ref('');
const ifThen = ref('');
const appetite = ref('2');
const showTriage = ref(false);
const fullHandoff = ref(false);
const handoff = reactive<Handoff>({ situation: '', background: '', recommendation: '', need: '' });

const ranked = computed(() => rankCandidates(props.candidates));
const cheapest = computed(() => ranked.value[0] ?? null);
const picked = computed(() => ranked.value.find((r) => r.item.objectId === bumped.value) ?? null);

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    Object.assign(answers, EMPTY_TRIAGE);
    priority.value = 'P1';
    priorityTouched.value = false;
    bumped.value = cheapest.value?.item.objectId ?? '';
    nextStep.value = '';
    ifThen.value = '';
    appetite.value = '2';
    showTriage.value = false;
    fullHandoff.value = false;
    Object.assign(handoff, { situation: '', background: '', recommendation: '', need: '' });
  },
);

const score = computed(() => triageScore(answers));
const suggested = computed(() => triagePriority(score.value));

watch(suggested, (next) => {
  if (!priorityTouched.value) priority.value = next;
});

const appetiteHours = computed(() => Number(appetite.value) || 2);

/** 顶掉一条、插进一条之后，今天总共排了多少 */
const plannedAfter = computed(
  () =>
    Math.round(
      (props.todayPlanned - (picked.value?.entry.appetite ?? 0) + appetiteHours.value) * 10,
    ) / 10,
);

const afterTone = computed(() =>
  plannedAfter.value > GOAL.dailyMax
    ? 'bad'
    : plannedAfter.value > GOAL.dailyPlannableHours
      ? 'warn'
      : 'ok',
);

const priorityOptions = [
  { value: 'P0', label: 'P0 · 今天必须做完' },
  { value: 'P1', label: 'P1 · 本周必须做完' },
  { value: 'P2', label: 'P2 · 可以顺延' },
  { value: 'P3', label: 'P3 · 有空再说' },
];

const appetiteOptions = [
  { value: '0.5', label: '0.5 小时' },
  { value: '1', label: '1 小时' },
  { value: '2', label: '2 小时' },
  { value: '3', label: '3 小时' },
  { value: '4', label: '4 小时' },
  { value: '6', label: '6 小时' },
];

const canConfirm = computed(() => !!bumped.value && nextStep.value.trim().length > 0);

function submit() {
  if (!canConfirm.value) return;
  const trimmedNext = nextStep.value.trim();
  const trimmedIfThen = ifThen.value.trim();

  // 自动将被顶任务设为 ATC 歪斜锚点（Cocked Strip），保存微缩 I-PASS 断点
  cock(bumped.value, {
    nextAction: trimmedNext,
    ifThen: trimmedIfThen || undefined,
  });

  emit('confirm', {
    priority: priority.value as Priority,
    bumpedObjectId: bumped.value,
    nextStep: trimmedNext,
    appetite: appetiteHours.value,
    triage: { ...answers },
    score: score.value,
    handoff: fullHandoff.value ? { ...handoff } : undefined,
  });
}
</script>

<template>
  <DialogRoot :open="open" @update:open="emit('update:open', $event)">
    <DialogContent
      class="!flex !max-h-[min(640px,calc(100vh-2rem))] !w-[min(560px,calc(100vw-2rem))] !max-w-none !flex-col !gap-0 !overflow-hidden !border-slate-200 !bg-white !p-0 dark:!border-[#292556] dark:!bg-[#151230]"
    >
      <header class="flex shrink-0 items-start justify-between gap-2 border-b border-slate-100 px-4 pt-3.5 pb-2.5 dark:border-[#25204d]">
        <div class="min-w-0">
          <DialogTitle class="flex items-center gap-1.5 text-sm font-semibold">
            <i class="i-lucide-zap h-4 w-4 text-amber-500" />
            <span>极速插单 · 留断点秒切</span>
          </DialogTitle>
          <DialogDescription class="mt-0.5 text-[11px] opacity-60">
            选被顶任务并写 1 行回来先做什么（&lt;10 秒），系统自动将该任务设为歪斜锚点。
          </DialogDescription>
        </div>
        <DialogClose as-child>
          <Button variant="ghost" size="icon-sm" icon="i-lucide-x" />
        </DialogClose>
      </header>

      <!-- 后果账本：先看这一单要付什么代价 -->
      <div
        class="grid shrink-0 grid-cols-3 gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-2 dark:border-[#25204d] dark:bg-[#1d1942]/60"
      >
        <div>
          <div class="text-[10px] opacity-55">顶掉（自动错位）</div>
          <div class="flex items-baseline gap-1 font-mono text-xs tabular-nums">
            <span class="min-w-0 truncate" :title="picked?.item.key">{{ picked ? picked.item.key : '待选' }}</span>
            <span v-if="picked" class="shrink-0 opacity-55">腾 {{ picked.entry.appetite }}h</span>
          </div>
        </div>
        <div>
          <div class="text-[10px] opacity-55">今天已排</div>
          <div class="font-mono text-xs tabular-nums">{{ todayPlanned }} / {{ GOAL.dailyPlannableHours }}h</div>
        </div>
        <div>
          <div class="text-[10px] opacity-55">顶掉之后</div>
          <div
            class="font-mono text-xs tabular-nums"
            :class="
              afterTone === 'bad'
                ? 'text-rose-600 dark:text-rose-400'
                : afterTone === 'warn'
                  ? 'text-amber-600 dark:text-amber-400'
                  : ''
            "
          >
            {{ plannedAfter }}h
            <span v-if="afterTone === 'bad'" class="text-[10px]">超 {{ GOAL.dailyMax }}h</span>
            <span v-else-if="afterTone === 'warn'" class="text-[10px]">
              {{ plannedAfter > GOAL.dailyHours ? '吃弹性' : '用缓冲槽' }}
            </span>
          </div>
        </div>
      </div>

      <!-- 极速单页表单 -->
      <div class="flex-1 space-y-3 overflow-y-auto px-4 py-3">
        <!-- 插单目标与紧急度/时长 -->
        <div v-if="incoming" class="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 dark:border-white/[0.08] dark:bg-white/[0.03]">
          <div class="min-w-0">
            <div class="font-mono text-[10px] opacity-60">插单进来 · {{ incoming.key }}</div>
            <div class="truncate text-xs font-medium">{{ incoming.name }}</div>
          </div>
          <div class="flex shrink-0 items-center gap-1.5">
            <Select
              v-model="priority"
              :options="priorityOptions"
              class="!h-7 w-[112px] !text-[11px]"
              @update:model-value="priorityTouched = true"
            />
            <Select
              v-model="appetite"
              :options="appetiteOptions"
              class="!h-7 w-[88px] !text-[11px]"
            />
          </div>
        </div>

        <!-- 微缩 I-PASS：1 行 Next Action + 可选 1 行 If-Then -->
        <div class="space-y-2 rounded-xl border border-amber-300/70 bg-amber-50/45 p-3 dark:border-amber-400/30 dark:bg-amber-500/[0.06]">
          <div class="flex items-center justify-between gap-2">
            <span class="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-200">
              <i class="i-lucide-corner-up-right h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              <span>微缩断点卡（确认后自动设为歪斜锚点）</span>
            </span>
            <span
              v-if="isOverSoftLimit"
              class="font-mono text-[10px] text-amber-700 tabular-nums dark:text-amber-300"
            >
              已有 {{ cockedCount }} 条错位
            </span>
          </div>

          <div>
            <div class="mb-1 text-[11px] opacity-70">
              Next Action · 回来第一件事做什么 <span class="text-rose-500">*</span>
            </div>
            <Input
              v-model="nextStep"
              placeholder="例如：先跑通登录超时复现脚本，看第 42 行 token 过期逻辑"
              clearable
              @keydown.enter.prevent="submit"
            />
          </div>

          <div>
            <div class="mb-1 text-[11px] opacity-60">
              If-Then 应急预案（可选）
            </div>
            <Input
              v-model="ifThen"
              placeholder="例如：若测试环境仍不通，则先切 mock 补齐单测"
              clearable
              @keydown.enter.prevent="submit"
            />
          </div>
        </div>

        <!-- 顶掉哪条（默认自动选中延迟成本最低项） -->
        <div class="space-y-1.5">
          <div class="flex items-center justify-between text-[11px]">
            <span class="font-medium opacity-75">让出今日名额（默认推荐延迟成本最低）</span>
            <span class="font-mono opacity-50 tabular-nums">{{ ranked.length }} 条可选</span>
          </div>

          <RadioGroupRoot v-if="ranked.length" v-model="bumped" class="!gap-1.5">
            <label
              v-for="r in ranked"
              :key="r.item.objectId"
              class="flex cursor-pointer items-start gap-2 rounded-xl border px-2.5 py-1.5 transition-colors"
              :class="
                bumped === r.item.objectId
                  ? 'border-indigo-500 bg-indigo-500/[0.06]'
                  : 'border-slate-200 hover:bg-slate-50 dark:border-[#292556] dark:hover:bg-white/[0.04]'
              "
            >
              <RadioGroupItem
                :value="r.item.objectId"
                class="mt-0.5 flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-full border border-black/25 bg-white data-[state=checked]:border-indigo-500 data-[state=checked]:bg-indigo-500 dark:border-white/30 dark:bg-zinc-800"
              >
                <RadioGroupIndicator class="h-1.5 w-1.5 rounded-full bg-white" />
              </RadioGroupItem>
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="font-mono text-[11px] opacity-60">{{ r.item.key }}</span>
                  <Badge
                    :variant="r.delayCost <= 1.5 ? 'secondary' : r.delayCost <= 3 ? 'warning' : 'destructive'"
                    class="!px-1.5 !py-0 font-mono !text-[10px] tabular-nums"
                  >
                    延迟成本 {{ r.delayCost }}
                  </Badge>
                  <Badge v-if="cheapest?.item.objectId === r.item.objectId" variant="indigo" class="!px-1.5 !py-0 !text-[10px]">
                    推荐
                  </Badge>
                  <span class="ml-auto font-mono text-[10px] opacity-55 tabular-nums">占 {{ r.entry.appetite }}h</span>
                </div>
                <p class="truncate text-xs">{{ r.item.name || r.item.key }}</p>
              </div>
            </label>
          </RadioGroupRoot>

          <Empty
            v-else
            icon="i-lucide-calendar-x"
            title="今天没有在做的条目可顶"
            description="先把一条排进今天，插单才有得让"
          />
        </div>

        <!-- 默认折叠区 1：分诊快速打分（可选） -->
        <div class="rounded-xl border border-slate-200/75 dark:border-white/[0.08]">
          <button
            type="button"
            class="flex w-full items-center justify-between px-3 py-2 text-left text-[11px] font-medium opacity-75 hover:opacity-100"
            @click="showTriage = !showTriage"
          >
            <span class="flex items-center gap-1.5">
              <i class="i-lucide-stethoscope h-3.5 w-3.5" />
              <span>展开分诊评分（可选 · 当前建议 {{ suggested }}）</span>
            </span>
            <i
              class="h-3.5 w-3.5 transition-transform"
              :class="showTriage ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
            />
          </button>

          <div v-if="showTriage" class="space-y-1 border-t border-slate-200/70 px-3 py-2 dark:border-white/[0.07]">
            <label
              v-for="q in TRIAGE_QUESTIONS"
              :key="q.key"
              class="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-slate-100 dark:hover:bg-white/[0.05]"
            >
              <Checkbox v-model="answers[q.key]" />
              <span class="text-xs">{{ q.label }}</span>
              <span class="ml-auto text-[11px] opacity-45">{{ q.hint }}</span>
            </label>
          </div>
        </div>

        <!-- 默认折叠区 2：完整 4 段 SBAR（可选） -->
        <div class="rounded-xl border border-slate-200/75 dark:border-white/[0.08]">
          <button
            type="button"
            class="flex w-full items-center justify-between px-3 py-2 text-left text-[11px] font-medium opacity-75 hover:opacity-100"
            @click="fullHandoff = !fullHandoff"
          >
            <span class="flex items-center gap-1.5">
              <i class="i-lucide-file-text h-3.5 w-3.5" />
              <span>展开完整 SBAR（可选）</span>
            </span>
            <i
              class="h-3.5 w-3.5 transition-transform"
              :class="fullHandoff ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
            />
          </button>

          <div
            v-if="fullHandoff"
            class="grid grid-cols-1 gap-2 border-t border-slate-200/70 p-3 sm:grid-cols-2 dark:border-white/[0.07]"
          >
            <Textarea v-model="handoff.situation" :rows="2" placeholder="S 现状：做到哪一步了" />
            <Textarea v-model="handoff.background" :rows="2" placeholder="B 背景：为什么这么做、坑在哪" />
            <Textarea v-model="handoff.recommendation" :rows="2" placeholder="A/R 建议动作：回来先干这个" />
            <Textarea v-model="handoff.need" :rows="2" placeholder="需要什么：环境、权限、别人的答复" />
          </div>
        </div>
      </div>

      <footer class="flex shrink-0 items-center justify-between gap-2 border-t border-slate-100 px-4 py-3 dark:border-[#25204d]">
        <Button variant="ghost" size="sm" @click="emit('update:open', false)">取消</Button>
        <Button
          variant="primary"
          size="sm"
          icon="i-lucide-arrow-left-right"
          :disabled="!canConfirm"
          @click="submit"
        >
          确认插单并设错位锚点
        </Button>
      </footer>
    </DialogContent>
  </DialogRoot>
</template>
