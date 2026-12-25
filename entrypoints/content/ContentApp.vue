<script lang="ts" setup>
import { ref, watch } from 'vue';
import { Button } from '@/components/ui';
import { sendMessage } from '@/core';
import { useSettingsStore } from '@/stores';
import { applyUiSkin } from '@/utils/uiTheme';

const settingsStore = useSettingsStore();
const expanded = ref(false);
const rootRef = ref<HTMLElement | null>(null);

watch(
  [() => settingsStore.skin, rootRef],
  ([skin, el]) => {
    if (el) {
      applyUiSkin(skin || 'system', false, el);
    }
  },
  { immediate: true },
);

async function openSidePanel() {
  expanded.value = false;
  await sendMessage('open-sidepanel');
}

async function openOptions() {
  expanded.value = false;
  await sendMessage('open-options');
}

function hideLauncher() {
  expanded.value = false;
  settingsStore.contentUiEnabled = false;
}
</script>

<template>
  <div
    v-if="settingsStore.contentUiEnabled"
    ref="rootRef"
    class="fixed bottom-5 right-5 z-dock font-sans select-none flex flex-col items-end gap-2"
  >
    <div
      v-if="expanded"
      class="w-48 rounded-2xl bg-ui-surface text-ui-text border border-black/[0.08] dark:border-white/[0.12] shadow-lg p-2 flex flex-col gap-1"
    >
      <Button
        variant="ghost"
        size="sm"
        class="justify-start w-full rounded-xl"
        icon="i-lucide-panel-right"
        @click="openSidePanel"
      >
        打开侧边栏
      </Button>
      <Button
        variant="ghost"
        size="sm"
        class="justify-start w-full rounded-xl"
        icon="i-lucide-settings"
        @click="openOptions"
      >
        偏好设置
      </Button>
      <Button
        variant="ghost"
        size="sm"
        class="justify-start w-full rounded-xl text-ui-text-muted"
        icon="i-lucide-eye-off"
        @click="hideLauncher"
      >
        隐藏悬浮入口
      </Button>
    </div>

    <Button
      variant="primary"
      size="icon"
      class="w-10 h-10 shadow-md"
      :icon="expanded ? 'i-lucide-x' : 'i-lucide-layers'"
      aria-label="打开扩展快捷入口"
      @click="expanded = !expanded"
    />
  </div>
</template>
