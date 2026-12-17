<script lang="ts" setup>
import { computed, ref } from 'vue';
import {
  Badge,
  Button,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
} from '@/components/ui';
import type { AitopItem } from '@/types/aitop';
import { runInsertForecast } from '@/services/aitop/flowMetrics';

const props = defineProps<{
  open: boolean;
  items: AitopItem[];
  existingPlannedHours: number;
  restDays: string[];
  todayStr: string;
}>();

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void;
  (e: 'notify', msg: string, type?: 'success' | 'info' | 'warning' | 'error'): void;
}>();

const insertHours = ref<number>(16);
const PRESETS = [4, 8, 16, 24, 40];

const forecast = computed(() =>
  runInsertForecast({
    items: props.items,
    existingPlannedHours: props.existingPlannedHours,
    insertHours: Math.max(0.5, Number(insertHours.value) || 0.5),
    restDays: props.restDays,
    todayStr: props.todayStr,
  }),
);

async function copyReply() {
  try {
    await navigator.clipboard.writeText(forecast.value.replyText);
    emit('notify', '已复制排期评估答复文案，可直接发给产品/PM', 'success');
  } catch {
    emit('notify', '复制失败，请手动选中下方文案复制', 'warning');
  }
}
</script>

<template>
  <DialogRoot :open="open" @update:open="emit('update:open', $event)">
    <DialogContent
      class="!flex !max-h-[min(620px,calc(100vh-2rem))] !w-[min(560px,calc(100vw-2rem))] !max-w-none !flex-col !gap-0 !overflow-hidden !border-slate-200 !bg-white !p-0 dark:!border-[#292556] dark:!bg-[#151230]"
    >
      <div class="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-3 dark:border-white/[0.08]">
        <div>
          <DialogTitle class="flex items-center gap-2 text-sm font-semibold">
            <i class="i-lucide-dice-5 h-4 w-4 text-indigo-500" />
            插单概率试算器（蒙特卡洛 1000 次仿真）
          </DialogTitle>
          <DialogDescription class="mt-0.5 text-[11px] opacity-65">
            基于你近 45 天真实日均有效产出（{{ forecast.avgDailyThroughput }}h/天）与当前在排 {{ existingPlannedHours }}h 进行概率预测。
          </DialogDescription>
        </div>
        <Button size="icon-sm" variant="ghost" icon="i-lucide-x" @click="emit('update:open', false)" />
      </div>

      <div class="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
        <!-- Input Hours -->
        <div class="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="font-medium opacity-80">假设新增插单估时（小时）</span>
            <div class="flex items-center gap-1">
              <button
                v-for="p in PRESETS"
                :key="p"
                type="button"
                class="cursor-pointer rounded-md border-0 px-2 py-0.5 font-mono text-[11px] transition-colors"
                :class="
                  insertHours === p
                    ? 'bg-indigo-500 font-semibold text-white'
                    : 'bg-white text-slate-600 hover:bg-slate-200/70 dark:bg-white/[0.08] dark:text-slate-200'
                "
                @click="insertHours = p"
              >
                {{ p }}h
              </button>
              <input
                v-model.number="insertHours"
                type="number"
                min="0.5"
                max="200"
                step="1"
                class="ml-1 h-7 w-18 rounded-lg border border-slate-200/90 bg-white px-2 font-mono text-xs outline-none focus:border-indigo-500 dark:border-white/[0.12] dark:bg-[#171433]"
              />
            </div>
          </div>
        </div>

        <!-- P50 / P85 / P95 Cards -->
        <div class="grid grid-cols-3 gap-2.5">
          <div class="rounded-xl border border-indigo-200/80 bg-indigo-50/60 p-3 dark:border-indigo-500/25 dark:bg-indigo-500/10">
            <div class="flex items-center justify-between text-[10px] opacity-75">
              <span>正常节奏</span>
              <Badge variant="indigo" class="!px-1 !py-0 !text-[9px]">50% 概率</Badge>
            </div>
            <div class="mt-1.5 font-mono text-base font-bold text-indigo-700 dark:text-indigo-200">
              {{ forecast.p50Date.slice(5) }}
            </div>
            <div class="mt-0.5 font-mono text-[10px] opacity-65">约 {{ forecast.p50Workdays }} 个工作日</div>
          </div>

          <div class="rounded-xl border border-emerald-300/80 bg-emerald-50/70 p-3 ring-1 ring-emerald-500/25 dark:border-emerald-500/30 dark:bg-emerald-500/12">
            <div class="flex items-center justify-between text-[10px] opacity-75">
              <span>稳妥承诺</span>
              <Badge variant="success" class="!px-1 !py-0 !text-[9px]">85% 推荐</Badge>
            </div>
            <div class="mt-1.5 font-mono text-base font-bold text-emerald-700 dark:text-emerald-200">
              {{ forecast.p85Date.slice(5) }}
            </div>
            <div class="mt-0.5 font-mono text-[10px] opacity-65">约 {{ forecast.p85Workdays }} 个工作日</div>
          </div>

          <div class="rounded-xl border border-amber-200/80 bg-amber-50/60 p-3 dark:border-amber-500/25 dark:bg-amber-500/10">
            <div class="flex items-center justify-between text-[10px] opacity-75">
              <span>极保守兜底</span>
              <Badge variant="warning" class="!px-1 !py-0 !text-[9px]">95% 概率</Badge>
            </div>
            <div class="mt-1.5 font-mono text-base font-bold text-amber-700 dark:text-amber-200">
              {{ forecast.p95Date.slice(5) }}
            </div>
            <div class="mt-0.5 font-mono text-[10px] opacity-65">约 {{ forecast.p95Workdays }} 个工作日</div>
          </div>
        </div>

        <!-- Ready-to-copy Reply -->
        <div class="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
          <div class="mb-1.5 flex items-center justify-between">
            <span class="text-[11px] font-semibold opacity-75">可直接发给产品 / PM 的回复草稿</span>
            <Button size="sm" variant="primary" icon="i-lucide-copy" class="!h-6 !rounded-md !px-2 !text-[10px]" @click="copyReply">
              一键复制答复
            </Button>
          </div>
          <pre class="m-0 whitespace-pre-wrap font-sans text-[11px] leading-relaxed opacity-85">{{ forecast.replyText }}</pre>
        </div>
      </div>
    </DialogContent>
  </DialogRoot>
</template>
