# AI 流式对话面板

> 适用于独立 Chat 页面或 SidePanel 内嵌 AI 助手，复用 `MarkdownViewer` 流式渲染、`Select` 模型切换与 `Textarea` 底部输入区。

## 使用到的组件
- `Badge`, `Button`, `MarkdownViewer`, `Select`, `Textarea`

## 代码骨架

```vue
<script lang="ts" setup>
import { ref } from 'vue';
import { Badge, Button, MarkdownViewer, Select, Textarea } from '@/components/ui';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

const model = ref('gpt-6.1-sol');
const prompt = ref('');
const isStreaming = ref(false);
const messages = ref<ChatMessage[]>([
  {
    id: 'm1',
    role: 'assistant',
    content: '你好！我可以帮你总结当前网页、解释代码或起草文档。',
  },
]);

const modelOptions = [
  { label: 'gpt-6.1-sol', value: 'gpt-6.1-sol' },
  { label: 'deepseek-reasoner', value: 'deepseek-reasoner' },
];

function sendMessage() {
  const text = prompt.value.trim();
  if (!text || isStreaming.value) return;
  messages.value.push({ id: `u-${Date.now()}`, role: 'user', content: text });
  prompt.value = '';
  isStreaming.value = true;
  messages.value.push({
    id: `a-${Date.now()}`,
    role: 'assistant',
    content: `正在使用 **${model.value}** 处理你的请求...`,
  });
  setTimeout(() => {
    isStreaming.value = false;
  }, 800);
}
</script>

<template>
  <div class="h-screen flex flex-col bg-ui-surface-muted text-ui-text">
    <header class="sticky top-0 z-header flex-between px-4 py-2.5 bg-ui-surface border-b border-black/[0.06] dark:border-white/[0.08]">
      <div class="flex items-center gap-2">
        <i class="i-lucide-bot text-base text-ui-accent" />
        <span class="text-sm font-semibold">AI Studio</span>
        <Badge variant="default">Stream</Badge>
      </div>
      <div class="w-48">
        <Select v-model="model" :options="modelOptions" placeholder="选择模型" />
      </div>
    </header>

    <main class="flex-1 overflow-y-auto px-4 py-4 flex flex-col gap-3 max-w-3xl w-full mx-auto">
      <div
        v-for="(msg, idx) in messages"
        :key="msg.id"
        :class="[
          'rounded-2xl px-3.5 py-2.5 max-w-[85%]',
          msg.role === 'user'
            ? 'self-end bg-ui-accent text-white text-xs'
            : 'self-start bg-ui-surface border border-black/[0.06] dark:border-white/[0.08] w-full',
        ]"
      >
        <p v-if="msg.role === 'user'" class="whitespace-pre-wrap">{{ msg.content }}</p>
        <MarkdownViewer
          v-else
          :content="msg.content"
          :streaming="isStreaming && idx === messages.length - 1"
        />
      </div>
    </main>

    <footer class="border-t border-black/[0.06] dark:border-white/[0.08] bg-ui-surface p-3">
      <div class="max-w-3xl mx-auto flex items-end gap-2">
        <Textarea v-model="prompt" :rows="2" placeholder="输入问题，按发送开始对话..." class="flex-1" />
        <Button variant="primary" icon="i-lucide-send" :disabled="isStreaming" @click="sendMessage">
          发送
        </Button>
      </div>
    </footer>
  </div>
</template>
```
