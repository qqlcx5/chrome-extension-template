<script lang="ts" setup>
import { computed, ref } from 'vue';
import dayjs from 'dayjs';
import { Button } from '@/components/ui';
import { getMessageText, type ActivePathItem, type FilePart } from '../types';
import { useThreadContext } from '../composables/useChatRuntime';
import MessageParts from './MessageParts.vue';
import MessageBranchPicker from './MessageBranchPicker.vue';

const props = defineProps<{
  item: ActivePathItem;
  isLast?: boolean;
  compact?: boolean;
}>();

const emit = defineEmits<{
  (e: 'copy', text: string): void;
  (e: 'open-settings'): void;
  (e: 'wikilink-click', target: string): void;
}>();

const { runtime, toolRegistry } = useThreadContext();

const isEditing = ref(false);
const editDraft = ref('');
const copied = ref(false);

const message = computed(() => props.item.message);
const isUser = computed(() => message.value.role === 'user');
const isStreamingThis = computed(
  () => !isUser.value && Boolean(props.isLast) && runtime.isRunning.value,
);
const plainText = computed(() => getMessageText(message.value));
const fileParts = computed<FilePart[]>(() =>
  message.value.parts.filter((p): p is FilePart => p.type === 'file'),
);

function startEdit(): void {
  editDraft.value = plainText.value;
  isEditing.value = true;
}

function cancelEdit(): void {
  isEditing.value = false;
  editDraft.value = '';
}

async function submitEdit(): Promise<void> {
  const next = editDraft.value.trim();
  if (!next) return;
  isEditing.value = false;
  await runtime.editMessageAndBranch(props.item.node.id, next);
}

async function handleRegenerate(): Promise<void> {
  await runtime.regenerateMessage(props.item.node.id);
}

async function handleSwitchBranch(target: 'prev' | 'next'): Promise<void> {
  await runtime.switchBranch(props.item.node.id, target);
}

function handleCopy(): void {
  const text = plainText.value;
  if (!text) return;
  void navigator.clipboard.writeText(text).then(() => {
    copied.value = true;
    emit('copy', text);
    setTimeout(() => {
      copied.value = false;
    }, 1600);
  });
}
</script>

<template>
  <div
    class="group flex flex-col gap-1.5 animate-in fade-in duration-150"
    :class="isUser ? 'items-end' : 'items-start'"
  >
    <!-- Role & timestamp header -->
    <div class="flex items-center gap-2 px-1 text-[11px] text-neutral-400 font-mono">
      <span v-if="isUser" class="flex items-center gap-1">
        <i class="i-lucide-user text-xs" />
        <span>提问</span>
      </span>
      <span v-else class="flex items-center gap-1 text-ui-accent font-semibold">
        <i class="i-lucide-bot text-xs" />
        <span>{{ message.model || runtime.currentThread.value.model || 'AI' }}</span>
      </span>
      <span>{{ dayjs(message.createdAt).format('HH:mm:ss') }}</span>
      <span v-if="!isUser && message.usage" class="text-[10px] opacity-75">
        · {{ message.usage.totalTokens }} tokens
      </span>
    </div>

    <!-- User message bubble / inline branch editor -->
    <template v-if="isUser">
      <div
        v-if="isEditing"
        class="w-full max-w-[85%] rounded-2xl bg-ui-surface border border-ui-accent p-3 shadow-sm flex flex-col gap-2"
      >
        <textarea
          v-model="editDraft"
          rows="3"
          class="w-full resize-none border-0 bg-transparent text-xs text-neutral-900 dark:text-neutral-100 focus:outline-none leading-relaxed"
          @keydown.enter.exact.prevent="submitEdit"
          @keydown.esc.prevent="cancelEdit"
        />
        <div class="flex items-center justify-end gap-1.5">
          <Button variant="neutral" size="sm" @click="cancelEdit">取消</Button>
          <Button variant="primary" size="sm" :disabled="!editDraft.trim()" @click="submitEdit">
            保存并分支重试
          </Button>
        </div>
      </div>

      <div v-else class="max-w-[78%] flex flex-col items-end gap-1.5">
        <!-- Attached Images / Documents -->
        <div v-if="fileParts.length > 0" class="flex flex-wrap justify-end gap-1.5">
          <template v-for="(file, idx) in fileParts" :key="`${file.filename}-${idx}`">
            <img
              v-if="file.mediaType.startsWith('image/') && file.dataUrl"
              :src="file.dataUrl"
              :alt="file.filename"
              class="max-w-[180px] max-h-[140px] rounded-xl object-cover border border-black/10 dark:border-white/15 shadow-sm"
            />
            <div
              v-else
              class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-ui-surface-elevated border border-black/10 dark:border-white/10 text-[11px] text-neutral-700 dark:text-neutral-200 shadow-xs"
            >
              <i class="i-lucide-file-text text-ui-accent text-xs" />
              <span class="max-w-[160px] truncate">{{ file.filename }}</span>
            </div>
          </template>
        </div>

        <div
          v-if="plainText"
          class="rounded-2xl rounded-tr-sm bg-ui-accent text-white px-4 py-2.5 text-xs shadow-sm font-sans whitespace-pre-wrap select-text leading-relaxed"
        >
          {{ plainText }}
        </div>
      </div>
    </template>

    <!-- Assistant message card -->
    <div
      v-else
      class="w-full rounded-2xl rounded-tl-sm bg-ui-surface border border-black/[0.06] dark:border-white/[0.08] shadow-[0_2px_12px_rgba(0,0,0,0.03)] text-xs text-neutral-800 dark:text-neutral-200 select-text"
      :class="props.compact ? 'p-3' : 'p-4'"
    >
      <div
        v-if="message.parts.length === 0 && isStreamingThis"
        class="flex items-center gap-2 text-neutral-400 py-1.5"
      >
        <i class="i-lucide-loader-2 text-sm animate-spin text-ui-accent" />
        <span>正在思考并建立流式通道...</span>
      </div>

      <MessageParts
        v-else
        :message="message"
        :streaming="isStreamingThis"
        @retry="handleRegenerate"
        @open-settings="emit('open-settings')"
        @wikilink-click="(target) => emit('wikilink-click', target)"
      />
    </div>

    <!-- Action Bar + Branch Picker -->
    <div
      class="flex items-center gap-1.5 px-1 transition-opacity duration-150"
      :class="item.branch.count > 1 ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'"
    >
      <MessageBranchPicker :branch="item.branch" @switch="handleSwitchBranch" />

      <Button
        v-if="plainText"
        type="button"
        variant="ghost"
        size="sm"
        class="h-auto gap-1 px-1.5 py-0.5 rounded-md text-[11px] text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
        :title="copied ? '已复制' : '复制文本'"
        @click="handleCopy"
      >
        <i :class="copied ? 'i-lucide-check text-emerald-500' : 'i-lucide-copy'" class="text-xs" />
        <span>{{ copied ? '已复制' : '复制' }}</span>
      </Button>

      <Button
        v-if="isUser && !isEditing"
        type="button"
        variant="ghost"
        size="sm"
        class="h-auto gap-1 px-1.5 py-0.5 rounded-md text-[11px] text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
        title="编辑并创建新分支"
        @click="startEdit"
      >
        <i class="i-lucide-pencil text-xs" />
        <span>编辑</span>
      </Button>

      <Button
        v-if="!isUser && !isStreamingThis && item.node.parentId !== null"
        type="button"
        variant="ghost"
        size="sm"
        class="h-auto gap-1 px-1.5 py-0.5 rounded-md text-[11px] text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
        title="重新生成并保留原分支"
        @click="handleRegenerate"
      >
        <i class="i-lucide-refresh-cw text-xs" />
        <span>重新生成</span>
      </Button>
    </div>
  </div>
</template>
