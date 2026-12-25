<script lang="ts" setup>
import { computed, ref } from 'vue';
import { useDark, useToggle } from '@vueuse/core';
import {
  Badge,
  Button,
  Card,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
  DialogTrigger,
  Kbd,
  SegmentedControl,
  Switch,
  Toast,
  TooltipProvider,
} from '@/components/ui';
import { sendMessage } from '@/core';
import { useSettingsStore, type UiSkinId } from '@/stores';
import { UI_THEME_PRESETS, useUiSkinSync } from '@/utils/uiTheme';

const isDark = useDark({ initialValue: 'light' });
const toggleDark = useToggle(isDark);

const settingsStore = useSettingsStore();
useUiSkinSync(() => settingsStore.skin, isDark);

const activeSection = ref<'general' | 'shortcuts' | 'about'>('general');

const navItems = [
  { id: 'general', label: '外观与偏好', icon: 'i-lucide-sliders-horizontal' },
  { id: 'shortcuts', label: '系统快捷键', icon: 'i-lucide-command' },
  { id: 'about', label: '关于脚手架', icon: 'i-lucide-info' },
] as const;

const skinOptions = UI_THEME_PRESETS.map((preset) => ({
  value: preset.id,
  label: preset.name.replace(' (默认)', ''),
}));

const currentSkin = computed<string>({
  get: () => settingsStore.skin || 'system',
  set: (val) => settingsStore.setSkin(val as UiSkinId),
});

const shortcutList = [
  { name: '打开快捷弹窗', command: '_execute_action', keys: '⌘⇧Y', desc: '唤起浏览器工具栏扩展弹窗' },
  { name: '打开右侧工作台', command: 'open-sidepanel', keys: '⌘⇧S', desc: '在浏览器右侧停靠并展开侧边栏' },
];

const toastVisible = ref(false);
const toastMessage = ref('');
const toastType = ref<'success' | 'info' | 'warning' | 'error'>('success');

function triggerToast(msg: string, type: 'success' | 'info' | 'warning' | 'error' = 'success') {
  toastMessage.value = msg;
  toastType.value = type;
  toastVisible.value = true;
  setTimeout(() => {
    toastVisible.value = false;
  }, 2000);
}

async function openSidePanel() {
  const res = await sendMessage('open-sidepanel');
  if (res?.success) {
    triggerToast('侧边栏已唤起', 'success');
  } else {
    triggerToast(res?.error || '请在浏览器右上角手动展开侧边栏', 'warning');
  }
}

function openBrowserShortcuts() {
  window.open('chrome://extensions/shortcuts', '_blank');
}
</script>

<template>
  <TooltipProvider :delay-duration="200">
    <div class="min-h-screen w-full flex flex-col md:flex-row font-sans transition-colors duration-200 select-none antialiased bg-ui-surface-muted text-ui-text">
      <Toast :show="toastVisible" :message="toastMessage" :type="toastType" />

      <aside class="w-full md:w-64 border-b md:border-b-0 md:border-r border-black/[0.06] dark:border-white/[0.08] bg-ui-surface p-3 md:p-4 flex flex-col justify-between gap-3 shrink-0">
        <div class="flex flex-col gap-3 md:gap-4">
          <div class="flex-between gap-2 px-1 md:px-2 py-0.5 md:py-1">
            <div class="flex items-center gap-2.5">
              <div class="w-8 h-8 rounded-xl bg-ui-accent flex-center text-white shadow-sm shrink-0">
                <i class="i-lucide-settings text-sm" />
              </div>
              <div class="flex flex-col">
                <span class="text-sm font-semibold tracking-tight text-ui-text leading-none">
                  系统偏好设置
                </span>
                <span class="text-[10px] text-ui-text-muted font-mono mt-0.5">Settings & Preferences</span>
              </div>
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              class="md:hidden"
              :icon="isDark ? 'i-lucide-moon' : 'i-lucide-sun'"
              aria-label="切换深浅色"
              @click="toggleDark()"
            />
          </div>

          <nav class="flex flex-row md:flex-col gap-1 overflow-x-auto pb-0.5 md:pb-0">
            <Button
              v-for="item in navItems"
              :key="item.id"
              :variant="activeSection === item.id ? 'primary' : 'ghost'"
              size="sm"
              class="justify-start rounded-xl px-3 h-9 text-xs whitespace-nowrap shrink-0"
              :class="activeSection !== item.id ? 'text-ui-text-secondary hover:text-ui-text hover:bg-black/[0.04] dark:hover:bg-white/[0.06]' : ''"
              :icon="item.icon"
              @click="activeSection = item.id"
            >
              {{ item.label }}
            </Button>
          </nav>
        </div>

        <div class="hidden md:flex pt-3 border-t border-black/[0.05] dark:border-white/[0.06] items-center justify-between px-1">
          <Button
            variant="ghost"
            size="sm"
            class="text-ui-text-secondary hover:text-ui-text px-2"
            :icon="isDark ? 'i-lucide-moon' : 'i-lucide-sun'"
            @click="toggleDark()"
          >
            {{ isDark ? '深色模式' : '浅色模式' }}
          </Button>
          <span class="text-[11px] text-ui-text-muted font-mono">v1.0.0</span>
        </div>
      </aside>

      <main class="flex-1 min-w-0 px-5 sm:px-8 py-6 md:py-8 max-w-4xl overflow-y-auto">
        <!-- 外观与偏好 -->
        <div v-if="activeSection === 'general'" class="flex flex-col gap-5 animate-in fade-in duration-150">
          <div>
            <h2 class="text-xl font-bold tracking-tight text-ui-text">外观与偏好</h2>
            <p class="text-xs text-ui-text-secondary mt-1">配置主题皮肤、明暗模式与基础扩展行为</p>
          </div>

          <Card title="外观与语义主题" icon="i-lucide-palette">
            <div class="flex flex-col divide-y divide-black/[0.05] dark:divide-white/[0.06]">
              <div class="flex-between py-2.5 first:pt-0 gap-4">
                <div>
                  <div class="text-[13px] font-medium text-ui-text">深色主题模式</div>
                  <div class="text-[11px] text-ui-text-muted mt-0.5">手动切换浅色或深色界面</div>
                </div>
                <Switch :model-value="isDark" @update:model-value="toggleDark()" />
              </div>

              <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between py-3 gap-3 last:pb-0">
                <div>
                  <div class="text-[13px] font-medium text-ui-text">强调色皮肤</div>
                  <div class="text-[11px] text-ui-text-muted mt-0.5">通过 --ui-* 语义令牌同步到弹窗、侧边栏、内容脚本与浮层</div>
                </div>
                <SegmentedControl v-model="currentSkin" :options="skinOptions" size="sm" />
              </div>
            </div>
          </Card>

          <Card title="扩展行为" icon="i-lucide-sliders">
            <div class="flex flex-col divide-y divide-black/[0.05] dark:divide-white/[0.06]">
              <div class="flex-between py-2.5 first:pt-0 gap-4">
                <div>
                  <div class="text-[13px] font-medium text-ui-text">网页悬浮入口 (Content Script)</div>
                  <div class="text-[11px] text-ui-text-muted mt-0.5">在浏览页面右下角渲染隔离的 ShadowRoot 快捷入口</div>
                </div>
                <Switch v-model="settingsStore.contentUiEnabled" />
              </div>

              <div class="flex-between py-2.5 last:pb-0 gap-4">
                <div>
                  <div class="text-[13px] font-medium text-ui-text">扩展图标状态角标</div>
                  <div class="text-[11px] text-ui-text-muted mt-0.5">允许在浏览器工具栏图标上展示状态角标</div>
                </div>
                <Switch v-model="settingsStore.showBadge" />
              </div>
            </div>
          </Card>

          <div class="flex items-center gap-3">
            <DialogRoot>
              <DialogTrigger as-child>
                <Button variant="neutral" icon="i-lucide-rotate-ccw">
                  恢复默认设置
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogTitle class="text-[15px] font-semibold text-ui-text">恢复默认偏好设置？</DialogTitle>
                <DialogDescription class="text-xs text-ui-text-secondary mt-2 leading-relaxed">
                  将皮肤、开关等基础偏好还原为初始默认值。
                </DialogDescription>
                <div class="flex justify-end gap-2 mt-4">
                  <DialogClose as-child>
                    <Button variant="neutral" size="sm">取消</Button>
                  </DialogClose>
                  <DialogClose as-child>
                    <Button
                      variant="primary"
                      size="sm"
                      @click="
                        settingsStore.resetSettings();
                        triggerToast('已恢复默认设置', 'info');
                      "
                    >
                      确认重置
                    </Button>
                  </DialogClose>
                </div>
              </DialogContent>
            </DialogRoot>
          </div>
        </div>

        <!-- 系统快捷键 -->
        <div v-if="activeSection === 'shortcuts'" class="flex flex-col gap-5 animate-in fade-in duration-150">
          <div>
            <h2 class="text-xl font-bold tracking-tight text-ui-text">系统快捷键</h2>
            <p class="text-xs text-ui-text-secondary mt-1">全局指令快捷键，可在浏览器扩展快捷键设置页自定义</p>
          </div>

          <Card title="已注册指令" icon="i-lucide-keyboard">
            <div class="flex flex-col divide-y divide-black/[0.05] dark:divide-white/[0.06]">
              <div
                v-for="item in shortcutList"
                :key="item.command"
                class="flex-between py-2.5 first:pt-0 last:pb-0 gap-4"
              >
                <div class="flex flex-col">
                  <span class="text-[13px] font-medium text-ui-text">{{ item.name }}</span>
                  <span class="text-[11px] text-ui-text-muted mt-0.5">{{ item.desc }}</span>
                </div>
                <Kbd class="text-xs px-2.5 py-1">{{ item.keys }}</Kbd>
              </div>
            </div>
          </Card>

          <div class="flex items-center gap-3 flex-wrap">
            <Button variant="primary" icon="i-lucide-panel-right" @click="openSidePanel">
              打开侧边栏
            </Button>
            <Button variant="secondary" icon="i-lucide-external-link" @click="openBrowserShortcuts">
              打开 Chrome 快捷键设置
            </Button>
          </div>
        </div>

        <!-- 关于脚手架 -->
        <div v-if="activeSection === 'about'" class="flex flex-col gap-5 animate-in fade-in duration-150">
          <div>
            <h2 class="text-xl font-bold tracking-tight text-ui-text">关于扩展脚手架</h2>
            <p class="text-xs text-ui-text-secondary mt-1">纯净、零演示残留的 WXT + Vue 3 + Reka UI v2 + UnoCSS 通用扩展底座</p>
          </div>

          <Card title="技术栈与基础设施" icon="i-lucide-layers">
            <div class="flex flex-col gap-2.5 py-1 text-xs text-ui-text-secondary leading-relaxed">
              <div class="flex-between gap-3 flex-wrap">
                <span>扩展框架</span>
                <Badge variant="primary">WXT 0.21.5 (Chrome MV3)</Badge>
              </div>
              <div class="flex-between gap-3 flex-wrap">
                <span>视图与状态</span>
                <Badge variant="success">Vue 3.5 + Pinia 3.0 + 跨端存储同步</Badge>
              </div>
              <div class="flex-between gap-3 flex-wrap">
                <span>样式与令牌</span>
                <Badge variant="purple">UnoCSS v66 + Semantic --ui-* Tokens</Badge>
              </div>
              <div class="flex-between gap-3 flex-wrap">
                <span>UI 组件库</span>
                <Badge variant="secondary">Reka UI v2 + 36 Managed Primitives</Badge>
              </div>
              <div class="flex-between gap-3 flex-wrap">
                <span>Agent 工具链</span>
                <Badge variant="default">UI CLI + llms.txt + stdio MCP Server</Badge>
              </div>
            </div>
          </Card>
        </div>
      </main>
    </div>
  </TooltipProvider>
</template>
