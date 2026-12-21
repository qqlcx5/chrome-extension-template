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
  Tooltip,
} from '@/components/ui';
import type { AitopItem } from '@/types/aitop';
import { isDefect } from '@/services/aitop/plan';
import { requiredStatus } from '@/services/aitop/writable';

type RowState = { status: 'idle' | 'running' | 'ok' | 'fail'; message?: string };

const props = defineProps<{
  open: boolean;
  items: AitopItem[];
  runTransition: (item: AitopItem) => Promise<{ ok: boolean; statusName?: string; reason?: string }>;
}>();

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void;
  (e: 'openExternal', key: string): void;
  (e: 'selectItem', objectId: string): void;
  (e: 'notify', msg: string, type?: 'success' | 'info' | 'warning' | 'error'): void;
}>();

const excludedIds = ref<Set<string>>(new Set());
const rowStates = ref<Record<string, RowState>>({});
const runningAll = ref(false);

watch(
  () => props.open,
  (val) => {
    if (val) {
      excludedIds.value = new Set();
      rowStates.value = {};
      runningAll.value = false;
    }
  },
);

const activeTargets = computed(() =>
  props.items.filter((i) => !excludedIds.value.has(i.objectId) && rowStates.value[i.objectId]?.status !== 'ok'),
);

function toggleExclude(objectId: string) {
  const next = new Set(excludedIds.value);
  if (next.has(objectId)) next.delete(objectId);
  else next.add(objectId);
  excludedIds.value = next;
}

async function runSingle(item: AitopItem) {
  rowStates.value = { ...rowStates.value, [item.objectId]: { status: 'running' } };
  const res = await props.runTransition(item);
  rowStates.value = {
    ...rowStates.value,
    [item.objectId]: res.ok
      ? { status: 'ok', message: `已扭转至「${res.statusName ?? requiredStatus(item) ?? '进行中'}」` }
      : { status: 'fail', message: res.reason ?? '扭转失败' },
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
  emit(
    'notify',
    `批量扭转完成：成功 ${okCount}/${targets.length} 条`,
    okCount === targets.length ? 'success' : 'warning',
  );
}
</script>

<template>
  <DialogRoot :open="open" @update:open="emit('update:open', $event)">
    <DialogContent
      class="!flex !max-h-[min(640px,calc(100vh-2rem))] !w-[min(620px,calc(100vw-2rem))] !max-w-none !flex-col !gap-0 !overflow-hidden !border-slate-200 !bg-white !p-0 dark:!border-[#292556] dark:!bg-[#151230]"
    >
      <header class="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-3 dark:border-white/[0.08]">
        <div>
          <DialogTitle class="flex items-center gap-2 text-sm font-semibold">
            <i class="i-lucide-git-branch h-4 w-4 text-amber-500" />
            <span>待扭转队列（默认全选 · 可单条排除）</span>
            <Badge variant="warning" class="font-mono !px-1.5 !py-0 !text-[10px]">
              {{ items.length }} 条
            </Badge>
          </DialogTitle>
          <DialogDescription class="mt-0.5 text-[11px] opacity-65">
            这些事项当前处于「待处理/未开始」无法登记工时，点击下方一键全部流转至可开工状态。
          </DialogDescription>
        </div>
        <DialogClose as-child>
          <Button variant="ghost" size="icon-sm" icon="i-lucide-x" />
        </DialogClose>
      </header>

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
                  {{ item.status }} → <strong class="text-amber-700 dark:text-amber-300">{{ requiredStatus(item) ?? '进行中' }}</strong>
                </span>
              </div>
              <p class="mt-0.5 truncate text-xs font-medium">{{ item.name }}</p>
              <p
                v-if="rowStates[item.objectId]?.message"
                class="mt-1 text-[11px]"
                :class="
                  rowStates[item.objectId]?.status === 'ok'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                "
              >
                {{ rowStates[item.objectId]?.message }}
              </p>
            </div>

            <div class="flex shrink-0 items-center gap-1">
              <template v-if="rowStates[item.objectId]?.status === 'ok'">
                <Badge variant="success" class="!px-2 !py-0.5 !text-[10px]">已完成</Badge>
              </template>
              <template v-else-if="rowStates[item.objectId]?.status === 'running'">
                <Badge variant="indigo" class="!px-2 !py-0.5 !text-[10px]">扭转中…</Badge>
              </template>
              <template v-else>
                <Button
                  v-if="!excludedIds.has(item.objectId)"
                  variant="secondary"
                  size="sm"
                  class="!h-6 !rounded-md !px-2 !text-[10px]"
                  :disabled="runningAll"
                  @click="runSingle(item)"
                >
                  单条扭转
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
                <Tooltip :content="excludedIds.has(item.objectId) ? '重新纳入本次批量扭转' : '本次先排除这条'">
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
          icon="i-lucide-check-circle-2"
          title="没有待扭转的事项"
          description="所有在办单据均已处于可登记工时状态。"
          class="py-10"
        />
      </div>

      <footer class="flex shrink-0 items-center justify-between gap-2 border-t border-slate-200/80 bg-slate-50/70 px-4 py-3 dark:border-white/[0.08] dark:bg-white/[0.02]">
        <span class="text-[11px] opacity-65">
          本次将自动流转 <strong>{{ activeTargets.length }}</strong> 条（流转前自动补齐实际开始时间）
        </span>
        <div class="flex items-center gap-2">
          <Button variant="ghost" size="sm" @click="emit('update:open', false)">关闭</Button>
          <Button
            variant="primary"
            size="sm"
            icon="i-lucide-zap"
            :disabled="runningAll || activeTargets.length === 0"
            @click="runBatch"
          >
            {{ runningAll ? '正在批量扭转…' : `一键全部扭转 (${activeTargets.length})` }}
          </Button>
        </div>
      </footer>
    </DialogContent>
  </DialogRoot>
</template>
