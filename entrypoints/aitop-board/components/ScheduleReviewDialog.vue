<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import {
  Badge,
  Button,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
  Empty,
  Switch,
  Tooltip,
} from '@/components/ui';
import type { ScheduleDraftItem } from '../composables/useBoardPlan';
import {
  suggestCalibratedHours,
  type CalibrationProfile,
} from '@/services/aitop/flowMetrics';

const props = defineProps<{
  open: boolean;
  calibration?: CalibrationProfile;
  generateDraft: (opts?: { includeStale?: boolean }) => ScheduleDraftItem[];
  writeItemSchedule: (input: {
    objectId: string;
    startDate: string;
    endDate: string;
    hours: number;
  }) => Promise<{ ok: boolean; error?: string }>;
}>();

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void;
  (e: 'applyLocal', draft: ScheduleDraftItem): void;
  (e: 'applyAllLocal', drafts: ScheduleDraftItem[]): void;
  (e: 'snoozeItem', objectId: string): void;
  (e: 'openExternal', key: string): void;
  (e: 'notify', msg: string, type?: 'success' | 'info' | 'warning' | 'error'): void;
}>();

const drafts = ref<ScheduleDraftItem[]>([]);
const includeStale = ref(false);
const batchWriting = ref(false);

function rebuildDraft() {
  drafts.value = props.generateDraft({ includeStale: includeStale.value });
}

watch(
  () => props.open,
  (val) => {
    if (val) rebuildDraft();
  },
);

watch(includeStale, () => {
  if (props.open) rebuildDraft();
});

const confirmedCount = computed(
  () => drafts.value.filter((d) => d.reviewState === 'confirmed').length,
);
const writtenCount = computed(
  () => drafts.value.filter((d) => d.reviewState === 'written').length,
);
const totalHours = computed(
  () => Math.round(drafts.value.reduce((s, d) => s + (Number(d.hours) || 0), 0) * 10) / 10,
);

function getCalibrated(item: ScheduleDraftItem) {
  if (!props.calibration) return null;
  const est = suggestCalibratedHours(item.hours, item.defect, props.calibration);
  if (!est.factor || est.calibratedHours === item.hours) return null;
  return est;
}

function applyCalibrationToItem(item: ScheduleDraftItem) {
  const est = getCalibrated(item);
  if (!est) return;
  item.hours = est.calibratedHours;
  if (item.reviewState === 'written') item.reviewState = 'confirmed';
}

function applyCalibrationAll() {
  let count = 0;
  for (const item of drafts.value) {
    const est = getCalibrated(item);
    if (est) {
      item.hours = est.calibratedHours;
      count += 1;
    }
  }
  if (count > 0) {
    emit('notify', `已按你的历史估时校准系数更新 ${count} 条工时建议`, 'info');
  }
}

function toggleConfirm(item: ScheduleDraftItem) {
  if (item.reviewState === 'written' || item.reviewState === 'writing') return;
  item.reviewState = item.reviewState === 'confirmed' ? 'pending' : 'confirmed';
  item.errorMsg = undefined;
}

function confirmAllPending() {
  for (const d of drafts.value) {
    if (d.reviewState === 'pending' || d.reviewState === 'error') {
      d.reviewState = 'confirmed';
      d.errorMsg = undefined;
    }
  }
}

function removeDraft(objectId: string) {
  drafts.value = drafts.value.filter((d) => d.objectId !== objectId);
}

function snoozeAndRemove(item: ScheduleDraftItem) {
  emit('snoozeItem', item.objectId);
  removeDraft(item.objectId);
  emit('notify', `已将 ${item.key} 挂起并移出本次规划`, 'info');
}

function onEditDate(item: ScheduleDraftItem) {
  if (item.endDate < item.startDate) {
    item.endDate = item.startDate;
  }
  if (item.reviewState === 'written') {
    item.reviewState = 'confirmed';
  }
}

async function commitSingleItem(item: ScheduleDraftItem) {
  if (item.reviewState === 'writing') return;
  item.reviewState = 'writing';
  item.errorMsg = undefined;

  if (!item.canWriteRemote) {
    emit('applyLocal', { ...item });
    item.reviewState = 'written';
    emit('notify', `${item.key}（缺陷计划字段只读）已应用到本地日历`, 'success');
    return;
  }

  const res = await props.writeItemSchedule({
    objectId: item.objectId,
    startDate: item.startDate,
    endDate: item.endDate,
    hours: item.hours,
  });

  if (res.ok) {
    emit('applyLocal', { ...item });
    item.reviewState = 'written';
    emit('notify', `已确认并写回 AITOP：${item.key}（${item.startDate.slice(5)}~${item.endDate.slice(5)} · ${item.hours}h）`, 'success');
  } else {
    item.reviewState = 'error';
    item.errorMsg = res.error || '写回失败';
    emit('notify', `${item.key} 写回失败：${item.errorMsg}`, 'error');
  }
}

async function commitAllConfirmed() {
  const targets = drafts.value.filter((d) => d.reviewState === 'confirmed');
  if (!targets.length || batchWriting.value) return;
  batchWriting.value = true;
  let okCount = 0;
  let failCount = 0;
  for (const item of targets) {
    await commitSingleItem(item);
    if (item.reviewState === 'written') okCount += 1;
    else failCount += 1;
  }
  batchWriting.value = false;
  emit(
    'notify',
    failCount > 0
      ? `批量写回完成：成功 ${okCount} 条，失败 ${failCount} 条`
      : `已全部写回 AITOP 并同步到本地日历（${okCount} 条）`,
    failCount > 0 ? 'warning' : 'success',
  );
}

function applyAllLocallyOnly() {
  if (!drafts.value.length) return;
  emit('applyAllLocal', drafts.value.map((d) => ({ ...d })));
  emit('notify', `已将 ${drafts.value.length} 条规划仅应用到本地日历（未修改 AITOP）`, 'info');
  emit('update:open', false);
}
</script>

<template>
  <DialogRoot :open="open" @update:open="emit('update:open', $event)">
    <DialogContent
      class="!flex !max-h-[min(86vh,calc(100vh-2rem))] !w-[min(860px,calc(100vw-2rem))] !max-w-none !flex-col !gap-0 !overflow-hidden !border-slate-200/90 !bg-white/98 !p-0 !shadow-2xl backdrop-blur-xl dark:!border-white/[0.12] dark:!bg-[#14112c]/98"
    >
      <!-- Header -->
      <div class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-3 dark:border-white/[0.08]">
        <div>
          <DialogTitle class="flex items-center gap-2 text-sm font-semibold">
            <i class="i-lucide-calendar-check-2 h-4 w-4 text-indigo-500" />
            一键规划确认台（先审核再写回 AITOP）
          </DialogTitle>
          <DialogDescription class="mt-0.5 text-[11px] opacity-65">
            生成的规划仅为本地草稿，不会自动改动 AITOP；可逐条调整起止日/工时、移出或挂起不需要的任务，确认后再写回。
          </DialogDescription>
        </div>

        <div class="flex items-center gap-2.5">
          <label class="flex cursor-pointer items-center gap-1.5 text-[11px] opacity-75">
            <span>含历史旧单</span>
            <Switch v-model="includeStale" class="scale-80" />
          </label>
          <Button size="sm" variant="secondary" icon="i-lucide-refresh-cw" class="!h-7 !rounded-lg !text-[11px]" @click="rebuildDraft">
            重新生成
          </Button>
          <Button size="icon-sm" variant="ghost" icon="i-lucide-x" @click="emit('update:open', false)" />
        </div>
      </div>

      <!-- Summary Bar -->
      <div class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 bg-slate-50/80 px-4 py-2 text-[11px] dark:border-white/[0.06] dark:bg-white/[0.02]">
        <div class="flex flex-wrap items-center gap-3 font-mono tabular-nums">
          <span>草稿 <strong>{{ drafts.length }}</strong> 条</span>
          <span>合计 <strong>{{ totalHours }}h</strong></span>
          <span class="text-indigo-600 dark:text-indigo-300">已确认 <strong>{{ confirmedCount }}</strong></span>
          <span class="text-emerald-600 dark:text-emerald-400">已写回 <strong>{{ writtenCount }}</strong></span>
          <span
            v-if="calibration && (calibration.taskFactor || calibration.defectFactor)"
            class="rounded-md bg-amber-500/12 px-1.5 py-0.5 font-sans text-[10px] text-amber-800 dark:text-amber-200"
            title="基于你近 120 天已关闭事项的实际用时 / 计划工时中位数计算"
          >
            历史校准：
            <template v-if="calibration.taskFactor">任务 {{ calibration.taskFactor }}x</template>
            <template v-if="calibration.taskFactor && calibration.defectFactor"> · </template>
            <template v-if="calibration.defectFactor">缺陷 {{ calibration.defectFactor }}x</template>
          </span>
        </div>
        <div class="flex items-center gap-1.5">
          <Button
            v-if="calibration && (calibration.taskFactor || calibration.defectFactor)"
            size="sm"
            variant="ghost"
            class="!h-6 !rounded-md !px-2 !text-[11px] text-amber-700 dark:text-amber-300"
            :disabled="!drafts.length"
            @click="applyCalibrationAll"
          >
            一键采纳校准工时
          </Button>
          <Button
            size="sm"
            variant="ghost"
            class="!h-6 !rounded-md !px-2 !text-[11px]"
            :disabled="!drafts.length"
            @click="confirmAllPending"
          >
            全部标记已确认
          </Button>
        </div>
      </div>

      <!-- Scrollable Draft List -->
      <div class="min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
        <Empty
          v-if="!drafts.length"
          icon="i-lucide-inbox"
          title="当前没有可规划的事项"
          description="可尝试开启右上角「含历史旧单」，或在工作台同步最新事项后重试。"
          class="py-10"
        />

        <div
          v-for="item in drafts"
          :key="item.objectId"
          class="rounded-xl border p-3 transition-colors"
          :class="
            item.reviewState === 'written'
              ? 'border-emerald-300/80 bg-emerald-50/60 dark:border-emerald-500/30 dark:bg-emerald-500/10'
              : item.reviewState === 'error'
                ? 'border-rose-300/80 bg-rose-50/60 dark:border-rose-500/30 dark:bg-rose-500/10'
                : item.reviewState === 'confirmed'
                  ? 'border-indigo-300/90 bg-indigo-50/50 dark:border-indigo-500/35 dark:bg-indigo-500/10'
                  : 'border-slate-200/80 bg-white dark:border-white/[0.08] dark:bg-white/[0.03]'
          "
        >
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span class="font-mono opacity-65">{{ item.key }}</span>
                <Badge :variant="item.defect ? 'destructive' : 'secondary'" class="!px-1.5 !py-0 !text-[10px]">
                  {{ item.status }}
                </Badge>
                <Badge v-if="!item.canWriteRemote" variant="warning" class="!px-1.5 !py-0 !text-[10px]">
                  缺陷仅写本地（AITOP 计划字段只读）
                </Badge>
                <Badge v-if="item.reviewState === 'written'" variant="success" class="!px-1.5 !py-0 !text-[10px]">
                  已写回 ✓
                </Badge>
                <span v-if="item.origStart || item.origEnd" class="font-mono text-[10px] opacity-55">
                  原排期 {{ item.origStart?.slice(5) || '?' }}~{{ item.origEnd?.slice(5) || '?' }}
                  <template v-if="item.origHours != null"> · {{ item.origHours }}h</template>
                </span>
              </div>
              <div class="mt-1 flex items-center gap-1.5">
                <p class="truncate text-xs font-semibold">{{ item.name }}</p>
                <button
                  type="button"
                  class="shrink-0 cursor-pointer border-0 bg-transparent p-0.5 opacity-50 hover:opacity-100"
                  title="在 AITOP 打开原详情页"
                  @click="emit('openExternal', item.key)"
                >
                  <i class="i-lucide-external-link h-3 w-3" />
                </button>
              </div>
            </div>

            <!-- Per-row Quick Actions: Confirm / Write Now / Snooze / Delete -->
            <div class="flex shrink-0 items-center gap-1">
              <Button
                v-if="item.reviewState !== 'written'"
                size="sm"
                :variant="item.reviewState === 'confirmed' ? 'primary' : 'secondary'"
                class="!h-7 !rounded-lg !px-2 !text-[11px]"
                :disabled="item.reviewState === 'writing'"
                @click="toggleConfirm(item)"
              >
                <i :class="item.reviewState === 'confirmed' ? 'i-lucide-check-circle-2' : 'i-lucide-circle'" class="h-3.5 w-3.5" />
                {{ item.reviewState === 'confirmed' ? '已确认' : '确认' }}
              </Button>

              <Button
                size="sm"
                variant="outline"
                class="!h-7 !rounded-lg !px-2 !text-[11px]"
                :disabled="item.reviewState === 'writing' || item.reviewState === 'written'"
                @click="commitSingleItem(item)"
              >
                <i :class="item.reviewState === 'writing' ? 'i-lucide-loader-2 animate-spin' : 'i-lucide-cloud-upload'" class="h-3.5 w-3.5" />
                {{ item.canWriteRemote ? '单条写回' : '应用本地' }}
              </Button>

              <Tooltip content="本地挂起（以后自动规划不再出现，不修改 AITOP）">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  icon="i-lucide-moon-star"
                  class="!h-7 !w-7 opacity-65 hover:!opacity-100"
                  :disabled="item.reviewState === 'writing'"
                  @click="snoozeAndRemove(item)"
                />
              </Tooltip>

              <Tooltip content="从本次规划草稿中删除移出">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  icon="i-lucide-trash-2"
                  class="!h-7 !w-7 text-rose-600 opacity-75 hover:!bg-rose-500/10 hover:!opacity-100 dark:text-rose-400"
                  :disabled="item.reviewState === 'writing'"
                  @click="removeDraft(item.objectId)"
                />
              </Tooltip>
            </div>
          </div>

          <!-- Inline Schedule Editors -->
          <div class="mt-2.5 flex flex-wrap items-center gap-3 border-t border-slate-200/70 pt-2 text-[11px] dark:border-white/[0.06]">
            <label class="flex items-center gap-1.5">
              <span class="opacity-65">开始日</span>
              <input
                v-model="item.startDate"
                type="date"
                :disabled="item.reviewState === 'writing'"
                class="h-7 rounded-lg border border-slate-200/90 bg-white px-2 font-mono text-[11px] outline-none focus:border-indigo-500 dark:border-white/[0.12] dark:bg-[#171433]"
                @change="onEditDate(item)"
              />
            </label>
            <label class="flex items-center gap-1.5">
              <span class="opacity-65">结束日</span>
              <input
                v-model="item.endDate"
                type="date"
                :min="item.startDate"
                :disabled="item.reviewState === 'writing'"
                class="h-7 rounded-lg border border-slate-200/90 bg-white px-2 font-mono text-[11px] outline-none focus:border-indigo-500 dark:border-white/[0.12] dark:bg-[#171433]"
                @change="onEditDate(item)"
              />
            </label>
            <label class="flex items-center gap-1.5">
              <span class="opacity-65">计划工时(h)</span>
              <input
                v-model.number="item.hours"
                type="number"
                step="0.5"
                min="0.5"
                max="24"
                :disabled="item.reviewState === 'writing'"
                class="h-7 w-20 rounded-lg border border-slate-200/90 bg-white px-2 font-mono text-[11px] outline-none focus:border-indigo-500 dark:border-white/[0.12] dark:bg-[#171433]"
              />
            </label>

            <button
              v-if="getCalibrated(item)"
              type="button"
              class="cursor-pointer rounded-md border-0 bg-amber-500/12 px-2 py-1 font-mono text-[10px] font-medium text-amber-800 hover:bg-amber-500/20 dark:text-amber-200"
              :title="`基于你近 120 天 ${getCalibrated(item)!.sampleCount} 条同类事项的真实膨胀系数 (${getCalibrated(item)!.factor}x)`"
              @click="applyCalibrationToItem(item)"
            >
              历史建议 {{ getCalibrated(item)!.calibratedHours }}h（点此采纳）
            </button>

            <span v-if="item.errorMsg" class="text-[11px] text-rose-600 dark:text-rose-400">
              失败：{{ item.errorMsg }}
            </span>
          </div>
        </div>
      </div>

      <!-- Footer -->
      <div class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 bg-slate-50/90 px-4 py-3 dark:border-white/[0.08] dark:bg-[#100d24]">
        <span class="text-[11px] opacity-65">
          提示：点击单条右侧「删除」可安全移除不想要的规划，不会误写 AITOP
        </span>
        <div class="flex items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            :disabled="!drafts.length || batchWriting"
            @click="applyAllLocallyOnly"
          >
            仅应用到本地日历
          </Button>
          <Button
            size="sm"
            variant="primary"
            :disabled="confirmedCount === 0 || batchWriting"
            @click="commitAllConfirmed"
          >
            <i :class="batchWriting ? 'i-lucide-loader-2 animate-spin' : 'i-lucide-cloud-upload'" class="h-3.5 w-3.5" />
            {{ batchWriting ? '正在批量写回…' : `批量写回已确认项 (${confirmedCount})` }}
          </Button>
        </div>
      </div>
    </DialogContent>
  </DialogRoot>
</template>
