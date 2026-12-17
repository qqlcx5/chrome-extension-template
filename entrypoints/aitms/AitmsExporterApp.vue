<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { browser } from 'wxt/browser';
import Badge from '@/components/ui/Badge.vue';
import Button from '@/components/ui/Button.vue';
import Input from '@/components/ui/Input.vue';
import Progress from '@/components/ui/Progress.vue';
import SegmentedControl, { type SegmentOption } from '@/components/ui/SegmentedControl.vue';
import Switch from '@/components/ui/Switch.vue';
import {
  fetchAitmsModuleCases,
  fetchAitmsModuleTree,
  flattenModuleTree,
  readAitmsPageContext,
} from '@/services/aitms/api';
import {
  buildMarkdownFilename,
  generateTestCaseMarkdown,
} from '@/services/aitms/markdown';
import { saveAitmsExportContext } from '@/services/aitop/aiContextPack';
import {
  DEFAULT_AITMS_EXPORT_OPTIONS,
  type AitmsExportOptions,
  type AitmsFetchProgress,
  type AitmsFlatModule,
  type AitmsMarkdownLayout,
  type AitmsSelectedModule,
} from '@/services/aitms/types';

const BRIDGE_CHANNEL = 'AITMS_MD_BRIDGE';
const POS_STORAGE_KEY = 'aitms_md_dock_pos';
const OPT_STORAGE_KEY = 'aitms_md_export_options';
const DOCK_THRESHOLD = 32;

function checkIsCasePage(): boolean {
  const hash = window.location.hash || '';
  const path = window.location.pathname || '';
  return /case/i.test(hash) || /case/i.test(path);
}

const isCasePage = ref(checkIsCasePage());

// Floating Edge Dock state — 默认放在「用例列表」上方空白工具栏区域，一眼可见且支持自由拖拽与贴边收纳
const capsuleRef = ref<HTMLElement | null>(null);
const pos = ref({
  x: Math.max(320, window.innerWidth - 380),
  y: 54,
  isDocked: false,
  dockSide: 'right' as 'left' | 'right',
  topPercent: 0.08,
});
const isCollapsed = ref(false);
const isDragging = ref(false);
let dragMoved = false;
let startPtr = { x: 0, y: 0, boxX: 0, boxY: 0 };
let collapseTimer: ReturnType<typeof setTimeout> | null = null;

// Panel & export state
const showPanel = ref(false);
const toastMsg = ref('');
const toastKind = ref<'info' | 'success' | 'error'>('info');
let toastTimer: ReturnType<typeof setTimeout> | null = null;

const pageSelectedModule = ref<AitmsSelectedModule | null>(null);
const manualModuleId = ref<string | null>(null);
const modules = ref<AitmsFlatModule[]>([]);
const loadingTree = ref(false);
const treeError = ref('');
const moduleSearch = ref('');
const showModulePicker = ref(false);

const options = ref<AitmsExportOptions>({ ...DEFAULT_AITMS_EXPORT_OPTIONS });

const exporting = ref(false);
const progress = ref<AitmsFetchProgress | null>(null);
const lastExportSummary = ref<{
  moduleName: string;
  count: number;
  chars: number;
  markdown: string;
  filename: string;
} | null>(null);
let activeAbortController: AbortController | null = null;

const layoutOptions: SegmentOption[] = [
  { value: 'grouped', label: '分层文档', icon: 'i-lucide-folder-tree' },
  { value: 'flat', label: '平铺列表', icon: 'i-lucide-list' },
  { value: 'table', label: '汇总表格', icon: 'i-lucide-table' },
];

const activeModule = computed<AitmsSelectedModule>(() => {
  if (manualModuleId.value) {
    const found = modules.value.find((m) => m.id === manualModuleId.value);
    if (found) {
      return {
        id: found.id,
        name: found.name,
        path: found.path,
        caseNum: found.caseNum,
        descendantIds: found.descendantIds,
        isAll: found.isAll,
      };
    }
  }
  if (pageSelectedModule.value) {
    return pageSelectedModule.value;
  }
  const allMod = modules.value.find((m) => m.isAll);
  return (
    allMod ?? {
      id: '-1',
      name: '全部用例',
      path: '/全部用例',
      caseNum: 0,
      descendantIds: [],
      isAll: true,
    }
  );
});

const filteredModules = computed(() => {
  const q = moduleSearch.value.trim().toLowerCase();
  if (!q) return modules.value.slice(0, 80);
  return modules.value
    .filter(
      (m) =>
        m.name.toLowerCase().includes(q) || m.path.toLowerCase().includes(q),
    )
    .slice(0, 80);
});

const progressPct = computed(() => {
  if (!progress.value || progress.value.total <= 0) return 0;
  return Math.min(100, Math.round((progress.value.loaded / progress.value.total) * 100));
});

const isBusy = computed(
  () => exporting.value || Boolean(toastMsg.value) || showPanel.value,
);

const dockTransform = computed(() => {
  if (!pos.value.isDocked || !isCollapsed.value || isBusy.value) {
    return 'translateX(0)';
  }
  return pos.value.dockSide === 'right'
    ? 'translateX(calc(100% - 28px))'
    : 'translateX(calc(-100% + 28px))';
});

function showToast(msg: string, kind: 'info' | 'success' | 'error' = 'info', duration = 2600) {
  toastMsg.value = msg;
  toastKind.value = kind;
  isCollapsed.value = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastMsg.value = '';
    scheduleCollapse(700);
  }, duration);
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
  if ((e.target as HTMLElement)?.closest('button, input, [role="switch"], [role="radio"]')) return;
  const el = capsuleRef.value;
  if (!el) return;
  el.setPointerCapture(e.pointerId);
  isDragging.value = true;
  dragMoved = false;
  startPtr = { x: e.clientX, y: e.clientY, boxX: pos.value.x, boxY: pos.value.y };
  cancelCollapse();
}

function onPointerMove(e: PointerEvent) {
  if (!isDragging.value) return;
  const dx = e.clientX - startPtr.x;
  const dy = e.clientY - startPtr.y;
  if (Math.hypot(dx, dy) > 5) dragMoved = true;
  const w = capsuleRef.value?.offsetWidth || 280;
  const h = capsuleRef.value?.offsetHeight || 40;
  pos.value.x = Math.max(0, Math.min(window.innerWidth - w, startPtr.boxX + dx));
  pos.value.y = Math.max(8, Math.min(window.innerHeight - h - 8, startPtr.boxY + dy));
}

async function onPointerUp(e: PointerEvent) {
  if (!isDragging.value) return;
  isDragging.value = false;
  try {
    capsuleRef.value?.releasePointerCapture(e.pointerId);
  } catch {}

  const w = capsuleRef.value?.offsetWidth || 280;
  const distLeft = pos.value.x;
  const distRight = window.innerWidth - (pos.value.x + w);

  if (distLeft <= DOCK_THRESHOLD) {
    pos.value.x = 0;
    pos.value.isDocked = true;
    pos.value.dockSide = 'left';
  } else if (distRight <= DOCK_THRESHOLD) {
    pos.value.x = window.innerWidth - w;
    pos.value.isDocked = true;
    pos.value.dockSide = 'right';
  } else {
    pos.value.isDocked = false;
  }

  pos.value.topPercent = pos.value.y / Math.max(1, window.innerHeight);
  await browser.storage.local.set({ [POS_STORAGE_KEY]: { ...pos.value } });
  if (pos.value.isDocked) scheduleCollapse(700);
}

function onClickCapture(e: MouseEvent) {
  if (dragMoved) {
    e.stopImmediatePropagation();
    e.preventDefault();
    dragMoved = false;
  }
}

function extractTreeNodeLabel(treeNodeEl: Element): string {
  const content = treeNodeEl.querySelector(':scope > .el-tree-node__content');
  if (!content) return '';
  const titleEl = content.querySelector('.node-title, .el-tree-node__label');
  if (titleEl?.textContent?.trim()) {
    return titleEl.textContent.trim();
  }
  const raw = (content.textContent || '').trim();
  if (!raw) return '';
  return raw.replace(/[\s\n]*\d+\s*$/, '').trim();
}

function readSelectedModuleFromDom(): AitmsSelectedModule | null {
  const currentEl = document.querySelector('.el-tree-node.is-current');
  if (!currentEl) return null;

  const segments: string[] = [];
  let cursor: Element | null = currentEl;
  while (cursor) {
    const label = extractTreeNodeLabel(cursor);
    if (label) segments.unshift(label);
    cursor = cursor.parentElement?.closest('.el-tree-node') ?? null;
  }

  if (segments.length === 0) return null;

  const leafName = segments[segments.length - 1] ?? '全部用例';
  if (leafName === '全部用例') {
    const allMod = modules.value.find((m) => m.isAll);
    return (
      allMod ?? {
        id: '-1',
        name: '全部用例',
        path: '/全部用例',
        caseNum: 0,
        descendantIds: [],
        isAll: true,
      }
    );
  }

  const normalizedSegments = segments[0] === '全部用例' ? segments.slice(1) : segments;
  const fullPath = `/${normalizedSegments.join('/')}`;

  // Match against API-loaded module tree for exact id & descendantIds
  const exactPathMatch = modules.value.find((m) => !m.isAll && m.path === fullPath);
  if (exactPathMatch) return exactPathMatch;

  const suffixMatch = modules.value.find(
    (m) => !m.isAll && m.name === leafName && m.path.endsWith(fullPath),
  );
  if (suffixMatch) return suffixMatch;

  const nameMatch = modules.value.find((m) => !m.isAll && m.name === leafName);
  if (nameMatch) return nameMatch;

  // Use empty id (never '-1') so an unresolved module can never silently fall back to "全部用例"
  return {
    id: '',
    name: leafName,
    path: fullPath,
    caseNum: 0,
    descendantIds: [],
    isAll: false,
  };
}

function syncSelectedModuleFromDom() {
  const domMod = readSelectedModuleFromDom();
  if (domMod) {
    pageSelectedModule.value = domMod;
    manualModuleId.value = null;
  }
}

function requestPageSelectedModule() {
  syncSelectedModuleFromDom();
  window.postMessage(
    { channel: BRIDGE_CHANNEL, type: 'REQUEST_SELECTED_MODULE' },
    window.location.origin,
  );
}

async function loadModuleTree(silent = false) {
  if (loadingTree.value) return;
  loadingTree.value = true;
  treeError.value = '';
  try {
    const tree = await fetchAitmsModuleTree();
    modules.value = flattenModuleTree(tree);
    syncSelectedModuleFromDom();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    treeError.value = msg;
    if (!silent) showToast(msg, 'error');
  } finally {
    loadingTree.value = false;
  }
}

function resolveTargetNodeIds(mod: AitmsSelectedModule): string[] {
  if (mod.isAll) return [];

  // Re-resolve against loaded module tree if id or descendants are missing
  let resolved = mod;
  if (!resolved.id || (options.value.includeSubmodules && resolved.descendantIds.length === 0)) {
    const matched =
      (resolved.id && modules.value.find((m) => !m.isAll && m.id === resolved.id)) ||
      modules.value.find((m) => !m.isAll && m.path === resolved.path) ||
      modules.value.find((m) => !m.isAll && m.name === resolved.name);
    if (matched) resolved = matched;
  }

  if (!resolved.id || resolved.id === '-1') {
    throw new Error(`未能定位模块「${mod.name}」的节点 ID，请在面板中点击「切换模块」选择或刷新页面`);
  }

  if (!options.value.includeSubmodules) {
    return [resolved.id];
  }

  if (resolved.descendantIds.length > 0) {
    return resolved.descendantIds;
  }
  return [resolved.id];
}

function triggerMarkdownDownload(markdown: string, filename: string) {
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }
}

async function runExport(mode: 'download' | 'copy') {
  if (exporting.value) return;

  exporting.value = true;
  cancelCollapse();
  progress.value = { loaded: 0, total: activeModule.value.caseNum || 0, page: 0, totalPages: 1 };

  const controller = new AbortController();
  activeAbortController = controller;

  try {
    // 1. Always ensure the module tree is loaded BEFORE resolving the selected module
    if (modules.value.length === 0) {
      await loadModuleTree(true);
    }

    // 2. Re-sync from current DOM selection unless user manually picked a module in the panel
    if (!manualModuleId.value) {
      syncSelectedModuleFromDom();
    }

    // 3. Read the freshly resolved target module AFTER tree load & DOM sync
    const target = activeModule.value;
    progress.value = { loaded: 0, total: target.caseNum || 0, page: 0, totalPages: 1 };

    const ctx = readAitmsPageContext();
    const nodeIds = resolveTargetNodeIds(target);
    const cases = await fetchAitmsModuleCases({
      nodeIds,
      ctx,
      signal: controller.signal,
      onProgress: (p) => {
        progress.value = p;
      },
    });

    const markdown = generateTestCaseMarkdown({
      projectName: ctx.projectName,
      moduleName: target.name,
      modulePath: target.path,
      cases,
      options: options.value,
    });
    const filename = buildMarkdownFilename(target.name);

    lastExportSummary.value = {
      moduleName: target.name,
      count: cases.length,
      chars: markdown.length,
      markdown,
      filename,
    };

    // 同步保存最近一次导出的测试用例摘要，供 AITOP 看板「复制给 AI」一键拼装上下文包
    void saveAitmsExportContext({
      moduleName: target.name,
      modulePath: target.path,
      count: cases.length,
      markdownExcerpt: markdown.slice(0, 2600),
      exportedAt: new Date().toISOString(),
    });

    if (mode === 'download') {
      triggerMarkdownDownload(markdown, filename);
      showToast(`已导出 ${cases.length} 条用例（${filename}）`, 'success', 3200);
    } else {
      const copied = await copyTextToClipboard(markdown);
      if (copied) {
        showToast(`已复制 ${cases.length} 条用例的 Markdown 文档`, 'success', 3000);
      } else {
        triggerMarkdownDownload(markdown, filename);
        showToast('剪贴板受限，已自动转为下载 .md 文件', 'info', 3200);
      }
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      showToast('已取消导出', 'info');
    } else {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`导出失败：${msg}`, 'error', 4000);
    }
  } finally {
    exporting.value = false;
    activeAbortController = null;
  }
}

function cancelExport() {
  activeAbortController?.abort();
}

function selectManualModule(mod: AitmsFlatModule) {
  manualModuleId.value = mod.id;
  showModulePicker.value = false;
}

function resetToPageModule() {
  manualModuleId.value = null;
  requestPageSelectedModule();
}

function togglePanel() {
  showPanel.value = !showPanel.value;
  if (showPanel.value) {
    cancelCollapse();
    requestPageSelectedModule();
    if (modules.value.length === 0) {
      void loadModuleTree(true);
    }
  } else {
    showModulePicker.value = false;
    scheduleCollapse(700);
  }
}

watch(
  options,
  (val) => {
    void browser.storage.local.set({ [OPT_STORAGE_KEY]: { ...val } });
  },
  { deep: true },
);

function handleBridgeMessage(event: MessageEvent) {
  if (event.source !== window) return;
  const msg = event.data as {
    channel?: string;
    type?: string;
    payload?: AitmsSelectedModule | string | null;
  } | null;
  if (msg?.channel !== BRIDGE_CHANNEL) return;
  if (msg.type === 'ROUTE_CHANGED') {
    syncRouteState();
    return;
  }
  if (msg.type === 'SELECTED_MODULE_STATE' && msg.payload && typeof msg.payload === 'object') {
    pageSelectedModule.value = msg.payload;
    // When user clicks a new module in AITMS left tree, follow it automatically
    manualModuleId.value = null;
  }
}

let lastCheckedHref = window.location.href;
let routeWatchTimer: ReturnType<typeof setInterval> | null = null;

function syncRouteState() {
  const next = checkIsCasePage();
  const changed = next !== isCasePage.value;
  isCasePage.value = next;
  if (next && changed) {
    setTimeout(() => requestPageSelectedModule(), 300);
  }
}

function clampPositionToViewport() {
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 720;
  const w = capsuleRef.value?.offsetWidth || 300;
  const h = capsuleRef.value?.offsetHeight || 40;
  if (pos.value.isDocked) {
    pos.value.x = pos.value.dockSide === 'right' ? Math.max(0, vw - w) : 0;
    pos.value.y = Math.max(8, Math.min(vh - h - 8, pos.value.topPercent * vh));
  } else {
    pos.value.x = Math.max(8, Math.min(Math.max(8, vw - w - 8), pos.value.x));
    pos.value.y = Math.max(8, Math.min(Math.max(8, vh - h - 8), pos.value.y));
  }
}

let resizeTimer: ReturnType<typeof setTimeout> | null = null;
function handleResize() {
  if (resizeTimer) clearTimeout(resizeTimer);
  resizeTimer = setTimeout(clampPositionToViewport, 120);
}

function handleDocumentClick(event: MouseEvent) {
  const target = event.target as Element | null;
  if (target?.closest('.el-tree-node__content, .el-tree')) {
    setTimeout(() => syncSelectedModuleFromDom(), 120);
    setTimeout(() => syncSelectedModuleFromDom(), 400);
  }
}

onMounted(async () => {
  const saved = await browser.storage.local.get([POS_STORAGE_KEY, OPT_STORAGE_KEY]);
  if (saved[POS_STORAGE_KEY]) {
    pos.value = { ...pos.value, ...saved[POS_STORAGE_KEY] };
    if (pos.value.isDocked) isCollapsed.value = true;
  }
  if (saved[OPT_STORAGE_KEY]) {
    options.value = { ...DEFAULT_AITMS_EXPORT_OPTIONS, ...saved[OPT_STORAGE_KEY] };
  }
  clampPositionToViewport();
  syncRouteState();

  window.addEventListener('message', handleBridgeMessage);
  window.addEventListener('hashchange', syncRouteState);
  window.addEventListener('popstate', syncRouteState);
  window.addEventListener('resize', handleResize);
  document.addEventListener('click', handleDocumentClick, true);

  // Fallback watcher for SPA history.pushState navigation
  routeWatchTimer = setInterval(() => {
    if (window.location.href !== lastCheckedHref) {
      lastCheckedHref = window.location.href;
      syncRouteState();
    }
  }, 600);

  console.info('[AITMS-MD] Exporter UI ready on', window.location.href);

  if (isCasePage.value) {
    void loadModuleTree(true);
    setTimeout(() => requestPageSelectedModule(), 800);
  }
});

onUnmounted(() => {
  window.removeEventListener('message', handleBridgeMessage);
  window.removeEventListener('hashchange', syncRouteState);
  window.removeEventListener('popstate', syncRouteState);
  window.removeEventListener('resize', handleResize);
  document.removeEventListener('click', handleDocumentClick, true);
  if (routeWatchTimer) clearInterval(routeWatchTimer);
  if (collapseTimer) clearTimeout(collapseTimer);
  if (toastTimer) clearTimeout(toastTimer);
  if (resizeTimer) clearTimeout(resizeTimer);
  activeAbortController?.abort();
});
</script>

<template>
  <div
    v-if="isCasePage"
    ref="capsuleRef"
    class="fixed z-[2147483640] flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border border-black/[0.08] bg-white/95 text-[#1d1d1f] shadow-[0_8px_28px_rgba(0,0,0,0.12),0_1px_3px_rgba(0,0,0,0.06)] backdrop-blur-xl select-none cursor-grab active:cursor-grabbing text-xs font-sans"
    :style="{
      left: `${pos.x}px`,
      top: `${pos.y}px`,
      transform: dockTransform,
      transition: isDragging ? 'none' : 'transform 0.25s cubic-bezier(0.16, 1, 0.3, 1)',
    }"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @click.capture="onClickCapture"
    @mouseenter="cancelCollapse"
    @mouseleave="scheduleCollapse(700)"
  >
    <!-- 左侧图标 / 拖动手柄 -->
    <button
      type="button"
      title="展开导出设置面板"
      class="w-6 h-6 rounded-full flex items-center justify-center bg-[#007AFF]/10 text-[#007AFF] hover:bg-[#007AFF]/18 transition-colors border-0 p-0 cursor-pointer shrink-0"
      @click="togglePanel"
    >
      <span
        :class="exporting ? 'i-lucide-loader-2 animate-spin' : 'i-lucide-file-text'"
        class="w-3.5 h-3.5"
      />
    </button>

    <!-- 当前选中模块摘要 -->
    <button
      type="button"
      class="flex items-center gap-1.5 bg-transparent border-0 p-0 cursor-pointer text-left max-w-[165px]"
      :title="`当前模块：${activeModule.path}`"
      @click="togglePanel"
    >
      <span class="font-semibold text-[#1d1d1f] truncate">
        {{ activeModule.name }}
      </span>
      <span
        v-if="exporting && progress"
        class="font-mono text-[11px] text-[#007AFF] whitespace-nowrap shrink-0"
      >
        {{ progress.loaded }}/{{ progress.total || '?' }}
      </span>
      <span
        v-else-if="activeModule.caseNum > 0"
        class="font-mono text-[11px] text-[#6e6e73] whitespace-nowrap shrink-0"
      >
        {{ activeModule.caseNum }}
      </span>
    </button>

    <span class="w-[1px] h-3.5 bg-black/[0.08] shrink-0" />

    <!-- 一键下载 Markdown -->
    <Button
      size="sm"
      variant="primary"
      class="h-[24px] px-2.5 text-[11px] shrink-0"
      :disabled="exporting"
      title="导出当前所选模块的全部用例为 Markdown 文档"
      @click="runExport('download')"
    >
      <span class="i-lucide-download w-3 h-3" />
      导出 MD
    </Button>

    <!-- 一键复制 Markdown -->
    <Button
      size="icon-sm"
      variant="neutral"
      :disabled="exporting"
      title="复制为 Markdown 文本"
      @click="runExport('copy')"
    >
      <span class="i-lucide-copy w-3 h-3" />
    </Button>

    <!-- 展开/收起设置面板 -->
    <Button
      size="icon-sm"
      variant="neutral"
      :title="showPanel ? '收起面板' : '更多导出选项'"
      @click="togglePanel"
    >
      <span
        :class="showPanel ? 'i-lucide-chevron-up' : 'i-lucide-sliders-horizontal'"
        class="w-3 h-3"
      />
    </Button>

    <!-- 展开设置面板 -->
    <div
      v-if="showPanel"
      class="absolute w-[340px] p-3.5 rounded-2xl bg-white/98 border border-black/[0.08] shadow-[0_18px_48px_rgba(0,0,0,0.16),0_2px_8px_rgba(0,0,0,0.06)] text-[#1d1d1f] cursor-default space-y-3"
      :style="{
        top: pos.y < 360 ? 'calc(100% + 10px)' : 'auto',
        bottom: pos.y < 360 ? 'auto' : 'calc(100% + 10px)',
        right: pos.dockSide === 'right' || pos.x > 340 ? '0' : 'auto',
        left: pos.dockSide === 'left' && pos.x <= 340 ? '0' : 'auto',
      }"
      @pointerdown.stop
    >
      <!-- 头部 -->
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 min-w-0">
          <span class="i-lucide-file-down w-4 h-4 text-[#007AFF] shrink-0" />
          <span class="text-[13px] font-semibold truncate">导出 Markdown 测试用例</span>
        </div>
        <Button size="icon-sm" variant="ghost" title="关闭" @click="togglePanel">
          <span class="i-lucide-x w-3.5 h-3.5 text-[#6e6e73]" />
        </Button>
      </div>

      <!-- 目标模块卡片 -->
      <div class="p-2.5 rounded-xl bg-black/[0.03] border border-black/[0.05] space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] font-medium text-[#6e6e73]">目标模块</span>
          <div class="flex items-center gap-1">
            <Button
              v-if="manualModuleId"
              size="sm"
              variant="ghost"
              class="h-[20px] px-1.5 text-[11px]"
              @click="resetToPageModule"
            >
              跟随页面选中
            </Button>
            <Button
              size="sm"
              variant="secondary"
              class="h-[22px] px-2 text-[11px]"
              @click="showModulePicker = !showModulePicker; if (showModulePicker && modules.length === 0) loadModuleTree()"
            >
              <span class="i-lucide-folder-search w-3 h-3" />
              {{ showModulePicker ? '收起列表' : '切换模块' }}
            </Button>
          </div>
        </div>

        <div class="flex items-center justify-between gap-2">
          <div class="min-w-0">
            <div class="text-[13px] font-semibold truncate">{{ activeModule.name }}</div>
            <div class="text-[11px] text-[#6e6e73] truncate font-mono" :title="activeModule.path">
              {{ activeModule.path }}
            </div>
          </div>
          <Badge variant="secondary" class="shrink-0 font-mono">
            {{ activeModule.caseNum }} 条
          </Badge>
        </div>

        <!-- 模块搜索选择器 -->
        <div v-if="showModulePicker" class="pt-1.5 border-t border-black/[0.06] space-y-1.5">
          <Input
            v-model="moduleSearch"
            placeholder="搜索模块名称或路径..."
            icon="i-lucide-search"
            clearable
            class="text-[12px]"
          />
          <div v-if="loadingTree" class="py-3 text-center text-[11px] text-[#6e6e73] flex items-center justify-center gap-1.5">
            <span class="i-lucide-loader-2 w-3.5 h-3.5 animate-spin" />
            正在加载模块树...
          </div>
          <div v-else-if="treeError" class="py-2 text-[11px] text-[#FF3B30]">
            {{ treeError }}
          </div>
          <div v-else class="max-h-[160px] overflow-y-auto space-y-0.5 pr-0.5">
            <button
              v-for="mod in filteredModules"
              :key="mod.id"
              type="button"
              class="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left text-[12px] border-0 cursor-pointer transition-colors"
              :class="
                activeModule.id === mod.id
                  ? 'bg-[#007AFF]/12 text-[#007AFF] font-semibold'
                  : 'bg-transparent hover:bg-black/[0.05] text-[#1d1d1f]'
              "
              @click="selectManualModule(mod)"
            >
              <span class="truncate" :style="{ paddingLeft: `${Math.min(mod.level, 5) * 8}px` }">
                {{ mod.name }}
              </span>
              <span class="font-mono text-[11px] opacity-65 shrink-0">{{ mod.caseNum }}</span>
            </button>
            <div v-if="filteredModules.length === 0" class="py-3 text-center text-[11px] text-[#6e6e73]">
              未找到匹配模块
            </div>
          </div>
        </div>
      </div>

      <!-- 排版格式 -->
      <div class="space-y-1.5">
        <div class="text-[11px] font-medium text-[#6e6e73]">文档格式</div>
        <SegmentedControl
          :model-value="options.layout"
          :options="layoutOptions"
          @update:model-value="(val) => { if (typeof val === 'string') options.layout = val as AitmsMarkdownLayout }"
        />
      </div>

      <!-- 开关项 -->
      <div class="space-y-2 pt-0.5">
        <div class="flex items-center justify-between gap-2">
          <div>
            <div class="text-[12px] font-medium">包含子模块用例</div>
            <div class="text-[10px] text-[#6e6e73]">递归拉取当前模块下的全部子目录</div>
          </div>
          <Switch v-model="options.includeSubmodules" />
        </div>

        <div class="grid grid-cols-2 gap-x-3 gap-y-2 pt-1.5 border-t border-black/[0.06]">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[12px]">前置条件</span>
            <Switch v-model="options.includePrerequisite" class="scale-85 origin-right" />
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="text-[12px]">步骤与预期</span>
            <Switch v-model="options.includeSteps" class="scale-85 origin-right" />
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="text-[12px]">元数据与标签</span>
            <Switch v-model="options.includeMeta" class="scale-85 origin-right" />
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="text-[12px]">备注信息</span>
            <Switch v-model="options.includeRemark" class="scale-85 origin-right" />
          </div>
        </div>
      </div>

      <!-- 导出进度 -->
      <div v-if="exporting && progress" class="p-2.5 rounded-xl bg-[#007AFF]/[0.06] space-y-1.5">
        <div class="flex items-center justify-between text-[11px]">
          <span class="text-[#007AFF] font-medium flex items-center gap-1.5">
            <span class="i-lucide-loader-2 w-3 h-3 animate-spin" />
            正在分页拉取用例（第 {{ progress.page }}/{{ progress.totalPages }} 页）
          </span>
          <span class="font-mono text-[#007AFF]">{{ progress.loaded }}/{{ progress.total }}</span>
        </div>
        <Progress :model-value="progressPct" accent="blue" />
        <div class="flex justify-end">
          <Button size="sm" variant="destructive" class="h-[22px] px-2 text-[11px]" @click="cancelExport">
            取消导出
          </Button>
        </div>
      </div>

      <!-- 最近一次导出结果 -->
      <div
        v-else-if="lastExportSummary"
        class="p-2 rounded-xl bg-[#34C759]/[0.08] border border-[#34C759]/20 flex items-center justify-between gap-2 text-[11px]"
      >
        <div class="min-w-0">
          <div class="font-medium text-[#1d7a36] truncate">
            上次已生成：{{ lastExportSummary.moduleName }}（{{ lastExportSummary.count }} 条）
          </div>
          <div class="text-[10px] text-[#6e6e73] font-mono">
            约 {{ (lastExportSummary.chars / 1024).toFixed(1) }} KB Markdown
          </div>
        </div>
        <div class="flex items-center gap-1 shrink-0">
          <Button
            size="icon-sm"
            variant="neutral"
            title="重新复制上次结果"
            @click="copyTextToClipboard(lastExportSummary.markdown).then((ok) => showToast(ok ? '已复制到剪贴板' : '复制失败', ok ? 'success' : 'error'))"
          >
            <span class="i-lucide-copy w-3 h-3" />
          </Button>
          <Button
            size="icon-sm"
            variant="neutral"
            title="重新下载上次文件"
            @click="triggerMarkdownDownload(lastExportSummary.markdown, lastExportSummary.filename)"
          >
            <span class="i-lucide-download w-3 h-3" />
          </Button>
        </div>
      </div>

      <!-- 底部操作栏 -->
      <div class="flex items-center gap-2 pt-1">
        <Button
          variant="primary"
          class="flex-1"
          :disabled="exporting"
          @click="runExport('download')"
        >
          <span class="i-lucide-download w-3.5 h-3.5" />
          下载 .md 文档
        </Button>
        <Button
          variant="secondary"
          class="flex-1"
          :disabled="exporting"
          @click="runExport('copy')"
        >
          <span class="i-lucide-clipboard-copy w-3.5 h-3.5" />
          复制 Markdown
        </Button>
      </div>
    </div>

    <!-- Toast 气泡 -->
    <div
      v-if="toastMsg"
      class="absolute px-3 py-1.5 rounded-xl text-[11px] font-medium whitespace-nowrap shadow-lg border backdrop-blur-md"
      :class="{
        'bg-[#1d1d1f]/95 text-white border-white/10': toastKind === 'info',
        'bg-[#1f7a38]/95 text-white border-[#34C759]/30': toastKind === 'success',
        'bg-[#d92d20]/95 text-white border-[#FF3B30]/30': toastKind === 'error',
      }"
      :style="{
        top: pos.y < 60 ? 'calc(100% + 8px)' : 'auto',
        bottom: pos.y < 60 ? 'auto' : 'calc(100% + 8px)',
        right: pos.dockSide === 'right' || pos.x > 300 ? '0' : 'auto',
        left: pos.dockSide === 'left' && pos.x <= 300 ? '0' : 'auto',
      }"
    >
      {{ toastMsg }}
    </div>
  </div>
</template>
