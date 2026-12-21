<script lang="ts" setup>
import { computed } from 'vue';

const props = withDefaults(
  defineProps<{
    /** 实际值 */
    value: number;
    /** 基准线（如基线、节拍、安全线），0 表示不画 */
    marker?: number;
    /** 轴上限，缺省按 value / marker 自动放大 */
    max?: number;
    tone?: 'ok' | 'warn' | 'bad';
    isDark?: boolean;
  }>(),
  {
    marker: 0,
    max: 0,
    tone: 'ok',
    isDark: true,
  },
);

const axisMax = computed(() => {
  const m = props.max > 0 ? props.max : Math.max(props.value, props.marker) * 1.25;
  return m > 0 ? m : 1;
});

const fillPct = computed(() => Math.min(100, (Math.max(0, props.value) / axisMax.value) * 100));
const markerPct = computed(() =>
  props.marker > 0 ? Math.min(100, (props.marker / axisMax.value) * 100) : -1,
);

const fillClass = computed(() =>
  props.tone === 'bad' ? 'bg-rose-500' : props.tone === 'warn' ? 'bg-amber-500' : 'bg-emerald-500',
);
</script>

<template>
  <div
    class="relative h-2 w-full rounded-full"
    :class="isDark ? 'bg-white/10' : 'bg-slate-200'"
  >
    <div class="h-full w-full rounded-full overflow-hidden">
      <div
        class="h-full w-full rounded-full origin-left transition-[transform,background-color] duration-[320ms] ease-[var(--motion-ease-out)]"
        :class="fillClass"
        :style="{ transform: `scaleX(${fillPct / 100})` }"
      />
    </div>
    <span
      v-if="markerPct >= 0"
      class="absolute -top-1 bottom-[-4px] w-0.5 rounded-full transition-[left] duration-[320ms] ease-[var(--motion-ease-out)]"
      :class="isDark ? 'bg-white/85' : 'bg-slate-600'"
      :style="{ left: `calc(${markerPct}% - 1px)` }"
    />
  </div>
</template>
