<script lang="ts" setup>
import { computed } from 'vue';
import { renderMarkdown } from '@/utils/markdown/pipeline';
import { cn } from '@/utils/cn';
import { healStreamingMarkdown, splitMarkdownBlocks } from '../streamdown';
import 'katex/dist/katex.min.css';
import '@/utils/markdown/markdown.css';

interface Props {
  content: string;
  streaming?: boolean;
  class?: string;
}

const props = withDefaults(defineProps<Props>(), {
  content: '',
  streaming: false,
  class: '',
});

const emit = defineEmits<{
  (e: 'wikilink-click', target: string): void;
}>();

// Block-level memo cache so completed blocks are not re-parsed on every streaming token
const blockHtmlCache = new Map<string, string>();
const MAX_CACHE_ENTRIES = 200;

function renderCachedBlock(raw: string): string {
  const cached = blockHtmlCache.get(raw);
  if (cached !== undefined) return cached;

  const html = renderMarkdown(raw);
  if (blockHtmlCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = blockHtmlCache.keys().next().value;
    if (firstKey !== undefined) {
      blockHtmlCache.delete(firstKey);
    }
  }
  blockHtmlCache.set(raw, html);
  return html;
}

const renderedBlocks = computed<Array<{ key: string; html: string }>>(() => {
  if (!props.content) return [];
  const blocks = splitMarkdownBlocks(props.content);
  if (blocks.length === 0) return [];

  return blocks.map((block, index) => {
    const isTrailing = index === blocks.length - 1;
    if (props.streaming && isTrailing) {
      // Heal unclosed fences / inline code / bold / math on the actively streaming trailing block
      const healed = healStreamingMarkdown(block);
      return {
        key: `stream-tail-${index}`,
        html: renderMarkdown(healed),
      };
    }
    return {
      key: `block-${index}-${block.length}`,
      html: renderCachedBlock(block),
    };
  });
});

function handleClick(e: MouseEvent): void {
  const target = e.target as HTMLElement;

  const copyBtn = target.closest<HTMLButtonElement>('.mac-copy-btn');
  if (copyBtn) {
    e.preventDefault();
    e.stopPropagation();
    const encoded = copyBtn.dataset.code || '';
    const text = decodeURIComponent(encoded);
    if (text) {
      void navigator.clipboard.writeText(text).then(() => {
        const textSpan = copyBtn.querySelector('.mac-copy-text');
        if (textSpan) {
          const original = textSpan.textContent;
          textSpan.textContent = '已复制!';
          copyBtn.classList.add('copied');
          setTimeout(() => {
            textSpan.textContent = original;
            copyBtn.classList.remove('copied');
          }, 1800);
        }
      });
    }
    return;
  }

  const wikilink = target.closest<HTMLAnchorElement>('.am-wikilink');
  if (wikilink) {
    e.preventDefault();
    e.stopPropagation();
    const targetDoc = wikilink.dataset.target || '';
    if (targetDoc) {
      emit('wikilink-click', targetDoc);
    }
  }
}
</script>

<template>
  <div
    :class="cn('markdown-body relative font-sans text-xs leading-relaxed select-text', props.class)"
    @click="handleClick"
  >
    <div
      v-for="block in renderedBlocks"
      :key="block.key"
      v-html="block.html"
    />
    <span
      v-if="props.streaming"
      class="inline-block w-1.5 h-3.5 bg-ui-accent ml-0.5 animate-pulse align-middle rounded-full"
    />
  </div>
</template>
