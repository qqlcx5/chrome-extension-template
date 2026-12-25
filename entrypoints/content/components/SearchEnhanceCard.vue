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
import type { SearchQueryContext } from '../composables/useSearchEnhance';

const props = defineProps<{
  context: SearchQueryContext;
}>();

const settingsStore = useSettingsStore();

const dismissed = ref(false);
const collapsed = ref(false);
const followUp = ref('');
const copied = ref(false);

const searchRuntime = createChatRuntime({
  storage: createMemoryChatStorage(),
  transport: createExtensionAiTransport(),
  defaultModel: settingsStore.featureRouting.summaryModel || settingsStore.selectedModel,
  feature: 'summary',
});

const latestAssistant = computed(() => {
  const path = searchRuntime.activePath.value;
  for (let i = path.length - 1; i >= 0; i--) {
    const item = path[i];
    if (item?.message.role === 'assistant') return item;
  }
  return null;
});

const isRunning = computed(() => searchRuntime.isRunning.value);

const SEARCH_SYSTEM_PROMPT =
  '你是一位精准高效的 AI 搜索增强助手。针对用户的搜索词，请直接给出结构化、高信息密度的核心解答：先用 1-2 句话直给结论，再用简洁要点展开关键细节或示例。避免冗长寒暄。';

async function runQuery(query: string) {
  dismissed.value = false;
  await searchRuntime.clearThread();
  await searchRuntime.sendMessage(query, {
    model: settingsStore.featureRouting.summaryModel || settingsStore.selectedModel,
    systemPrompt: SEARCH_SYSTEM_PROMPT,
  });
}

watch(
  () => props.context.query,
  (q) => {
    if (q) {
      void runQuery(q);
    }
  },
  { immediate: true },
);

async function handleFollowUp() {
  const q = followUp.value.trim();
  if (!q || isRunning.value) return;
  followUp.value = '';
  await searchRuntime.sendMessage(q, {
    model: settingsStore.featureRouting.summaryModel || settingsStore.selectedModel,
    systemPrompt: SEARCH_SYSTEM_PROMPT,
  });
}

function handleCopy() {
  if (!latestAssistant.value) return;
  const text = getMessageText(latestAssistant.value.message);
  if (!text) return;
  void navigator.clipboard.writeText(text);
  copied.value = true;
  setTimeout(() => {
    copied.value = false;
  }, 1600);
}

async function handleOpenSettings() {
  await sendToBackground('OPEN_OPTIONS');
}

async function handleOpenStudio() {
  await sendToBackground('OPEN_CHAT');
}
</script>

<template>
  <div
    v-if="!dismissed"
    class="fixed top-20 right-6 z-80 w-[360px] rounded-2xl bg-white/95 dark:bg-[#1c1c1e]/95 backdrop-blur-2xl shadow-[0_14px_38px_rgba(0,0,0,0.16)] border border-black/10 dark:border-white/12 text-neutral-900 dark:text-neutral-100 font-sans overflow-hidden animate-in fade-in slide-in-from-right-4 duration-200"
  >
    <!-- Header -->
    <div class="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-black/[0.06] dark:border-white/[0.08]">
      <div class="flex items-center gap-2 min-w-0">
        <span class="flex h-5 w-5 items-center justify-center rounded-lg bg-gradient-to-tr from-[#007AFF] to-[#5856D6] text-white shrink-0">
          <i class="i-lucide-sparkles text-[11px]" />
        </span>
        <span class="text-xs font-semibold truncate">AI 搜索增强</span>
        <span class="text-[10px] px-1.5 py-0.5 rounded-full bg-black/[0.05] dark:bg-white/[0.08] text-neutral-500 font-mono shrink-0">
          {{ context.engine }}
        </span>
      </div>

      <div class="flex items-center gap-1 shrink-0">
        <button
          type="button"
          class="p-1 rounded-md text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 border-0 bg-transparent cursor-pointer"
          :title="collapsed ? '展开' : '折叠'"
          @click="collapsed = !collapsed"
        >
          <i :class="collapsed ? 'i-lucide-chevron-down' : 'i-lucide-chevron-up'" class="text-xs" />
        </button>
        <button
          type="button"
          class="p-1 rounded-md text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 border-0 bg-transparent cursor-pointer"
          title="关闭卡片"
          @click="searchRuntime.abort(); dismissed = true"
        >
          <i class="i-lucide-x text-xs" />
        </button>
      </div>
    </div>

    <!-- Body -->
    <div v-if="!collapsed" class="flex flex-col p-3 gap-2">
      <div class="text-[11px] text-neutral-400 truncate">
        搜索词：<span class="text-neutral-700 dark:text-neutral-200 font-medium">{{ context.query }}</span>
      </div>

      <div class="max-h-[300px] min-h-[72px] flex flex-col">
        <div
          v-if="(!latestAssistant || latestAssistant.message.parts.length === 0) && isRunning"
          class="flex items-center justify-center gap-2 py-6 text-xs text-neutral-400"
        >
          <i class="i-lucide-loader-2 text-sm animate-spin text-[#007AFF]" />
          <span>正在综合解答...</span>
        </div>

        <ThreadRoot v-else-if="latestAssistant" :runtime="searchRuntime">
          <ThreadViewport compact class="max-h-[300px] pr-1" content-class="p-0 gap-1">
            <MessageParts
              :message="latestAssistant.message"
              :streaming="isRunning"
              @retry="runQuery(context.query)"
              @open-settings="handleOpenSettings"
            />
          </ThreadViewport>
        </ThreadRoot>
      </div>

      <!-- Follow-up Input -->
      <div class="flex items-center gap-1.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.06] border border-black/[0.06] dark:border-white/[0.08] px-2.5 py-1.5">
        <input
          v-model="followUp"
          type="text"
          placeholder="继续追问... (Enter)"
          class="flex-1 min-w-0 bg-transparent border-0 text-xs text-neutral-900 dark:text-neutral-100 placeholder-neutral-400 focus:outline-none"
          @keydown.enter.prevent="handleFollowUp"
        />
        <button
          v-if="isRunning"
          type="button"
          class="text-[11px] px-2 py-0.5 rounded-md bg-red-500/15 text-red-500 border-0 cursor-pointer font-medium shrink-0"
          @click="searchRuntime.abort()"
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
          追问
        </button>
      </div>

      <!-- Footer -->
      <div class="flex items-center justify-between pt-1.5 border-t border-black/[0.05] dark:border-white/[0.06] text-[11px]">
        <button
          type="button"
          class="text-neutral-500 hover:text-[#007AFF] border-0 bg-transparent cursor-pointer flex items-center gap-1"
          @click="handleOpenStudio"
        >
          <i class="i-lucide-external-link text-[11px]" />
          <span>进入全屏工作台</span>
        </button>
        <button
          type="button"
          class="text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200 border-0 bg-transparent cursor-pointer flex items-center gap-1"
          @click="handleCopy"
        >
          <i :class="copied ? 'i-lucide-check text-emerald-500' : 'i-lucide-copy'" class="text-[11px]" />
          <span>{{ copied ? '已复制' : '复制' }}</span>
        </button>
      </div>
    </div>
  </div>
</template>
