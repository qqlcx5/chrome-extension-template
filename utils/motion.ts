import { onUnmounted, ref, watch, type Ref } from 'vue';

/**
 * Checks whether the user currently prefers reduced motion.
 */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Interruptible ease-out cubic number tween for Hero KPI readouts.
 * Respects prefers-reduced-motion (jumps immediately when reduced).
 */
export function useAnimatedNumber(
  source: Ref<number> | (() => number),
  options: { duration?: number } = {},
): Ref<number> {
  const duration = options.duration ?? 240;
  const getVal = typeof source === 'function' ? source : () => source.value;
  const displayed = ref<number>(getVal());
  let rafId: number | null = null;

  const stop = () => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  };

  watch(getVal, (nextVal, prevVal) => {
    stop();
    if (!Number.isFinite(nextVal)) {
      displayed.value = 0;
      return;
    }
    if (
      !Number.isFinite(prevVal) ||
      prefersReducedMotion() ||
      Math.abs(nextVal - displayed.value) < 0.0001
    ) {
      displayed.value = nextVal;
      return;
    }

    const from = displayed.value;
    const delta = nextVal - from;
    const start = performance.now();

    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      // Ease-out cubic: fast start, gentle Apple settle
      const eased = 1 - Math.pow(1 - t, 3);
      displayed.value = from + delta * eased;
      if (t < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        displayed.value = nextVal;
        rafId = null;
      }
    };

    rafId = requestAnimationFrame(step);
  });

  onUnmounted(stop);
  return displayed;
}
