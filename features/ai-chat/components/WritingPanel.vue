<script lang="ts" setup>
import { computed, ref } from 'vue';
import { Button, Select, SegmentedControl, Textarea } from '@/components/ui';
import { createChatRuntime } from '../runtime';
import { createMemoryChatStorage } from '../storage';
import { createExtensionAiTransport } from '../transport';
import { getMessageText } from '../types';
import ThreadRoot from './ThreadRoot.vue';
import ThreadViewport from './ThreadViewport.vue';
import MessageParts from './MessageParts.vue';

const props = defineProps<{
  model?: string;
}>();

const emit = defineEmits<{
  (e: 'copy', text: string): void;
  (e: 'open-settings'): void;
}>();

const mode = ref<'compose' | 'reply'>('compose');
const topic = ref('');
const originalMessage = ref('');
const replyIntent = ref('');

const length = ref('适中');
const format = ref('邮件');
const tone = ref('专业');
const outputLang = ref('自动');

const lengthOptions = [
  { label: '简短', value: '简短' },
  { label: '适中', value: '适中' },
  { label: '详细', value: '详细' },
];

const formatOptions = [
  { label: '邮件', value: '邮件' },
  { label: '文章', value: '文章' },
  { label: '即时消息', value: '即时消息' },
  { label: '评论反馈', value: '评论反馈' },
  { label: '工作报告', value: '工作报告' },
  { label: '结构大纲', value: '结构大纲' },
];

const toneOptions = [
  { label: '专业', value: '专业' },
  { label: '友好', value: '友好' },
  { label: '正式', value: '正式' },
  { label: '简洁直接', value: '简洁直接' },
  { label: '幽默轻松', value: '幽默轻松' },
  { label: '有说服力', value: '有说服力' },
];

const langOptions = [
  { label: '跟随输入语言', value: '自动' },
  { label: '中文', value: '中文' },
  { label: 'English', value: 'English' },
  { label: '日本語', value: '日本語' },
  { label: '한국어', value: '한국어' },
];

const writingRuntime = createChatRuntime({
  storage: createMemoryChatStorage(),
  transport: createExtensionAiTransport(),
  defaultModel: props.model,
  feature: 'sidepanel',
});

const latestAssistant = computed(() => {
  const path = writingRuntime.activePath.value;
  for (let i = path.length - 1; i >= 0; i--) {
    const item = path[i];
    if (item?.message.role === 'assistant') return item;
  }
  return null;
});

const outputText = computed(() =>
  latestAssistant.value ? getMessageText(latestAssistant.value.message) : '',
);
const isGenerating = computed(() => writingRuntime.isRunning.value);

const canSubmit = computed(() => {
  if (isGenerating.value) return false;
  if (mode.value === 'compose') return topic.value.trim().length > 0;
  return originalMessage.value.trim().length > 0 && replyIntent.value.trim().length > 0;
});

function buildPrompt(): { systemPrompt: string; userPrompt: string } {
  const langRule =
    outputLang.value === '自动'
      ? '使用与用户输入相同的语言输出。'
      : `请严格使用 ${outputLang.value} 输出。`;

  const systemPrompt = `你是一位专业写作与商务沟通专家。
写作要求：
- 格式：${format.value}
- 篇幅：${length.value}
- 语气：${tone.value}
- 语言：${langRule}
直接输出成品文本，不要添加“好的，这是为您生成的……”等开场废话。`;

  const userPrompt =
    mode.value === 'compose'
      ? `请围绕以下主题撰写内容：\n\n${topic.value.trim()}`
      : `【收到的原文】\n${originalMessage.value.trim()}\n\n【我的回复要点】\n${replyIntent.value.trim()}\n\n请根据以上信息起草得体的回复。`;

  return { systemPrompt, userPrompt };
}

async function handleGenerate() {
  if (!canSubmit.value) return;
  const { systemPrompt, userPrompt } = buildPrompt();
  await writingRuntime.clearThread();
  await writingRuntime.sendMessage(userPrompt, {
    model: props.model,
    systemPrompt,
  });
}

async function handleRegenerate() {
  if (!latestAssistant.value) return;
  const { systemPrompt } = buildPrompt();
  await writingRuntime.regenerateMessage(latestAssistant.value.node.id, {
    model: props.model,
    systemPrompt,
  });
}

function handleCopy() {
  if (!outputText.value) return;
  void navigator.clipboard.writeText(outputText.value);
  emit('copy', outputText.value);
}
</script>

<template>
  <div class="flex flex-col gap-3 flex-1 min-h-0">
    <!-- Compose / Reply Switch -->
    <SegmentedControl
      v-model="mode"
      :options="[
        { value: 'compose', label: '智能撰写', icon: 'i-lucide-pen-line' },
        { value: 'reply', label: '智能回复', icon: 'i-lucide-reply' },
      ]"
    />

    <!-- Input Area -->
    <div v-if="mode === 'compose'" class="flex flex-col gap-1.5">
      <label class="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
        撰写主题 / 关键要点
      </label>
      <Textarea
        v-model="topic"
        placeholder="例如：给客户发送一封项目上线延期 2 天的致歉与排期说明邮件..."
        :rows="3"
        class="text-xs"
      />
    </div>

    <div v-else class="flex flex-col gap-2">
      <div class="flex flex-col gap-1">
        <label class="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
          收到的原文（邮件 / 消息 / 评论）
        </label>
        <Textarea
          v-model="originalMessage"
          placeholder="粘贴对方发来的内容..."
          :rows="2"
          class="text-xs"
        />
      </div>
      <div class="flex flex-col gap-1">
        <label class="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
          你的回复意图
        </label>
        <Textarea
          v-model="replyIntent"
          placeholder="例如：礼貌同意下周二下午 3 点开会，并请对方提前发议程"
          :rows="2"
          class="text-xs"
        />
      </div>
    </div>

    <!-- Parameters Grid -->
    <div class="grid grid-cols-2 gap-2">
      <div class="flex flex-col gap-1">
        <span class="text-[10px] text-neutral-400">格式</span>
        <Select v-model="format" :options="formatOptions" class="text-xs" />
      </div>
      <div class="flex flex-col gap-1">
        <span class="text-[10px] text-neutral-400">语气</span>
        <Select v-model="tone" :options="toneOptions" class="text-xs" />
      </div>
      <div class="flex flex-col gap-1">
        <span class="text-[10px] text-neutral-400">篇幅</span>
        <Select v-model="length" :options="lengthOptions" class="text-xs" />
      </div>
      <div class="flex flex-col gap-1">
        <span class="text-[10px] text-neutral-400">输出语言</span>
        <Select v-model="outputLang" :options="langOptions" class="text-xs" />
      </div>
    </div>

    <!-- Action Row -->
    <div class="flex items-center gap-2">
      <Button
        v-if="isGenerating"
        variant="destructive"
        size="sm"
        class="flex-1"
        icon="i-lucide-square"
        @click="writingRuntime.abort()"
      >
        停止生成
      </Button>
      <Button
        v-else
        variant="primary"
        size="sm"
        class="flex-1"
        icon="i-lucide-sparkles"
        :disabled="!canSubmit"
        @click="handleGenerate"
      >
        {{ mode === 'compose' ? '生成草稿' : '生成回复' }}
      </Button>
    </div>

    <!-- Streaming Output Card -->
    <div
      v-if="latestAssistant || isGenerating"
      class="flex-1 min-h-[140px] flex flex-col rounded-2xl bg-ui-surface border border-black/[0.06] dark:border-white/[0.08] p-3 shadow-xs overflow-hidden"
    >
      <div class="flex items-center justify-between pb-2 mb-1.5 border-b border-black/[0.05] dark:border-white/[0.06] shrink-0">
        <span class="text-[11px] font-semibold text-neutral-700 dark:text-neutral-200">生成结果</span>
        <div class="flex items-center gap-1">
          <Button
            v-if="!isGenerating && latestAssistant"
            variant="neutral"
            size="sm"
            icon="i-lucide-refresh-cw"
            @click="handleRegenerate"
          >
            重写
          </Button>
          <Button
            v-if="outputText"
            variant="secondary"
            size="sm"
            icon="i-lucide-copy"
            @click="handleCopy"
          >
            复制
          </Button>
        </div>
      </div>

      <div
        v-if="(!latestAssistant || latestAssistant.message.parts.length === 0) && isGenerating"
        class="flex items-center justify-center gap-2 py-8 text-xs text-neutral-400"
      >
        <i class="i-lucide-loader-2 text-sm animate-spin text-ui-accent" />
        <span>正在撰写中...</span>
      </div>

      <ThreadRoot v-else-if="latestAssistant" :runtime="writingRuntime">
        <ThreadViewport compact class="flex-1 pr-1" content-class="p-0 gap-1">
          <MessageParts
            :message="latestAssistant.message"
            :streaming="isGenerating"
            @retry="handleRegenerate"
            @open-settings="emit('open-settings')"
          />
        </ThreadViewport>
      </ThreadRoot>
    </div>
  </div>
</template>
