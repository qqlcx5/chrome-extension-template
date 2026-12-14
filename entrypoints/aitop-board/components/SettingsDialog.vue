<script lang="ts" setup>
import { reactive, watch } from 'vue';
import {
  Button,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
  Input,
} from '@/components/ui';
import type { BoardSettings } from '@/services/aitop/source';
import { GOAL } from '@/services/aitop/goal';

const props = defineProps<{
  open: boolean;
  settings: BoardSettings;
}>();

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void;
  (e: 'save', next: BoardSettings): void;
}>();

const form = reactive<BoardSettings>({
  jobNum: '',
  workspaceKey: '',
  workspaceName: '',
});

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    form.jobNum = props.settings.jobNum;
    form.workspaceKey = props.settings.workspaceKey;
    form.workspaceName = props.settings.workspaceName;
  },
);

function submit() {
  emit('save', { ...form });
  emit('update:open', false);
}
</script>

<template>
  <DialogRoot :open="open" @update:open="emit('update:open', $event)">
    <DialogContent
      class="!flex !w-[min(460px,calc(100vw-2rem))] !max-w-none !flex-col !gap-0 !overflow-hidden !border-slate-200 !bg-white !p-0 dark:!border-[#292556] dark:!bg-[#151230]"
    >
      <header class="flex items-start justify-between gap-2 border-b border-slate-100 px-4 pt-3.5 pb-2.5 dark:border-[#25204d]">
        <div>
          <DialogTitle class="text-sm font-semibold">数据源与工作台设置</DialogTitle>
          <DialogDescription class="mt-0.5 text-[11px] opacity-60">
            保存后会按最新配置重新拉取 AITOP 事项与工时明细
          </DialogDescription>
        </div>
        <DialogClose as-child>
          <Button variant="ghost" size="icon-sm" icon="i-lucide-x" />
        </DialogClose>
      </header>

      <div class="space-y-3 px-4 py-4">
        <div>
          <div class="mb-1 text-[11px] font-medium opacity-70">工号</div>
          <Input v-model="form.jobNum" placeholder="W2025051497" />
        </div>
        <div>
          <div class="mb-1 text-[11px] font-medium opacity-70">空间 Key</div>
          <Input v-model="form.workspaceKey" placeholder="application-148" />
        </div>
        <div>
          <div class="mb-1 text-[11px] font-medium opacity-70">空间名称（IQL 查询用）</div>
          <Input v-model="form.workspaceName" placeholder="质量管理系统迭代项目" />
        </div>
        <p class="rounded-lg bg-slate-50 px-3 py-2 text-[11px] opacity-65 dark:bg-white/[0.04]">
          排期规则：每天目标 {{ GOAL.dailyHours }}h，{{ GOAL.dailyMax }}h 为软上限（仅提醒不阻断）；规划与本地工时存在本机，写回前自动按平台规则校验。
        </p>
      </div>

      <footer class="flex items-center justify-end gap-2 border-t border-slate-100 px-4 py-3 dark:border-[#25204d]">
        <Button variant="ghost" size="sm" @click="emit('update:open', false)">取消</Button>
        <Button variant="primary" size="sm" icon="i-lucide-save" @click="submit">保存并刷新</Button>
      </footer>
    </DialogContent>
  </DialogRoot>
</template>
