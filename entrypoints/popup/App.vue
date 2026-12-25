<script lang="ts" setup>
import { onMounted, ref } from 'vue';
import { useDark, useToggle } from '@vueuse/core';
import { Badge, Button, Card, Switch, Toast, TooltipProvider } from '@/components/ui';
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

async function refreshActiveTab() {
  try {
    const tab = await sendMessage('get-current-tab');
    if (tab) activeTab.value = tab;
  } catch {
    activeTab.value = {};
  }
}

async function openSidePanel() {
  const res = await sendMessage('open-sidepanel');
  if (!res?.success) {
    triggerToast(res?.error || '无法打开侧边栏', 'warning');
  }
}

async function openOptions() {
  await sendMessage('open-options');
}

onMounted(() => {
  void refreshActiveTab();
});
</script>

<template>
  <TooltipProvider :delay-duration="200">
    <div class="w-[360px] min-h-[380px] flex flex-col font-sans select-none antialiased bg-ui-surface-muted text-ui-text transition-colors duration-200">
      <Toast :show="toastVisible" :message="toastMessage" :type="toastType" />

      <header class="sticky top-0 z-header flex-between px-3.5 py-2.5 border-b border-black/[0.06] dark:border-white/[0.08] bg-ui-surface/90 backdrop-blur-xl">
        <div class="flex items-center gap-2">
          <div class="w-7 h-7 rounded-xl bg-ui-accent flex-center text-white shadow-sm">
            <i class="i-lucide-layers text-xs" />
          </div>
          <div class="flex flex-col">
            <span class="text-[13px] font-semibold tracking-tight text-ui-text leading-none">Extension Starter</span>
            <span class="text-[10px] text-ui-text-muted font-mono mt-0.5">WXT • Vue 3 • Reka UI</span>
          </div>
        </div>

        <div class="flex items-center gap-1">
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

      <main class="flex-1 p-3.5 flex flex-col gap-3">
        <Card title="当前标签页" icon="i-lucide-globe">
          <div class="flex flex-col gap-1">
            <div class="text-xs font-medium text-ui-text truncate">
              {{ activeTab.title || '未获取到活动标签页' }}
            </div>
            <div class="text-[11px] text-ui-text-muted font-mono truncate">
              {{ activeTab.url || 'chrome://newtab' }}
            </div>
          </div>
        </Card>

        <Card title="基础开关" icon="i-lucide-sliders-horizontal">
          <div class="flex flex-col divide-y divide-black/[0.05] dark:divide-white/[0.06]">
            <div class="flex-between py-2 first:pt-0 gap-3">
              <div class="flex flex-col">
                <span class="text-xs font-medium text-ui-text">页面悬浮入口</span>
                <span class="text-[11px] text-ui-text-muted">在网页右下角挂载 ShadowRoot 快捷按钮</span>
              </div>
              <Switch v-model="settingsStore.contentUiEnabled" size="sm" />
            </div>

            <div class="flex-between py-2 last:pb-0 gap-3">
              <div class="flex flex-col">
                <span class="text-xs font-medium text-ui-text">图标状态角标</span>
                <span class="text-[11px] text-ui-text-muted">允许后台任务更新扩展图标角标</span>
              </div>
              <Switch v-model="settingsStore.showBadge" size="sm" />
            </div>
          </div>
        </Card>

        <div class="mt-auto flex items-center gap-2 pt-1">
          <Button class="flex-1" variant="primary" icon="i-lucide-panel-right" @click="openSidePanel">
            打开侧边栏
          </Button>
          <Button variant="secondary" icon="i-lucide-sliders" @click="openOptions">
            偏好设置
          </Button>
        </div>
      </main>

      <footer class="px-3.5 py-1.5 border-t border-black/[0.05] dark:border-white/[0.06] bg-ui-surface/90 flex-between text-[10px] text-ui-text-muted">
        <span class="flex items-center gap-1">
          <i class="i-lucide-check-circle text-ui-success text-xs" />
          <span>Ready</span>
        </span>
        <Badge variant="secondary" class="text-[10px] font-mono">v1.0.0</Badge>
      </footer>
    </div>
  </TooltipProvider>
</template>
