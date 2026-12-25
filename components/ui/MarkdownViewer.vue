<script lang="ts" setup>
import { computed, ref, onMounted, onUnmounted, nextTick } from 'vue';
import { renderMarkdown } from '@/utils/markdown/pipeline';
import { cn } from '@/utils/cn';
import 'katex/dist/katex.min.css';
import '@/utils/markdown/markdown.css';

interface Props {
  content: string;
  class?: string;
  streaming?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  content: '',
  class: '',
  streaming: false,
});

const emit = defineEmits<{
  (e: 'wikilink-click', target: string): void;
}>();

const containerRef = ref<HTMLDivElement | null>(null);

// 安全流式渲染
const renderedHtml = computed(() => {
  return renderMarkdown(props.content);
});

// 全局委托监听代码块复制与双链点击
function handleClick(e: MouseEvent) {
  const target = e.target as HTMLElement;

  // 1. 复制代码块
  const copyBtn = target.closest<HTMLButtonElement>('.mac-copy-btn');
  if (copyBtn) {
    e.preventDefault();
    e.stopPropagation();
    const encoded = copyBtn.dataset.code || '';
    const text = decodeURIComponent(encoded);
    if (text) {
      navigator.clipboard.writeText(text).then(() => {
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

  // 2. 双向链接点击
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
    ref="containerRef"
    :class="cn('markdown-body relative font-sans text-xs leading-relaxed select-text', props.class)"
    @click="handleClick"
  >
    <div v-html="renderedHtml" />

    <!-- 打字机流式输出光标指示器 -->
    <span
      v-if="props.streaming"
      class="inline-block w-1.5 h-3.5 bg-ui-accent ml-0.5 animate-pulse align-middle rounded-full"
    />
  </div>
</template>

