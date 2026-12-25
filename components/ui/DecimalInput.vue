<script lang="ts" setup>
import { computed, ref, watch, type HTMLAttributes } from 'vue';
import { cn } from '@/utils/cn';

interface Props {
  modelValue?: number | string | null;
  min?: number;
  max?: number;
  /** 常规步进，默认 0.1 */
  step?: number;
  /** 按住 Shift 点击或方向键时的快速步进，默认 1 */
  shiftStep?: number;
  /** 保留小数位数，默认 1 位 */
  precision?: number;
  size?: 'xs' | 'sm' | 'md';
  showSteppers?: boolean;
  showUnit?: boolean;
  unit?: string;
  highlightNonZero?: boolean;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  title?: string;
  class?: HTMLAttributes['class'];
  inputClass?: HTMLAttributes['class'];
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: 0,
  min: 0,
  max: 9999,
  step: 0.1,
  shiftStep: 1,
  precision: 1,
  size: 'sm',
  showSteppers: true,
  showUnit: false,
  unit: '',
  highlightNonZero: false,
  disabled: false,
  placeholder: '0',
});

const emit = defineEmits<{
  (e: 'update:modelValue', value: number): void;
  (e: 'commit', value: number): void;
}>();

const factor = computed(() => Math.pow(10, props.precision));

function roundVal(n: number): number {
  return Math.round(n * factor.value) / factor.value;
}

function clampAndRound(n: number): number {
  return roundVal(Math.max(props.min, Math.min(props.max, n)));
}

function numericValue(val: number | string | null | undefined): number {
  const n = typeof val === 'number' ? val : parseFloat(String(val ?? ''));
  return Number.isFinite(n) ? clampAndRound(n) : props.min;
}

function formatDisplay(n: number): string {
  const r = roundVal(n);
  return Object.is(r, -0) ? '0' : String(r);
}

const inputRef = ref<HTMLInputElement | null>(null);
const focused = ref(false);
const draft = ref(formatDisplay(numericValue(props.modelValue)));
const snapshot = ref(numericValue(props.modelValue));

watch(
  () => props.modelValue,
  (val) => {
    if (focused.value) return;
    draft.value = formatDisplay(numericValue(val));
  },
);

const currentNum = computed(() => numericValue(props.modelValue));
const isNonZero = computed(() => props.highlightNonZero && currentNum.value > 0);
const canDecrement = computed(() => !props.disabled && currentNum.value > props.min);
const canIncrement = computed(() => !props.disabled && currentNum.value < props.max);

function onFocus(e: FocusEvent) {
  focused.value = true;
  snapshot.value = currentNum.value;
  const el = e.target as HTMLInputElement;
  requestAnimationFrame(() => el.select());
}

function onInput(e: Event) {
  const el = e.target as HTMLInputElement;
  // 兼容中文输入法全角句号/逗号误触
  let cleaned = el.value.replace(/。|，|,/g, '.').replace(/[^\d.]/g, '');
  const firstDot = cleaned.indexOf('.');
  if (firstDot !== -1) {
    cleaned = cleaned.slice(0, firstDot + 1) + cleaned.slice(firstDot + 1).replace(/\./g, '');
    const decimals = cleaned.slice(firstDot + 1);
    if (decimals.length > props.precision) {
      cleaned = cleaned.slice(0, firstDot + 1 + props.precision);
    }
  }
  if (cleaned !== el.value) el.value = cleaned;
  draft.value = cleaned;

  if (cleaned !== '' && !cleaned.endsWith('.')) {
    const parsed = parseFloat(cleaned);
    if (Number.isFinite(parsed)) {
      emit('update:modelValue', clampAndRound(parsed));
    }
  }
}

function commitDraft() {
  focused.value = false;
  const raw = draft.value.trim();
  const parsed = raw === '' || raw === '.' ? props.min : parseFloat(raw);
  const next = Number.isFinite(parsed) ? clampAndRound(parsed) : snapshot.value;
  draft.value = formatDisplay(next);
  emit('update:modelValue', next);
  emit('commit', next);
}

function stepBy(delta: number) {
  if (props.disabled) return;
  const base = focused.value && draft.value !== '' && !draft.value.endsWith('.')
    ? parseFloat(draft.value)
    : currentNum.value;
  const next = clampAndRound((Number.isFinite(base) ? base : 0) + delta);
  draft.value = formatDisplay(next);
  emit('update:modelValue', next);
  emit('commit', next);
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter') {
    e.preventDefault();
    inputRef.value?.blur();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    draft.value = formatDisplay(snapshot.value);
    emit('update:modelValue', snapshot.value);
    focused.value = false;
    inputRef.value?.blur();
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    stepBy(e.shiftKey ? props.shiftStep : props.step);
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    stepBy(-(e.shiftKey ? props.shiftStep : props.step));
  }
}

const rootClasses = computed(() =>
  cn(
    'inline-flex shrink-0 items-center overflow-hidden rounded-lg border border-black/[0.08] bg-white/90 transition-all duration-150 dark:border-white/[0.12] dark:bg-white/[0.06]',
    'focus-within:border-apple-blue focus-within:bg-white focus-within:ring-2 focus-within:ring-apple-blue/20 dark:focus-within:bg-zinc-900',
    props.size === 'xs' && 'h-5',
    props.size === 'sm' && 'h-6.5',
    props.size === 'md' && 'h-8 rounded-xl',
    props.disabled && 'pointer-events-none opacity-45',
    props.class,
  ),
);

const btnClasses = computed(() =>
  cn(
    'flex h-full shrink-0 items-center justify-center border-0 bg-transparent text-neutral-500 transition-colors cursor-pointer',
    'hover:bg-black/[0.05] hover:text-apple-blue disabled:cursor-not-allowed disabled:opacity-30 dark:text-neutral-400 dark:hover:bg-white/[0.08] dark:hover:text-[#5ac8fa]',
    props.size === 'xs' && 'w-4.5',
    props.size === 'sm' && 'w-5.5',
    props.size === 'md' && 'w-7',
  ),
);

const fieldClasses = computed(() =>
  cn(
    'h-full border-0 bg-transparent text-center font-mono font-semibold tabular-nums outline-none placeholder:text-neutral-300 dark:placeholder:text-neutral-600',
    props.size === 'xs' && 'w-8 px-0.5 text-[10.5px]',
    props.size === 'sm' && 'w-10 px-1 text-[11.5px]',
    props.size === 'md' && 'w-12 px-1.5 text-[12.5px]',
    isNonZero.value ? 'text-apple-blue dark:text-[#5ac8fa]' : 'text-neutral-700 dark:text-neutral-300',
    props.inputClass,
  ),
);
</script>

<template>
  <div
    :class="rootClasses"
    :title="title || `范围 ${min}–${max}${unit}（步进 ${step}${unit}，按住 Shift 步进 ${shiftStep}${unit}）`"
    @click.stop
  >
    <button
      v-if="showSteppers"
      type="button"
      tabindex="-1"
      :disabled="!canDecrement"
      :class="btnClasses"
      :aria-label="`减少 ${step}${unit}`"
      @mousedown.prevent
      @click="stepBy($event.shiftKey ? -shiftStep : -step)"
    >
      <i class="i-lucide-minus" :class="size === 'xs' ? 'h-2.5 w-2.5' : 'h-3 w-3'" />
    </button>

    <input
      ref="inputRef"
      :value="draft"
      type="text"
      inputmode="decimal"
      :placeholder="placeholder"
      :disabled="disabled"
      :aria-label="ariaLabel || '数值'"
      :class="fieldClasses"
      @focus="onFocus"
      @input="onInput"
      @blur="commitDraft"
      @keydown="onKeydown"
    />

    <span
      v-if="showUnit && unit"
      class="shrink-0 select-none font-mono text-neutral-400 dark:text-neutral-500"
      :class="[
        showSteppers ? 'pr-0.5' : 'pr-1.5',
        size === 'xs' ? 'text-[9.5px]' : 'text-[10.5px]',
      ]"
    >
      {{ unit }}
    </span>

    <button
      v-if="showSteppers"
      type="button"
      tabindex="-1"
      :disabled="!canIncrement"
      :class="btnClasses"
      :aria-label="`增加 ${step}${unit}`"
      @mousedown.prevent
      @click="stepBy($event.shiftKey ? shiftStep : step)"
    >
      <i class="i-lucide-plus" :class="size === 'xs' ? 'h-2.5 w-2.5' : 'h-3 w-3'" />
    </button>
  </div>
</template>
