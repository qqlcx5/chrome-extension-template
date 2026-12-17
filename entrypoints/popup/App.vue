<script lang="ts" setup>
import { onMounted, ref } from 'vue';
import { browser } from 'wxt/browser';
import Button from '@/components/ui/Button.vue';
import AitopBoard from '@/entrypoints/aitop-board/App.vue';

const aitmsTabId = ref<number | null>(null);
const injecting = ref(false);
const statusText = ref('');

onMounted(async () => {
  try {
    const [active] = await browser.tabs.query({ active: true, currentWindow: true });
    if (active?.id !== undefined && active.url?.startsWith('https://aitms.anta.com/')) {
      aitmsTabId.value = active.id;
    }
  } catch {}
});

async function openAitmsExporter() {
  if (aitmsTabId.value === null || injecting.value) return;
  injecting.value = true;
  statusText.value = '';
  try {
    await browser.scripting.executeScript({
      target: { tabId: aitmsTabId.value },
      files: ['/content-scripts/content.js'],
    });
    statusText.value = '已注入悬浮条';
    window.close();
  } catch (err) {
    statusText.value = err instanceof Error ? err.message : '注入失败';
  } finally {
    injecting.value = false;
  }
}
</script>

<template>
  <div
    v-if="aitmsTabId !== null"
    class="flex items-center justify-between gap-2 px-3 py-2 bg-[#007AFF]/[0.08] border-b border-[#007AFF]/20 text-[12px] text-[#1d1d1f]"
  >
    <div class="flex items-center gap-1.5 min-w-0">
      <span class="i-lucide-file-text w-4 h-4 text-[#007AFF] shrink-0" />
      <span class="font-medium truncate">AITMS 模块测试用例导出</span>
      <span v-if="statusText" class="text-[11px] text-[#007AFF] shrink-0">{{ statusText }}</span>
    </div>
    <Button size="sm" variant="primary" :disabled="injecting" @click="openAitmsExporter">
      <span :class="injecting ? 'i-lucide-loader-2 animate-spin' : 'i-lucide-sparkles'" class="w-3 h-3" />
      显示导出条
    </Button>
  </div>

  <AitopBoard popup />
</template>
