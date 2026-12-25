<script lang="ts" setup>
import { Button } from '@/components/ui';
import { useThreadContext } from '../composables/useChatRuntime';

const { stickToBottom } = useThreadContext();
</script>

<template>
  <Transition
    enter-active-class="transition-all duration-150 ease-out"
    enter-from-class="opacity-0 translate-y-2 scale-95"
    enter-to-class="opacity-100 translate-y-0 scale-100"
    leave-active-class="transition-all duration-120 ease-in"
    leave-from-class="opacity-100 translate-y-0 scale-100"
    leave-to-class="opacity-0 translate-y-2 scale-95"
  >
    <Button
      v-if="!stickToBottom.isAtBottom.value"
      type="button"
      variant="neutral"
      size="sm"
      class="absolute bottom-28 left-1/2 -translate-x-1/2 z-20 h-auto gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-white/95 dark:bg-zinc-800/95 text-neutral-700 dark:text-neutral-100 border border-black/10 dark:border-white/15 shadow-lg backdrop-blur-md hover:bg-white dark:hover:bg-zinc-700"
      @click="stickToBottom.scrollToBottom('smooth')"
    >
      <i class="i-lucide-arrow-down text-xs text-ui-accent" />
      <span>回到底部</span>
    </Button>
  </Transition>
</template>
