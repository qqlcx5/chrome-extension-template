<script lang="ts" setup>
import { computed, ref } from 'vue';
import { Badge, Button } from '@/components/ui';
import type { ToolCallPart, UIMessage } from '../../types';

interface KnowledgeHit {
  id?: number;
  title: string;
  url?: string;
  tags?: string[];
  snippet?: string;
}

const props = defineProps<{
  part: ToolCallPart;
  message: UIMessage;
  threadId: string;
}>();

const collapsed = ref(false);
const query = computed(() => String(props.part.args?.query ?? ''));
const isRunning = computed(
  () => props.part.state === 'input-streaming' || props.part.state === 'input-available',
);

const payload = computed(() => {
  const res = props.part.result as { totalMatched?: number; items?: KnowledgeHit[] } | undefined;
  return {
    totalMatched: res?.totalMatched ?? 0,
    items: Array.isArray(res?.items) ? res.items : [],
  };
});
</script>

<template>
  <div class="my-2 rounded-xl border border-ui-accent-border bg-ui-accent-subtle dark:bg-ui-accent-soft overflow-hidden text-xs">
    <Button
      type="button"
      variant="ghost"
      class="w-full h-auto justify-between px-3 py-2 rounded-none bg-transparent hover:bg-ui-accent-subtle active:scale-100 text-left"
      @click="collapsed = !collapsed"
    >
      <div class="flex items-center gap-2 min-w-0">
        <i
          :class="isRunning ? 'i-lucide-loader-2 animate-spin text-ui-accent' : 'i-lucide-library text-ui-accent'"
          class="text-sm shrink-0"
        />
        <span class="font-semibold text-neutral-800 dark:text-neutral-100 shrink-0">
          离线知识库检索
        </span>
        <span v-if="query" class="text-neutral-500 dark:text-neutral-400 truncate font-mono text-[11px]">
          "{{ query }}"
        </span>
      </div>

      <div class="flex items-center gap-1.5 shrink-0">
        <Badge v-if="isRunning" variant="primary" class="scale-85 origin-right">检索中...</Badge>
        <Badge v-else-if="part.state === 'output-error'" variant="destructive" class="scale-85 origin-right">失败</Badge>
        <Badge v-else variant="success" class="scale-85 origin-right">
          命中 {{ payload.totalMatched }} 篇
        </Badge>
        <i
          class="i-lucide-chevron-down text-neutral-400 transition-transform duration-150"
          :class="collapsed ? '-rotate-90' : ''"
        />
      </div>
    </Button>

    <div
      v-if="!collapsed && payload.items.length > 0"
      class="px-3 pb-2.5 pt-1 border-t border-ui-accent-border flex flex-col gap-1.5"
    >
      <a
        v-for="(item, idx) in payload.items"
        :key="item.id ?? idx"
        :href="item.url || '#'"
        target="_blank"
        rel="noopener noreferrer"
        class="group block rounded-lg px-2.5 py-1.5 bg-white/80 dark:bg-black/25 hover:bg-white dark:hover:bg-black/40 border border-black/[0.05] dark:border-white/[0.06] transition-colors no-underline"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="font-medium text-neutral-800 dark:text-neutral-100 group-hover:text-ui-accent truncate">
            {{ item.title }}
          </span>
          <i class="i-lucide-external-link text-[11px] text-neutral-400 group-hover:text-ui-accent shrink-0" />
        </div>
        <p v-if="item.snippet" class="m-0 mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400 line-clamp-2 leading-relaxed">
          {{ item.snippet }}
        </p>
      </a>
    </div>

    <div
      v-if="!collapsed && part.state === 'output-available' && payload.items.length === 0"
      class="px-3 pb-2.5 pt-1 text-[11px] text-neutral-400"
    >
      本地知识库中未找到匹配文章。
    </div>

    <div
      v-if="!collapsed && part.state === 'output-error' && part.errorText"
      class="px-3 pb-2.5 pt-1 text-red-500 text-[11px]"
    >
      {{ part.errorText }}
    </div>
  </div>
</template>
