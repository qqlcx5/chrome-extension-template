# Options 设置中心面板

> 适用于 WXT `entrypoints/options/App.vue` 的全页配置中心，包含主题皮肤切换、API 表单配置、参数滑块与保存反馈。

## 使用到的组件
- `Button`, `Card`, `Input`, `SegmentedControl`, `Select`, `Slider`, `Switch`, `Toast`

## 代码骨架

```vue
<script lang="ts" setup>
import { ref } from 'vue';
import {
  Button,
  Card,
  Input,
  SegmentedControl,
  Select,
  Slider,
  Switch,
  Toast,
} from '@/components/ui';
import { applyUiSkin } from '@/utils/uiTheme';

const skin = ref('system');
const endpoint = ref('https://api.openai.com/v1');
const model = ref('gpt-6.1-sol');
const temperature = ref<number[]>([0.7]);
const streamEnabled = ref(true);
const saved = ref(false);

const skinOptions = [
  { label: '默认蓝', value: 'system' },
  { label: '靛蓝', value: 'indigo' },
  { label: '翠绿', value: 'emerald' },
  { label: '紫罗兰', value: 'violet' },
];

const modelOptions = [
  { label: 'gpt-6.1-sol (通用旗舰)', value: 'gpt-6.1-sol' },
  { label: 'deepseek-chat (DeepSeek-V3)', value: 'deepseek-chat' },
];

function handleSkinChange(nextSkin: string) {
  skin.value = nextSkin;
  applyUiSkin(nextSkin, document.documentElement.classList.contains('dark'));
}

function saveSettings() {
  saved.value = true;
  setTimeout(() => {
    saved.value = false;
  }, 2000);
}
</script>

<template>
  <div class="min-h-screen bg-ui-surface-muted text-ui-text py-8 px-6">
    <div class="max-w-2xl mx-auto flex flex-col gap-5">
      <header class="flex-between">
        <div>
          <h1 class="text-xl font-bold tracking-tight text-ui-text">扩展设置中心</h1>
          <p class="text-xs text-ui-text-secondary mt-0.5">统一管理外观皮肤、模型路由与推理参数</p>
        </div>
        <Button variant="primary" icon="i-lucide-save" @click="saveSettings">保存配置</Button>
      </header>

      <Card title="外观与皮肤" icon="i-lucide-palette">
        <div class="flex-between gap-4">
          <span class="text-xs text-ui-text-secondary">强调色主题（实时同步 Teleport 与阴影浮层）</span>
          <SegmentedControl
            :model-value="skin"
            :options="skinOptions"
            size="sm"
            @update:model-value="handleSkinChange"
          />
        </div>
      </Card>

      <Card title="AI 接口与参数" icon="i-lucide-cpu">
        <div class="flex flex-col gap-3.5">
          <div class="flex flex-col gap-1.5">
            <label class="text-xs font-medium text-ui-text">API Base URL</label>
            <Input v-model="endpoint" icon="i-lucide-globe" placeholder="https://api.openai.com/v1" clearable />
          </div>

          <div class="flex flex-col gap-1.5">
            <label class="text-xs font-medium text-ui-text">默认模型</label>
            <Select v-model="model" :options="modelOptions" placeholder="选择推理模型" />
          </div>

          <div class="flex flex-col gap-2">
            <div class="flex-between text-xs">
              <span class="font-medium text-ui-text">采样温度 (Temperature)</span>
              <span class="font-mono text-ui-accent">{{ temperature[0]?.toFixed(1) }}</span>
            </div>
            <Slider v-model="temperature" :min="0" :max="2" :step="0.1" />
          </div>

          <div class="flex-between pt-1">
            <span class="text-xs font-medium text-ui-text">启用流式响应 (Stream)</span>
            <Switch v-model="streamEnabled" />
          </div>
        </div>
      </Card>

      <Toast :show="saved" message="配置已保存并同步" type="success" />
    </div>
  </div>
</template>
```
