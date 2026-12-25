<script lang="ts" setup>
import { computed, ref } from 'vue';
import { Badge, Button, Empty } from '@/components/ui';
import { parseDocumentFile, type ParsedDocument } from '../pdf';
import { createChatRuntime } from '../runtime';
import { createMemoryChatStorage } from '../storage';
import { createExtensionAiTransport } from '../transport';
import ThreadRoot from './ThreadRoot.vue';
import ThreadViewport from './ThreadViewport.vue';
import ThreadMessages from './ThreadMessages.vue';
import ThreadScrollToBottom from './ThreadScrollToBottom.vue';
import ComposerRoot from './ComposerRoot.vue';

const props = defineProps<{
  model?: string;
}>();

const emit = defineEmits<{
  (e: 'copy', text: string): void;
  (e: 'open-settings'): void;
}>();

const doc = ref<ParsedDocument | null>(null);
const parsing = ref(false);
const parseError = ref('');
const selectedPage = ref(1);
const fileInputRef = ref<HTMLInputElement | null>(null);

const pdfRuntime = createChatRuntime({
  storage: createMemoryChatStorage(),
  transport: createExtensionAiTransport(),
  defaultModel: props.model,
  feature: 'chatStudio',
});

const docSystemPrompt = computed(() => {
  if (!doc.value) return '';
  const excerpt = doc.value.fullText.slice(0, 24000);
  return `你是一位专业文档研读与 ChatPDF 专家。以下是用户上传的文档《${doc.value.filename}》（共 ${doc.value.totalPages} 页）的提取内容：

${excerpt}

回答要求：
1. 严格基于文档内容作答，并在引用具体结论时标注页码（如 [P1]、[P3]）。
2. 若文档中未提及相关信息，请明确说明，禁止编造。`;
});

const currentPageText = computed(() => {
  if (!doc.value) return '';
  const p = doc.value.pages.find((item) => item.pageNumber === selectedPage.value);
  return p?.text || '（本页无可提取文本，可能为扫描图片页）';
});

async function handleFileSelect(file: File) {
  parsing.value = true;
  parseError.value = '';
  try {
    const parsed = await parseDocumentFile(file);
    doc.value = parsed;
    selectedPage.value = 1;
    await pdfRuntime.clearThread();
  } catch (err: unknown) {
    parseError.value = err instanceof Error ? err.message : '文档解析失败';
  } finally {
    parsing.value = false;
  }
}

async function onInputChange(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) {
    await handleFileSelect(file);
    input.value = '';
  }
}

async function onDrop(e: DragEvent) {
  e.preventDefault();
  const file = e.dataTransfer?.files?.[0];
  if (file) {
    await handleFileSelect(file);
  }
}

async function askPreset(prompt: string) {
  if (!doc.value || pdfRuntime.isRunning.value) return;
  await pdfRuntime.sendMessage(prompt, {
    model: props.model,
    systemPrompt: docSystemPrompt.value,
  });
}

function clearDoc() {
  pdfRuntime.abort();
  void pdfRuntime.clearThread();
  doc.value = null;
  parseError.value = '';
}
</script>

<template>
  <div class="flex-1 flex flex-col min-h-0 p-4 gap-3">
    <input
      ref="fileInputRef"
      type="file"
      accept=".pdf,.md,.txt,.json,.csv"
      class="hidden"
      @change="onInputChange"
    />

    <!-- Upload Dropzone when no doc loaded -->
    <div
      v-if="!doc"
      class="flex-1 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-black/10 dark:border-white/15 bg-ui-surface-subtle p-8 text-center cursor-pointer hover:border-ui-accent transition-colors"
      @dragover.prevent
      @drop="onDrop"
      @click="fileInputRef?.click()"
    >
      <div class="w-12 h-12 rounded-2xl bg-ui-accent-soft text-ui-accent flex items-center justify-center mb-3">
        <i :class="parsing ? 'i-lucide-loader-2 animate-spin' : 'i-lucide-file-up'" class="text-2xl" />
      </div>
      <div class="text-sm font-semibold text-neutral-900 dark:text-white">
        {{ parsing ? '正在本地解析 PDF / 文档...' : '点击或拖拽上传 PDF / Markdown / 文本文件' }}
      </div>
      <p class="text-xs text-neutral-500 mt-1.5 max-w-md">
        100% 浏览器本地解析（无需上传至第三方服务器），支持逐页索引、带页码引用问答与长文结构化摘要。
      </p>
      <p v-if="parseError" class="text-xs text-red-500 mt-2">{{ parseError }}</p>
    </div>

    <!-- Split Workspace: Left Document Pages | Right ChatPDF Q&A -->
    <div v-else class="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3">
      <!-- Document Viewer Column -->
      <div class="lg:col-span-5 flex flex-col min-h-0 rounded-2xl bg-ui-surface border border-black/[0.06] dark:border-white/[0.08] overflow-hidden">
        <div class="flex items-center justify-between gap-2 px-3 py-2.5 border-b border-black/[0.05] dark:border-white/[0.06] shrink-0">
          <div class="flex items-center gap-2 min-w-0">
            <i class="i-lucide-file-text text-ui-accent text-sm shrink-0" />
            <span class="text-xs font-semibold truncate">{{ doc.filename }}</span>
            <Badge variant="secondary" class="scale-85 shrink-0">{{ doc.totalPages }} 页</Badge>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <Button variant="secondary" size="sm" @click="fileInputRef?.click()">更换</Button>
            <Button variant="neutral" size="sm" @click="clearDoc">关闭</Button>
          </div>
        </div>

        <!-- Page Selector Pills -->
        <div class="flex items-center gap-1 px-3 py-2 border-b border-black/[0.04] dark:border-white/[0.05] overflow-x-auto shrink-0">
          <Button
            v-for="p in doc.pages"
            :key="p.pageNumber"
            type="button"
            :variant="selectedPage === p.pageNumber ? 'primary' : 'neutral'"
            size="sm"
            class="h-auto px-2 py-0.5 rounded-md text-[11px] font-mono shrink-0"
            :class="
              selectedPage === p.pageNumber
                ? 'font-semibold'
                : 'bg-black/[0.04] dark:bg-white/[0.08] text-neutral-600 dark:text-neutral-300'
            "
            @click="selectedPage = p.pageNumber"
          >
            P{{ p.pageNumber }}
          </Button>
        </div>

        <!-- Page Content -->
        <div class="flex-1 overflow-y-auto p-3.5 text-xs leading-relaxed text-neutral-700 dark:text-neutral-300 whitespace-pre-wrap select-text font-sans">
          {{ currentPageText }}
        </div>
      </div>

      <!-- ChatPDF Q&A Column -->
      <div class="lg:col-span-7 flex flex-col min-h-0 rounded-2xl bg-ui-surface border border-black/[0.06] dark:border-white/[0.08] overflow-hidden">
        <div class="flex items-center justify-between px-3.5 py-2.5 border-b border-black/[0.05] dark:border-white/[0.06] shrink-0">
          <span class="text-xs font-semibold">文档智能研读 (ChatPDF)</span>
          <span class="text-[11px] text-neutral-400 font-mono">{{ doc.totalChars }} 字符已索引</span>
        </div>

        <ThreadRoot :runtime="pdfRuntime">
          <ThreadViewport compact class="flex-1 px-3 py-2">
            <ThreadMessages
              compact
              @copy="(t) => emit('copy', t)"
              @open-settings="emit('open-settings')"
            >
              <template #empty>
                <div class="py-10 flex flex-col items-center gap-3">
                  <Empty
                    title="文档已就绪"
                    description="点击下方快捷指令生成摘要，或直接输入问题进行带页码引用的深度问答。"
                    icon="i-lucide-book-open-check"
                  />
                  <div class="flex flex-wrap justify-center gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      icon="i-lucide-sparkles"
                      @click="askPreset('请为这份文档生成一份结构化摘要：包含核心主题、3-5 条关键结论（附页码引用）以及行动建议。')"
                    >
                      一键生成结构化摘要
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      icon="i-lucide-help-circle"
                      @click="askPreset('请基于这份文档内容，提出 5 个最有价值的深度思考问题并给出简明解答（附页码引用）。')"
                    >
                      提炼核心问答
                    </Button>
                  </div>
                </div>
              </template>
            </ThreadMessages>
          </ThreadViewport>

          <ThreadScrollToBottom />

          <div class="px-3 pb-3">
            <ComposerRoot
              compact
              :rows="2"
              :allow-attachments="false"
              :model="props.model"
              :system-prompt="docSystemPrompt"
              placeholder="针对文档内容提问，例如：第 2 页的核心数据结论是什么？"
            />
          </div>
        </ThreadRoot>
      </div>
    </div>
  </div>
</template>
