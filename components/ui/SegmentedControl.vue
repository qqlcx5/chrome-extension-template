<script lang="ts" setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch, type HTMLAttributes } from 'vue';
import {
  ToggleGroupItem,
  ToggleGroupRoot,
  type ToggleGroupRootEmits,
  type ToggleGroupRootProps,
  useForwardPropsEmits,
} from 'reka-ui';
import { cn } from '@/utils/cn';

export interface SegmentOption {
  value: string;
  label: string;
  icon?: string;
}

interface Props extends /* @vue-ignore */ ToggleGroupRootProps {
  options?: SegmentOption[];
  class?: HTMLAttributes['class'];
}

const props = withDefaults(defineProps<Props>(), {
  type: 'single',
});

const emits = defineEmits<ToggleGroupRootEmits>();
const forwarded = useForwardPropsEmits(props, emits);

const rootWrapperRef = ref<HTMLElement | null>(null);
const thumbStyle = ref<{ x: number; y: number; w: number; h: number } | null>(null);
const animateThumb = ref(false);
let resizeObserver: ResizeObserver | null = null;
let rafId: number | null = null;

function measureActive(enableAnimation = false) {
  if (rafId !== null) cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(() => {
    rafId = null;
    const root = rootWrapperRef.value;
    if (!root) return;
    const activeEl = root.querySelector<HTMLElement>('[data-state="on"]');
    if (!activeEl) {
      thumbStyle.value = null;
      return;
    }
    const next = {
      x: activeEl.offsetLeft,
      y: activeEl.offsetTop,
      w: activeEl.offsetWidth,
      h: activeEl.offsetHeight,
    };
    if (next.w <= 0 || next.h <= 0) return;
    animateThumb.value = enableAnimation && thumbStyle.value !== null;
    thumbStyle.value = next;
  });
}

watch(
  () => [props.modelValue, props.options?.length],
  async () => {
    await nextTick();
    measureActive(true);
  },
  { flush: 'post' },
);

onMounted(() => {
  nextTick(() => measureActive(false));
  if (typeof ResizeObserver !== 'undefined' && rootWrapperRef.value) {
    resizeObserver = new ResizeObserver(() => measureActive(false));
    resizeObserver.observe(rootWrapperRef.value);
  }
});

onUnmounted(() => {
  if (rafId !== null) cancelAnimationFrame(rafId);
  resizeObserver?.disconnect();
});

const rootClasses = computed(() =>
  cn(
    'relative inline-flex p-[3px] rounded-[10px] bg-black/[0.05] dark:bg-white/[0.08] border border-black/[0.03] dark:border-white/[0.04] select-none w-full min-h-[34px] items-center',
    props.class,
  ),
);
</script>

<template>
  <div ref="rootWrapperRef" class="inline-flex max-w-full">
    <ToggleGroupRoot v-bind="forwarded" :class="rootClasses">
      <!-- Apple-style sliding indicator pill -->
      <span
        v-if="thumbStyle"
        aria-hidden="true"
        class="pointer-events-none absolute top-0 left-0 rounded-[7px] bg-white dark:bg-zinc-700/95 shadow-[0_1px_4px_rgba(0,0,0,0.08),0_0.5px_1px_rgba(0,0,0,0.04)] dark:shadow-[0_1px_3px_rgba(0,0,0,0.35)]"
        :style="{
          width: `${thumbStyle.w}px`,
          height: `${thumbStyle.h}px`,
          transform: `translate3d(${thumbStyle.x}px, ${thumbStyle.y}px, 0)`,
          transition: animateThumb
            ? 'transform var(--motion-dur-base) var(--motion-ease-spring), width var(--motion-dur-base) var(--motion-ease-spring)'
            : 'none',
        }"
      />

      <slot>
        <ToggleGroupItem
          v-for="opt in options"
          :key="opt.value"
          :value="opt.value"
          class="relative z-10 flex-1 h-[28px] px-2.5 rounded-[7px] text-[12px] font-medium whitespace-nowrap shrink-0 transition-[color,transform] duration-[140ms] ease-[var(--motion-ease-standard)] border-0 outline-none select-none flex items-center justify-center gap-1.5 cursor-pointer data-[state=on]:text-neutral-900 dark:data-[state=on]:text-white data-[state=on]:font-semibold data-[state=off]:text-neutral-500 dark:data-[state=off]:text-neutral-400 hover:data-[state=off]:text-neutral-800 dark:hover:data-[state=off]:text-neutral-200 active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-apple-blue/40"
          :class="!thumbStyle ? 'data-[state=on]:bg-white dark:data-[state=on]:bg-zinc-700/90 data-[state=on]:shadow-[0_1px_4px_rgba(0,0,0,0.08)]' : ''"
        >
          <i v-if="opt.icon" :class="opt.icon" class="text-xs shrink-0" />
          <span>{{ opt.label }}</span>
        </ToggleGroupItem>
      </slot>
    </ToggleGroupRoot>
  </div>
</template>
