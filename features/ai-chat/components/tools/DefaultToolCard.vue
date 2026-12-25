<script lang="ts" setup>
import { computed, ref } from 'vue';
import { Badge, Button } from '@/components/ui';
import type { ToolCallPart, UIMessage } from '../../types';

const props = defineProps<{
  part: ToolCallPart;
  message: UIMessage;
  threadId: string;
}>();

const expanded = ref(false);

const statusMeta = computed(() => {
  switch (props.part.state) {
    case 'input-streaming':
    case 'input-available':
      return {
        label: '执行中',
        variant: 'primary' as const,
        icon: 'i-lucide-loader-2 animate-spin text-ui-accent',
      };
    case 'output-available':
      return {
        label: '已完成',
        variant: 'success' as const,
        icon: 'i-lucide-check-circle-2 text-emerald-500',
      };
    case 'output-error':
      return {
        label: '失败',
        variant: 'destructive' as const,
        icon: 'i-lucide-alert-circle text-red-500',
      };
  }
});

const formattedArgs = computed(() => {
  try {
    return JSON.stringify(props.part.args, null, 2);
  } catch {
    return String(props.part.args);
  }
});

const formattedResult = computed(() => {
  if (props.part.result === undefined) return '';
  if (typeof props.part.result === 'string') return props.part.result;
  try {
    return JSON.stringify(props.part.result, null, 2);
  } catch {
    return String(props.part.result);
  }
});
</script>

<template>
  <div class="my-2 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.02] dark:bg-white/[0.03] overflow-hidden text-xs">
    <Button
      type="button"
      variant="ghost"
      class="w-full h-auto justify-between px-3 py-2 rounded-none bg-transparent hover:bg-black/[0.03] dark:hover:bg-white/[0.05] active:scale-100 text-left"
      @click="expanded = !expanded"
    >
      <div class="flex items-center gap-2 min-w-0">
        <i :class="statusMeta.icon" class="text-sm shrink-0" />
        <span class="font-mono font-semibold text-neutral-800 dark:text-neutral-200 truncate">
          {{ part.toolName }}
        </span>
        <Badge :variant="statusMeta.variant" class="scale-85 origin-left">
          {{ statusMeta.label }}
        </Badge>
      </div>
      <i
        class="i-lucide-chevron-down text-neutral-400 transition-transform duration-150 shrink-0"
        :class="expanded ? 'rotate-180' : ''"
      />
    </Button>

    <div
      v-if="expanded"
      class="px-3 pb-2.5 pt-1 border-t border-black/[0.06] dark:border-white/[0.08] flex flex-col gap-2 font-mono text-[11px]"
    >
      <div>
        <div class="text-neutral-400 mb-1">输入参数 (args)</div>
        <pre class="m-0 p-2 rounded-lg bg-black/[0.04] dark:bg-black/40 overflow-x-auto text-neutral-700 dark:text-neutral-300">{{ formattedArgs }}</pre>
      </div>
      <div v-if="part.state === 'output-available' && formattedResult">
        <div class="text-neutral-400 mb-1">返回结果 (result)</div>
        <pre class="m-0 p-2 rounded-lg bg-black/[0.04] dark:bg-black/40 overflow-x-auto text-neutral-700 dark:text-neutral-300 max-h-48">{{ formattedResult }}</pre>
      </div>
      <div v-if="part.state === 'output-error' && part.errorText" class="text-red-500">
        {{ part.errorText }}
      </div>
    </div>
  </div>
</template>
