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
  Tooltip,
} from '@/components/ui';
import type { AitopItem } from '@/types/aitop';
import { isDefect } from '@/services/aitop/plan';

export type CohortActionType = 'plan' | 'postpone' | 'unplan' | 'snooze' | 'unsnooze' | 'log';

export interface CohortBatchRequest {
  title: string;
  description: string;
  actionLabel: string;
  actionType: CohortActionType;
  targetDate?: string;
  logDelta?: number;
  items: AitopItem[];
}

const props = defineProps<{
  request: CohortBatchRequest | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'confirm', payload: { request: CohortBatchRequest; objectIds: string[] }): void;
}>();

const excludedIds = ref<Set<string>>(new Set());

watch(
  () => props.request,
  () => {
    excludedIds.value = new Set();
  },
);

const activeItems = computed(() =>
  (props.request?.items ?? []).filter((i) => !excludedIds.value.has(i.objectId)),
);

function toggleExclude(objectId: string) {
  const next = new Set(excludedIds.value);
  if (next.has(objectId)) next.delete(objectId);
  else next.add(objectId);
  excludedIds.value = next;
}

function submit() {
  if (!props.request || !activeItems.value.length) return;
  emit('confirm', {
    request: props.request,
    objectIds: activeItems.value.map((i) => i.objectId),
  });
  emit('close');
}
</script>

<template>
  <DialogRoot :open="!!request" @update:open="(v) => !v && emit('close')">
    <DialogContent
      v-if="request"
      class="!flex !max-h-[min(560px,calc(100vh-2rem))] !w-[min(540px,calc(100vw-2rem))] !max-w-none !flex-col !gap-0 !overflow-hidden !border-slate-200 !bg-white !p-0 dark:!border-[#292556] dark:!bg-[#151230]"
    >
      <header class="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-3 dark:border-white/[0.08]">
        <div>
          <DialogTitle class="flex items-center gap-2 text-sm font-semibold">
            <i class="i-lucide-layers h-4 w-4 text-indigo-500" />
            <span>{{ request.title }}</span>
            <Badge variant="indigo" class="font-mono !px-1.5 !py-0 !text-[10px]">
              {{ activeItems.length }}/{{ request.items.length }} 条
            </Badge>
          </DialogTitle>
          <DialogDescription class="mt-0.5 text-[11px] opacity-65">
            {{ request.description }}（默认全选，点右侧 × 可排除个别例外项）
          </DialogDescription>
        </div>
        <DialogClose as-child>
          <Button variant="ghost" size="icon-sm" icon="i-lucide-x" />
        </DialogClose>
      </header>

      <div class="flex-1 space-y-1.5 overflow-y-auto p-3.5">
        <div
          v-for="item in request.items"
          :key="item.objectId"
          class="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 transition-opacity"
          :class="
            excludedIds.has(item.objectId)
              ? 'border-slate-200/60 bg-slate-50/40 opacity-45 dark:border-white/[0.06] dark:bg-white/[0.02]'
              : 'border-slate-200/85 bg-white dark:border-white/[0.09] dark:bg-[#191538]'
          "
        >
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5 font-mono text-[10px]">
              <span class="opacity-65">{{ item.key }}</span>
              <Badge :variant="isDefect(item) ? 'destructive' : 'indigo'" class="!px-1 !py-0 !text-[9px]">
                {{ item.itemType }}
              </Badge>
              <span class="opacity-55">{{ item.status }}</span>
            </div>
            <p class="mt-0.5 truncate text-xs font-medium">{{ item.name }}</p>
          </div>
          <Tooltip :content="excludedIds.has(item.objectId) ? '重新纳入' : '本次排除'">
            <Button
              variant="ghost"
              size="icon-sm"
              :icon="excludedIds.has(item.objectId) ? 'i-lucide-rotate-ccw' : 'i-lucide-x'"
              class="!h-6 !w-6 opacity-65 hover:opacity-100"
              @click="toggleExclude(item.objectId)"
            />
          </Tooltip>
        </div>
      </div>

      <footer class="flex shrink-0 items-center justify-end gap-2 border-t border-slate-200/80 bg-slate-50/70 px-4 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.02]">
        <Button variant="ghost" size="sm" @click="emit('close')">取消</Button>
        <Button variant="primary" size="sm" :disabled="activeItems.length === 0" @click="submit">
          {{ request.actionLabel }} ({{ activeItems.length }})
        </Button>
      </footer>
    </DialogContent>
  </DialogRoot>
</template>
