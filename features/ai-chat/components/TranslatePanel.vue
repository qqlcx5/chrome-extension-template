<script lang="ts" setup>
import { computed, ref } from 'vue';
import { Button, Select, Textarea } from '@/components/ui';
import { createChatRuntime } from '../runtime';
import { createMemoryChatStorage } from '../storage';
import { createExtensionAiTransport } from '../transport';
import { getMessageText } from '../types';
import ThreadRoot from './ThreadRoot.vue';
import ThreadViewport from './ThreadViewport.vue';
import MessageParts from './MessageParts.vue';

const props = withDefaults(
  defineProps<{
    model?: string;
    defaultTargetLang?: string;
  }>(),
  {
    model: undefined,
    defaultTargetLang: '中文',
  },
);

const emit = defineEmits<{
  (e: 'copy', text: string): void;
  (e: 'open-settings'): void;
}>();

const sourceLang = ref('auto');
const targetLang = ref(props.defaultTargetLang);
const style = ref('标准自然');
const sourceText = ref('');

const sourceLangOptions = [
  { label: '自动检测', value: 'auto' },
  { label: '中文', value: '中文' },
  { label: 'English', value: 'English' },
  { label: '日本語', value: '日本語' },
  { label: '한국어', value: '한국어' },
  { label: 'Français', value: 'Français' },
  { label: 'Deutsch', value: 'Deutsch' },
  { label: 'Español', value: 'Español' },
];

const targetLangOptions = sourceLangOptions.filter((o) => o.value !== 'auto');

const styleOptions = [
  { label: '标准自然', value: '标准自然' },
  { label: '技术文档', value: '技术文档（保留专有名词）' },
  { label: '学术论文', value: '学术期刊严谨风格' },
  { label: '商务正式', value: '商务正式' },
  { label: '地道口语', value: '地道口语' },
];

const translateRuntime = createChatRuntime({
  storage: createMemoryChatStorage(),
  transport: createExtensionAiTransport(),
  defaultModel: props.model,
  feature: 'selection',
});

const latestAssistant = computed(() => {
  const path = translateRuntime.activePath.value;
  for (let i = path.length - 1; i >= 0; i--) {
    const item = path[i];
    if (item?.message.role === 'assistant') return item;
  }
  return null;
});

const translatedText = computed(() =>
  latestAssistant.value ? getMessageText(latestAssistant.value.message) : '',
);
const isTranslating = computed(() => translateRuntime.isRunning.value);

function swapLanguages() {
  if (sourceLang.value === 'auto') {
    sourceLang.value = targetLang.value;
    targetLang.value = targetLang.value === '中文' ? 'English' : '中文';
  } else {
    const prevSource = sourceLang.value;
    sourceLang.value = targetLang.value;
    targetLang.value = prevSource;
  }
  if (translatedText.value) {
    sourceText.value = translatedText.value;
  }
}

function buildSystemPrompt(): string {
  const fromRule = sourceLang.value === 'auto' ? '自动识别源语言' : `源语言为 ${sourceLang.value}`;
  return `你是一位专业母语级翻译专家。${fromRule}，请将用户输入精准翻译为 ${targetLang.value}。
风格要求：${style.value}。
严格保留原文的段落结构、Markdown 格式与代码块，直接输出译文，不要附加解释或寒暄。`;
}

async function handleTranslate() {
  const text = sourceText.value.trim();
  if (!text || isTranslating.value) return;
  await translateRuntime.clearThread();
  await translateRuntime.sendMessage(text, {
    model: props.model,
    systemPrompt: buildSystemPrompt(),
  });
}

async function handleRetry() {
  if (!latestAssistant.value) return;
  await translateRuntime.regenerateMessage(latestAssistant.value.node.id, {
    model: props.model,
    systemPrompt: buildSystemPrompt(),
  });
}

function handleCopy() {
  if (!translatedText.value) return;
  void navigator.clipboard.writeText(translatedText.value);
  emit('copy', translatedText.value);
}
</script>

<template>
  <div class="flex flex-col gap-2.5 flex-1 min-h-0">
    <!-- Language Pair Bar -->
    <div class="flex items-center gap-1.5">
      <Select v-model="sourceLang" :options="sourceLangOptions" class="flex-1 text-xs" />
      <Button
        type="button"
        variant="neutral"
        size="icon"
        class="w-8 h-8 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] text-neutral-600 dark:text-neutral-300 shrink-0"
        title="互换源语言与目标语言"
        @click="swapLanguages"
      >
        <i class="i-lucide-arrow-left-right text-xs" />
      </Button>
      <Select v-model="targetLang" :options="targetLangOptions" class="flex-1 text-xs" />
    </div>

    <!-- Style Selector -->
    <div class="flex items-center gap-2">
      <span class="text-[11px] text-neutral-400 whitespace-nowrap shrink-0">译文风格:</span>
      <Select v-model="style" :options="styleOptions" class="flex-1 text-xs" />
    </div>

    <!-- Source Input -->
    <Textarea
      v-model="sourceText"
      placeholder="粘贴或输入待翻译内容... (⌘/Ctrl + Enter 立即翻译)"
      :rows="4"
      class="text-xs"
      @keydown.meta.enter.prevent="handleTranslate"
      @keydown.ctrl.enter.prevent="handleTranslate"
    />

    <!-- Action Bar -->
    <div class="flex items-center gap-2">
      <Button
        v-if="isTranslating"
        variant="destructive"
        size="sm"
        class="flex-1"
        icon="i-lucide-square"
        @click="translateRuntime.abort()"
      >
        停止翻译
      </Button>
      <Button
        v-else
        variant="primary"
        size="sm"
        class="flex-1"
        icon="i-lucide-languages"
        :disabled="!sourceText.trim()"
        @click="handleTranslate"
      >
        立即翻译
      </Button>
      <Button
        v-if="sourceText"
        variant="neutral"
        size="sm"
        icon="i-lucide-eraser"
        @click="sourceText = ''; translateRuntime.clearThread()"
      >
        清空
      </Button>
    </div>

    <!-- Translated Result -->
    <div
      v-if="latestAssistant || isTranslating"
      class="flex-1 min-h-[140px] flex flex-col rounded-2xl bg-ui-surface border border-black/[0.06] dark:border-white/[0.08] p-3 shadow-xs overflow-hidden"
    >
      <div class="flex items-center justify-between pb-2 mb-1.5 border-b border-black/[0.05] dark:border-white/[0.06] shrink-0">
        <span class="text-[11px] font-semibold text-neutral-700 dark:text-neutral-200">
          译文 ({{ targetLang }})
        </span>
        <Button
          v-if="translatedText"
          variant="secondary"
          size="sm"
          icon="i-lucide-copy"
          @click="handleCopy"
        >
          复制译文
        </Button>
      </div>

      <div
        v-if="(!latestAssistant || latestAssistant.message.parts.length === 0) && isTranslating"
        class="flex items-center justify-center gap-2 py-8 text-xs text-neutral-400"
      >
        <i class="i-lucide-loader-2 text-sm animate-spin text-ui-accent" />
        <span>正在精准翻译...</span>
      </div>

      <ThreadRoot v-else-if="latestAssistant" :runtime="translateRuntime">
        <ThreadViewport compact class="flex-1 pr-1" content-class="p-0 gap-1">
          <MessageParts
            :message="latestAssistant.message"
            :streaming="isTranslating"
            @retry="handleRetry"
            @open-settings="emit('open-settings')"
          />
        </ThreadViewport>
      </ThreadRoot>
    </div>
  </div>
</template>
