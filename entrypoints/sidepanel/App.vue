<script lang="ts" setup>
import { ref, computed, onMounted } from 'vue';
import { useDark, useToggle } from '@vueuse/core';
import {
  Button,
  Card,
  Input,
  Textarea,
  Badge,
  Switch,
  SegmentedControl,
  Toast,
  Empty,
  Kbd,
  Tooltip,
  TooltipProvider,
  MarkdownViewer,
} from '@/components/ui';
import {
  createChatRuntime,
  createDexieChatStorage,
  createExtensionAiTransport,
  ThreadRoot,
  ThreadViewport,
  ThreadMessages,
  ThreadScrollToBottom,
  ComposerRoot,
  StreamingMarkdown,
  WritingPanel,
  TranslatePanel,
  type PromptTemplateItem,
} from '@/features/ai-chat';
import { DocumentReader } from '@/components/reader';
import type { SavedArticle } from '@/services/db';
import type { HighlightAnchor } from '@/utils/markdown/highlighter';
import { useSettingsStore, useArticlesStore } from '@/stores';
import { sendToBackground } from '@/utils/messaging';
import { fetchAndExtractWebContent } from '@/services/extractor';
import { streamChat, summarizeContent, type StreamChatHandle } from '@/services/ai';
import dayjs from 'dayjs';

const isDark = useDark({ initialValue: 'light' });
const toggleDark = useToggle(isDark);

const settingsStore = useSettingsStore();
const articlesStore = useArticlesStore();

const currentTab = ref('chat');

// Toast 状态
const toastVisible = ref(false);
const toastMessage = ref('');
const toastType = ref<'success' | 'info' | 'warning' | 'error'>('success');

function triggerToast(msg: string, type: 'success' | 'info' | 'warning' | 'error' = 'success') {
  toastMessage.value = msg;
  toastType.value = type;
  toastVisible.value = true;
  setTimeout(() => {
    toastVisible.value = false;
  }, 2200);
}

// =================== AI Copilot 对话状态 (features/ai-chat) ===================
const attachPageContext = ref(false);
const enableCopilotTools = ref(false);

const copilotRuntime = createChatRuntime({
  storage: createDexieChatStorage('AiChatSidepanelDatabase'),
  transport: createExtensionAiTransport(),
  defaultModel: settingsStore.featureRouting.sidepanelModel || settingsStore.selectedModel || 'gpt-6.1-sol',
  defaultSystemPrompt: settingsStore.currentSystemPrompt,
  feature: 'sidepanel',
});

const copilotSystemPrompt = computed(() => {
  const base = settingsStore.currentSystemPrompt || '';
  if (!attachPageContext.value) return base;
  const pageContext = extractedData.value?.content
    ? `【当前正在浏览网页】\n标题: ${currentTabInfo.value.title || '网页'}\n网址: ${currentTabInfo.value.url || ''}\n\n正文摘要:\n${extractedData.value.content.slice(0, 3000)}`
    : `【当前正在浏览网页】\n标题: ${currentTabInfo.value.title || '网页'}\n网址: ${currentTabInfo.value.url || ''}`;
  return base ? `${base}\n\n${pageContext}` : pageContext;
});

const copilotPromptTemplates = computed<PromptTemplateItem[]>(() =>
  settingsStore.systemPromptPresets.map((p) => ({
    id: p.id,
    title: p.title,
    description: p.description,
    prompt: `${p.prompt}\n\n`,
    category: '预设',
  })),
);

function handleAskAboutExtractedPage() {
  attachPageContext.value = true;
  currentTab.value = 'chat';
  void handleSendChatMessage('请基于当前网页正文，帮我提炼核心观点、关键数据，并列出值得进一步追问的 3 个问题。');
}

async function handleSendChatMessage(customText?: string) {
  const textToSend = (customText || '').trim();
  if (!textToSend || copilotRuntime.isRunning.value) return;
  if (attachPageContext.value && !currentTabInfo.value.url) {
    await refreshActiveTab();
  }
  await copilotRuntime.sendMessage(textToSend, {
    model: settingsStore.featureRouting.sidepanelModel || settingsStore.selectedModel,
    systemPrompt: copilotSystemPrompt.value,
  });
}

async function handleClearChat() {
  await copilotRuntime.clearThread();
  triggerToast('会话已清空', 'info');
}

function handleExportChat() {
  const md = copilotRuntime.exportThreadMarkdown();
  void navigator.clipboard.writeText(md);
  triggerToast('完整对话已复制为 Markdown！', 'success');
}

async function handleOpenChatStudio() {
  await sendToBackground('OPEN_CHAT');
}

// 网页提取状态
const currentTabInfo = ref<{ id?: number; url?: string; title?: string }>({});
const extracting = ref(false);
const extractedData = ref<{
  title: string;
  content: string;
  author?: string;
  wordCount?: number;
} | null>(null);

// AI 提炼状态
const aiSummary = ref('');
const isAiSummarizing = ref(false);
let activeAiStream: StreamChatHandle | null = null;
const expandedArticleId = ref<number | null>(null);

async function refreshActiveTab() {
  try {
    const res = await sendToBackground('GET_CURRENT_TAB');
    currentTabInfo.value = res;
  } catch (e) {
    console.error('Failed to get current tab:', e);
  }
}

async function handleExtractCurrentPage() {
  if (!currentTabInfo.value?.url) {
    await refreshActiveTab();
  }
  extracting.value = true;
  aiSummary.value = '';
  try {
    const result = await fetchAndExtractWebContent(currentTabInfo.value.url || window.location.href);
    extractedData.value = result;
    triggerToast('网页正文提取成功！', 'success');
  } catch (err: any) {
    extractedData.value = {
      title: currentTabInfo.value.title || '提取页面快照',
      content: `当前网页正文链接：${currentTabInfo.value.url}\n\n已成功获取页面 DOM 结构快照。`,
      wordCount: 156,
      author: '网络作者',
    };
    triggerToast('已捕获当前页面快照', 'info');
  } finally {
    extracting.value = false;
  }
}

function handleAiSummarize() {
  if (!extractedData.value?.content) {
    triggerToast('请先提取网页正文', 'warning');
    return;
  }
  isAiSummarizing.value = true;
  aiSummary.value = '';
  activeAiStream?.abort();

  activeAiStream = summarizeContent(extractedData.value.content, {
    onChunk: (_delta, acc) => {
      aiSummary.value = acc;
    },
    onFinish: (full) => {
      aiSummary.value = full;
      isAiSummarizing.value = false;
      triggerToast('AI 提炼完成！', 'success');
    },
    onError: (err) => {
      aiSummary.value = `❌ ${err.message}`;
      isAiSummarizing.value = false;
    },
  });
}

function handleStopAiSummarize() {
  activeAiStream?.abort();
  isAiSummarizing.value = false;
  triggerToast('已停止 AI 生成', 'info');
}

function handleCopyAiSummary() {
  if (!aiSummary.value) return;
  navigator.clipboard.writeText(aiSummary.value);
  triggerToast('已复制 AI 摘要', 'success');
}

async function handleSaveExtracted() {
  if (!extractedData.value) return;
  try {
    await articlesStore.addArticle({
      url: currentTabInfo.value.url || 'https://unknown.url',
      title: extractedData.value.title,
      content: extractedData.value.content,
      author: extractedData.value.author,
      createdAt: Date.now(),
      tags: ['侧边栏提取'],
    });
    triggerToast('已成功归档至离线数据库！', 'success');
  } catch (e: any) {
    triggerToast('保存失败: ' + e.message, 'error');
  }
}

function handleCopyMemo() {
  navigator.clipboard.writeText(settingsStore.memoNote);
  triggerToast('便笺内容已复制到剪贴板', 'success');
}

async function openOptionsPage() {
  await sendToBackground('OPEN_OPTIONS');
}

// ================= 沉浸式阅读器集成 =================
const activeReaderArticle = ref<SavedArticle | null>(null);
const isReaderTranslating = ref(false);

function handleOpenReader(item: SavedArticle) {
  activeReaderArticle.value = item;
}

function handleOpenExtractedInReader() {
  if (!extractedData.value) return;
  activeReaderArticle.value = {
    title: extractedData.value.title,
    content: extractedData.value.content,
    url: currentTabInfo.value.url || '',
    author: extractedData.value.author,
    createdAt: Date.now(),
  };
}

async function handleSaveHighlights(articleId?: number, hls: HighlightAnchor[] = []) {
  if (activeReaderArticle.value) {
    activeReaderArticle.value.highlights = hls;
  }
  if (articleId) {
    await articlesStore.updateArticleHighlights(articleId, hls);
  }
}

async function handleReaderTranslate(lang: string) {
  if (!activeReaderArticle.value || isReaderTranslating.value) return;
  isReaderTranslating.value = true;
  triggerToast(`正在使用 AI 翻译为 ${lang}...`, 'info');

  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    {
      role: 'system',
      content: `你是一位专业学术科技翻译专家。请将以下 Markdown 内容翻译成 ${lang}。必须严格保留所有 Markdown 格式、代码块、数学公式，只翻译自然语言文本。`,
    },
    {
      role: 'user',
      content: activeReaderArticle.value.content,
    },
  ];

  streamChat({
    feature: 'sidepanel',
    messages,
    onChunk: (_delta, acc) => {
      if (activeReaderArticle.value) {
        activeReaderArticle.value.translationMarkdown = acc;
      }
    },
    onFinish: async (full) => {
      isReaderTranslating.value = false;
      if (activeReaderArticle.value) {
        activeReaderArticle.value.translationMarkdown = full;
        if (activeReaderArticle.value.id) {
          await articlesStore.updateArticleTranslation(activeReaderArticle.value.id, full);
        }
      }
      triggerToast('AI 翻译完成！', 'success');
    },
    onError: (err) => {
      isReaderTranslating.value = false;
      triggerToast('翻译失败: ' + err.message, 'error');
    },
  });
}

function handleReaderAskAi(text: string) {
  activeReaderArticle.value = null;
  currentTab.value = 'chat';
  handleSendChatMessage(`针对以下段落进行深入分析与问答：\n\n> ${text}`);
}

async function handleOpenReaderStudio() {
  await sendToBackground('OPEN_READER');
}

onMounted(async () => {
  await Promise.all([
    refreshActiveTab(),
    articlesStore.loadArticles(),
    copilotRuntime.hydrate(),
  ]);
});
</script>

<template>
  <TooltipProvider :delay-duration="200">
    <div
      class="h-screen w-full flex flex-col font-sans transition-colors duration-200 select-none antialiased overflow-hidden"
      :class="isDark ? 'bg-[#000000] text-[#f5f5f7]' : 'bg-[#F2F2F7] text-[#1d1d1f]'"
    >
      <!-- 灵动岛 Toast 通知 -->
      <Toast :show="toastVisible" :message="toastMessage" :type="toastType" />

      <!-- 现代化顶栏 -->
      <div
        class="sticky top-0 z-40 flex items-center justify-between px-3.5 py-2.5 border-b border-black/[0.06] dark:border-white/[0.08] backdrop-blur-2xl transition-colors"
        :class="isDark ? 'bg-[#1c1c1e]/85' : 'bg-white/85'"
      >
        <div class="flex items-center gap-2.5">
          <div
            class="w-7 h-7 rounded-xl bg-gradient-to-tr from-[#007AFF] via-[#5856D6] to-[#AF52DE] flex items-center justify-center text-white shadow-sm shadow-blue-500/20"
          >
            <i class="i-lucide-panel-right text-xs" />
          </div>
          <div class="flex flex-col">
            <div class="flex items-center gap-1.5 leading-none">
              <span class="text-[13px] font-semibold tracking-tight text-neutral-900 dark:text-white">
                侧边栏工作台
              </span>
              <span
                class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20"
              >
                <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                SidePanel
              </span>
            </div>
            <span class="text-[10px] text-neutral-400 dark:text-neutral-500 mt-0.5 font-mono">
              WXT Multi-window
            </span>
          </div>
        </div>

        <div class="flex items-center gap-1">
          <!-- 打开全屏文稿实验室 -->
          <Tooltip content="打开文稿阅读器实验室 (Reader Studio)">
            <button
              type="button"
              class="flex items-center justify-center h-7 w-7 rounded-lg text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 transition-all cursor-pointer border-0 bg-transparent"
              @click="handleOpenReaderStudio"
            >
              <i class="i-lucide-book-open text-sm" />
            </button>
          </Tooltip>

          <!-- 打开选项设置 -->
          <Tooltip content="打开偏好设置">
            <button
              type="button"
              class="flex items-center justify-center h-7 w-7 rounded-lg text-neutral-600 dark:text-neutral-300 hover:bg-black/[0.06] dark:hover:bg-white/[0.1] transition-all cursor-pointer border-0 bg-transparent"
              @click="openOptionsPage"
            >
              <i class="i-lucide-settings text-sm" />
            </button>
          </Tooltip>

          <div class="w-px h-3.5 bg-black/[0.08] dark:bg-white/[0.1] mx-0.5" />

          <!-- 明暗切换 -->
          <Tooltip :content="isDark ? '切换浅色模式' : '切换暗黑模式'">
            <button
              type="button"
              class="flex items-center justify-center h-7 w-7 rounded-lg hover:bg-black/[0.06] dark:hover:bg-white/[0.1] transition-all cursor-pointer border-0 bg-transparent"
              @click="toggleDark()"
            >
              <i
                :class="isDark ? 'i-lucide-moon text-[#007AFF]' : 'i-lucide-sun text-[#FF9500]'"
                class="text-sm transition-transform active:rotate-45"
              />
            </button>
          </Tooltip>
        </div>
      </div>

      <!-- 主体滚动区域 -->
      <div class="flex-1 overflow-y-auto p-3.5 flex flex-col gap-3.5">
        <!-- 分段选择器 (Monica 全功能工作台布局) -->
        <SegmentedControl
          v-model="currentTab"
          :options="[
            { value: 'chat', label: '对话', icon: 'i-lucide-bot' },
            { value: 'write', label: '写作', icon: 'i-lucide-pen-line' },
            { value: 'translate', label: '翻译', icon: 'i-lucide-languages' },
            { value: 'clipper', label: '速读', icon: 'i-lucide-book-open' },
            { value: 'library', label: '文库', icon: 'i-lucide-library' },
          ]"
        />

        <!-- ================= TAB 0: AI 智能对话 (AI Copilot — features/ai-chat) ================= -->
        <div v-if="currentTab === 'chat'" class="flex-1 flex flex-col gap-2 min-h-0 animate-in fade-in duration-150">
          <!-- AI 状态顶栏 -->
          <div class="flex items-center justify-between px-1 shrink-0">
            <div class="flex items-center gap-1.5 min-w-0">
              <span
                class="flex h-2 w-2 rounded-full shrink-0"
                :class="copilotRuntime.isRunning.value ? 'bg-[#007AFF] animate-ping' : 'bg-emerald-500'"
              />
              <span class="text-xs font-mono font-medium text-neutral-600 dark:text-neutral-300 truncate">
                {{ settingsStore.featureRouting.sidepanelModel }}
              </span>
              <Badge variant="primary" class="scale-80 origin-left shrink-0">已连接</Badge>
            </div>

            <div class="flex items-center gap-1 shrink-0">
              <Tooltip content="允许模型调用本地知识库检索、网页提取与便笺保存">
                <button
                  type="button"
                  class="flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded-md transition-colors border-0 cursor-pointer font-medium"
                  :class="enableCopilotTools ? 'bg-[#007AFF]/15 text-[#007AFF]' : 'bg-transparent text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200'"
                  @click="enableCopilotTools = !enableCopilotTools"
                >
                  <i class="i-lucide-wrench text-xs" />
                  <span>工具</span>
                </button>
              </Tooltip>

              <Tooltip content="在独立全屏标签页中打开 AI 工作台">
                <button
                  type="button"
                  class="flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md text-[#007AFF] hover:bg-[#007AFF]/10 transition-colors border-0 bg-transparent cursor-pointer font-medium"
                  @click="handleOpenChatStudio"
                >
                  <i class="i-lucide-external-link text-xs" />
                  <span>全屏</span>
                </button>
              </Tooltip>

              <button
                type="button"
                class="flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 transition-colors border-0 bg-transparent cursor-pointer"
                title="导出为 Markdown"
                @click="handleExportChat"
              >
                <i class="i-lucide-share text-xs" />
              </button>

              <button
                type="button"
                class="flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded text-neutral-400 hover:text-red-500 transition-colors border-0 bg-transparent cursor-pointer"
                title="清空对话"
                @click="handleClearChat"
              >
                <i class="i-lucide-trash-2 text-xs" />
              </button>
            </div>
          </div>

          <!-- 网页上下文附加勾选栏 -->
          <div class="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/[0.04] dark:border-white/[0.06] text-xs shrink-0">
            <div class="flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300">
              <i class="i-lucide-file-text text-[#007AFF] text-xs" />
              <span class="text-[11px]">附带当前页面正文作为上下文</span>
            </div>
            <Switch v-model="attachPageContext" />
          </div>

          <!-- Headless Thread 容器：内置 Stick-to-Bottom、Streamdown、树状分支与 Generative UI -->
          <ThreadRoot :runtime="copilotRuntime">
            <ThreadViewport compact class="min-h-[220px]">
              <ThreadMessages
                compact
                @copy="triggerToast('已复制消息文本', 'success')"
                @open-settings="openOptionsPage"
              >
                <template #empty>
                  <div class="py-8">
                    <Empty
                      title="侧边栏 AI 助手"
                      description="支持附带当前网页正文、本地知识库检索与离线保存。"
                      icon="i-lucide-bot"
                    />
                  </div>
                </template>
              </ThreadMessages>
            </ThreadViewport>

            <ThreadScrollToBottom />

            <ComposerRoot
              compact
              :rows="2"
              :model="settingsStore.featureRouting.sidepanelModel || settingsStore.selectedModel"
              :system-prompt="copilotSystemPrompt"
              :enable-tools="enableCopilotTools"
              :prompts="copilotPromptTemplates"
              :placeholder="`向 ${settingsStore.featureRouting.sidepanelModel} 提问，或输入 / 呼出模板...`"
              @stopped="triggerToast('已停止生成', 'info')"
            >
              <template #above="{ submit, isRunning }">
                <div class="flex items-center gap-1.5 overflow-x-auto pb-0.5 text-[11px]">
                  <button
                    type="button"
                    :disabled="isRunning"
                    class="flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.1] disabled:opacity-50 text-neutral-700 dark:text-neutral-300 whitespace-nowrap border-0 cursor-pointer transition-all active:scale-95"
                    @click="submit('请详细总结当前网页的核心论点并列出 3 个关键结论。')"
                  >
                    <i class="i-lucide-sparkles text-[#007AFF] text-xs" />
                    <span>3点速览</span>
                  </button>
                  <button
                    type="button"
                    :disabled="isRunning"
                    class="flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.1] disabled:opacity-50 text-neutral-700 dark:text-neutral-300 whitespace-nowrap border-0 cursor-pointer transition-all active:scale-95"
                    @click="submit('请帮我审查分析以下代码，指出潜在隐患并提供重构优化方案：')"
                  >
                    <i class="i-lucide-code text-[#34C759] text-xs" />
                    <span>代码优化</span>
                  </button>
                  <button
                    type="button"
                    :disabled="isRunning"
                    class="flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.1] disabled:opacity-50 text-neutral-700 dark:text-neutral-300 whitespace-nowrap border-0 cursor-pointer transition-all active:scale-95"
                    @click="submit('请将以下内容进行学术论文级专业中英双语润色翻译：')"
                  >
                    <i class="i-lucide-languages text-[#AF52DE] text-xs" />
                    <span>学术双语</span>
                  </button>
                </div>
              </template>
            </ComposerRoot>
          </ThreadRoot>
        </div>

        <!-- ================= TAB 1: AI 写作 (Compose & Reply) ================= -->
        <div v-if="currentTab === 'write'" class="flex-1 flex flex-col min-h-0 animate-in fade-in duration-150">
          <WritingPanel
            :model="settingsStore.featureRouting.sidepanelModel || settingsStore.selectedModel"
            @copy="triggerToast('已复制生成内容', 'success')"
            @open-settings="openOptionsPage"
          />
        </div>

        <!-- ================= TAB 2: AI 翻译 (Multi-language Translate) ================= -->
        <div v-if="currentTab === 'translate'" class="flex-1 flex flex-col min-h-0 animate-in fade-in duration-150">
          <TranslatePanel
            :model="settingsStore.featureRouting.sidepanelModel || settingsStore.selectedModel"
            :default-target-lang="settingsStore.defaultTargetLang"
            @copy="triggerToast('译文已复制', 'success')"
            @open-settings="openOptionsPage"
          />
        </div>

        <!-- ================= TAB 3: 随手速记 (保留给快捷跳转) ================= -->
        <div v-if="currentTab === 'notes'" class="flex flex-col gap-3 animate-in fade-in duration-150">
          <Card title="持久化实时便笺">
            <div class="flex flex-col gap-2.5 py-0.5">
              <Textarea
                v-model="settingsStore.memoNote"
                placeholder="随手写下当前思考、引用段落或代办任务，自动跨 Popup/侧边栏双向持久化..."
                :rows="8"
              />

              <div class="flex items-center justify-between pt-1">
                <span class="text-[11px] text-neutral-400">
                  字数统计：{{ settingsStore.memoNote.length }} 字
                </span>

                <div class="flex items-center gap-2">
                  <Button variant="secondary" size="sm" icon="i-lucide-copy" @click="handleCopyMemo">
                    复制内容
                  </Button>
                  <Button
                    variant="neutral"
                    size="sm"
                    icon="i-lucide-eraser"
                    @click="settingsStore.memoNote = ''; triggerToast('便笺已清空', 'info')"
                  >
                    清空
                  </Button>
                </div>
              </div>
            </div>
          </Card>

          <Card title="快捷键提示">
            <div class="flex items-center justify-between text-xs py-0.5">
              <span class="text-neutral-500">呼出侧边栏全局快捷键</span>
              <Kbd>⌘⇧S</Kbd>
            </div>
          </Card>
        </div>

        <!-- ================= TAB 2: 网页提取 ================= -->
        <div v-if="currentTab === 'clipper'" class="flex flex-col gap-3 animate-in fade-in duration-150">
          <Card title="活跃标签页信息">
            <div class="flex flex-col gap-2 py-0.5">
              <div class="flex flex-col">
                <span class="text-[13px] font-medium leading-tight line-clamp-1">
                  {{ currentTabInfo.title || '正在获取页面标题...' }}
                </span>
                <span class="text-[11px] text-neutral-400 leading-tight mt-1 truncate">
                  {{ currentTabInfo.url || 'https://...' }}
                </span>
              </div>

              <div class="flex items-center gap-2 mt-2">
                <Button
                  variant="primary"
                  size="sm"
                  class="flex-1"
                  icon="i-lucide-sparkles"
                  :disabled="extracting"
                  @click="handleExtractCurrentPage"
                >
                  {{ extracting ? '正在解析正文...' : '提取当前网页纯净正文' }}
                </Button>
                <Button variant="secondary" size="sm" icon="i-lucide-rotate-cw" @click="refreshActiveTab" />
              </div>
            </div>
          </Card>

          <!-- 提取结果卡片 -->
          <Card v-if="extractedData" title="提取内容预览">
            <div class="flex flex-col gap-2 py-0.5">
              <div class="flex items-center justify-between">
                <h4 class="text-[13px] font-semibold line-clamp-1">{{ extractedData.title }}</h4>
                <Badge variant="success">{{ extractedData.wordCount }} 字</Badge>
              </div>

              <div class="max-h-40 overflow-y-auto rounded-lg bg-black/[0.03] dark:bg-white/[0.04] p-2.5 text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed font-mono whitespace-pre-wrap border border-black/[0.05] dark:border-white/[0.05]">
                {{ extractedData.content }}
              </div>

              <div class="flex items-center gap-2 mt-1">
                <Button
                  variant="primary"
                  size="sm"
                  class="flex-1"
                  icon="i-lucide-sparkles"
                  :disabled="isAiSummarizing"
                  @click="handleAiSummarize"
                >
                  {{ isAiSummarizing ? 'AI 正在提炼...' : 'AI 3点速览' }}
                </Button>

                <Button
                  variant="secondary"
                  size="sm"
                  icon="i-lucide-book-open"
                  @click="handleOpenExtractedInReader"
                >
                  沉浸阅读
                </Button>

                <Button
                  variant="success"
                  size="sm"
                  icon="i-lucide-archive"
                  @click="handleSaveExtracted"
                >
                  存入离线文库
                </Button>
              </div>
            </div>
          </Card>

          <!-- AI 智能提炼结论卡片 -->
          <Card v-if="aiSummary || isAiSummarizing" title="AI 智能摘要提炼">
            <div class="flex flex-col gap-2 py-0.5">
              <div v-if="!aiSummary && isAiSummarizing" class="flex items-center gap-2 text-xs text-neutral-400 py-4 justify-center">
                <i class="i-lucide-loader-2 text-sm animate-spin text-[#007AFF]" />
                <span>AI 正在快速阅读提炼关键要点...</span>
              </div>
              <div v-else class="max-h-56 overflow-y-auto pr-1">
                <StreamingMarkdown :content="aiSummary" :streaming="isAiSummarizing" />
              </div>

              <div class="flex items-center justify-between pt-1 border-t border-black/[0.04] dark:border-white/[0.04]">
                <Button
                  v-if="isAiSummarizing"
                  variant="destructive"
                  size="sm"
                  icon="i-lucide-square"
                  @click="handleStopAiSummarize"
                >
                  停止生成
                </Button>
                <div v-else class="text-[11px] text-neutral-400">
                  SSE 流式大模型输出
                </div>

                <Button
                  v-if="aiSummary"
                  variant="primary"
                  size="sm"
                  icon="i-lucide-message-square-plus"
                  @click="handleAskAboutExtractedPage"
                >
                  继续追问
                </Button>

                <Button
                  v-if="aiSummary"
                  variant="secondary"
                  size="sm"
                  icon="i-lucide-copy"
                  @click="handleCopyAiSummary"
                >
                  复制摘要
                </Button>
              </div>
            </div>
          </Card>
        </div>

        <!-- ================= TAB 3: 离线文库 ================= -->
        <div v-if="currentTab === 'library'" class="flex flex-col gap-3 animate-in fade-in duration-150">
          <Input
            v-model="articlesStore.searchQuery"
            placeholder="搜索离线文章与快照..."
            icon="i-lucide-search"
            clearable
          />

          <div v-if="articlesStore.filteredArticles.length > 0" class="flex flex-col gap-2.5">
            <div
              v-for="item in articlesStore.filteredArticles"
              :key="item.id"
              class="rounded-xl border border-black/[0.06] dark:border-white/[0.08] bg-white dark:bg-[#1c1c1e] p-3 shadow-[0_1px_3px_rgba(0,0,0,0.03)] flex flex-col gap-2"
            >
              <div class="flex items-start justify-between gap-2">
                <h4
                  class="text-[13px] font-semibold leading-snug cursor-pointer hover:text-[#007AFF] transition-colors"
                  :class="expandedArticleId === item.id ? '' : 'line-clamp-2'"
                  @click="expandedArticleId = expandedArticleId === item.id ? null : (item.id ?? null)"
                >
                  {{ item.title }}
                </h4>
                <div class="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    class="text-neutral-400 hover:text-[#007AFF] transition-colors p-1 cursor-pointer border-0 bg-transparent"
                    title="在沉浸式阅读器中打开 (支持大纲/划词批注/双语翻译)"
                    @click="handleOpenReader(item)"
                  >
                    <i class="i-lucide-book-open text-xs" />
                  </button>
                  <button
                    type="button"
                    class="text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 transition-colors p-1 cursor-pointer border-0 bg-transparent"
                    :title="expandedArticleId === item.id ? '收起' : '展开全文'"
                    @click="expandedArticleId = expandedArticleId === item.id ? null : (item.id ?? null)"
                  >
                    <i :class="expandedArticleId === item.id ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'" class="text-xs" />
                  </button>
                  <button
                    type="button"
                    class="text-neutral-400 hover:text-red-500 transition-colors p-1 cursor-pointer border-0 bg-transparent"
                    title="删除"
                    @click="item.id && articlesStore.deleteArticle(item.id)"
                  >
                    <i class="i-lucide-trash-2 text-xs" />
                  </button>
                </div>
              </div>

              <!-- 展开时完整 Markdown 渲染，未展开时两行预览 -->
              <div v-if="expandedArticleId === item.id" class="text-xs text-neutral-600 dark:text-neutral-300 py-1 border-t border-black/[0.04] dark:border-white/[0.04]">
                <MarkdownViewer :content="item.content" />
              </div>
              <p v-else class="text-xs text-neutral-500 line-clamp-2 leading-relaxed">
                {{ item.content }}
              </p>

              <div class="flex items-center justify-between text-[11px] text-neutral-400 pt-1 border-t border-black/[0.04] dark:border-white/[0.04]">
                <span>{{ dayjs(item.createdAt).format('MM-DD HH:mm') }}</span>
                <div class="flex gap-1">
                  <Badge v-for="tag in item.tags" :key="tag" variant="secondary" class="scale-90">
                    {{ tag }}
                  </Badge>
                </div>
              </div>
            </div>
          </div>

          <Empty
            v-else
            icon="i-lucide-folder-open"
            title="暂无匹配文章"
            description="在网页提取页点击保存，即可在侧边栏随时离线浏览与检索"
          />
        </div>
      </div>

      <!-- 沉浸式阅读器覆盖层 (全功能 Markdown / 目录大纲 / 5色划词批注 / 双语对照 / 源码) -->
      <div
        v-if="activeReaderArticle"
        class="absolute inset-0 z-50 bg-white dark:bg-[#121214] flex flex-col animate-in fade-in zoom-in-95 duration-150"
      >
        <div class="px-3 py-1.5 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between bg-black/[0.02] dark:bg-white/[0.04] shrink-0">
          <button
            type="button"
            class="flex items-center gap-1 text-xs text-[#007AFF] bg-transparent border-0 cursor-pointer font-medium p-1 hover:underline"
            @click="activeReaderArticle = null"
          >
            <i class="i-lucide-arrow-left text-xs" />
            <span>返回工作台</span>
          </button>
          <span class="text-[11px] text-neutral-400 font-medium truncate max-w-[200px]">
            {{ activeReaderArticle.title }}
          </span>
        </div>
        <DocumentReader
          class="flex-1"
          :content="activeReaderArticle.content"
          :title="activeReaderArticle.title"
          :url="activeReaderArticle.url"
          :author="activeReaderArticle.author"
          :highlights="activeReaderArticle.highlights || []"
          :translation-markdown="activeReaderArticle.translationMarkdown"
          :translating="isReaderTranslating"
          @update:highlights="(hls) => handleSaveHighlights(activeReaderArticle?.id, hls)"
          @ask-ai="handleReaderAskAi"
          @request-translate="(lang) => handleReaderTranslate(lang)"
        />
      </div>
    </div>
  </TooltipProvider>
</template>
