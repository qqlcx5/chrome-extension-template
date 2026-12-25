<script lang="ts" setup>
import { cn } from '@/utils/cn';
import { useThreadContext } from '../composables/useChatRuntime';

const props = withDefaults(
  defineProps<{
    class?: string;
    contentClass?: string;
    compact?: boolean;
  }>(),
  {
    class: '',
    contentClass: '',
    compact: false,
  },
);

const { stickToBottom } = useThreadContext();
const { scrollRef, contentRef } = stickToBottom;
</script>

<template>
  <div
    ref="scrollRef"
    :class="cn('flex-1 overflow-y-auto min-h-0 w-full', props.class)"
  >
    <div
      ref="contentRef"
      :class="
        cn(
          props.compact
            ? 'flex flex-col gap-3 w-full px-1 py-2'
            : 'flex flex-col gap-5 max-w-4xl w-full mx-auto p-6',
          props.contentClass,
        )
      "
    >
      <slot />
    </div>
  </div>
</template>
