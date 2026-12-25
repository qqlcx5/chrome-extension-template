<script lang="ts" setup>
import { ref, computed, onMounted, watch } from 'vue';
import { useDark, useToggle } from '@vueuse/core';
import {
  Button,
  Badge,
  Input,
  SegmentedControl,
  Toast,
  Tooltip,
  TooltipProvider,
  Select,
  Empty,
} from '@/components/ui';
import {
  createChatRuntime,
  createExtensionAiTransport,
  ThreadRoot,
  ThreadViewport,
  ThreadMessages,
  ThreadScrollToBottom,
  ComposerRoot,
  WritingPanel,
  TranslatePanel,
  ModelArenaPanel,
  ChatPdfPanel,
  ImageGenPanel,
  BotsPanel,
  type PromptTemplateItem,
} from '@/features/ai-chat';
import { useSettingsStore } from '@/stores';
import { sendToBackground } from '@/utils/messaging';

const isDark = useDark({ initialValue: 'light' });
const toggleDark = useToggle(isDark);

const settingsStore = useSettingsStore();

const studioView = ref<'chat' | 'arena' | 'bots' | 'pdf' | 'write' | 'translate' | 'art'>('chat');
const currentChatModel = ref(
  settingsStore.featureRouting.chatStudioModel || settingsStore.selectedModel || 'gpt-6.1-sol',
);
const enableExtensionTools = ref(false);
const sessionSearch = ref('');
const editingThreadId = ref<string | null>(null);
const editingTitleDraft = ref('');

const promptRoleOptions = computed(() =>
  settingsStore.systemPromptPresets.map((p) => ({
    label: p.title,
    value: p.id,
  })),
);

const composerPromptTemplates = computed<PromptTemplateItem[]>(() =>
  settingsStore.systemPromptPresets.map((p) => ({
    id: p.id,
    title: p.title,
    description: p.description,
    prompt: `${p.prompt}\n\n`,
    category: '预设',
  })),
);

const runtime = createChatRuntime({
  transport: createExtensionAiTransport(),
  defaultModel: currentChatModel.value,
  defaultSystemPrompt: settingsStore.currentSystemPrompt,
  feature: 'chatStudio',
});

const filteredThreads = computed(() => {
  const kw = sessionSearch.value.trim().toLowerCase();
  if (!kw) return runtime.threads.value;
  return runtime.threads.value.filter((t) => t.title.toLowerCase().includes(kw));
});

// Toast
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

watch(currentChatModel, (model) => {
  void runtime.updateThreadMeta(runtime.currentThread.value.id, { model });
});

async function handleCreateSession() {
  await runtime.createThread({
    model: currentChatModel.value,
    systemPrompt: settingsStore.currentSystemPrompt,
  });
  triggerToast('已新建会话');
}

function startRenameSession(id: string, currentTitle: string, e: Event) {
  e.stopPropagation();
  editingThreadId.value = id;
  editingTitleDraft.value = currentTitle;
}

async function commitRenameSession(id: string) {
  const next = editingTitleDraft.value.trim();
  editingThreadId.value = null;
  if (!next) return;
  await runtime.updateThreadMeta(id, { title: next });
}

async function handleDeleteSession(id: string, e: Event) {
  e.stopPropagation();
  const ok = await runtime.deleteThread(id);
  if (!ok) {
    triggerToast('至少保留一个会话', 'warning');
    return;
  }
  triggerToast('会话已删除');
}

async function handleClearCurrentSession() {
  await runtime.clearThread();
  triggerToast('当前会话记录已清空');
}

function handleExportMarkdown() {
  const md = runtime.exportThreadMarkdown();
  void navigator.clipboard.writeText(md);
  triggerToast('当前会话已复制为 Markdown', 'success');
}

async function handleLaunchBot(botId: string) {
  settingsStore.setActivePromptPreset(botId);
  const bot = settingsStore.systemPromptPresets.find((p) => p.id === botId);
  studioView.value = 'chat';
  await runtime.createThread({
    title: bot ? bot.title : '新对话',
    model: currentChatModel.value,
    systemPrompt: settingsStore.currentSystemPrompt,
  });
  triggerToast(`已切换智能体：${bot?.title || '自定义 Bot'}`);
}

function handleCreateBot(payload: { title: string; icon: string; description: string; prompt: string }) {
  settingsStore.addCustomPromptPreset(payload);
  triggerToast(`已创建自定义 Bot：${payload.title}`);
}

function handleDeleteBot(botId: string) {
  settingsStore.deletePromptPreset(botId);
  triggerToast('自定义 Bot 已删除', 'info');
}

async function openOptionsPage() {
  await sendToBackground('OPEN_OPTIONS');
}

const promptShortcuts = [
  { label: '核心要点提炼', icon: 'i-lucide-sparkles', prompt: '请提炼总结以下内容的核心观点，并分点列出 3 个关键结论：' },
  { label: '代码审查重构', icon: 'i-lucide-code', prompt: '请审查分析以下代码，指出潜在隐患并提供重构后的版本：\n\n```ts\n\n```' },
  { label: '双语专业润色', icon: 'i-lucide-languages', prompt: '请将以下文本进行专业润色与中英双语对照整理：' },
  { label: '检索本地文库', icon: 'i-lucide-library', prompt: '请在我的离线知识库中检索相关资料并汇总核心要点：' },
];

onMounted(() => {
  void runtime.hydrate();
});
</script>

<template>
  <TooltipProvider :delay-duration="200">
    <div
      class="h-screen w-full flex font-sans transition-colors duration-200 select-none antialiased overflow-hidden"
      :class="isDark ? 'bg-[#000000] text-[#f5f5f7]' : 'bg-[#F2F2F7] text-[#1d1d1f]'"
    >
      <Toast :show="toastVisible" :message="toastMessage" :type="toastType" />

      <!-- 左侧会话管理栏 -->
      <aside
        class="w-72 border-r border-black/[0.06] dark:border-white/[0.08] p-3.5 flex flex-col justify-between shrink-0"
        :class="isDark ? 'bg-[#1c1c1e]/70' : 'bg-white/70'"
      >
        <div class="flex flex-col gap-3 min-h-0 flex-1">
          <!-- 顶栏：品牌图标 + 标题 -->
          <div class="flex items-center justify-between px-1 py-1">
            <div class="flex items-center gap-2">
              <div
                class="w-6 h-6 rounded-lg bg-gradient-to-tr from-[#007AFF] via-[#5856D6] to-[#AF52DE] flex items-center justify-center text-white shadow-sm shadow-blue-500/20"
              >
                <i class="i-lucide-bot text-xs" />
              </div>
              <span class="text-xs font-semibold tracking-tight text-neutral-900 dark:text-white">AI Studio</span>
            </div>

            <Badge variant="primary" class="scale-85 origin-right font-mono max-w-[140px] truncate">
              {{ currentChatModel }}
            </Badge>
          </div>

          <!-- 新建对话按钮 -->
          <button
            type="button"
            class="flex items-center justify-center gap-2 w-full py-2 rounded-xl text-xs font-medium bg-[#007AFF] text-white hover:bg-[#007AFF]/90 shadow-[0_2px_8px_rgba(0,122,255,0.25)] transition-all cursor-pointer border-0 active:scale-98"
            @click="handleCreateSession"
          >
            <i class="i-lucide-plus text-sm" />
            <span>新建对话</span>
          </button>

          <!-- 会话搜索框 -->
          <Input
            v-model="sessionSearch"
            placeholder="搜索历史会话..."
            icon="i-lucide-search"
            clearable
            class="text-xs"
          />

          <!-- 会话历史列表 (支持并发后台状态与内联重命名) -->
          <div class="flex flex-col gap-1 overflow-y-auto flex-1 pr-1">
            <span class="text-[11px] font-medium text-neutral-400 px-2 py-0.5">
              历史会话 ({{ filteredThreads.length }})
            </span>
            <div
              v-for="s in filteredThreads"
              :key="s.id"
              class="group flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-xl text-xs transition-all cursor-pointer"
              :class="
                runtime.currentThreadId.value === s.id
                  ? 'bg-black/[0.08] dark:bg-white/[0.12] font-semibold text-neutral-900 dark:text-white'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
              "
              @click="runtime.selectThread(s.id)"
              @dblclick="startRenameSession(s.id, s.title, $event)"
            >
              <div class="flex items-center gap-2 min-w-0 flex-1">
                <i
                  v-if="runtime.getThreadStatus(s.id) === 'streaming' || runtime.getThreadStatus(s.id) === 'submitted'"
                  class="i-lucide-loader-2 text-xs shrink-0 text-[#007AFF] animate-spin"
                  title="后台正在流式生成中"
                />
                <i
                  v-else-if="runtime.getThreadStatus(s.id) === 'error'"
                  class="i-lucide-alert-circle text-xs shrink-0 text-red-500"
                />
                <i v-else class="i-lucide-message-square text-xs shrink-0 text-[#007AFF]" />

                <input
                  v-if="editingThreadId === s.id"
                  v-model="editingTitleDraft"
                  type="text"
                  class="w-full min-w-0 bg-white dark:bg-black/40 border border-[#007AFF] rounded px-1.5 py-0.5 text-xs text-neutral-900 dark:text-white focus:outline-none"
                  @click.stop
                  @keydown.enter.prevent="commitRenameSession(s.id)"
                  @keydown.esc.prevent="editingThreadId = null"
                  @blur="commitRenameSession(s.id)"
                />
                <span v-else class="truncate">{{ s.title }}</span>
              </div>

              <div v-if="editingThreadId !== s.id" class="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  class="opacity-0 group-hover:opacity-100 text-neutral-400 hover:text-[#007AFF] transition-opacity p-0.5 border-0 bg-transparent cursor-pointer"
                  title="重命名会话"
                  @click="startRenameSession(s.id, s.title, $event)"
                >
                  <i class="i-lucide-pencil text-[11px]" />
                </button>
                <button
                  type="button"
                  class="opacity-0 group-hover:opacity-100 text-neutral-400 hover:text-red-500 transition-opacity p-0.5 border-0 bg-transparent cursor-pointer"
                  title="删除会话"
                  @click="handleDeleteSession(s.id, $event)"
                >
                  <i class="i-lucide-trash-2 text-xs" />
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- 底部偏好设置与深色模式切换 -->
        <div class="pt-3 border-t border-black/[0.05] dark:border-white/[0.06] flex items-center justify-between px-1">
          <button
            type="button"
            class="flex items-center gap-1.5 text-xs text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200 transition-colors border-0 bg-transparent cursor-pointer"
            @click="openOptionsPage"
          >
            <i class="i-lucide-settings text-xs" />
            <span>偏好设置</span>
          </button>

          <button
            type="button"
            class="flex items-center gap-1 h-6 px-2 rounded-full text-[11px] font-medium bg-black/[0.05] dark:bg-white/[0.1] text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.08] dark:hover:bg-white/[0.15] transition-all cursor-pointer border-0"
            @click="toggleDark()"
          >
            <i v-if="isDark" class="i-lucide-moon text-[#007AFF] text-xs" />
            <i v-else class="i-lucide-sun text-[#FF9500] text-xs" />
          </button>
        </div>
      </aside>

      <!-- 右侧对话主界面 -->
      <main class="flex-1 flex flex-col h-screen min-w-0">
        <!-- 顶栏操作区 -->
        <header
          class="flex items-center justify-between gap-2 px-6 py-3 border-b border-black/[0.06] dark:border-white/[0.08] backdrop-blur-2xl shrink-0"
          :class="isDark ? 'bg-[#1c1c1e]/70' : 'bg-white/70'"
        >
          <div class="flex items-center gap-3 min-w-0">
            <SegmentedControl
              v-model="studioView"
              :options="[
                { value: 'chat', label: '对话', icon: 'i-lucide-message-square' },
                { value: 'arena', label: '对比', icon: 'i-lucide-columns-2' },
                { value: 'bots', label: '智能体', icon: 'i-lucide-bot' },
                { value: 'pdf', label: 'ChatPDF', icon: 'i-lucide-file-text' },
                { value: 'write', label: '写作', icon: 'i-lucide-pen-line' },
                { value: 'translate', label: '翻译', icon: 'i-lucide-languages' },
                { value: 'art', label: '绘图', icon: 'i-lucide-palette' },
              ]"
            />
            <span
              v-if="studioView === 'chat'"
              class="flex h-2 w-2 rounded-full shrink-0"
              :class="runtime.isRunning.value ? 'bg-[#007AFF] animate-ping' : 'bg-emerald-500'"
            />
          </div>

          <div class="flex items-center gap-2 flex-wrap justify-end">
            <!-- 扩展工具调用开关（本地知识库检索 / 网页提取 / 写入便笺） -->
            <Tooltip content="开启后允许模型自主调用本地知识库检索、当前网页提取与写入便笺（需所选模型支持 Function Calling）">
              <Button
                :variant="enableExtensionTools ? 'primary' : 'secondary'"
                size="sm"
                @click="enableExtensionTools = !enableExtensionTools"
              >
                <i class="i-lucide-wrench text-xs mr-1" />
                <span>{{ enableExtensionTools ? '工具已开启' : '扩展工具' }}</span>
              </Button>
            </Tooltip>

            <!-- 实时模型选择器 -->
            <div class="flex items-center gap-1.5 shrink-0">
              <span class="text-[11px] text-neutral-400 font-medium whitespace-nowrap shrink-0">模型:</span>
              <Select
                v-model="currentChatModel"
                :options="settingsStore.availableModels"
                class="w-48 text-xs"
              />
            </div>

            <!-- 角色人设选择器 -->
            <div class="flex items-center gap-1.5 shrink-0">
              <span class="text-[11px] text-neutral-400 font-medium whitespace-nowrap shrink-0">人设:</span>
              <Select
                :model-value="settingsStore.activePromptPresetId"
                :options="promptRoleOptions"
                class="w-40 text-xs"
                @update:model-value="(val) => { if (typeof val === 'string') settingsStore.setActivePromptPreset(val); }"
              />
            </div>

            <Button variant="secondary" size="sm" @click="handleExportMarkdown">
              <i class="i-lucide-copy text-xs mr-1" />
              <span>导出</span>
            </Button>
            <Button variant="neutral" size="sm" @click="handleClearCurrentSession">
              <i class="i-lucide-eraser text-xs mr-1" />
              <span>清空</span>
            </Button>
          </div>
        </header>

        <!-- 视窗 1：单模型对话 -->
        <ThreadRoot v-if="studioView === 'chat'" :runtime="runtime">
          <ThreadViewport>
            <ThreadMessages
              @copy="triggerToast('已复制消息文本', 'success')"
              @open-settings="openOptionsPage"
            >
              <template #empty>
                <div class="py-20">
                  <Empty
                    title="开始新的对话"
                    :description="`当前使用 ${currentChatModel}。支持图片/文档附件、输入 / 呼出 Prompt 库、消息分支切换与本地离线保存。`"
                    icon="i-lucide-message-square-plus"
                  />
                </div>
              </template>
            </ThreadMessages>
          </ThreadViewport>

          <ThreadScrollToBottom />

          <ComposerRoot
            :model="currentChatModel"
            :system-prompt="settingsStore.currentSystemPrompt"
            :enable-tools="enableExtensionTools"
            :prompts="composerPromptTemplates"
            :placeholder="`向 ${currentChatModel || 'AI'} 提问，输入 / 呼出模板库，或粘贴图片... (Enter 发送)`"
            @stopped="triggerToast('已停止生成', 'info')"
          >
            <template #above="{ submit, isRunning }">
              <div class="flex items-center gap-2 overflow-x-auto pb-0.5 text-xs">
                <button
                  v-for="p in promptShortcuts"
                  :key="p.label"
                  type="button"
                  :disabled="isRunning"
                  class="flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.1] disabled:opacity-50 text-neutral-700 dark:text-neutral-300 whitespace-nowrap border-0 cursor-pointer transition-all active:scale-95 text-xs font-medium"
                  @click="submit(p.prompt)"
                >
                  <i :class="p.icon" class="text-[#007AFF] text-xs" />
                  <span>{{ p.label }}</span>
                </button>
              </div>
            </template>
          </ComposerRoot>
        </ThreadRoot>

        <!-- 视窗 2：多模型并行对比 (Arena) -->
        <ModelArenaPanel
          v-else-if="studioView === 'arena'"
          :available-models="settingsStore.availableModels"
          :system-prompt="settingsStore.currentSystemPrompt"
          @copy="triggerToast('已复制模型回答', 'success')"
          @open-settings="openOptionsPage"
        />

        <!-- 视窗 3：AI 智能体广场 (Bots) -->
        <BotsPanel
          v-else-if="studioView === 'bots'"
          :bots="settingsStore.systemPromptPresets"
          :active-bot-id="settingsStore.activePromptPresetId"
          @launch="handleLaunchBot"
          @create="handleCreateBot"
          @delete="handleDeleteBot"
        />

        <!-- 视窗 4：ChatPDF 文档研读 -->
        <ChatPdfPanel
          v-else-if="studioView === 'pdf'"
          :model="currentChatModel"
          @copy="triggerToast('已复制回答', 'success')"
          @open-settings="openOptionsPage"
        />

        <!-- 视窗 5：AI 写作助手 (撰写 & 回复) -->
        <div v-else-if="studioView === 'write'" class="flex-1 overflow-y-auto p-6">
          <div class="max-w-3xl mx-auto flex flex-col min-h-full">
            <WritingPanel
              :model="currentChatModel"
              @copy="triggerToast('已复制生成内容', 'success')"
              @open-settings="openOptionsPage"
            />
          </div>
        </div>

        <!-- 视窗 6：AI 多语种翻译 -->
        <div v-else-if="studioView === 'translate'" class="flex-1 overflow-y-auto p-6">
          <div class="max-w-3xl mx-auto flex flex-col min-h-full">
            <TranslatePanel
              :model="currentChatModel"
              :default-target-lang="settingsStore.defaultTargetLang"
              @copy="triggerToast('译文已复制', 'success')"
              @open-settings="openOptionsPage"
            />
          </div>
        </div>

        <!-- 视窗 7：AI 图像生成 (Art) -->
        <ImageGenPanel
          v-else-if="studioView === 'art'"
          @open-settings="openOptionsPage"
        />
      </main>
    </div>
  </TooltipProvider>
</template>
