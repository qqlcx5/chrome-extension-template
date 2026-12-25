# 数据列表与分页工作台

> 适用于历史记录、规则列表或收藏管理页面，组合 `Table*` 系列原语、`Input` 筛选与 `Pagination` 分页器。

## 使用到的组件
- `Badge`, `Button`, `Input`, `Pagination`, `Table`, `TableBody`, `TableCell`, `TableEmpty`, `TableHead`, `TableHeader`, `TableRow`

## 代码骨架

```vue
<script lang="ts" setup>
import { computed, ref } from 'vue';
import {
  Badge,
  Button,
  Input,
  Pagination,
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui';

interface RecordItem {
  id: string;
  name: string;
  status: 'active' | 'paused';
  updatedAt: string;
}

const query = ref('');
const page = ref(1);
const itemsPerPage = ref(10);
const sortDir = ref<'asc' | 'desc' | false>(false);

const rows = ref<RecordItem[]>([
  { id: 'r1', name: '自动摘录技术博客', status: 'active', updatedAt: '2026-12-25' },
  { id: 'r2', name: '划词双语对照翻译', status: 'active', updatedAt: '2026-12-24' },
  { id: 'r3', name: '定时同步剪藏库', status: 'paused', updatedAt: '2026-12-20' },
]);

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  const base = q ? rows.value.filter((r) => r.name.toLowerCase().includes(q)) : rows.value;
  if (!sortDir.value) return base;
  return [...base].sort((a, b) =>
    sortDir.value === 'asc'
      ? a.updatedAt.localeCompare(b.updatedAt)
      : b.updatedAt.localeCompare(a.updatedAt),
  );
});

function toggleSort() {
  sortDir.value = sortDir.value === 'asc' ? 'desc' : sortDir.value === 'desc' ? false : 'asc';
}
</script>

<template>
  <div class="p-5 flex flex-col gap-4 bg-ui-surface-muted min-h-screen text-ui-text">
    <div class="flex-between gap-3">
      <Input v-model="query" icon="i-lucide-search" placeholder="搜索规则名称..." clearable class="max-w-xs" />
      <Button variant="primary" icon="i-lucide-plus">新建规则</Button>
    </div>

    <div class="rounded-2xl bg-ui-surface border border-black/[0.06] dark:border-white/[0.08] overflow-hidden">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>规则名称</TableHead>
            <TableHead>状态</TableHead>
            <TableHead sortable :sort-direction="sortDir" @click="toggleSort">更新时间</TableHead>
            <TableHead align="right" sticky="right">操作</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow v-for="row in filtered" :key="row.id">
            <TableCell class="font-medium">{{ row.name }}</TableCell>
            <TableCell>
              <Badge :variant="row.status === 'active' ? 'success' : 'default'">
                {{ row.status === 'active' ? '已启用' : '已暂停' }}
              </Badge>
            </TableCell>
            <TableCell class="text-ui-text-secondary font-mono text-xs">{{ row.updatedAt }}</TableCell>
            <TableCell align="right" sticky="right">
              <Button size="sm" variant="ghost">编辑</Button>
            </TableCell>
          </TableRow>
          <TableEmpty v-if="filtered.length === 0" :colspan="4">暂无匹配记录</TableEmpty>
        </TableBody>
      </Table>
    </div>

    <Pagination
      v-model:page="page"
      v-model:items-per-page="itemsPerPage"
      :total="filtered.length"
      show-total
      show-page-size
    />
  </div>
</template>
```
