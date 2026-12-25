<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import { Button } from '@/components/ui';
import type { ReasoningPart } from '../types';

const props = defineProps<{
  part: ReasoningPart;
}>();

const isStreaming = computed(() => props.part.state === 'streaming');
const isOpen = ref(isStreaming.value);

// Automatically collapse reasoning once streaming finishes unless user toggled manually
const userToggled = ref(false);
watch(isStreaming, (streaming) => {
  if (!userToggled.value) {
    isOpen.value = streaming;
  }
});

function toggle(): void {
  userToggled.value = true;
  isOpen.value = !isOpen.value;
}

const durationLabel = computed(() => {
  if (isStreaming.value) return '深度思考中...';
  if (props.part.durationMs && props.part.durationMs >= 100) {
    return `已深度思考 ${(props.part.durationMs / 1000).toFixed(1)}s`;
  }
  return '思考过程';
});
</script>

<template>
  <div class="mb-2.5 rounded-xl border border-black/[0.06] dark:border-white/[0.08] bg-black/[0.02] dark:bg-white/[0.03] overflow-hidden">
    <Button
      type="button"
      variant="ghost"
      class="w-full h-auto justify-between px-3 py-1.5 rounded-none text-[11px] text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 bg-transparent hover:bg-transparent active:scale-100"
      @click="toggle"
    >
      <span class="flex items-center gap-1.5 font-medium">
        <i
          :class="isStreaming ? 'i-lucide-sparkles animate-pulse text-apple-purple' : 'i-lucide-brain text-apple-purple'"
          class="text-xs"
        />
        <span>{{ durationLabel }}</span>
      </span>
      <i
        class="i-lucide-chevron-down text-xs transition-transform duration-150"
        :class="isOpen ? 'rotate-180' : ''"
      />
    </Button>

    <div
      v-if="isOpen"
      class="px-3 pb-2.5 pt-1 border-t border-black/[0.05] dark:border-white/[0.06] text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400 whitespace-pre-wrap font-mono max-h-56 overflow-y-auto"
    >
      {{ part.text }}
    </div>
  </div>
</template>
