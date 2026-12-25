import { computed, onUnmounted, ref } from 'vue';
import { roundHours } from '@/services/aitop/hours';

const TIMER_STORAGE_KEY = 'aitop-board-focus-timer-v1';

interface PersistedTimer {
  objectId: string;
  startedAt: number | null;
  accumulatedSec: number;
}

function readTimer(): PersistedTimer | null {
  try {
    const raw = localStorage.getItem(TIMER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedTimer;
    if (!parsed?.objectId) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeTimer(state: PersistedTimer | null) {
  try {
    if (!state) localStorage.removeItem(TIMER_STORAGE_KEY);
    else localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(state));
  } catch {}
}

/**
 * #1 Lightweight persistent Focus Timer for the Now Focus Card.
 * Survives tab refresh/close; converts elapsed focus time cleanly to 0.1h man-hour increments
 * via services/aitop/hours.ts (single source of truth).
 */
export function useFocusTimer() {
  const timerState = ref<PersistedTimer | null>(readTimer());
  const nowMs = ref(Date.now());

  const tick = setInterval(() => {
    if (timerState.value?.startedAt) {
      nowMs.value = Date.now();
    }
  }, 1000);
  onUnmounted(() => clearInterval(tick));

  const activeObjectId = computed(() => timerState.value?.objectId ?? null);
  const isRunning = computed(() => Boolean(timerState.value?.startedAt));

  const elapsedSec = computed(() => {
    const s = timerState.value;
    if (!s) return 0;
    const live = s.startedAt ? Math.max(0, Math.floor((nowMs.value - s.startedAt) / 1000)) : 0;
    return s.accumulatedSec + live;
  });

  const formattedElapsed = computed(() => {
    const total = elapsedSec.value;
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  });

  /** Rounded to 0.1h step via roundHours (minimum 0.1h once >= 3 minutes elapsed) */
  const suggestedHours = computed(() => {
    const mins = elapsedSec.value / 60;
    if (mins < 3) return 0;
    return Math.max(0.1, roundHours(mins / 60));
  });

  function start(objectId: string) {
    nowMs.value = Date.now();
    if (timerState.value && timerState.value.objectId === objectId) {
      if (!timerState.value.startedAt) {
        timerState.value = { ...timerState.value, startedAt: nowMs.value };
        writeTimer(timerState.value);
      }
      return;
    }
    timerState.value = { objectId, startedAt: nowMs.value, accumulatedSec: 0 };
    writeTimer(timerState.value);
  }

  function pause() {
    const s = timerState.value;
    if (!s || !s.startedAt) return;
    nowMs.value = Date.now();
    const live = Math.max(0, Math.floor((nowMs.value - s.startedAt) / 1000));
    timerState.value = {
      objectId: s.objectId,
      startedAt: null,
      accumulatedSec: s.accumulatedSec + live,
    };
    writeTimer(timerState.value);
  }

  function stopAndCollect(): { objectId: string; hours: number; minutes: number } | null {
    const s = timerState.value;
    if (!s) return null;
    nowMs.value = Date.now();
    const live = s.startedAt ? Math.max(0, Math.floor((nowMs.value - s.startedAt) / 1000)) : 0;
    const totalSec = s.accumulatedSec + live;
    const minutes = Math.round(totalSec / 60);
    const hours = Math.max(0.1, roundHours(totalSec / 3600));
    const objectId = s.objectId;
    timerState.value = null;
    writeTimer(null);
    return { objectId, hours, minutes };
  }

  function reset() {
    timerState.value = null;
    writeTimer(null);
  }

  return {
    activeObjectId,
    isRunning,
    elapsedSec,
    formattedElapsed,
    suggestedHours,
    start,
    pause,
    stopAndCollect,
    reset,
  };
}
