<script lang="ts" setup>
import { computed, watch } from 'vue';
import { useEventListener } from '@vueuse/core';

export interface LightboxItem {
  url: string;
  name?: string;
}

const props = withDefaults(
  defineProps<{
    open: boolean;
    images: LightboxItem[];
    index?: number;
  }>(),
  {
    index: 0,
  },
);

const emit = defineEmits<{
  (e: 'update:open', value: boolean): void;
  (e: 'update:index', value: number): void;
}>();

const safeIndex = computed(() => {
  if (!props.images.length) return 0;
  return Math.max(0, Math.min(props.images.length - 1, props.index));
});

const current = computed<LightboxItem | null>(() => props.images[safeIndex.value] ?? null);
const hasMultiple = computed(() => props.images.length > 1);

function close() {
  emit('update:open', false);
}

function step(delta: -1 | 1) {
  if (!props.images.length) return;
  const next = (safeIndex.value + delta + props.images.length) % props.images.length;
  emit('update:index', next);
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen && !props.images.length) close();
  },
);

useEventListener(window, 'keydown', (e: KeyboardEvent) => {
  if (!props.open) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    close();
  } else if (e.key === 'ArrowLeft' && hasMultiple.value) {
    e.preventDefault();
    step(-1);
  } else if (e.key === 'ArrowRight' && hasMultiple.value) {
    e.preventDefault();
    step(1);
  }
});
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open && current"
      class="fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-black/84 p-5 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      @click.self="close"
    >
      <!-- Top Bar -->
      <div class="mb-3 flex w-full max-w-6xl items-center justify-between gap-3 text-white">
        <div class="flex min-w-0 items-center gap-2.5">
          <span
            v-if="hasMultiple"
            class="shrink-0 rounded-full bg-white/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums"
          >
            {{ safeIndex + 1 }} / {{ images.length }}
          </span>
          <span class="truncate text-sm font-medium">{{ current.name || '图片预览' }}</span>
        </div>

        <div class="flex shrink-0 items-center gap-2">
          <a
            :href="current.url"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex h-8 items-center gap-1.5 rounded-xl bg-white/15 px-3 text-xs font-medium text-white transition-colors hover:bg-white/25"
          >
            <i class="i-lucide-external-link h-3.5 w-3.5" />
            <span>新标签打开原图</span>
          </a>
          <button
            type="button"
            class="flex h-8 w-8 items-center justify-center rounded-xl bg-white/15 text-white transition-colors hover:bg-white/25"
            aria-label="关闭预览"
            @click="close"
          >
            <i class="i-lucide-x h-4 w-4" />
          </button>
        </div>
      </div>

      <!-- Image Stage -->
      <div class="relative flex max-h-[82vh] w-full max-w-6xl flex-1 items-center justify-center" @click.self="close">
        <button
          v-if="hasMultiple"
          type="button"
          class="absolute left-2 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-sm transition-colors hover:bg-black/70"
          aria-label="上一张"
          @click.stop="step(-1)"
        >
          <i class="i-lucide-chevron-left h-5 w-5" />
        </button>

        <img
          :src="current.url"
          :alt="current.name || '预览图片'"
          class="max-h-[82vh] max-w-[90vw] rounded-2xl object-contain shadow-2xl ring-1 ring-white/10"
        />

        <button
          v-if="hasMultiple"
          type="button"
          class="absolute right-2 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-sm transition-colors hover:bg-black/70"
          aria-label="下一张"
          @click.stop="step(1)"
        >
          <i class="i-lucide-chevron-right h-5 w-5" />
        </button>
      </div>
    </div>
  </Teleport>
</template>
