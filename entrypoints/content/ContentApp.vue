<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { sendToBackground } from '@/utils/messaging';
import { browser } from 'wxt/browser';
import type { QoderDashboardData } from '@/types/qoder';

const isQoderSite = window.location.hostname === 'qoder.com' || window.location.hostname.endsWith('.qoder.com');
const enabled = ref(false);
const dashboard = ref<QoderDashboardData | null>(null);
const budgetPaceMode = ref<'eco' | 'balanced' | 'sprint'>('balanced');
const customDailyBudget = ref(0);
const loading = ref(false);
const justRefreshed = ref(false);
const showMiniCard = ref(false);
const toastMsg = ref('');

// Floating Edge Dock 状态
const DOCK_THRESHOLD = 32;
const STORAGE_KEY = 'qoder_floating_dock_pos';
const capsuleRef = ref<HTMLElement | null>(null);
const pos = ref({ x: window.innerWidth - 240, y: 140, isDocked: true, dockSide: 'right' as 'left' | 'right', topPercent: 0.2 });
const isCollapsed = ref(true);
const isDragging = ref(false);
let dragMoved = false;
let startPtr = { x: 0, y: 0, boxX: 0, boxY: 0 };
let lastPtr = { x: 0, y: 0, t: 0 };
let velocity = { vx: 0, vy: 0 }; // px/ms for Apple Fluid Interfaces velocity projection
let collapseTimer: ReturnType<typeof setTimeout> | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let refreshDoneTimer: ReturnType<typeof setTimeout> | null = null;
let dragRafId: number | null = null;
let pendingDragPos: { x: number; y: number } | null = null;

const isBusy = computed(() => loading.value || Boolean(toastMsg.value) || showMiniCard.value);

const personalRemainingPct = computed(() => {
  const kpi = dashboard.value?.kpi;
  if (!kpi || kpi.limitCredits <= 0) return 0;
  return Math.max(0, Math.min(100, 100 - kpi.usagePercentage));
});

const orgPoolRemainingPct = computed(() => {
  const pool = dashboard.value?.kpi.orgPool;
  if (!pool) return personalRemainingPct.value;
  return Math.max(0, Math.min(100, 100 - pool.usage_percentage));
});

const dailyBudgetTarget = computed(() => {
  if (customDailyBudget.value > 0) return customDailyBudget.value;
  const base = dashboard.value?.kpi.remainingDailyAvg ?? 0;
  const factor = budgetPaceMode.value === 'eco' ? 0.7 : budgetPaceMode.value === 'sprint' ? 1.3 : 1;
  return base * factor;
});

const todaySafeRemaining = computed(() => {
  const target = dailyBudgetTarget.value;
  if (target <= 0) return null;
  return target - (dashboard.value?.kpi.todayCredits ?? 0);
});

const safeRemainingTone = computed(() => {
  const rem = todaySafeRemaining.value;
  const target = dailyBudgetTarget.value;
  if (rem === null || target <= 0) return 'text-indigo-300';
  if (rem < 0) return 'text-rose-400';
  if (rem / target < 0.2) return 'text-amber-400';
  return 'text-emerald-400';
});

function showToast(msg: string) {
  if (toastTimer) clearTimeout(toastTimer);
  toastMsg.value = msg;
  isCollapsed.value = false;
  toastTimer = setTimeout(() => {
    toastMsg.value = '';
    toastTimer = null;
    scheduleCollapse(700);
  }, 2200);
}

function scheduleCollapse(delay = 700) {
  if (collapseTimer) clearTimeout(collapseTimer);
  if (!pos.value.isDocked || isBusy.value || isDragging.value) return;
  collapseTimer = setTimeout(() => {
    if (!isBusy.value && !isDragging.value && pos.value.isDocked) {
      isCollapsed.value = true;
    }
  }, delay);
}

function cancelCollapse() {
  if (collapseTimer) clearTimeout(collapseTimer);
  isCollapsed.value = false;
}

function onPointerDown(e: PointerEvent) {
  if ((e.target as HTMLElement)?.closest('button')) return;
  const el = capsuleRef.value;
  if (!el) return;
  el.setPointerCapture(e.pointerId);
  isDragging.value = true;
  dragMoved = false;
  startPtr = { x: e.clientX, y: e.clientY, boxX: pos.value.x, boxY: pos.value.y };
  lastPtr = { x: e.clientX, y: e.clientY, t: performance.now() };
  velocity = { vx: 0, vy: 0 };
  cancelCollapse();
}

function onPointerMove(e: PointerEvent) {
  if (!isDragging.value) return;
  const now = performance.now();
  const dt = Math.max(1, now - lastPtr.t);
  const instVx = (e.clientX - lastPtr.x) / dt;
  const instVy = (e.clientY - lastPtr.y) / dt;
  velocity.vx = velocity.vx * 0.35 + instVx * 0.65;
  velocity.vy = velocity.vy * 0.35 + instVy * 0.65;
  lastPtr = { x: e.clientX, y: e.clientY, t: now };

  const dx = e.clientX - startPtr.x;
  const dy = e.clientY - startPtr.y;
  if (Math.hypot(dx, dy) > 5) dragMoved = true;
  const w = capsuleRef.value?.offsetWidth || 220;
  const h = capsuleRef.value?.offsetHeight || 40;
  pendingDragPos = {
    x: Math.max(0, Math.min(window.innerWidth - w, startPtr.boxX + dx)),
    y: Math.max(8, Math.min(window.innerHeight - h - 8, startPtr.boxY + dy)),
  };
  if (dragRafId === null) {
    dragRafId = requestAnimationFrame(() => {
      dragRafId = null;
      if (pendingDragPos) {
        pos.value.x = pendingDragPos.x;
        pos.value.y = pendingDragPos.y;
      }
    });
  }
}

async function onPointerUp(e: PointerEvent) {
  if (!isDragging.value) return;
  if (dragRafId !== null) {
    cancelAnimationFrame(dragRafId);
    dragRafId = null;
  }
  if (pendingDragPos) {
    pos.value.x = pendingDragPos.x;
    pos.value.y = pendingDragPos.y;
    pendingDragPos = null;
  }
  isDragging.value = false;
  try {
    capsuleRef.value?.releasePointerCapture(e.pointerId);
  } catch {}

  const w = capsuleRef.value?.offsetWidth || 220;
  const h = capsuleRef.value?.offsetHeight || 40;

  // Apple WWDC Fluid Interfaces: Velocity Projection (project resting point from release momentum)
  const projectedX = pos.value.x + velocity.vx * 140;
  const projectedY = Math.max(8, Math.min(window.innerHeight - h - 8, pos.value.y + velocity.vy * 90));
  const distLeft = projectedX;
  const distRight = window.innerWidth - (projectedX + w);

  pos.value.y = projectedY;
  if (distLeft <= DOCK_THRESHOLD || velocity.vx < -0.55) {
    pos.value.x = 0;
    pos.value.isDocked = true;
    pos.value.dockSide = 'left';
  } else if (distRight <= DOCK_THRESHOLD || velocity.vx > 0.55) {
    pos.value.x = window.innerWidth - w;
    pos.value.isDocked = true;
    pos.value.dockSide = 'right';
  } else {
    pos.value.x = Math.max(8, Math.min(window.innerWidth - w - 8, projectedX));
    pos.value.isDocked = false;
  }

  pos.value.topPercent = pos.value.y / Math.max(1, window.innerHeight);
  await browser.storage.local.set({ [STORAGE_KEY]: { ...pos.value } });
  if (pos.value.isDocked) scheduleCollapse(700);
}

function onClickCapture(e: MouseEvent) {
  if (dragMoved) {
    e.stopImmediatePropagation();
    e.preventDefault();
    dragMoved = false;
  }
}

async function refreshUsage() {
  if (loading.value) return;
  loading.value = true;
  cancelCollapse();
  try {
    const res = await sendToBackground('qoder-fetch-dashboard', { range: '7d', includeHeatmap: true });
    if (res?.success && res.data) {
      dashboard.value = res.data;
      if (refreshDoneTimer) clearTimeout(refreshDoneTimer);
      justRefreshed.value = true;
      refreshDoneTimer = setTimeout(() => {
        justRefreshed.value = false;
        refreshDoneTimer = null;
      }, 1000);
      showToast(
        `今日 ${Math.round(res.data.kpi.todayCredits)} · 有效余 ${Math.round(res.data.kpi.effectiveRemainingCredits ?? res.data.kpi.remainingCredits)}`,
      );
    } else {
      showToast(res?.error || '刷新失败，可点看板重登');
    }
  } catch {
    showToast('刷新失败，可点看板重登');
  } finally {
    loading.value = false;
  }
}

function openFullDashboard() {
  sendToBackground('qoder-open-dashboard', { section: 'top' });
}

const capsuleTransform = computed(() => {
  const baseX = pos.value.x;
  const baseY = pos.value.y;
  if (isDragging.value) {
    return `translate3d(${baseX}px, ${baseY}px, 0) scale(1.03)`;
  }
  if (!pos.value.isDocked || !isCollapsed.value || isBusy.value) {
    return `translate3d(${baseX}px, ${baseY}px, 0) scale(1)`;
  }
  const offset = pos.value.dockSide === 'right' ? 'calc(100% - 28px)' : 'calc(-100% + 28px)';
  return `translate3d(${baseX}px, ${baseY}px, 0) translateX(${offset}) scale(1)`;
});

let resizeTimer: ReturnType<typeof setTimeout> | null = null;
function handleResize() {
  if (resizeTimer) clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const w = capsuleRef.value?.offsetWidth || 220;
    const h = capsuleRef.value?.offsetHeight || 40;
    if (pos.value.isDocked) {
      pos.value.x = pos.value.dockSide === 'right' ? window.innerWidth - w : 0;
      pos.value.y = Math.max(8, Math.min(window.innerHeight - h - 8, pos.value.topPercent * window.innerHeight));
    } else {
      pos.value.x = Math.max(0, Math.min(window.innerWidth - w, pos.value.x));
      pos.value.y = Math.max(8, Math.min(window.innerHeight - h - 8, pos.value.y));
    }
  }, 120);
}

function handleStorageChanged(changes: Record<string, { oldValue?: any; newValue?: any }>, areaName: string) {
  if (areaName !== 'local') return;
  if (changes.qoder_settings?.newValue) {
    const s = changes.qoder_settings.newValue;
    if (s.budgetPaceMode) budgetPaceMode.value = s.budgetPaceMode;
    if (s.customDailyBudget !== undefined) customDailyBudget.value = Number(s.customDailyBudget) || 0;
  }
}

onMounted(async () => {
  if (!isQoderSite) return;
  const cached = await sendToBackground('qoder-get-cached');
  if (!cached?.settings?.showFloatingOnQoder) return;
  enabled.value = true;
  if (cached.settings.budgetPaceMode) budgetPaceMode.value = cached.settings.budgetPaceMode;
  if (cached.settings.customDailyBudget) customDailyBudget.value = Number(cached.settings.customDailyBudget) || 0;
  if (cached.data) dashboard.value = cached.data;

  const saved = await browser.storage.local.get(STORAGE_KEY);
  if (saved[STORAGE_KEY]) {
    pos.value = { ...pos.value, ...saved[STORAGE_KEY] };
  }
  window.addEventListener('resize', handleResize);
  browser.storage.onChanged.addListener(handleStorageChanged);
});

onUnmounted(() => {
  window.removeEventListener('resize', handleResize);
  browser.storage.onChanged.removeListener(handleStorageChanged);
  if (collapseTimer) clearTimeout(collapseTimer);
  if (toastTimer) clearTimeout(toastTimer);
  if (refreshDoneTimer) clearTimeout(refreshDoneTimer);
  if (resizeTimer) clearTimeout(resizeTimer);
  if (dragRafId !== null) cancelAnimationFrame(dragRafId);
});
</script>

<template>
  <div
    v-if="isQoderSite && enabled"
    ref="capsuleRef"
    class="fixed top-0 left-0 z-[2147483640] flex items-center gap-2 px-2.5 py-1.5 rounded-full border border-indigo-500/40 bg-[#13112b]/95 text-slate-100 shadow-xl backdrop-blur-md select-none cursor-grab active:cursor-grabbing text-xs will-change-transform"
    :style="{
      transform: capsuleTransform,
      transition: isDragging ? 'none' : 'transform 260ms var(--motion-ease-spring)',
    }"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @click.capture="onClickCapture"
    @mouseenter="cancelCollapse"
    @mouseleave="scheduleCollapse(700)"
  >
    <!-- 同心双环额度指示器（外环个人，内环团队池） -->
    <button
      title="展开/收起摘要"
      class="w-5 h-5 flex items-center justify-center bg-transparent border-0 p-0 cursor-pointer shrink-0 apple-pressable"
      @click="showMiniCard = !showMiniCard"
    >
      <svg viewBox="0 0 28 28" class="w-5 h-5 -rotate-90">
        <circle cx="14" cy="14" r="11" fill="none" stroke="#262152" stroke-width="2.5" />
        <circle
          cx="14"
          cy="14"
          r="11"
          fill="none"
          stroke="#818cf8"
          stroke-width="2.5"
          stroke-linecap="round"
          class="apple-ring-stroke"
          :stroke-dasharray="`${(personalRemainingPct / 100) * 69.1} 69.1`"
        />
        <circle cx="14" cy="14" r="7" fill="none" stroke="#262152" stroke-width="2.5" />
        <circle
          cx="14"
          cy="14"
          r="7"
          fill="none"
          :stroke="orgPoolRemainingPct <= 10 ? '#fb7185' : '#22d3ee'"
          stroke-width="2.5"
          stroke-linecap="round"
          class="apple-ring-stroke"
          :stroke-dasharray="`${(orgPoolRemainingPct / 100) * 44} 44`"
        />
      </svg>
    </button>

    <span class="font-mono whitespace-nowrap">
      今日 <strong class="text-amber-400">{{ Math.round(dashboard?.kpi.todayCredits ?? 0) }}</strong>
      <span class="opacity-45 mx-1">|</span>
      <template v-if="todaySafeRemaining !== null">
        {{ todaySafeRemaining < 0 ? '超支' : '可烧' }}
        <strong :class="safeRemainingTone">{{ Math.round(Math.abs(todaySafeRemaining)) }}</strong>
      </template>
      <template v-else>
        余 <strong class="text-indigo-300">{{ Math.round(dashboard?.kpi.effectiveRemainingCredits ?? dashboard?.kpi.remainingCredits ?? 0) }}</strong>
      </template>
      <span v-if="budgetPaceMode !== 'balanced'" class="ml-1 text-[9px] px-1 py-0.2 rounded bg-white/10 opacity-85">
        {{ budgetPaceMode === 'eco' ? '省流' : '冲刺' }}
      </span>
    </span>

    <button
      title="立即刷新"
      class="w-5 h-5 rounded-full flex items-center justify-center bg-indigo-500/25 hover:bg-indigo-500/45 text-indigo-200 cursor-pointer border-0 apple-pressable"
      @click="refreshUsage"
    >
      <Transition name="motion-icon" mode="out-in">
        <span
          :key="loading ? 'spin' : justRefreshed ? 'done' : 'idle'"
          :class="loading ? 'i-lucide-loader-2 motion-safe:animate-spin' : justRefreshed ? 'i-lucide-check text-emerald-400' : 'i-lucide-refresh-cw'"
          class="w-3 h-3"
        />
      </Transition>
    </button>
    <button
      title="放大全屏看板"
      class="w-5 h-5 rounded-full flex items-center justify-center bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer border-0 apple-pressable"
      @click="openFullDashboard"
    >
      <span class="i-lucide-maximize-2 w-3 h-3" />
    </button>

    <!-- 展开迷你摘要卡 -->
    <Transition name="motion-pop">
    <div
      v-if="showMiniCard && dashboard"
      class="absolute w-60 p-3 rounded-xl bg-[#161335]/98 border border-indigo-400/35 shadow-2xl space-y-2 text-[11px]"
      :style="{
        top: pos.y < 140 ? 'calc(100% + 8px)' : 'auto',
        bottom: pos.y < 140 ? 'auto' : 'calc(100% + 8px)',
        right: pos.dockSide === 'right' || pos.x > 300 ? '0' : 'auto',
        left: pos.dockSide === 'left' && pos.x <= 300 ? '0' : 'auto',
      }"
    >
      <div class="flex items-center justify-between font-semibold">
        <span>{{ dashboard.user.name }}</span>
        <span class="text-amber-400 font-mono">燃烧率 {{ dashboard.kpi.burnRate.toFixed(2) }}x</span>
      </div>
      <div class="flex items-center justify-between opacity-80">
        <span>个人剩余 {{ Math.round(dashboard.kpi.remainingCredits) }}</span>
        <span v-if="dashboard.kpi.orgPool">团队池 {{ dashboard.kpi.orgPool.usage_percentage }}%</span>
      </div>
      <div v-if="dashboard.todayModelStats[0]" class="flex items-center justify-between opacity-75">
        <span>主力模型</span>
        <span class="font-mono text-indigo-300">
          {{ dashboard.todayModelStats[0].model }} ({{ dashboard.todayModelStats[0].percentage.toFixed(0) }}%)
        </span>
      </div>
      <div class="flex items-center justify-between opacity-75 pt-1 border-t border-white/10">
        <span>安全日均 {{ Math.round(dashboard.kpi.remainingDailyAvg) }}</span>
        <span v-if="dashboard.finops" class="font-mono text-cyan-300">
          重置 {{ dashboard.finops.resetCountdownText }}
        </span>
      </div>
    </div>
    </Transition>

    <!-- Toast 气泡 -->
    <Transition name="motion-pop">
    <div
      v-if="toastMsg"
      class="absolute px-2.5 py-1 rounded-lg bg-[#1c1840] border border-indigo-400/40 text-[11px] text-indigo-100 whitespace-nowrap shadow-lg"
      :style="{
        top: pos.y < 60 ? 'calc(100% + 8px)' : 'auto',
        bottom: pos.y < 60 ? 'auto' : 'calc(100% + 8px)',
        right: pos.dockSide === 'right' || pos.x > 300 ? '0' : 'auto',
        left: pos.dockSide === 'left' && pos.x <= 300 ? '0' : 'auto',
      }"
    >
      {{ toastMsg }}
    </div>
    </Transition>
  </div>
</template>
