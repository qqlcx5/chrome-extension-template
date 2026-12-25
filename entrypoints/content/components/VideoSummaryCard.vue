<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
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
  extractVideoPageContent,
  seekHostVideo,
  type VideoPageContext,
} from '../composables/useVideoSummary';

const props = defineProps<{
  context: VideoPageContext;
}>();

const settingsStore = useSettingsStore();

const dismissed = ref(false);
const collapsed = ref(true);
const hasTriggered = ref(false);
const followUp = ref('');
const seekToast = ref('');

const videoRuntime = createChatRuntime({
  storage: createMemoryChatStorage(),
  transport: createExtensionAiTransport(),
  defaultModel: settingsStore.featureRouting.summaryModel || settingsStore.selectedModel,
  feature: 'summary',
});

const latestAssistant = computed(() => {
  const path = videoRuntime.activePath.value;
  for (let i = path.length - 1; i >= 0; i--) {
    const item = path[i];
    if (item?.message.role === 'assistant') return item;
  }
  return null;
});

const isRunning = computed(() => videoRuntime.isRunning.value);

const detectedTimestamps = computed<string[]>(() => {
  if (!latestAssistant.value) return [];
  const text = getMessageText(latestAssistant.value.message);
  const matches = text.match(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g) || [];
  return Array.from(new Set(matches)).slice(0, 10);
});

watch(
  () => props.context.videoId,
  () => {
    dismissed.value = false;
    hasTriggered.value = false;
    void videoRuntime.clearThread();
  },
);

async function handleSummarizeVideo() {
  collapsed.value = false;
  hasTriggered.value = true;
  const meta = extractVideoPageContent(props.context);

  const systemPrompt = `你是一位专业的视频内容速读专家。请根据视频标题、简介与字幕/章节信息，输出结构化中文总结：
1. **一句话核心结论**
2. **关键亮点（3-5 条）**
3. **章节时间线**（如输入包含时间戳，请保留 [MM:SS] 格式便于用户跳转）`;

  const userContent = [
    `平台: ${props.context.platform}`,
    `视频标题: ${meta.title}`,
    meta.channel ? `创作者: ${meta.channel}` : '',
    meta.description ? `视频简介:\n${meta.description}` : '',
    meta.transcript ? `字幕与时间戳:\n${meta.transcript}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  await videoRuntime.clearThread();
  await videoRuntime.sendMessage(userContent, {
    model: settingsStore.featureRouting.summaryModel || settingsStore.selectedModel,
    systemPrompt,
  });
}

async function handleFollowUp() {
  const q = followUp.value.trim();
  if (!q || isRunning.value) return;
  followUp.value = '';
  await videoRuntime.sendMessage(q, {
    model: settingsStore.featureRouting.summaryModel || settingsStore.selectedModel,
  });
}

function handleSeek(ts: string) {
  const ok = seekHostVideo(ts);
  if (ok) {
    seekToast.value = `已跳转至 ${ts}`;
    setTimeout(() => {
      seekToast.value = '';
    }, 1500);
  }
}

async function handleOpenSettings() {
  await sendToBackground('OPEN_OPTIONS');
}
</script>

<template>
  <div
    v-if="!dismissed"
    class="fixed top-20 right-6 z-80 w-[360px] rounded-2xl bg-white/95 dark:bg-[#1c1c1e]/95 backdrop-blur-2xl shadow-[0_14px_38px_rgba(0,0,0,0.18)] border border-black/10 dark:border-white/12 text-neutral-900 dark:text-neutral-100 font-sans overflow-hidden"
  >
    <!-- Header -->
    <div class="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-black/[0.06] dark:border-white/[0.08]">
      <div class="flex items-center gap-2 min-w-0">
        <span class="flex h-5 w-5 items-center justify-center rounded-lg bg-red-500 text-white shrink-0">
          <i class="i-lucide-play text-[10px]" />
        </span>
        <span class="text-xs font-semibold truncate">AI 视频总结</span>
        <span class="text-[10px] px-1.5 py-0.5 rounded-full bg-black/[0.05] dark:bg-white/[0.08] text-neutral-500 font-mono shrink-0">
          {{ context.platform }}
        </span>
      </div>

      <div class="flex items-center gap-1 shrink-0">
        <button
          v-if="!hasTriggered"
          type="button"
          class="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-[#007AFF] text-white hover:bg-[#007AFF]/90 border-0 cursor-pointer"
          @click="handleSummarizeVideo"
        >
          一键总结
        </button>
        <button
          type="button"
          class="p-1 rounded-md text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 border-0 bg-transparent cursor-pointer"
          @click="collapsed = !collapsed"
        >
          <i :class="collapsed ? 'i-lucide-chevron-down' : 'i-lucide-chevron-up'" class="text-xs" />
        </button>
        <button
          type="button"
          class="p-1 rounded-md text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 border-0 bg-transparent cursor-pointer"
          @click="videoRuntime.abort(); dismissed = true"
        >
          <i class="i-lucide-x text-xs" />
        </button>
      </div>
    </div>

    <!-- Body -->
    <div v-if="!collapsed" class="flex flex-col p-3 gap-2">
      <div v-if="!hasTriggered" class="py-5 text-center flex flex-col items-center gap-2">
        <p class="m-0 text-xs text-neutral-500">点击下方按钮自动提取本视频信息并生成结构化总结</p>
        <button
          type="button"
          class="px-3.5 py-1.5 rounded-xl text-xs font-medium bg-[#007AFF] text-white hover:bg-[#007AFF]/90 border-0 cursor-pointer"
          @click="handleSummarizeVideo"
        >
          开始 AI 视频总结
        </button>
      </div>

      <template v-else>
        <!-- Quick Timestamp Jump Pills -->
        <div v-if="detectedTimestamps.length > 0" class="flex items-center gap-1 flex-wrap">
          <span class="text-[10px] text-neutral-400">跳转:</span>
          <button
            v-for="ts in detectedTimestamps"
            :key="ts"
            type="button"
            class="px-1.5 py-0.5 rounded bg-[#007AFF]/10 text-[#007AFF] hover:bg-[#007AFF]/20 font-mono text-[10px] border-0 cursor-pointer"
            @click="handleSeek(ts)"
          >
            {{ ts }}
          </button>
          <span v-if="seekToast" class="text-[10px] text-emerald-500 ml-1">{{ seekToast }}</span>
        </div>

        <div class="max-h-[280px] min-h-[72px] flex flex-col">
          <div
            v-if="(!latestAssistant || latestAssistant.message.parts.length === 0) && isRunning"
            class="flex items-center justify-center gap-2 py-6 text-xs text-neutral-400"
          >
            <i class="i-lucide-loader-2 text-sm animate-spin text-[#007AFF]" />
            <span>正在分析视频内容...</span>
          </div>

          <ThreadRoot v-else-if="latestAssistant" :runtime="videoRuntime">
            <ThreadViewport compact class="max-h-[280px] pr-1" content-class="p-0 gap-1">
              <MessageParts
                :message="latestAssistant.message"
                :streaming="isRunning"
                @retry="handleSummarizeVideo"
                @open-settings="handleOpenSettings"
              />
            </ThreadViewport>
          </ThreadRoot>
        </div>

        <!-- Follow-up -->
        <div class="flex items-center gap-1.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.06] border border-black/[0.06] dark:border-white/[0.08] px-2.5 py-1.5">
          <input
            v-model="followUp"
            type="text"
            placeholder="针对此视频提问... (Enter)"
            class="flex-1 min-w-0 bg-transparent border-0 text-xs text-neutral-900 dark:text-neutral-100 placeholder-neutral-400 focus:outline-none"
            @keydown.enter.prevent="handleFollowUp"
          />
          <button
            v-if="isRunning"
            type="button"
            class="text-[11px] px-2 py-0.5 rounded-md bg-red-500/15 text-red-500 border-0 cursor-pointer font-medium shrink-0"
            @click="videoRuntime.abort()"
          >
            停止
          </button>
          <button
            v-else
            type="button"
            :disabled="!followUp.trim()"
            class="text-[11px] px-2 py-0.5 rounded-md bg-[#007AFF] text-white disabled:opacity-40 border-0 cursor-pointer font-medium shrink-0"
            @click="handleFollowUp"
          >
            提问
          </button>
        </div>
      </template>
    </div>
  </div>
</template>
