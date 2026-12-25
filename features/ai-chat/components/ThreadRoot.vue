<script lang="ts" setup>
import { watch } from 'vue';
import type { ChatRuntime } from '../runtime';
import type { ToolUIRegistry } from '../types';
import { useStickToBottom } from '../composables/useStickToBottom';
import { provideThreadContext } from '../composables/useChatRuntime';
import KnowledgeSearchToolCard from './tools/KnowledgeSearchToolCard.vue';
import PageExtractToolCard from './tools/PageExtractToolCard.vue';
import SaveMemoToolCard from './tools/SaveMemoToolCard.vue';

const props = withDefaults(
  defineProps<{
    runtime: ChatRuntime;
    toolRegistry?: ToolUIRegistry;
  }>(),
  {
    toolRegistry: () => ({}),
  },
);

const stickToBottom = useStickToBottom({
  initial: 'instant',
  resize: 'smooth',
});

const mergedToolRegistry: ToolUIRegistry = {
  search_knowledge_base: KnowledgeSearchToolCard,
  extract_current_page: PageExtractToolCard,
  save_to_memo: SaveMemoToolCard,
  ...props.toolRegistry,
};

provideThreadContext({
  runtime: props.runtime,
  stickToBottom,
  toolRegistry: mergedToolRegistry,
});

// When switching threads, snap cleanly to the bottom of the newly focused thread
watch(
  () => props.runtime.currentThreadId.value,
  () => {
    requestAnimationFrame(() => {
      void stickToBottom.scrollToBottom('instant');
    });
  },
);
</script>

<template>
  <div class="relative flex flex-col flex-1 min-h-0 min-w-0">
    <slot
      :runtime="runtime"
      :is-at-bottom="stickToBottom.isAtBottom.value"
      :scroll-to-bottom="stickToBottom.scrollToBottom"
    />
  </div>
</template>
