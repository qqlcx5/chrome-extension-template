<script lang="ts" setup>
import { computed, reactive, ref, watch } from 'vue';
import dayjs from 'dayjs';
import {
  Badge,
  Button,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
  Input,
  SegmentedControl,
  Switch,
} from '@/components/ui';
import type { BoardState } from '@/types/aitop';
import type { BoardSettings } from '@/services/aitop/source';
import { GOAL } from '@/services/aitop/goal';
import {
  DEFAULT_WEBDAV_CONFIG,
  downloadBackupFromWebDav,
  loadLocalPinnedIds,
  saveWebDavConfig,
  testWebDavConnection,
  uploadBackupToWebDav,
  type WebDavBackupPayload,
  type WebDavConfig,
} from '@/services/aitop/webdav';

const props = defineProps<{
  open: boolean;
  settings: BoardSettings;
  boardState: BoardState;
  webdavConfig: WebDavConfig;
}>();

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void;
  (e: 'save', next: BoardSettings): void;
  (e: 'update:webdavConfig', next: WebDavConfig): void;
  (e: 'restoreWebdav', payload: { data: WebDavBackupPayload; mode: 'merge' | 'overwrite' }): void;
  (e: 'notify', message: string, type?: 'success' | 'info' | 'warning' | 'error'): void;
}>();

const activeTab = ref<'aitop' | 'webdav'>('aitop');
const TAB_OPTIONS = [
  { value: 'aitop', label: 'AITOP 数据源', icon: 'i-lucide-database' },
  { value: 'webdav', label: 'WebDAV 云同步', icon: 'i-lucide-cloud' },
];

const form = reactive<BoardSettings>({
  jobNum: '',
  workspaceKey: '',
  workspaceName: '',
});

const dav = reactive<WebDavConfig>({ ...DEFAULT_WEBDAV_CONFIG });
const showPassword = ref(false);
const busy = ref<'test' | 'upload' | 'merge' | 'overwrite' | ''>('');
const feedback = ref<{ ok: boolean; text: string } | null>(null);
const confirmingOverwrite = ref(false);
let overwriteTimer: ReturnType<typeof setTimeout> | null = null;

const localStats = computed(() => ({
  plans: Object.keys(props.boardState.plan).length,
  logDays: Object.keys(props.boardState.logs).length,
  interrupts: props.boardState.interrupts.length,
  snoozed: props.boardState.snoozed?.length ?? 0,
  pins: loadLocalPinnedIds().length,
}));

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    form.jobNum = props.settings.jobNum;
    form.workspaceKey = props.settings.workspaceKey;
    form.workspaceName = props.settings.workspaceName;
    Object.assign(dav, DEFAULT_WEBDAV_CONFIG, props.webdavConfig);
    feedback.value = null;
    confirmingOverwrite.value = false;
  },
);

function applyJianguoyunPreset() {
  if (!dav.url) {
    dav.url = 'https://dav.jianguoyun.com/dav/aitop-board/';
  }
  if (!dav.filename) {
    dav.filename = 'aitop-board-backup.json';
  }
  dav.enabled = true;
}

async function persistDavConfig(patch?: Partial<WebDavConfig>) {
  const next: WebDavConfig = { ...dav, ...(patch ?? {}) };
  Object.assign(dav, next);
  await saveWebDavConfig(next);
  emit('update:webdavConfig', next);
  return next;
}

async function handleTest() {
  busy.value = 'test';
  feedback.value = null;
  const cfg = await persistDavConfig();
  const res = await testWebDavConnection(cfg);
  busy.value = '';
  feedback.value = { ok: res.ok, text: res.message };
  emit('notify', res.message, res.ok ? 'success' : 'error');
}

async function handleUpload() {
  busy.value = 'upload';
  feedback.value = null;
  const cfg = await persistDavConfig({ enabled: true });
  const res = await uploadBackupToWebDav(cfg, props.boardState, true);
  busy.value = '';
  if (res.ok) {
    if (res.mergedPayload) {
      emit('restoreWebdav', { data: res.mergedPayload, mode: 'overwrite' });
    }
    const kb = res.sizeBytes ? `${Math.max(1, Math.round(res.sizeBytes / 1024))} KB` : '';
    const msg = res.retried
      ? `检测到云端更新，已自动合并并备份${kb ? ` (${kb})` : ''}`
      : `已备份到云端${kb ? ` (${kb})` : ''}`;
    await persistDavConfig({
      lastSyncAt: res.at,
      lastSyncStatus: 'ok',
      lastSyncMessage: msg,
      lastEtag: res.etag,
    });
    feedback.value = { ok: true, text: msg };
    emit('notify', msg, 'success');
  } else {
    const msg = res.error ?? '上传失败';
    await persistDavConfig({
      lastSyncAt: new Date().toISOString(),
      lastSyncStatus: 'error',
      lastSyncMessage: msg,
    });
    feedback.value = { ok: false, text: msg };
    emit('notify', msg, 'error');
  }
}

async function handleRestore(mode: 'merge' | 'overwrite') {
  if (mode === 'overwrite' && !confirmingOverwrite.value) {
    confirmingOverwrite.value = true;
    if (overwriteTimer) clearTimeout(overwriteTimer);
    overwriteTimer = setTimeout(() => {
      confirmingOverwrite.value = false;
    }, 3500);
    return;
  }
  confirmingOverwrite.value = false;
  if (overwriteTimer) clearTimeout(overwriteTimer);
  busy.value = mode;
  feedback.value = null;
  const cfg = await persistDavConfig({ enabled: true });
  const res = await downloadBackupFromWebDav(cfg, true);
  busy.value = '';
  if (!res.ok || !res.payload) {
    const msg = res.error ?? '拉取失败';
    feedback.value = { ok: false, text: msg };
    emit('notify', msg, 'error');
    return;
  }
  emit('restoreWebdav', { data: res.payload, mode });
  const exportedLabel = dayjs(res.payload.exportedAt).format('MM-DD HH:mm');
  const msg =
    mode === 'merge'
      ? `已合并云端备份（${exportedLabel}）到本地`
      : `已用云端备份（${exportedLabel}）覆盖本地`;
  await persistDavConfig({
    lastSyncAt: new Date().toISOString(),
    lastSyncStatus: 'ok',
    lastSyncMessage: msg,
    lastEtag: res.etag,
  });
  feedback.value = { ok: true, text: msg };
}

async function submit() {
  if (activeTab.value === 'aitop') {
    emit('save', { ...form });
  } else {
    await persistDavConfig();
    emit('notify', 'WebDAV 配置已保存', 'success');
  }
  emit('update:open', false);
}
</script>

<template>
  <DialogRoot :open="open" @update:open="emit('update:open', $event)">
    <DialogContent
      class="!flex !max-h-[min(640px,calc(100vh-2rem))] !w-[min(520px,calc(100vw-2rem))] !max-w-none !flex-col !gap-0 !overflow-hidden !border-slate-200 !bg-white !p-0 dark:!border-[#292556] dark:!bg-[#151230]"
    >
      <header class="flex shrink-0 items-start justify-between gap-2 border-b border-slate-100 px-4 pt-3.5 pb-2.5 dark:border-[#25204d]">
        <div>
          <DialogTitle class="text-sm font-semibold">设置与云端备份</DialogTitle>
          <DialogDescription class="mt-0.5 text-[11px] opacity-60">
            配置 AITOP 数据源，或通过 WebDAV 同步排期、工时、断点交接与置顶锁
          </DialogDescription>
        </div>
        <DialogClose as-child>
          <Button variant="ghost" size="icon-sm" icon="i-lucide-x" />
        </DialogClose>
      </header>

      <div class="shrink-0 border-b border-slate-100 px-4 py-2 dark:border-[#25204d]">
        <SegmentedControl v-model="activeTab" class="w-full" :options="TAB_OPTIONS" />
      </div>

      <!-- TAB 1: AITOP Source Settings -->
      <div v-if="activeTab === 'aitop'" class="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        <div>
          <div class="mb-1 text-[11px] font-medium opacity-70">工号</div>
          <Input v-model="form.jobNum" placeholder="W2025051497" />
        </div>
        <div>
          <div class="mb-1 text-[11px] font-medium opacity-70">空间 Key</div>
          <Input v-model="form.workspaceKey" placeholder="application-148" />
        </div>
        <div>
          <div class="mb-1 text-[11px] font-medium opacity-70">空间名称（IQL 查询用）</div>
          <Input v-model="form.workspaceName" placeholder="质量管理系统迭代项目" />
        </div>
        <p class="rounded-lg bg-slate-50 px-3 py-2 text-[11px] opacity-65 dark:bg-white/[0.04]">
          排期规则：每天目标 {{ GOAL.dailyHours }}h，{{ GOAL.dailyMax }}h 为软上限（仅提醒不阻断）；规划与本地工时存在本机，写回前自动按平台规则校验。
        </p>
      </div>

      <!-- TAB 2: WebDAV Cloud Sync -->
      <div v-else class="flex-1 space-y-3 overflow-y-auto px-4 py-3.5">
        <!-- Enable & Auto-sync switches -->
        <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 dark:border-white/[0.08] dark:bg-white/[0.03]">
          <label class="flex cursor-pointer items-center gap-2 text-xs font-medium">
            <Switch v-model="dav.enabled" />
            <span>启用 WebDAV 云同步</span>
          </label>
          <label class="flex cursor-pointer items-center gap-2 text-[11px] opacity-80">
            <Switch v-model="dav.autoSync" :disabled="!dav.enabled" />
            <span>变更后自动静默备份</span>
          </label>
        </div>

        <!-- Server URL + Quick Preset -->
        <div>
          <div class="mb-1 flex items-center justify-between">
            <span class="text-[11px] font-medium opacity-70">WebDAV 目录地址</span>
            <button
              type="button"
              class="text-[11px] font-medium text-indigo-600 hover:underline dark:text-indigo-300"
              @click="applyJianguoyunPreset"
            >
              填入坚果云模板
            </button>
          </div>
          <Input v-model="dav.url" placeholder="https://dav.jianguoyun.com/dav/aitop-board/" />
        </div>

        <div class="grid grid-cols-2 gap-2.5">
          <div>
            <div class="mb-1 text-[11px] font-medium opacity-70">账号 / 邮箱</div>
            <Input v-model="dav.username" placeholder="user@example.com" />
          </div>
          <div>
            <div class="mb-1 flex items-center justify-between">
              <span class="text-[11px] font-medium opacity-70">应用密码</span>
              <button
                type="button"
                class="text-[10px] opacity-60 hover:opacity-100"
                @click="showPassword = !showPassword"
              >
                {{ showPassword ? '隐藏' : '显示' }}
              </button>
            </div>
            <Input
              v-model="dav.password"
              :type="showPassword ? 'text' : 'password'"
              placeholder="WebDAV 应用专用密码"
            />
          </div>
        </div>

        <div>
          <div class="mb-1 text-[11px] font-medium opacity-70">备份文件名</div>
          <Input v-model="dav.filename" placeholder="aitop-board-backup.json" />
        </div>

        <!-- Local Data Snapshot Summary & Last Sync Status -->
        <div class="rounded-xl border border-slate-200/75 bg-slate-50/60 px-3 py-2.5 text-[11px] dark:border-white/[0.08] dark:bg-white/[0.025]">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="font-medium opacity-75">当前待备份本地数据</span>
            <Badge
              v-if="dav.lastSyncAt"
              :variant="dav.lastSyncStatus === 'error' ? 'destructive' : 'success'"
              class="!px-1.5 !py-0 !text-[10px]"
            >
              最近 {{ dayjs(dav.lastSyncAt).format('MM-DD HH:mm') }}
            </Badge>
          </div>
          <div class="mt-1 font-mono text-[10px] opacity-65">
            排期 {{ localStats.plans }} 条 · 本地工时 {{ localStats.logDays }} 天 · 插单 {{ localStats.interrupts }} 次 · 挂起 {{ localStats.snoozed }} 条 · 排序置顶 {{ localStats.pins }} 条
          </div>
          <p
            v-if="feedback"
            class="mt-1.5 text-[11px] font-medium"
            :class="feedback.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'"
          >
            {{ feedback.text }}
          </p>
        </div>

        <!-- Direct Sync Operations -->
        <div class="grid grid-cols-2 gap-2">
          <Button
            variant="secondary"
            size="sm"
            icon="i-lucide-plug"
            class="!h-8 !rounded-lg !text-xs"
            :disabled="!dav.url.trim() || !!busy"
            @click="handleTest"
          >
            {{ busy === 'test' ? '测试中…' : '测试连接' }}
          </Button>
          <Button
            variant="primary"
            size="sm"
            icon="i-lucide-cloud-upload"
            class="!h-8 !rounded-lg !text-xs"
            :disabled="!dav.url.trim() || !!busy"
            @click="handleUpload"
          >
            {{ busy === 'upload' ? '上传中…' : '立即备份到云端' }}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon="i-lucide-git-merge"
            class="!h-8 !rounded-lg !text-xs"
            :disabled="!dav.url.trim() || !!busy"
            @click="handleRestore('merge')"
          >
            {{ busy === 'merge' ? '拉取合并中…' : '从云端合并恢复' }}
          </Button>
          <Button
            :variant="confirmingOverwrite ? 'destructive' : 'outline'"
            size="sm"
            icon="i-lucide-cloud-download"
            class="!h-8 !rounded-lg !text-xs"
            :class="confirmingOverwrite ? '' : 'text-rose-600 border-rose-200 hover:bg-rose-50 dark:text-rose-300 dark:border-rose-500/30 dark:hover:bg-rose-500/15'"
            :disabled="!dav.url.trim() || !!busy"
            @click="handleRestore('overwrite')"
          >
            {{
              busy === 'overwrite'
                ? '拉取覆盖中…'
                : confirmingOverwrite
                  ? '再次点击确认覆盖本地'
                  : '从云端覆盖恢复'
            }}
          </Button>
        </div>
      </div>

      <footer class="flex shrink-0 items-center justify-end gap-2 border-t border-slate-100 px-4 py-3 dark:border-[#25204d]">
        <Button variant="ghost" size="sm" @click="emit('update:open', false)">取消</Button>
        <Button variant="primary" size="sm" icon="i-lucide-save" @click="submit">
          {{ activeTab === 'aitop' ? '保存并刷新' : '保存 WebDAV 配置' }}
        </Button>
      </footer>
    </DialogContent>
  </DialogRoot>
</template>
