<script lang="ts" setup>
import { computed, ref } from 'vue';
import {
  createChatRuntime,
  createMemoryChatStorage,
  createExtensionAiTransport,
  getMessageText,
  ThreadRoot,
  ThreadViewport,
  MessageParts,
} from '@/features/ai-chat';
import { useSettingsStore } from '@/stores';
import { sendToBackground } from '@/utils/messaging';
import {
  readEditableText,
  writeEditableText,
  type ActiveEditableTarget,
} from '../composables/useInlineCompose';

const props = defineProps<{
  target: ActiveEditableTarget;
  open: boolean;
}>();

const emit = defineEmits<{
  (e: 'toggle'): void;
  (e: 'close'): void;
}>();

const settingsStore = useSettingsStore();
const customInstruction = ref('');

const composeRuntime = createChatRuntime({
  storage: createMemoryChatStorage(),
  transport: createExtensionAiTransport(),
  defaultModel: settingsStore.featureRouting.selectionModel || settingsStore.selectedModel,
  feature: 'selection',
});

const latestAssistant = computed(() => {
  const path = composeRuntime.activePath.value;
  for (let i = path.length - 1; i >= 0; i--) {
    const item = path[i];
    if (item?.message.role === 'assistant') return item;
  }
  return null;
});

const resultText = computed(() =>
  latestAssistant.value ? getMessageText(latestAssistant.value.message) : '',
);
const isRunning = computed(() => composeRuntime.isRunning.value);

const quickPresets = [
  { label: '续写', instruction: '请顺着当前草稿的语气和逻辑自然续写下一段内容，直接输出续写文本。' },
  { label: '润色', instruction: '请在保留原意的前提下润色优化当前草稿，使其更专业清晰，直接输出改写后的全文。' },
  { label: '扩写', instruction: '请丰富细节并扩写当前草稿，使其论据更充实，直接输出扩写后的全文。' },
  { label: '精简', instruction: '请删繁就简，将当前草稿压缩为更精炼直接的表达，直接输出精简后的全文。' },
  { label: '译英文', instruction: '请将当前草稿翻译为地道专业的英文，直接输出译文。' },
];

async function runCompose(instruction: string) {
  if (!instruction.trim() || isRunning.value) return;
  const currentDraft = readEditableText(props.target).trim();
  const systemPrompt =
    '你是一位嵌入式网页写作助手。直接输出可直接写入输入框的最终文本，禁止任何寒暄、解释或多余的引号包裹。';
  const userPrompt = currentDraft
    ? `【当前输入框草稿】\n${currentDraft}\n\n【写作指令】\n${instruction}`
    : `【写作指令】\n${instruction}`;

  await composeRuntime.clearThread();
  await composeRuntime.sendMessage(userPrompt, {
    model: settingsStore.featureRouting.selectionModel || settingsStore.selectedModel,
    systemPrompt,
  });
}

function handleCustomSubmit() {
  const q = customInstruction.value.trim();
  if (!q) return;
  customInstruction.value = '';
  void runCompose(q);
}

function applyResult(mode: 'replace' | 'append') {
  if (!resultText.value) return;
  writeEditableText(props.target, resultText.value.trim(), mode);
  emit('close');
}

async function handleOpenSettings() {
  await sendToBackground('OPEN_OPTIONS');
}
</script>

<template>
  <!-- Small sparkle trigger button anchored near the focused input box -->
  <div
    class="fixed z-80 font-sans select-none"
    :style="{
      left: `${target.rect.x}px`,
      top: `${target.rect.y}px`,
      transform: 'translate(-100%, -100%)',
    }"
  >
    <button
      type="button"
      class="flex items-center justify-center w-6 h-6 rounded-full bg-gradient-to-tr from-[#007AFF] to-[#5856D6] text-white shadow-md hover:scale-110 active:scale-95 transition-transform border-0 cursor-pointer"
      title="AI 内联写作助手 (Alt+J)"
      @mousedown.prevent
      @click="emit('toggle')"
    >
      <i class="i-lucide-sparkles text-xs" />
    </button>

    <!-- Expanded Inline Compose Panel -->
    <div
      v-if="open"
      class="absolute bottom-8 right-0 w-[360px] rounded-2xl bg-white/95 dark:bg-[#1c1c1e]/95 backdrop-blur-2xl shadow-[0_14px_38px_rgba(0,0,0,0.22)] border border-black/10 dark:border-white/12 p-3 text-neutral-900 dark:text-neutral-100 flex flex-col gap-2"
    >
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-1.5 text-xs font-semibold">
          <i class="i-lucide-pen-line text-[#007AFF] text-xs" />
          <span>AI 内联写作</span>
        </div>
        <button
          type="button"
          class="p-0.5 rounded text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 border-0 bg-transparent cursor-pointer"
          @click="composeRuntime.abort(); emit('close')"
        >
          <i class="i-lucide-x text-xs" />
        </button>
      </div>

      <!-- Quick Action Pills -->
      <div class="flex items-center gap-1 flex-wrap">
        <button
          v-for="p in quickPresets"
          :key="p.label"
          type="button"
          :disabled="isRunning"
          class="px-2.5 py-1 rounded-full text-[11px] font-medium bg-black/[0.04] dark:bg-white/[0.08] hover:bg-[#007AFF]/10 hover:text-[#007AFF] text-neutral-700 dark:text-neutral-200 border-0 cursor-pointer transition-colors disabled:opacity-40"
          @click="runCompose(p.instruction)"
        >
          {{ p.label }}
        </button>
      </div>

      <!-- Free Instruction Input -->
      <div class="flex items-center gap-1.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.06] border border-black/[0.06] dark:border-white/[0.08] px-2.5 py-1.5">
        <input
          v-model="customInstruction"
          type="text"
          placeholder="输入写作指令，例如：帮我写一封礼貌婉拒邮件..."
          class="flex-1 min-w-0 bg-transparent border-0 text-xs text-neutral-900 dark:text-neutral-100 placeholder-neutral-400 focus:outline-none"
          @keydown.enter.prevent="handleCustomSubmit"
        />
        <button
          v-if="isRunning"
          type="button"
          class="text-[11px] px-2 py-0.5 rounded-md bg-red-500/15 text-red-500 border-0 cursor-pointer font-medium shrink-0"
          @click="composeRuntime.abort()"
        >
          停止
        </button>
        <button
          v-else
          type="button"
          :disabled="!customInstruction.trim()"
          class="text-[11px] px-2 py-0.5 rounded-md bg-[#007AFF] text-white disabled:opacity-40 border-0 cursor-pointer font-medium shrink-0"
          @click="handleCustomSubmit"
        >
          生成
        </button>
      </div>

      <!-- Output Preview -->
      <div
        v-if="latestAssistant || isRunning"
        class="max-h-[200px] flex flex-col rounded-xl bg-black/[0.025] dark:bg-white/[0.04] border border-black/[0.05] dark:border-white/[0.06] p-2.5"
      >
        <div
          v-if="(!latestAssistant || latestAssistant.message.parts.length === 0) && isRunning"
          class="flex items-center justify-center gap-2 py-4 text-xs text-neutral-400"
        >
          <i class="i-lucide-loader-2 text-sm animate-spin text-[#007AFF]" />
          <span>正在撰写...</span>
        </div>
        <ThreadRoot v-else-if="latestAssistant" :runtime="composeRuntime">
          <ThreadViewport compact class="max-h-[180px] pr-1" content-class="p-0 gap-1">
            <MessageParts
              :message="latestAssistant.message"
              :streaming="isRunning"
              @open-settings="handleOpenSettings"
            />
          </ThreadViewport>
        </ThreadRoot>
      </div>

      <!-- Write-back Actions -->
      <div v-if="resultText && !isRunning" class="flex items-center justify-end gap-1.5 pt-1">
        <button
          type="button"
          class="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-black/[0.05] dark:bg-white/[0.1] text-neutral-700 dark:text-neutral-200 hover:bg-black/[0.1] border-0 cursor-pointer"
          @click="applyResult('append')"
        >
          追加插入
        </button>
        <button
          type="button"
          class="px-3 py-1 rounded-lg text-[11px] font-medium bg-[#007AFF] text-white hover:bg-[#007AFF]/90 border-0 cursor-pointer"
          @click="applyResult('replace')"
        >
          替换原文
        </button>
      </div>
    </div>
  </div>
</template>
