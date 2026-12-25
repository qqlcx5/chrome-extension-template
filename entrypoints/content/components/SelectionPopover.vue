<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import {
  createChatRuntime,
  createMemoryChatStorage,
  createExtensionAiTransport,
  getMessageText,
  ThreadRoot,
  ThreadViewport,
  ThreadMessages,
} from '@/features/ai-chat';
import { useSettingsStore } from '@/stores';
import { sendToBackground } from '@/utils/messaging';

type QuickActionType = 'explain' | 'translate' | 'summarize' | 'rewrite' | 'grammar';

interface Props {
  text: string;
  position: { x: number; y: number; placement: 'top' | 'bottom' };
  visible: boolean;
}

const props = defineProps<Props>();
const emits = defineEmits<{
  (e: 'close'): void;
}>();

const settingsStore = useSettingsStore();

const currentMode = ref<'toolbar' | 'ai-result'>('toolbar');
const aiActionType = ref<QuickActionType>('explain');
const followUpInput = ref('');
const miniToast = ref('');

const ACTION_META: Record<QuickActionType, { label: string; prompt: string }> = {
  explain: {
    label: '解释',
    prompt:
      '你是一位知识渊博、表达通俗的讲解专家。请针对用户选中的概念、术语或句子，用简洁易懂的语言进行解释，必要时举一个简短生动的例子。请使用 Markdown 格式排版。',
  },
  translate: {
    label: '翻译',
    prompt:
      '你是一位精通跨国母语化表达的翻译官。请将用户的内容翻译为地道流利的中文。直接输出译文文本，保留原有段落换行与 Markdown 格式。',
  },
  summarize: {
    label: '摘要',
    prompt:
      '你是一位高效专业的内容摘要助手。请针对用户提供的内容，以精炼、结构化的 Markdown 列表提炼出 3-5 条核心论点，禁止冗余寒暄。',
  },
  rewrite: {
    label: '润色',
    prompt:
      '你是一位资深文字编辑。请在保留原意的前提下润色改写用户选中的段落，消除语病与冗余，提升专业表达与可读性。直接给出润色后的版本。',
  },
  grammar: {
    label: '纠错',
    prompt:
      '你是一位严谨的语言校对专家。请检查用户选中文本中的语法错误、拼写问题与表达不当之处：先给出修正后的完整版本，再简要列出主要修改点。',
  },
};

const selectionRuntime = createChatRuntime({
  storage: createMemoryChatStorage(),
  transport: createExtensionAiTransport(),
  defaultModel: settingsStore.featureRouting.selectionModel,
  feature: 'selection',
});

const latestAssistantItem = computed(() => {
  const path = selectionRuntime.activePath.value;
  for (let i = path.length - 1; i >= 0; i--) {
    const item = path[i];
    if (item?.message.role === 'assistant') return item;
  }
  return null;
});

const aiResponse = computed(() =>
  latestAssistantItem.value ? getMessageText(latestAssistantItem.value.message) : '',
);
const aiLoading = computed(() => selectionRuntime.isRunning.value);

function showToast(msg: string) {
  miniToast.value = msg;
  setTimeout(() => {
    miniToast.value = '';
  }, 2000);
}

watch(
  () => props.text,
  () => {
    currentMode.value = 'toolbar';
    followUpInput.value = '';
    void selectionRuntime.clearThread();
  },
);

async function handleAiAction(type: QuickActionType) {
  currentMode.value = 'ai-result';
  aiActionType.value = type;
  await selectionRuntime.clearThread();
  await selectionRuntime.sendMessage(props.text, {
    model: settingsStore.featureRouting.selectionModel,
    systemPrompt: ACTION_META[type].prompt,
  });
}

async function handleSendFollowUp() {
  const q = followUpInput.value.trim();
  if (!q || aiLoading.value) return;
  followUpInput.value = '';
  await selectionRuntime.sendMessage(q, {
    model: settingsStore.featureRouting.selectionModel,
    systemPrompt: ACTION_META[aiActionType.value].prompt,
  });
}

function handleStopStreaming() {
  selectionRuntime.abort();
  showToast('已停止生成');
}

function handleSaveToNotes(customText?: string) {
  const contentToSave = customText || props.text;
  const quote = `\n\n> 摘自网页: ${contentToSave}`;
  settingsStore.memoNote = (settingsStore.memoNote || '') + quote;
  showToast('已追加存入便笺');
}

function handleSaveAiToNotes() {
  if (!aiResponse.value) return;
  const label = ACTION_META[aiActionType.value].label;
  const quote = `\n\n### AI ${label}\n${aiResponse.value}`;
  settingsStore.memoNote = (settingsStore.memoNote || '') + quote;
  showToast('AI 回答已存入便笺');
}

function handleCopyQuote() {
  void navigator.clipboard.writeText(`> ${props.text}`);
  showToast('已复制为引用');
}

function handleCopyAiResponse() {
  if (!aiResponse.value) return;
  void navigator.clipboard.writeText(aiResponse.value);
  showToast('AI 回答已复制');
}

async function handleOpenSettings() {
  await sendToBackground('OPEN_OPTIONS');
}

function handleClose() {
  selectionRuntime.abort();
  emits('close');
}
</script>

<template>
  <div
    v-if="visible"
    class="fixed z-[9999999] font-sans select-none transition-all duration-150 ease-out"
    :style="{
      left: `${position.x}px`,
      top: `${position.y}px`,
      transform: `translate(-50%, ${position.placement === 'top' ? '-100%' : '0'})`,
    }"
  >
    <!-- 内部轻量 Toast 提示 -->
    <div
      v-if="miniToast"
      class="absolute -top-9 left-1/2 -translate-x-1/2 z-10 px-2.5 py-1 rounded-full bg-black/85 text-white text-[11px] font-medium shadow-lg whitespace-nowrap animate-in fade-in"
    >
      {{ miniToast }}
    </div>

    <!-- 1. Monica 风格划词悬浮胶囊工具栏 -->
    <div
      v-if="currentMode === 'toolbar'"
      class="flex items-center gap-1 px-2 py-1.5 rounded-full bg-white/95 dark:bg-[#1c1c1e]/95 backdrop-blur-2xl shadow-[0_10px_30px_rgba(0,0,0,0.18)] border border-black/10 dark:border-white/10 text-neutral-850 dark:text-neutral-100 animate-in zoom-in-95 duration-100"
    >
      <button
        type="button"
        class="flex items-center gap-1 h-7 px-2.5 rounded-full text-xs font-medium hover:bg-[#007AFF]/10 text-[#007AFF] transition-all cursor-pointer border-0 bg-transparent active:scale-95 whitespace-nowrap"
        @click="handleAiAction('explain')"
      >
        <i class="i-lucide-sparkles text-xs" />
        <span>解释</span>
      </button>

      <button
        type="button"
        class="flex items-center gap-1 h-7 px-2.5 rounded-full text-xs font-medium hover:bg-black/[0.06] dark:hover:bg-white/[0.08] text-neutral-700 dark:text-neutral-200 transition-all cursor-pointer border-0 bg-transparent active:scale-95 whitespace-nowrap"
        @click="handleAiAction('translate')"
      >
        <i class="i-lucide-languages text-xs text-[#5856D6]" />
        <span>翻译</span>
      </button>

      <button
        type="button"
        class="flex items-center gap-1 h-7 px-2.5 rounded-full text-xs font-medium hover:bg-black/[0.06] dark:hover:bg-white/[0.08] text-neutral-700 dark:text-neutral-200 transition-all cursor-pointer border-0 bg-transparent active:scale-95 whitespace-nowrap"
        @click="handleAiAction('rewrite')"
      >
        <i class="i-lucide-pen-line text-xs text-[#AF52DE]" />
        <span>润色</span>
      </button>

      <button
        type="button"
        class="flex items-center gap-1 h-7 px-2.5 rounded-full text-xs font-medium hover:bg-black/[0.06] dark:hover:bg-white/[0.08] text-neutral-700 dark:text-neutral-200 transition-all cursor-pointer border-0 bg-transparent active:scale-95 whitespace-nowrap"
        @click="handleAiAction('summarize')"
      >
        <i class="i-lucide-list-checks text-xs text-[#34C759]" />
        <span>摘要</span>
      </button>

      <span class="w-px h-3.5 bg-black/10 dark:bg-white/10" />

      <button
        type="button"
        class="flex items-center justify-center h-7 w-7 rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.08] text-neutral-600 dark:text-neutral-300 transition-all cursor-pointer border-0 bg-transparent"
        title="存入便笺"
        @click="handleSaveToNotes()"
      >
        <i class="i-lucide-file-text text-xs text-[#FF9500]" />
      </button>

      <button
        type="button"
        class="flex items-center justify-center h-7 w-7 rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.08] text-neutral-600 dark:text-neutral-300 transition-all cursor-pointer border-0 bg-transparent"
        title="复制为 Markdown 引用"
        @click="handleCopyQuote"
      >
        <i class="i-lucide-copy text-xs" />
      </button>

      <button
        type="button"
        class="flex items-center justify-center h-6 w-6 rounded-full hover:bg-black/[0.08] dark:hover:bg-white/[0.1] text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 transition-all cursor-pointer border-0 bg-transparent"
        title="关闭"
        @click="handleClose"
      >
        <i class="i-lucide-x text-xs" />
      </button>
    </div>

    <!-- 2. AI 展开回答卡片 (支持 5 种快捷动作 + 自由多轮追问) -->
    <div
      v-else
      class="w-[420px] max-h-[520px] flex flex-col rounded-2xl bg-white/95 dark:bg-[#1c1c1e]/95 backdrop-blur-2xl shadow-[0_16px_40px_rgba(0,0,0,0.22)] border border-black/10 dark:border-white/10 p-3.5 text-neutral-850 dark:text-neutral-100 animate-in zoom-in-95 duration-150"
    >
      <!-- 顶栏：5 项快捷动作切换 -->
      <div class="flex items-center justify-between gap-1 pb-2.5 border-b border-black/[0.06] dark:border-white/[0.08]">
        <div class="flex items-center bg-black/[0.05] dark:bg-white/[0.08] p-0.5 rounded-lg text-[11px]">
          <button
            v-for="(meta, key) in ACTION_META"
            :key="key"
            type="button"
            class="px-2 py-0.5 rounded-md font-medium transition-all border-0 cursor-pointer whitespace-nowrap"
            :class="
              aiActionType === key
                ? 'bg-white dark:bg-neutral-800 text-[#007AFF] shadow-sm'
                : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200 bg-transparent'
            "
            @click="handleAiAction(key as QuickActionType)"
          >
            {{ meta.label }}
          </button>
        </div>

        <div class="flex items-center gap-1 shrink-0">
          <button
            type="button"
            class="text-[11px] px-1.5 py-0.5 rounded text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 border-0 bg-transparent cursor-pointer"
            @click="currentMode = 'toolbar'"
          >
            返回
          </button>
          <button
            type="button"
            class="flex h-5 w-5 items-center justify-center rounded-full hover:bg-black/[0.08] dark:hover:bg-white/[0.1] text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 transition-all border-0 bg-transparent cursor-pointer"
            @click="handleClose"
          >
            <i class="i-lucide-x text-[11px]" />
          </button>
        </div>
      </div>

      <!-- 多轮对话流式区域 -->
      <div class="my-2 flex-1 flex flex-col min-h-[120px] max-h-[300px] text-xs leading-relaxed text-neutral-800 dark:text-neutral-200 font-sans select-text">
        <ThreadRoot :runtime="selectionRuntime">
          <ThreadViewport compact class="max-h-[300px] pr-1" content-class="p-0.5 gap-2.5">
            <ThreadMessages
              compact
              @copy="showToast('已复制文本')"
              @open-settings="handleOpenSettings"
            />
          </ThreadViewport>
        </ThreadRoot>
      </div>

      <!-- 自由追问输入框 -->
      <div class="flex items-center gap-1.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.06] border border-black/[0.06] dark:border-white/[0.08] px-2.5 py-1.5 mb-2">
        <input
          v-model="followUpInput"
          type="text"
          placeholder="针对这段内容继续追问... (Enter 发送)"
          class="flex-1 min-w-0 bg-transparent border-0 text-xs text-neutral-900 dark:text-neutral-100 placeholder-neutral-400 focus:outline-none"
          @keydown.enter.prevent="handleSendFollowUp"
        />
        <button
          v-if="aiLoading"
          type="button"
          class="text-[11px] px-2 py-0.5 rounded-md bg-red-500/15 text-red-500 border-0 cursor-pointer font-medium shrink-0"
          @click="handleStopStreaming"
        >
          停止
        </button>
        <button
          v-else
          type="button"
          :disabled="!followUpInput.trim()"
          class="text-[11px] px-2 py-0.5 rounded-md bg-[#007AFF] text-white disabled:opacity-40 border-0 cursor-pointer font-medium shrink-0"
          @click="handleSendFollowUp"
        >
          追问
        </button>
      </div>

      <!-- 底栏操作 -->
      <div class="pt-2 border-t border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between">
        <button
          v-if="aiResponse"
          type="button"
          class="flex items-center gap-1 text-[11px] px-2 py-1 rounded-md text-neutral-600 dark:text-neutral-300 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors border-0 bg-transparent cursor-pointer font-medium"
          @click="handleSaveAiToNotes"
        >
          <i class="i-lucide-file-text text-[10px] text-[#FF9500]" />
          <span>存入便笺</span>
        </button>
        <span v-else class="text-[10px] font-mono text-neutral-400">
          {{ settingsStore.featureRouting.selectionModel }}
        </span>

        <button
          type="button"
          :disabled="!aiResponse"
          class="flex items-center gap-1 text-[11px] px-3 py-1 rounded-full bg-[#007AFF] text-white hover:bg-[#007AFF]/90 disabled:opacity-50 disabled:cursor-not-allowed transition-all border-0 cursor-pointer font-medium shadow-sm active:scale-95"
          @click="handleCopyAiResponse"
        >
          <i class="i-lucide-copy text-[10px]" />
          <span>复制回答</span>
        </button>
      </div>
    </div>
  </div>
</template>
