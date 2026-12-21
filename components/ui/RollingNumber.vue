<script lang="ts" setup>
import { computed } from 'vue';

/**
 * Zero-dependency NumberFlow-inspired rolling odometer digit display.
 * Each numeric digit (0-9) rolls vertically on a GPU compositor track;
 * non-digit characters ($, ¥, ., ,, -) stay crisp in place.
 * Automatically renders statically when prefers-reduced-motion: reduce is active.
 */
const props = defineProps<{
  value: string;
}>();

interface Token {
  key: string;
  char: string;
  digit: number | null;
}

const tokens = computed<Token[]>(() => {
  const chars = Array.from(props.value ?? '');
  // Key digits from the right so inserting a leading digit (99 -> 100) keeps existing columns anchored
  const len = chars.length;
  return chars.map((ch, idx) => {
    const code = ch.charCodeAt(0);
    const isDigit = code >= 48 && code <= 57;
    return {
      key: isDigit ? `d-${len - idx}` : `s-${idx}-${ch}`,
      char: ch,
      digit: isDigit ? code - 48 : null,
    };
  });
});

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
</script>

<template>
  <span class="inline-flex items-baseline tabular-nums leading-none" :aria-label="value">
    <template v-for="tok in tokens" :key="tok.key">
      <span
        v-if="tok.digit !== null"
        aria-hidden="true"
        class="rolling-digit-window relative inline-block overflow-hidden h-[1.15em] align-baseline"
      >
        <span
          class="rolling-digit-track flex flex-col items-center will-change-transform"
          :style="{ transform: `translate3d(0, -${tok.digit * 10}%, 0)` }"
        >
          <span v-for="d in DIGITS" :key="d" class="h-[1.15em] leading-[1.15em] flex items-center justify-center">
            {{ d }}
          </span>
        </span>
      </span>
      <span v-else aria-hidden="true" class="leading-[1.15em]">{{ tok.char }}</span>
    </template>
  </span>
</template>

<style scoped>
.rolling-digit-track {
  transition: transform 340ms var(--motion-ease-spring);
}

@media (prefers-reduced-motion: reduce) {
  .rolling-digit-track {
    transition: none;
  }
}
</style>
