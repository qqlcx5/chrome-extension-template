# SidePanel 窄视口工作台

> 适用于 Chrome SidePanel（360px–480px 窄视口）的多标签工作台骨架，包含吸顶头部、分段切换、检索过滤与空态兜底。

## 使用到的组件
- `Badge`, `Button`, `Card`, `Empty`, `Input`, `SegmentedControl`

## 代码骨架

```vue
<script lang="ts" setup>
import { computed, ref } from 'vue';
import { Badge, Button, Card, Empty, Input, SegmentedControl } from '@/components/ui';

interface ClipItem {
  id: string;
  title: string;
  domain: string;
  tag: string;
}

const activeTab = ref('clips');
const keyword = ref('');
const items = ref<ClipItem[]>([
  { id: '1', title: 'WXT Manifest V3 最佳实践指南', domain: 'wxt.dev', tag: '架构' },
  { id: '2', title: 'Reka UI v2 无障碍原语设计', domain: 'reka-ui.com', tag: 'UI' },
]);

const tabOptions = [
  { label: '摘录', value: 'clips' },
  { label: '大纲', value: 'outline' },
  { label: '速记', value: 'memo' },
];

const filteredItems = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  if (!q) return items.value;
  return items.value.filter(
    (item) => item.title.toLowerCase().includes(q) || item.domain.toLowerCase().includes(q),
  );
});
</script>

<template>
  <div class="h-screen flex flex-col bg-ui-surface-muted text-ui-text">
    <header class="sticky top-0 z-header bg-ui-surface/90 backdrop-blur-md border-b border-black/[0.06] dark:border-white/[0.08] px-3.5 py-2.5 flex flex-col gap-2.5">
      <div class="flex-between">
        <span class="text-sm font-semibold text-ui-text">侧边栏工作台</span>
        <Button size="sm" variant="primary" icon="i-lucide-plus">摘录当前页</Button>
      </div>
      <SegmentedControl v-model="activeTab" :options="tabOptions" size="sm" />
      <Input v-model="keyword" icon="i-lucide-search" placeholder="筛选标题或域名..." clearable />
    </header>

    <main class="flex-1 overflow-y-auto p-3.5 flex flex-col gap-2.5">
      <template v-if="filteredItems.length">
        <Card v-for="item in filteredItems" :key="item.id">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="text-xs font-semibold text-ui-text truncate">{{ item.title }}</div>
              <div class="text-[11px] text-ui-text-muted mt-0.5">{{ item.domain }}</div>
            </div>
            <Badge variant="default">{{ item.tag }}</Badge>
          </div>
        </Card>
      </template>

      <Empty
        v-else
        icon="i-lucide-inbox"
        title="暂无匹配内容"
        description="尝试更换筛选关键词，或点击右上角摘录当前网页。"
      />
    </main>
  </div>
</template>
```
