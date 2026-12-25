<script lang="ts" setup>
import { computed } from 'vue';
import { Button } from '@/components/ui';
import type { ToolCallPart, UIMessage, UIMessagePart } from '../types';
import { useThreadContext } from '../composables/useChatRuntime';
import StreamingMarkdown from './StreamingMarkdown.vue';
import MessageReasoning from './MessageReasoning.vue';
import DefaultToolCard from './tools/DefaultToolCard.vue';
import KnowledgeSearchToolCard from './tools/KnowledgeSearchToolCard.vue';
import PageExtractToolCard from './tools/PageExtractToolCard.vue';
import SaveMemoToolCard from './tools/SaveMemoToolCard.vue';

const props = defineProps<{
  message: UIMessage;
  streaming?: boolean;
}>();

const emit = defineEmits<{
  (e: 'retry'): void;
  (e: 'open-settings'): void;
  (e: 'wikilink-click', target: string): void;
}>();

const ctx = useThreadContext();

const builtInTools = {
  search_knowledge_base: KnowledgeSearchToolCard,
  extract_current_page: PageExtractToolCard,
  save_to_memo: SaveMemoToolCard,
};

function resolveToolComponent(part: ToolCallPart) {
  return (
    ctx.toolRegistry[part.toolName] ??
    builtInTools[part.toolName as keyof typeof builtInTools] ??
    DefaultToolCard
  );
}

const sources = computed(() =>
  props.message.parts.filter((p) => p.type === 'source'),
);

const renderableParts = computed<UIMessagePart[]>(() =>
  props.message.parts.filter((p) => p.type !== 'source'),
);
</script>

<template>
  <div class="flex flex-col gap-1">
    <template v-for="(part, idx) in renderableParts" :key="`${message.id}-part-${idx}`">
      <!-- 1. Chain-of-thought reasoning block -->
      <MessageReasoning v-if="part.type === 'reasoning'" :part="part" />

      <!-- 2. Generative UI Tool Call Card -->
      <component
        :is="resolveToolComponent(part)"
        v-else-if="part.type === 'tool-call'"
        :part="part"
        :message="message"
        :thread-id="ctx.runtime.currentThread.value.id"
      />

      <!-- 3. Streamdown anti-flicker Markdown text -->
      <StreamingMarkdown
        v-else-if="part.type === 'text'"
        :content="part.text"
        :streaming="props.streaming && part.state === 'streaming'"
        @wikilink-click="(target) => emit('wikilink-click', target)"
      />

      <!-- 4. Explicit Error Banner with Actionable Recovery -->
      <div
        v-else-if="part.type === 'error'"
        class="mt-1 rounded-xl border border-red-500/30 bg-red-500/[0.06] px-3 py-2.5 text-xs text-red-600 dark:text-red-400 flex items-start justify-between gap-3"
      >
        <div class="flex items-start gap-2 min-w-0">
          <i class="i-lucide-alert-triangle text-sm shrink-0 mt-0.5" />
          <div class="flex flex-col gap-0.5 min-w-0">
            <span class="font-semibold">请求未完成</span>
            <span class="text-[11px] opacity-90 break-words leading-relaxed">{{ part.message }}</span>
          </div>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <Button
            v-if="part.action === 'open-settings'"
            type="button"
            variant="neutral"
            size="sm"
            class="h-auto px-2.5 py-1 rounded-lg text-[11px] font-medium bg-white/80 dark:bg-white/10 hover:bg-white dark:hover:bg-white/20 text-neutral-700 dark:text-neutral-200 border border-black/10 dark:border-white/15"
            @click="emit('open-settings')"
          >
            前往设置
          </Button>
          <Button
            v-if="part.retryable !== false"
            type="button"
            variant="destructive"
            size="sm"
            class="h-auto px-2.5 py-1 rounded-lg text-[11px] font-medium"
            @click="emit('retry')"
          >
            重试
          </Button>
        </div>
      </div>
    </template>

    <!-- 5. Source Citations Pill Row -->
    <div
      v-if="sources.length > 0"
      class="mt-2 pt-2 border-t border-black/[0.05] dark:border-white/[0.06] flex flex-wrap items-center gap-1.5"
    >
      <span class="text-[10px] text-neutral-400 font-medium mr-0.5">参考来源:</span>
      <a
        v-for="src in sources"
        :key="src.id"
        :href="src.url || '#'"
        target="_blank"
        rel="noopener noreferrer"
        class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] bg-black/[0.04] dark:bg-white/[0.08] text-neutral-600 dark:text-neutral-300 hover:text-ui-accent no-underline transition-colors"
      >
        <i class="i-lucide-link text-[10px]" />
        <span class="max-w-[160px] truncate">{{ src.title }}</span>
      </a>
    </div>
  </div>
</template>
