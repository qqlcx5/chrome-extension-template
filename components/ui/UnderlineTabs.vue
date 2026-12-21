<script lang="ts" setup>
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue';

export interface UnderlineTabOption {
  value: string;
  label: string;
  icon?: string;
}

const props = defineProps<{
  modelValue: string;
  options: UnderlineTabOption[];
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', v: string): void;
}>();

const navRef = ref<HTMLElement | null>(null);
const bar = ref<{ x: number; w: number } | null>(null);
const animateBar = ref(false);
let ro: ResizeObserver | null = null;
let rafId: number | null = null;

function measure(enableAnim = false) {
  if (rafId !== null) cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(() => {
    rafId = null;
    const root = navRef.value;
    if (!root) return;
    const active = root.querySelector<HTMLElement>('[data-active="true"]');
    if (!active) {
      bar.value = null;
      return;
    }
    const next = { x: active.offsetLeft + 6, w: Math.max(12, active.offsetWidth - 12) };
    animateBar.value = enableAnim && bar.value !== null;
    bar.value = next;
  });
}

watch(
  () => [props.modelValue, props.options.length],
  async () => {
    await nextTick();
    measure(true);
  },
  { flush: 'post' },
);

onMounted(() => {
  nextTick(() => measure(false));
  if (typeof ResizeObserver !== 'undefined' && navRef.value) {
    ro = new ResizeObserver(() => measure(false));
    ro.observe(navRef.value);
  }
});

onUnmounted(() => {
  if (rafId !== null) cancelAnimationFrame(rafId);
  ro?.disconnect();
});
</script>

<template>
  <div
    ref="navRef"
    role="tablist"
    class="relative inline-flex items-center gap-0.5 select-none max-w-full overflow-x-auto apple-scroll-fade-x"
  >
    <button
      v-for="opt in options"
      :key="opt.value"
      type="button"
      role="tab"
      :aria-selected="modelValue === opt.value"
      :data-active="modelValue === opt.value ? 'true' : 'false'"
      class="relative px-2.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-transparent border-0 cursor-pointer transition-[color,background-color] duration-[140ms] ease-[var(--motion-ease-standard)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue/40"
      :class="
        modelValue === opt.value
          ? 'text-neutral-900 dark:text-white font-semibold'
          : 'text-neutral-500 dark:text-slate-400 hover:text-neutral-800 dark:hover:text-slate-200 hover:bg-black/[0.03] dark:hover:bg-white/[0.04]'
      "
      @click="emit('update:modelValue', opt.value)"
    >
      <span
        v-if="opt.icon"
        :class="[opt.icon, modelValue === opt.value ? 'text-indigo-500 dark:text-indigo-400' : 'opacity-70']"
        class="w-3.5 h-3.5 shrink-0 transition-colors duration-[140ms]"
      />
      <span>{{ opt.label }}</span>
    </button>

    <!-- Razor-thin spring sliding underline -->
    <span
      v-if="bar"
      aria-hidden="true"
      class="pointer-events-none absolute bottom-0 left-0 h-[2px] rounded-full bg-indigo-500 dark:bg-indigo-400"
      :style="{
        width: `${bar.w}px`,
        transform: `translate3d(${bar.x}px, 0, 0)`,
        transition: animateBar
          ? 'transform var(--motion-dur-base) var(--motion-ease-spring), width var(--motion-dur-base) var(--motion-ease-spring)'
          : 'none',
      }"
    />
  </div>
</template>
