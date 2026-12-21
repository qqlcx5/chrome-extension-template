<script lang="ts" setup>
import { computed } from 'vue';
import { cn } from '@/utils/cn';

interface Props {
  show?: boolean;
  message?: string;
  icon?: string;
  type?: 'success' | 'info' | 'warning' | 'error';
  class?: string;
}

const props = withDefaults(defineProps<Props>(), {
  show: false,
  type: 'success',
});

const defaultIcons = {
  success: 'i-lucide-check-circle-2',
  info: 'i-lucide-info',
  warning: 'i-lucide-alert-triangle',
  error: 'i-lucide-alert-circle',
};

const iconColors = {
  success: 'text-apple-green',
  info: 'text-apple-blue',
  warning: 'text-apple-orange',
  error: 'text-apple-red',
};

const resolvedIcon = computed(() => props.icon || defaultIcons[props.type]);
</script>

<template>
  <Transition
    enter-active-class="transition-[opacity,transform] duration-[220ms] ease-[var(--motion-ease-spring)]"
    enter-from-class="opacity-0 -translate-y-2.5 scale-95"
    enter-to-class="opacity-100 translate-y-0 scale-100"
    leave-active-class="transition-[opacity,transform] duration-[140ms] ease-[var(--motion-ease-in)]"
    leave-from-class="opacity-100 translate-y-0 scale-100"
    leave-to-class="opacity-0 -translate-y-2 scale-96"
  >
    <div
      v-if="show"
      role="status"
      aria-live="polite"
      :class="cn('fixed top-3 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-neutral-900/92 dark:bg-white/92 text-white dark:text-neutral-900 shadow-[0_8px_24px_rgba(0,0,0,0.22)] backdrop-blur-xl text-xs font-medium select-none pointer-events-none whitespace-nowrap', $props.class)"
    >
      <Transition name="motion-icon" mode="out-in">
        <i :key="`${type}-${resolvedIcon}`" :class="[resolvedIcon, iconColors[type]]" class="text-sm shrink-0" />
      </Transition>
      <span>{{ message }}</span>
    </div>
  </Transition>
</template>
