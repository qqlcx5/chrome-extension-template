<script lang="ts" setup>
import { Button } from '@/components/ui';
import type { BranchInfo } from '../types';

defineProps<{
  branch: BranchInfo;
}>();

const emit = defineEmits<{
  (e: 'switch', target: 'prev' | 'next'): void;
}>();
</script>

<template>
  <div
    v-if="branch.count > 1"
    class="inline-flex items-center gap-0.5 rounded-lg bg-black/[0.04] dark:bg-white/[0.06] px-1 py-0.5 text-[11px] font-mono text-neutral-500 dark:text-neutral-400 select-none"
  >
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      :disabled="!branch.canPrev"
      class="w-5 h-5 rounded hover:bg-black/[0.06] dark:hover:bg-white/[0.1] disabled:opacity-35 text-inherit"
      title="上一个分支"
      @click="emit('switch', 'prev')"
    >
      <i class="i-lucide-chevron-left text-xs" />
    </Button>
    <span class="px-1 tabular-nums">{{ branch.index + 1 }} / {{ branch.count }}</span>
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      :disabled="!branch.canNext"
      class="w-5 h-5 rounded hover:bg-black/[0.06] dark:hover:bg-white/[0.1] disabled:opacity-35 text-inherit"
      title="下一个分支"
      @click="emit('switch', 'next')"
    >
      <i class="i-lucide-chevron-right text-xs" />
    </Button>
  </div>
</template>
