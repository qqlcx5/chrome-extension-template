<script lang="ts" setup>
import { onMounted, ref } from 'vue';
import { useDark, useToggle } from '@vueuse/core';
import { Badge, Button, Card, Empty, Toast, TooltipProvider } from '@/components/ui';
import { sendMessage } from '@/core';
import { useSettingsStore } from '@/stores';
import { useUiSkinSync } from '@/utils/uiTheme';

const isDark = useDark({ initialValue: 'light' });
const toggleDark = useToggle(isDark);

const settingsStore = useSettingsStore();
useUiSkinSync(() => settingsStore.skin, isDark);

const activeTab = ref<{ id?: number; title?: string; url?: string }>({});
const toastVisible = ref(false);
const toastMessage = ref('');
const toastType = ref<'success' | 'info' | 'warning' | 'error'>('info');

function triggerToast(msg: string, type: 'success' | 'info' | 'warning' | 'error' = 'info') {
  toastMessage.value = msg;
  toastType.value = type;
  toastVisible.value = true;
  setTimeout(() => {
    toastVisible.value = false;
  }, 2000);
}

async function refreshTab() {
  try {
    const tab = await sendMessage('get-current-tab');
    if (tab) {
      activeTab.value = tab;
      triggerToast('已同步当前标签页', 'success');
    }
  } catch {
    triggerToast('无法获取当前标签页信息', 'warning');
  }
}

async function openOptions() {
  await sendMessage('open-options');
}

onMounted(() => {
  void sendMessage('get-current-tab')
    .then((tab) => {
      if (tab) activeTab.value = tab;
    })
    .catch(() => {});
});
</script>

<template>
  <TooltipProvider :delay-duration="200">
    <div class="h-screen w-full flex flex-col font-sans select-none antialiased overflow-hidden bg-ui-surface-muted text-ui-text transition-colors duration-200">
      <Toast :show="toastVisible" :message="toastMessage" :type="toastType" />

      <header class="sticky top-0 z-header flex-between px-3.5 py-2.5 border-b border-black/[0.06] dark:border-white/[0.08] bg-ui-surface/90 backdrop-blur-xl">
        <div class="flex items-center gap-2">
          <div class="w-7 h-7 rounded-xl bg-ui-accent flex-center text-white shadow-sm">
            <i class="i-lucide-panel-right text-xs" />
          </div>
          <div class="flex flex-col">
            <span class="text-[13px] font-semibold tracking-tight text-ui-text leading-none">侧边栏工作台</span>
            <span class="text-[10px] text-ui-text-muted font-mono mt-0.5">SidePanel Starter</span>
          </div>
        </div>

        <div class="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            icon="i-lucide-refresh-cw"
            aria-label="刷新当前标签页"
            @click="refreshTab"
          />
          <Button
            variant="ghost"
            size="icon-sm"
            :icon="isDark ? 'i-lucide-moon' : 'i-lucide-sun'"
            aria-label="切换深浅色"
            @click="toggleDark()"
          />
          <Button
            variant="ghost"
            size="icon-sm"
            icon="i-lucide-settings"
            aria-label="打开偏好设置"
            @click="openOptions"
          />
        </div>
      </header>

      <main class="flex-1 overflow-y-auto p-3.5 flex flex-col gap-3">
        <Card title="当前页面上下文" icon="i-lucide-globe">
          <div class="flex-between gap-2">
            <div class="min-w-0 flex-1">
              <div class="text-xs font-medium text-ui-text truncate">
                {{ activeTab.title || '等待连接活跃标签页' }}
              </div>
              <div class="text-[11px] text-ui-text-muted font-mono truncate mt-0.5">
                {{ activeTab.url || '—' }}
              </div>
            </div>
            <Badge variant="success">RPC 就绪</Badge>
          </div>
        </Card>

        <Card class="flex-1 flex flex-col justify-center">
          <Empty
            icon="i-lucide-blocks"
            title="纯净工作台画布"
            description="所有演示业务已清空。请在 features/ 中新建垂直业务切片，并复用 @/components/ui 原语在此装配你的核心功能。"
          >
            <Button variant="primary" size="sm" icon="i-lucide-settings" @click="openOptions">
              外观与偏好设置
            </Button>
          </Empty>
        </Card>
      </main>
    </div>
  </TooltipProvider>
</template>
