<script lang="ts" setup>
import { ref } from 'vue';
import { Badge, Button, Input, Select, Textarea } from '@/components/ui';
import { generateAiImage } from '@/services/ai';
import { diagnoseChatError } from '../errors';

interface GalleryItem {
  id: string;
  src: string;
  prompt: string;
  revisedPrompt?: string;
  size: string;
  model: string;
  createdAt: number;
}

const emit = defineEmits<{
  (e: 'open-settings'): void;
}>();

const prompt = ref('');
const imageModel = ref('dall-e-3');
const size = ref<'1024x1024' | '1792x1024' | '1024x1792'>('1024x1024');
const selectedStyle = ref('默认');
const isGenerating = ref(false);
const errorState = ref<{ message: string; action?: 'retry' | 'open-settings' } | null>(null);
const gallery = ref<GalleryItem[]>([]);

const sizeOptions = [
  { label: '方形 1:1 (1024×1024)', value: '1024x1024' },
  { label: '横屏 16:9 (1792×1024)', value: '1792x1024' },
  { label: '竖屏 9:16 (1024×1792)', value: '1024x1792' },
];

const stylePresets = [
  { label: '默认', suffix: '' },
  { label: '写实摄影', suffix: ', ultra-detailed editorial photography, natural lighting, 8k' },
  { label: '极简插画', suffix: ', clean minimalist vector illustration, Apple design aesthetic' },
  { label: '3D 渲染', suffix: ', isometric 3D render, octane render, soft studio lighting' },
  { label: '赛博朋克', suffix: ', cyberpunk neon metropolis, cinematic lighting, high contrast' },
  { label: '水彩手绘', suffix: ', delicate watercolor painting, soft brush strokes, artistic' },
];

async function handleGenerate() {
  const base = prompt.value.trim();
  if (!base || isGenerating.value) return;

  isGenerating.value = true;
  errorState.value = null;

  const styleObj = stylePresets.find((s) => s.label === selectedStyle.value);
  const finalPrompt = `${base}${styleObj?.suffix || ''}`;

  try {
    const items = await generateAiImage({
      prompt: finalPrompt,
      model: imageModel.value.trim() || 'dall-e-3',
      size: size.value,
      n: 1,
    });

    for (const item of items) {
      const src = item.url || (item.b64Json ? `data:image/png;base64,${item.b64Json}` : '');
      if (!src) continue;
      gallery.value.unshift({
        id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        src,
        prompt: base,
        revisedPrompt: item.revisedPrompt,
        size: size.value,
        model: imageModel.value,
        createdAt: Date.now(),
      });
    }
  } catch (err: unknown) {
    const diagnosed = diagnoseChatError(err);
    errorState.value = {
      message: diagnosed.message,
      action: diagnosed.action,
    };
  } finally {
    isGenerating.value = false;
  }
}

function downloadImage(item: GalleryItem) {
  const a = document.createElement('a');
  a.href = item.src;
  a.download = `ai-art-${item.createdAt}.png`;
  a.target = '_blank';
  a.click();
}
</script>

<template>
  <div class="flex-1 flex flex-col min-h-0 p-4 gap-4 overflow-y-auto">
    <!-- Controls Card -->
    <div class="max-w-4xl w-full mx-auto rounded-2xl bg-ui-surface border border-black/[0.06] dark:border-white/[0.08] p-4 flex flex-col gap-3 shadow-xs">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <i class="i-lucide-palette text-ui-accent text-sm" />
          <span class="text-xs font-semibold">AI 图像生成 (OpenAI Compatible /images/generations)</span>
        </div>
        <Badge variant="secondary" class="font-mono text-[10px]">{{ imageModel }}</Badge>
      </div>

      <Textarea
        v-model="prompt"
        placeholder="描述你想生成的画面细节，例如：一只戴着圆框眼镜的柴犬在阳光洒满的极简书房里敲代码..."
        :rows="3"
        class="text-xs"
        @keydown.meta.enter.prevent="handleGenerate"
        @keydown.ctrl.enter.prevent="handleGenerate"
      />

      <!-- Style Presets -->
      <div class="flex items-center gap-1.5 flex-wrap">
        <span class="text-[11px] text-neutral-400 mr-1">风格:</span>
        <Button
          v-for="s in stylePresets"
          :key="s.label"
          type="button"
          :variant="selectedStyle === s.label ? 'primary' : 'neutral'"
          size="sm"
          class="h-auto px-2.5 py-1 rounded-full text-[11px] font-medium"
          :class="
            selectedStyle === s.label
              ? ''
              : 'bg-black/[0.04] dark:bg-white/[0.08] text-neutral-600 dark:text-neutral-300'
          "
          @click="selectedStyle = s.label"
        >
          {{ s.label }}
        </Button>
      </div>

      <div class="flex items-center gap-2 flex-wrap">
        <div class="flex items-center gap-1.5">
          <span class="text-[11px] text-neutral-400 whitespace-nowrap">模型:</span>
          <Input v-model="imageModel" placeholder="dall-e-3" class="w-40 text-xs font-mono" />
        </div>
        <div class="flex items-center gap-1.5">
          <span class="text-[11px] text-neutral-400 whitespace-nowrap">尺寸:</span>
          <Select v-model="size" :options="sizeOptions" class="w-48 text-xs" />
        </div>
        <div class="flex-1" />
        <Button
          variant="primary"
          size="sm"
          :loading="isGenerating"
          :disabled="!prompt.trim() || isGenerating"
          icon="i-lucide-sparkles"
          @click="handleGenerate"
        >
          {{ isGenerating ? '正在绘制...' : '生成图像' }}
        </Button>
      </div>

      <!-- Error Banner -->
      <div
        v-if="errorState"
        class="rounded-xl border border-red-500/30 bg-red-500/[0.06] px-3 py-2 text-xs text-red-600 dark:text-red-400 flex items-center justify-between gap-2"
      >
        <span>{{ errorState.message }}</span>
        <div class="flex items-center gap-1.5 shrink-0">
          <Button
            v-if="errorState.action === 'open-settings'"
            variant="secondary"
            size="sm"
            @click="emit('open-settings')"
          >
            前往设置
          </Button>
          <Button variant="neutral" size="sm" @click="handleGenerate">重试</Button>
        </div>
      </div>
    </div>

    <!-- Gallery Grid -->
    <div v-if="gallery.length > 0" class="max-w-4xl w-full mx-auto grid grid-cols-1 md:grid-cols-2 gap-4">
      <div
        v-for="item in gallery"
        :key="item.id"
        class="rounded-2xl bg-ui-surface border border-black/[0.06] dark:border-white/[0.08] overflow-hidden shadow-xs flex flex-col"
      >
        <img :src="item.src" :alt="item.prompt" class="w-full aspect-square object-cover bg-black/5" />
        <div class="p-3 flex flex-col gap-1.5">
          <p class="m-0 text-xs text-neutral-800 dark:text-neutral-200 line-clamp-2">{{ item.prompt }}</p>
          <div class="flex items-center justify-between pt-1 text-[11px] text-neutral-400">
            <span class="font-mono">{{ item.model }} · {{ item.size }}</span>
            <Button variant="secondary" size="sm" icon="i-lucide-download" @click="downloadImage(item)">
              下载 PNG
            </Button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
