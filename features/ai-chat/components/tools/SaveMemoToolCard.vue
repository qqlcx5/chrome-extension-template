<script lang="ts" setup>
import { computed } from 'vue';
import { Badge } from '@/components/ui';
import type { ToolCallPart, UIMessage } from '../../types';

const props = defineProps<{
  part: ToolCallPart;
  message: UIMessage;
  threadId: string;
}>();

const isRunning = computed(
  () => props.part.state === 'input-streaming' || props.part.state === 'input-available',
);
const title = computed(() => String(props.part.args?.title ?? '新便笺'));
</script>

<template>
  <div class="my-2 rounded-xl border border-amber-500/20 bg-amber-500/[0.04] dark:bg-amber-500/[0.08] px-3 py-2 text-xs flex items-center justify-between gap-2">
    <div class="flex items-center gap-2 min-w-0">
      <i
        :class="isRunning ? 'i-lucide-loader-2 animate-spin text-amber-500' : 'i-lucide-bookmark-check text-amber-600 dark:text-amber-400'"
        class="text-sm shrink-0"
      />
      <span class="font-semibold text-neutral-800 dark:text-neutral-100 shrink-0">写入随手便笺</span>
      <span class="text-neutral-500 dark:text-neutral-400 truncate text-[11px]">{{ title }}</span>
    </div>
    <Badge v-if="isRunning" variant="primary" class="scale-85 origin-right shrink-0">保存中...</Badge>
    <Badge v-else-if="part.state === 'output-error'" variant="destructive" class="scale-85 origin-right shrink-0">失败</Badge>
    <Badge v-else variant="success" class="scale-85 origin-right shrink-0">已落盘</Badge>
  </div>
</template>
