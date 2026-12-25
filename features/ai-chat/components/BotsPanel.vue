<script lang="ts" setup>
import { computed, ref } from 'vue';
import { Badge, Button, Input, Textarea } from '@/components/ui';
import type { SystemPromptPreset } from '@/types/ai';

const props = defineProps<{
  bots: SystemPromptPreset[];
  activeBotId: string;
}>();

const emit = defineEmits<{
  (e: 'launch', botId: string): void;
  (e: 'create', payload: { title: string; icon: string; description: string; prompt: string }): void;
  (e: 'delete', botId: string): void;
}>();

const search = ref('');
const showCreate = ref(false);
const newTitle = ref('');
const newDesc = ref('');
const newPrompt = ref('');

const filteredBots = computed(() => {
  const kw = search.value.trim().toLowerCase();
  if (!kw) return props.bots;
  return props.bots.filter(
    (b) =>
      b.title.toLowerCase().includes(kw) ||
      b.description.toLowerCase().includes(kw) ||
      b.prompt.toLowerCase().includes(kw),
  );
});

function handleCreateBot() {
  if (!newTitle.value.trim() || !newPrompt.value.trim()) return;
  emit('create', {
    title: newTitle.value.trim(),
    icon: 'i-lucide-bot',
    description: newDesc.value.trim() || '自定义专属 AI 智能体',
    prompt: newPrompt.value.trim(),
  });
  newTitle.value = '';
  newDesc.value = '';
  newPrompt.value = '';
  showCreate.value = false;
}
</script>

<template>
  <div class="flex-1 flex flex-col min-h-0 p-4 gap-4 overflow-y-auto">
    <div class="max-w-4xl w-full mx-auto flex flex-col gap-3">
      <!-- Top Bar -->
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <Input
          v-model="search"
          placeholder="搜索智能体 Bot..."
          icon="i-lucide-search"
          clearable
          class="w-64 text-xs"
        />
        <Button
          variant="primary"
          size="sm"
          :icon="showCreate ? 'i-lucide-x' : 'i-lucide-plus'"
          @click="showCreate = !showCreate"
        >
          {{ showCreate ? '取消创建' : '创建自定义 Bot' }}
        </Button>
      </div>

      <!-- Create Bot Form -->
      <div
        v-if="showCreate"
        class="rounded-2xl bg-ui-surface border border-ui-accent-border p-4 flex flex-col gap-2.5 shadow-sm"
      >
        <div class="text-xs font-semibold">新建专属 AI 智能体</div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
          <Input v-model="newTitle" placeholder="Bot 名称，例如：资深产品经理" class="text-xs" />
          <Input v-model="newDesc" placeholder="一句话简介，例如：擅长 PRD 撰写与需求拆解" class="text-xs" />
        </div>
        <Textarea
          v-model="newPrompt"
          placeholder="输入系统指令（System Prompt），定义角色背景、回答风格与输出格式要求..."
          :rows="4"
          class="text-xs"
        />
        <div class="flex justify-end gap-2">
          <Button variant="neutral" size="sm" @click="showCreate = false">取消</Button>
          <Button
            variant="primary"
            size="sm"
            :disabled="!newTitle.trim() || !newPrompt.trim()"
            @click="handleCreateBot"
          >
            保存并启用
          </Button>
        </div>
      </div>

      <!-- Bots Grid -->
      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        <div
          v-for="bot in filteredBots"
          :key="bot.id"
          class="group rounded-2xl bg-ui-surface border p-3.5 flex flex-col justify-between gap-3 transition-all hover:shadow-sm cursor-pointer"
          :class="
            activeBotId === bot.id
              ? 'border-ui-accent ring-1 ring-ui-accent-ring-soft'
              : 'border-black/[0.06] dark:border-white/[0.08] hover:border-ui-accent-border'
          "
          @click="emit('launch', bot.id)"
        >
          <div class="flex flex-col gap-1.5">
            <div class="flex items-start justify-between gap-2">
              <div class="flex items-center gap-2 min-w-0">
                <div class="w-7 h-7 rounded-xl bg-ui-accent-soft text-ui-accent flex items-center justify-center shrink-0">
                  <i :class="bot.icon || 'i-lucide-bot'" class="text-xs" />
                </div>
                <span class="text-xs font-semibold truncate text-neutral-900 dark:text-white">
                  {{ bot.title }}
                </span>
              </div>

              <div class="flex items-center gap-1 shrink-0">
                <Badge v-if="activeBotId === bot.id" variant="primary" class="scale-80 origin-right">使用中</Badge>
                <Button
                  v-if="!bot.isBuiltIn"
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  class="opacity-0 group-hover:opacity-100 rounded text-neutral-400 hover:text-ui-danger hover:bg-ui-danger-soft"
                  title="删除自定义 Bot"
                  @click.stop="emit('delete', bot.id)"
                >
                  <i class="i-lucide-trash-2 text-xs" />
                </Button>
              </div>
            </div>

            <p class="m-0 text-[11px] text-neutral-500 dark:text-neutral-400 line-clamp-2 leading-relaxed">
              {{ bot.description }}
            </p>
          </div>

          <div class="flex items-center justify-between pt-2 border-t border-black/[0.04] dark:border-white/[0.05] text-[11px]">
            <span class="text-neutral-400">{{ bot.isBuiltIn ? '官方内置' : '自定义' }}</span>
            <span class="text-ui-accent font-medium flex items-center gap-1">
              <span>开始对话</span>
              <i class="i-lucide-arrow-right text-xs" />
            </span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
