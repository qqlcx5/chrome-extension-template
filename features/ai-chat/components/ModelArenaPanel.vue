<script lang="ts" setup>
import { computed, markRaw, reactive, ref, type Raw } from 'vue';
import { Badge, Button, Select, type SelectOption } from '@/components/ui';
import { createChatRuntime, type ChatRuntime } from '../runtime';
import { createMemoryChatStorage } from '../storage';
import { createExtensionAiTransport } from '../transport';
import { getMessageText } from '../types';
import ThreadRoot from './ThreadRoot.vue';
import ThreadViewport from './ThreadViewport.vue';
import MessageParts from './MessageParts.vue';

const props = defineProps<{
  availableModels: SelectOption[];
  systemPrompt?: string;
}>();

const emit = defineEmits<{
  (e: 'copy', text: string): void;
  (e: 'open-settings'): void;
}>();

interface ArenaSlot {
  id: string;
  model: string;
  runtime: Raw<ChatRuntime>;
  latencyMs: number | null;
}

const initialModelA = String(props.availableModels[0]?.value ?? 'gpt-6.1-sol');
const initialModelB = String(
  props.availableModels[1]?.value ?? props.availableModels[0]?.value ?? 'gpt-6.1-sol-mini',
);

function makeSlot(id: string, model: string): ArenaSlot {
  return reactive({
    id,
    model,
    runtime: markRaw(
      createChatRuntime({
        storage: createMemoryChatStorage(),
        transport: createExtensionAiTransport(),
        defaultModel: model,
        feature: 'chatStudio',
      }),
    ),
    latencyMs: null as number | null,
  });
}

const slots = ref<ArenaSlot[]>([
  makeSlot('slot-a', initialModelA),
  makeSlot('slot-b', initialModelB),
]);

const promptInput = ref('');
const isAnyRunning = computed(() => slots.value.some((s) => s.runtime.isRunning.value));

function addSlot() {
  if (slots.value.length >= 3) return;
  const fallbackModel = String(
    props.availableModels[slots.value.length]?.value ??
      props.availableModels[0]?.value ??
      'gpt-6.1-sol',
  );
  slots.value.push(makeSlot(`slot-${Date.now()}`, fallbackModel));
}

function removeSlot(index: number) {
  if (slots.value.length <= 2) return;
  const removed = slots.value[index];
  removed?.runtime.abort();
  slots.value.splice(index, 1);
}

function getLatestAssistant(runtime: ChatRuntime) {
  const path = runtime.activePath.value;
  for (let i = path.length - 1; i >= 0; i--) {
    const item = path[i];
    if (item?.message.role === 'assistant') return item;
  }
  return null;
}

async function handleRunComparison() {
  const text = promptInput.value.trim();
  if (!text || isAnyRunning.value) return;

  await Promise.all(
    slots.value.map(async (slot) => {
      slot.latencyMs = null;
      const start = performance.now();
      await slot.runtime.clearThread();
      await slot.runtime.sendMessage(text, {
        model: slot.model,
        systemPrompt: props.systemPrompt,
      });
      slot.latencyMs = Math.round(performance.now() - start);
    }),
  );
}

function handleStopAll() {
  for (const slot of slots.value) {
    slot.runtime.abort();
  }
}

function handleCopySlot(slot: ArenaSlot) {
  const item = getLatestAssistant(slot.runtime);
  if (!item) return;
  const text = getMessageText(item.message);
  if (!text) return;
  void navigator.clipboard.writeText(text);
  emit('copy', text);
}
</script>

<template>
  <div class="flex-1 flex flex-col min-h-0 p-4 gap-3">
    <!-- Arena Top Bar -->
    <div class="flex items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-2 text-xs text-neutral-500">
        <i class="i-lucide-columns-2 text-ui-accent" />
        <span>同时向 {{ slots.length }} 个模型发送同一提示词，实时对比回答质量、速度与 Token 消耗</span>
      </div>
      <div class="flex items-center gap-1.5">
        <Button
          v-if="slots.length < 3"
          variant="secondary"
          size="sm"
          icon="i-lucide-plus"
          @click="addSlot"
        >
          增加对比模型
        </Button>
      </div>
    </div>

    <!-- Parallel Columns -->
    <div
      class="flex-1 min-h-0 grid gap-3"
      :class="slots.length === 3 ? 'grid-cols-3' : 'grid-cols-2'"
    >
      <div
        v-for="(slot, idx) in slots"
        :key="slot.id"
        class="flex flex-col min-h-0 rounded-2xl bg-ui-surface border border-black/[0.06] dark:border-white/[0.08] overflow-hidden shadow-xs"
      >
        <!-- Column Header -->
        <div class="flex items-center justify-between gap-2 px-3 py-2 border-b border-black/[0.05] dark:border-white/[0.06] bg-black/[0.015] dark:bg-white/[0.02] shrink-0">
          <Select
            v-model="slot.model"
            :options="availableModels"
            class="flex-1 text-xs min-w-0"
          />

          <div class="flex items-center gap-1 shrink-0">
            <Badge v-if="slot.runtime.isRunning.value" variant="primary" class="scale-85">生成中</Badge>
            <Badge v-else-if="slot.latencyMs !== null" variant="secondary" class="scale-85 font-mono">
              {{ (slot.latencyMs / 1000).toFixed(1) }}s
            </Badge>
            <Button
              v-if="getLatestAssistant(slot.runtime)"
              type="button"
              variant="ghost"
              size="icon-sm"
              class="rounded-md text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
              title="复制此模型回答"
              @click="handleCopySlot(slot)"
            >
              <i class="i-lucide-copy text-xs" />
            </Button>
            <Button
              v-if="slots.length > 2"
              type="button"
              variant="ghost"
              size="icon-sm"
              class="rounded-md text-neutral-400 hover:text-ui-danger hover:bg-ui-danger-soft"
              title="移除对比栏"
              @click="removeSlot(idx)"
            >
              <i class="i-lucide-x text-xs" />
            </Button>
          </div>
        </div>

        <!-- Column Body -->
        <div class="flex-1 min-h-0 flex flex-col p-3">
          <div
            v-if="!getLatestAssistant(slot.runtime) && !slot.runtime.isRunning.value"
            class="flex-1 flex flex-col items-center justify-center text-xs text-neutral-400 gap-1.5"
          >
            <i class="i-lucide-bot text-lg opacity-40" />
            <span>等待发送对比问题</span>
          </div>

          <div
            v-else-if="(!getLatestAssistant(slot.runtime) || getLatestAssistant(slot.runtime)!.message.parts.length === 0) && slot.runtime.isRunning.value"
            class="flex-1 flex items-center justify-center gap-2 text-xs text-neutral-400"
          >
            <i class="i-lucide-loader-2 text-sm animate-spin text-ui-accent" />
            <span>正在响应...</span>
          </div>

          <ThreadRoot v-else-if="getLatestAssistant(slot.runtime)" :runtime="slot.runtime">
            <ThreadViewport compact class="flex-1 pr-1" content-class="p-0 gap-1">
              <MessageParts
                :message="getLatestAssistant(slot.runtime)!.message"
                :streaming="slot.runtime.isRunning.value"
                @retry="slot.runtime.regenerateMessage(getLatestAssistant(slot.runtime)!.node.id, { model: slot.model, systemPrompt: props.systemPrompt })"
                @open-settings="emit('open-settings')"
              />
            </ThreadViewport>
          </ThreadRoot>
        </div>

        <!-- Column Footer Usage -->
        <div
          v-if="getLatestAssistant(slot.runtime)?.message.usage"
          class="px-3 py-1.5 border-t border-black/[0.04] dark:border-white/[0.05] text-[10px] font-mono text-neutral-400 flex items-center justify-between shrink-0"
        >
          <span>Tokens: {{ getLatestAssistant(slot.runtime)?.message.usage?.totalTokens }}</span>
          <span v-if="slot.latencyMs !== null">耗时 {{ slot.latencyMs }}ms</span>
        </div>
      </div>
    </div>

    <!-- Shared Prompt Input -->
    <div class="flex items-end gap-2 rounded-2xl bg-ui-surface border border-black/10 dark:border-white/10 p-2 shadow-sm focus-within:border-ui-accent shrink-0">
      <textarea
        v-model="promptInput"
        rows="2"
        placeholder="输入要进行多模型并行对比的问题... (Enter 同时发送)"
        class="w-full resize-none border-0 bg-transparent px-2 py-1 text-xs text-neutral-900 dark:text-neutral-100 placeholder-neutral-400 focus:outline-none leading-relaxed"
        @keydown.enter.exact.prevent="handleRunComparison"
      />
      <Button
        v-if="isAnyRunning"
        variant="destructive"
        size="sm"
        class="rounded-xl h-8 px-3 shrink-0"
        @click="handleStopAll"
      >
        <i class="i-lucide-square text-xs mr-1" />
        全部停止
      </Button>
      <Button
        v-else
        variant="primary"
        size="sm"
        class="rounded-xl h-8 px-3.5 shrink-0"
        :disabled="!promptInput.trim()"
        @click="handleRunComparison"
      >
        <i class="i-lucide-send text-xs mr-1" />
        并行对比
      </Button>
    </div>
  </div>
</template>
