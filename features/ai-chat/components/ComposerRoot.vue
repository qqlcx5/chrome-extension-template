<script lang="ts" setup>
import { computed, ref } from 'vue';
import { Button } from '@/components/ui';
import { parseDocumentFile } from '../pdf';
import type { FilePart, PromptTemplateItem } from '../types';
import { useThreadContext } from '../composables/useChatRuntime';

const DEFAULT_PROMPT_TEMPLATES: PromptTemplateItem[] = [
  {
    id: 'tpl-summary',
    title: '核心要点提炼',
    description: '将长文浓缩为 3-5 条关键结论与行动建议',
    prompt: '请提炼以下内容的核心要点，分点列出 3-5 条关键结论与行动建议：\n\n',
    category: '阅读',
  },
  {
    id: 'tpl-translate-zh',
    title: '翻译为地道中文',
    description: '信达雅技术/商务中文翻译，保留专有名词',
    prompt: '请将以下内容翻译为地道流畅的中文，保留专有名词与 Markdown 格式：\n\n',
    category: '翻译',
  },
  {
    id: 'tpl-translate-en',
    title: '翻译为专业英文',
    description: '自然母语化英文表达，适合国际沟通',
    prompt: 'Please translate the following text into natural, idiomatic English:\n\n',
    category: '翻译',
  },
  {
    id: 'tpl-polish',
    title: '文本润色与精简',
    description: '消除冗余口语，提升专业表达清晰度',
    prompt: '请在保留原意的前提下润色并精简以下段落，使其更专业清晰：\n\n',
    category: '写作',
  },
  {
    id: 'tpl-code-review',
    title: '代码审查与重构',
    description: '排查潜在 Bug、性能隐患并给出优化代码',
    prompt: '请对以下代码进行审查，指出潜在缺陷并给出重构优化版本：\n\n```\n\n```',
    category: '开发',
  },
  {
    id: 'tpl-email-reply',
    title: '高情商邮件回复',
    description: '基于来信生成专业得体的商务回复草稿',
    prompt: '请根据以下来信内容，帮我起草一封礼貌、清晰、专业的回复邮件：\n\n',
    category: '写作',
  },
];

const props = withDefaults(
  defineProps<{
    placeholder?: string;
    rows?: number;
    model?: string;
    systemPrompt?: string;
    enableTools?: boolean;
    /** Custom prompt templates shown in the `/` slash prompt library */
    prompts?: PromptTemplateItem[];
    /** Enable image & document attachment button */
    allowAttachments?: boolean;
    /** When true, ComposerRoot calls runtime.sendMessage automatically on submit */
    autoSend?: boolean;
    compact?: boolean;
  }>(),
  {
    placeholder: '输入问题，或输入 / 呼出 Prompt 库... (Enter 发送，Shift+Enter 换行)',
    rows: 3,
    model: undefined,
    systemPrompt: undefined,
    enableTools: false,
    prompts: () => [],
    allowAttachments: true,
    autoSend: true,
    compact: false,
  },
);

const emit = defineEmits<{
  (e: 'submit', text: string, attachments: FilePart[]): void;
  (e: 'stopped'): void;
}>();

const ctx = useThreadContext();
const draft = ref('');
const attachments = ref<FilePart[]>([]);
const isComposing = ref(false);
const fileInputRef = ref<HTMLInputElement | null>(null);
const textareaRef = ref<HTMLTextAreaElement | null>(null);
const promptMenuOpen = ref(false);
const activePromptIndex = ref(0);

const allPrompts = computed<PromptTemplateItem[]>(() => {
  const merged = [...props.prompts, ...DEFAULT_PROMPT_TEMPLATES];
  const seen = new Set<string>();
  return merged.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
});

const slashQuery = computed(() => {
  const match = /^\/([^\s]*)$/.exec(draft.value);
  return match ? (match[1] ?? '').toLowerCase() : null;
});

const showPromptMenu = computed(() => promptMenuOpen.value || slashQuery.value !== null);

const filteredPrompts = computed(() => {
  const q = slashQuery.value ?? '';
  if (!q) return allPrompts.value;
  return allPrompts.value.filter(
    (p) =>
      p.title.toLowerCase().includes(q) ||
      (p.description || '').toLowerCase().includes(q) ||
      (p.category || '').toLowerCase().includes(q),
  );
});

function selectPromptTemplate(item: PromptTemplateItem) {
  draft.value = item.prompt;
  promptMenuOpen.value = false;
  activePromptIndex.value = 0;
  textareaRef.value?.focus();
}

function triggerFilePicker() {
  fileInputRef.value?.click();
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

async function ingestFiles(fileList: FileList | File[]) {
  const files = Array.from(fileList);
  for (const file of files) {
    if (attachments.value.length >= 6) break;
    if (file.type.startsWith('image/')) {
      const dataUrl = await readFileAsDataUrl(file);
      attachments.value.push({
        type: 'file',
        filename: file.name || `image-${Date.now()}.png`,
        mediaType: file.type,
        size: file.size,
        dataUrl,
      });
    } else if (
      file.type === 'application/pdf' ||
      file.name.toLowerCase().endsWith('.pdf')
    ) {
      const parsed = await parseDocumentFile(file);
      attachments.value.push({
        type: 'file',
        filename: `${file.name} (${parsed.totalPages}页)`,
        mediaType: 'application/pdf',
        size: file.size,
        textContent: parsed.fullText.slice(0, 24000),
      });
    } else {
      const textContent = await file.text();
      attachments.value.push({
        type: 'file',
        filename: file.name,
        mediaType: file.type || 'text/plain',
        size: file.size,
        textContent: textContent.slice(0, 24000),
      });
    }
  }
}

async function handleFileChange(e: Event) {
  const input = e.target as HTMLInputElement;
  if (input.files && input.files.length > 0) {
    await ingestFiles(input.files);
    input.value = '';
  }
}

async function handlePaste(e: ClipboardEvent) {
  if (!props.allowAttachments) return;
  const items = e.clipboardData?.items;
  if (!items) return;
  const imageFiles: File[] = [];
  for (const item of Array.from(items)) {
    if (item.type.startsWith('image/')) {
      const f = item.getAsFile();
      if (f) imageFiles.push(f);
    }
  }
  if (imageFiles.length > 0) {
    e.preventDefault();
    await ingestFiles(imageFiles);
  }
}

function removeAttachment(index: number) {
  attachments.value.splice(index, 1);
}

async function submitText(rawText?: string) {
  const text = (rawText ?? draft.value).trim();
  const currentFiles = [...attachments.value];
  if ((!text && currentFiles.length === 0) || ctx.runtime.isRunning.value) return;

  if (rawText === undefined) {
    draft.value = '';
    attachments.value = [];
  }
  promptMenuOpen.value = false;

  void ctx.stickToBottom.scrollToBottom('smooth');
  emit('submit', text, currentFiles);

  if (props.autoSend) {
    await ctx.runtime.sendMessage(text, {
      model: props.model,
      systemPrompt: props.systemPrompt,
      enableTools: props.enableTools,
      attachments: currentFiles.length > 0 ? currentFiles : undefined,
    });
  }
}

function handleStop() {
  ctx.runtime.abort();
  emit('stopped');
}

function handleKeydown(e: KeyboardEvent) {
  if (showPromptMenu.value && filteredPrompts.value.length > 0) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activePromptIndex.value = (activePromptIndex.value + 1) % filteredPrompts.value.length;
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      activePromptIndex.value =
        (activePromptIndex.value - 1 + filteredPrompts.value.length) % filteredPrompts.value.length;
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !isComposing.value && !e.isComposing) {
      e.preventDefault();
      const chosen = filteredPrompts.value[activePromptIndex.value];
      if (chosen) selectPromptTemplate(chosen);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      promptMenuOpen.value = false;
      if (slashQuery.value !== null) draft.value = '';
      return;
    }
  }

  if (e.key === 'Enter' && !e.shiftKey && !isComposing.value && !e.isComposing) {
    e.preventDefault();
    void submitText();
  }
}

defineExpose({
  setDraft: (value: string) => {
    draft.value = value;
  },
  submit: submitText,
});
</script>

<template>
  <footer
    class="relative border-t border-black/[0.06] dark:border-white/[0.08] w-full mx-auto flex flex-col shrink-0"
    :class="props.compact ? 'pt-2 px-0 pb-0 gap-1.5' : 'p-4 max-w-4xl gap-2.5'"
  >
    <!-- Slash Prompt Library Popover -->
    <div
      v-if="showPromptMenu && filteredPrompts.length > 0"
      class="absolute bottom-full left-0 right-0 mb-2 mx-2 z-30 max-h-60 overflow-y-auto rounded-2xl bg-white/95 dark:bg-zinc-900/95 backdrop-blur-xl border border-black/10 dark:border-white/15 shadow-xl p-1.5 flex flex-col gap-0.5"
    >
      <div class="flex items-center justify-between px-2.5 py-1 text-[10px] font-medium text-neutral-400">
        <span>Prompt 模板库（↑↓ 选择，Enter 插入，Esc 关闭）</span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          class="h-auto px-1 py-0 text-[10px] text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-transparent"
          @click="promptMenuOpen = false"
        >
          关闭
        </Button>
      </div>
      <Button
        v-for="(tpl, idx) in filteredPrompts"
        :key="tpl.id"
        type="button"
        variant="ghost"
        class="w-full h-auto justify-between gap-2 px-2.5 py-1.5 rounded-xl text-left text-xs font-normal whitespace-normal"
        :class="
          idx === activePromptIndex
            ? 'bg-ui-accent-soft text-ui-accent'
            : 'bg-transparent text-neutral-700 dark:text-neutral-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
        "
        @mouseenter="activePromptIndex = idx"
        @click="selectPromptTemplate(tpl)"
      >
        <div class="flex flex-col min-w-0">
          <span class="font-medium truncate">{{ tpl.title }}</span>
          <span v-if="tpl.description" class="text-[10px] text-neutral-400 truncate">
            {{ tpl.description }}
          </span>
        </div>
        <span
          v-if="tpl.category"
          class="text-[10px] px-1.5 py-0.5 rounded-md bg-black/[0.05] dark:bg-white/[0.08] text-neutral-500 dark:text-neutral-400 shrink-0"
        >
          {{ tpl.category }}
        </span>
      </Button>
    </div>

    <slot
      name="above"
      :submit="submitText"
      :is-running="ctx.runtime.isRunning.value"
    />

    <div
      class="relative flex flex-col rounded-2xl bg-ui-surface border border-black/10 dark:border-white/10 p-2 shadow-[0_4px_16px_rgba(0,0,0,0.06)] focus-within:border-ui-accent transition-all"
    >
      <!-- Attached Images / Documents Preview Row -->
      <div
        v-if="attachments.length > 0"
        class="flex flex-wrap items-center gap-1.5 px-2 pt-0.5 pb-2 border-b border-black/[0.05] dark:border-white/[0.06] mb-1"
      >
        <div
          v-for="(att, idx) in attachments"
          :key="`${att.filename}-${idx}`"
          class="relative group flex items-center gap-1.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] border border-black/[0.06] dark:border-white/[0.08] px-2 py-1 text-[11px]"
        >
          <img
            v-if="att.mediaType.startsWith('image/') && att.dataUrl"
            :src="att.dataUrl"
            :alt="att.filename"
            class="w-6 h-6 rounded object-cover shrink-0"
          />
          <i v-else class="i-lucide-file-text text-ui-accent text-xs shrink-0" />
          <span class="max-w-[120px] truncate text-neutral-700 dark:text-neutral-200">
            {{ att.filename }}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            class="w-4 h-4 rounded-full bg-black/10 dark:bg-white/15 hover:bg-ui-danger hover:text-white text-neutral-500 dark:text-neutral-300"
            title="移除附件"
            @click="removeAttachment(idx)"
          >
            <i class="i-lucide-x text-[10px]" />
          </Button>
        </div>
      </div>

      <div class="flex items-end gap-1">
        <textarea
          ref="textareaRef"
          v-model="draft"
          :placeholder="props.placeholder"
          :rows="props.rows"
          class="w-full resize-none border-0 bg-transparent px-2 py-1 text-xs text-neutral-900 dark:text-neutral-100 placeholder-neutral-400 focus:outline-none leading-relaxed"
          @compositionstart="isComposing = true"
          @compositionend="isComposing = false"
          @keydown="handleKeydown"
          @paste="handlePaste"
        />

        <div class="flex items-center gap-1 shrink-0 pb-0.5">
          <!-- Hidden File Input -->
          <input
            ref="fileInputRef"
            type="file"
            multiple
            accept="image/*,.pdf,.txt,.md,.markdown,.json,.csv,.ts,.tsx,.js,.jsx,.py,.html,.css,.yml,.yaml,.xml,.log"
            class="hidden"
            @change="handleFileChange"
          />

          <!-- Attachment Upload Button -->
          <Button
            v-if="props.allowAttachments"
            type="button"
            variant="ghost"
            size="icon"
            class="w-7 h-7 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            title="上传图片或文档（也支持直接粘贴截图）"
            @click="triggerFilePicker"
          >
            <i class="i-lucide-paperclip text-sm" />
          </Button>

          <!-- Slash Prompt Library Button -->
          <Button
            type="button"
            variant="ghost"
            size="icon"
            class="w-7 h-7 rounded-lg"
            :class="
              showPromptMenu
                ? 'bg-ui-accent-strong-soft text-ui-accent'
                : 'bg-transparent text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
            "
            title="Prompt 模板库（或输入 /）"
            @click="promptMenuOpen = !promptMenuOpen"
          >
            <i class="i-lucide-slash text-sm" />
          </Button>

          <slot name="actions" />

          <Button
            v-if="ctx.runtime.isRunning.value"
            variant="destructive"
            size="sm"
            class="rounded-xl px-3 h-8"
            @click="handleStop"
          >
            <i class="i-lucide-square text-xs mr-1" />
            停止
          </Button>
          <Button
            v-else
            variant="primary"
            size="sm"
            :disabled="!draft.trim() && attachments.length === 0"
            class="rounded-xl px-3.5 h-8 font-medium"
            @click="submitText()"
          >
            <i class="i-lucide-send text-xs mr-1" />
            发送
          </Button>
        </div>
      </div>
    </div>
  </footer>
</template>
