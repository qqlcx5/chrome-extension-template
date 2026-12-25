<script lang="ts" setup>
import { computed } from 'vue';
import { Badge } from '@/components/ui';
import type { ToolCallPart, UIMessage } from '../../types';

interface ExtractedPageResult {
  title?: string;
  url?: string;
  author?: string;
  wordCount?: number;
}

const props = defineProps<{
  part: ToolCallPart;
  message: UIMessage;
  threadId: string;
}>();

const isRunning = computed(
  () => props.part.state === 'input-streaming' || props.part.state === 'input-available',
);

const result = computed(() => (props.part.result as ExtractedPageResult | undefined) ?? {});
</script>

<template>
  <div class="my-2 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.04] dark:bg-emerald-500/[0.08] px-3 py-2 text-xs">
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <i
          :class="isRunning ? 'i-lucide-loader-2 animate-spin text-emerald-500' : 'i-lucide-file-text text-emerald-600 dark:text-emerald-400'"
          class="text-sm shrink-0"
        />
        <span class="font-semibold text-neutral-800 dark:text-neutral-100 shrink-0">
          读取当前网页
        </span>
        <span v-if="result.title" class="text-neutral-500 dark:text-neutral-400 truncate text-[11px]">
          {{ result.title }}
        </span>
      </div>

      <Badge v-if="isRunning" variant="primary" class="scale-85 origin-right shrink-0">提取中...</Badge>
      <Badge v-else-if="part.state === 'output-error'" variant="destructive" class="scale-85 origin-right shrink-0">失败</Badge>
      <Badge v-else variant="success" class="scale-85 origin-right shrink-0">
        {{ result.wordCount ? `${result.wordCount} 字` : '已读取' }}
      </Badge>
    </div>

    <div v-if="part.state === 'output-error' && part.errorText" class="mt-1.5 text-[11px] text-red-500">
      {{ part.errorText }}
    </div>
  </div>
</template>
