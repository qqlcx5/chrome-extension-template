# Popup 快捷控制面板

> 适用于 WXT `entrypoints/popup/App.vue` 的 360px 紧凑快捷面板，包含顶部状态徽标、快捷开关卡片与底部主操作区。

## 使用到的组件
- `Badge`, `Button`, `Card`, `Switch`, `Toast`

## 代码骨架

```vue
<script lang="ts" setup>
import { ref } from 'vue';
import { Badge, Button, Card, Switch, Toast } from '@/components/ui';

const extractorEnabled = ref(true);
const autoSync = ref(true);
const toastVisible = ref(false);
const toastMessage = ref('');

function triggerQuickAction() {
  toastMessage.value = '已触发当前标签页快捷提取';
  toastVisible.value = true;
  setTimeout(() => {
    toastVisible.value = false;
  }, 2200);
}
</script>

<template>
  <div class="w-[360px] min-h-[420px] bg-ui-surface-muted text-ui-text p-3.5 flex flex-col gap-3">
    <header class="flex-between px-1">
      <div class="flex items-center gap-2">
        <i class="i-lucide-sparkles text-base text-ui-accent" />
        <span class="text-sm font-semibold tracking-tight">扩展快捷面板</span>
      </div>
      <Badge variant="success" icon="i-lucide-check-circle-2">就绪</Badge>
    </header>

    <Card title="核心开关" description="即时同步" icon="i-lucide-sliders-horizontal">
      <div class="flex flex-col divide-y divide-black/[0.05] dark:divide-white/[0.06]">
        <div class="flex-between py-2 first:pt-0">
          <div class="flex flex-col">
            <span class="text-xs font-medium text-ui-text">网页正文提取</span>
            <span class="text-[11px] text-ui-text-muted">启用快捷键一键摘录当前页面</span>
          </div>
          <Switch v-model="extractorEnabled" size="sm" />
        </div>

        <div class="flex-between py-2 last:pb-0">
          <div class="flex flex-col">
            <span class="text-xs font-medium text-ui-text">跨视图状态同步</span>
            <span class="text-[11px] text-ui-text-muted">Popup / SidePanel / Options 实时共享</span>
          </div>
          <Switch v-model="autoSync" size="sm" />
        </div>
      </div>
    </Card>

    <div class="mt-auto flex items-center gap-2">
      <Button class="flex-1" variant="primary" icon="i-lucide-zap" @click="triggerQuickAction">
        快捷提取正文
      </Button>
      <Button variant="secondary" size="icon" icon="i-lucide-settings" aria-label="打开设置" />
    </div>

    <Toast :show="toastVisible" :message="toastMessage" type="success" />
  </div>
</template>
```
