import { computed, onUnmounted, ref } from 'vue';
import dayjs from 'dayjs';
import { browser } from 'wxt/browser';
import type { AitopItem, AitopManHour, BoardState } from '@/types/aitop';
import type { ToastOptions, ToastType } from './useToast';
import {
  CACHE_TTL_MS,
  fetchItems,
  fetchManHours,
  loadCache,
  loadCacheSync,
  loadSettings,
  saveCache,
  saveSettings,
  type BoardSettings,
} from '@/services/aitop/source';
import { isClosed } from '@/services/aitop/plan';

export function useAitopData(
  state: BoardState,
  showToast?: (msg: string, type?: ToastType, opts?: ToastOptions) => void,
) {
  // 0ms 同步首帧水合：打开扩展瞬间即刻渲染上次缓存，不闪空画面
  const bootstrap = loadCacheSync();
  const items = ref<AitopItem[]>(bootstrap?.items ?? []);
  const source = ref<'page' | 'proxy' | 'none'>(bootstrap?.source ?? 'none');
  const error = ref('');
  const loading = ref(false);
  const syncedAt = ref(bootstrap?.at ?? 0);
  const hoursAvailable = ref(bootstrap ? bootstrap.items.some((i) => i.manHours.length > 0) : false);
  const settings = ref<BoardSettings>({ jobNum: '', workspaceKey: '', workspaceName: '' });

  // 每分钟轻推一次，保证顶栏相对时间（如「12 分钟前」）准确刷新
  const nowTick = ref(Date.now());
  const tickTimer = setInterval(() => {
    nowTick.value = Date.now();
  }, 60_000);

  // 监听 AITOP 登录态自动恢复：登录失效后用户在其他标签页登录成功，自动静默同步，无需回来手动重刷
  function handleStorageChange(changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, areaName: string) {
    if (areaName !== 'local') return;
    if (changes.aitop_session?.newValue && (error.value || items.value.length === 0) && !loading.value) {
      void refresh({ silent: false });
    }
  }
  browser.storage.onChanged.addListener(handleStorageChange);

  onUnmounted(() => {
    clearInterval(tickTimer);
    browser.storage.onChanged.removeListener(handleStorageChange);
  });

  const sourceLabel = computed(() =>
    source.value === 'page' ? '页面接口' : source.value === 'proxy' ? '本地代理' : '本地缓存',
  );

  const isCacheStale = computed(() => {
    if (!syncedAt.value) return false;
    const diff = nowTick.value - syncedAt.value;
    return diff > CACHE_TTL_MS || !dayjs(syncedAt.value).isSame(dayjs(nowTick.value), 'day');
  });

  const cacheAgeLabel = computed(() => {
    if (!syncedAt.value) return '未同步';
    const diffSec = Math.max(0, Math.floor((nowTick.value - syncedAt.value) / 1000));
    if (diffSec < 60) return '刚刚同步';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin} 分钟前`;
    const diffHour = Math.floor(diffMin / 60);
    if (diffHour < 24 && dayjs(syncedAt.value).isSame(dayjs(nowTick.value), 'day')) {
      return `${diffHour} 小时前`;
    }
    return `${dayjs(syncedAt.value).format('M/D HH:mm')} 快照`;
  });

  async function persist() {
    await saveCache({
      at: syncedAt.value || Date.now(),
      source: source.value,
      items: items.value,
    });
  }

  function hoursTargets(list: AitopItem[]): string[] {
    const cutoff = dayjs().subtract(120, 'day');
    return list
      .filter((item) => {
        if (state.plan[item.objectId]) return true;
        if (Object.values(state.logs).some((per) => per[item.objectId] != null)) return true;
        if (!isClosed(item)) return true;
        return !!item.updatedAt && dayjs(item.updatedAt).isAfter(cutoff);
      })
      .map((item) => item.objectId);
  }

  /**
   * 远端回读成功时以远端最新工时明细为准（含空数组，避免旧缓存永久残留导致各模块状态漂移）；
   * 仅在单条请求失败（objectId 不在 manHours map 中）时才保留旧缓存。
   */
  function mergeManHours(_prev: AitopManHour[], fresh: AitopManHour[]): AitopManHour[] {
    return fresh
      .filter((r) => r.workDate && r.hours > 0)
      .sort((a, b) => a.workDate.localeCompare(b.workDate));
  }

  /**
   * 原子无闪烁增量合并同步：
   * 1. 先在后台拉最新事项 + 工时明细，不清空当前视图；
   * 2. 按 objectId 增量合并：最新拉取到的同 ID 事项替换旧数据，未在本次返回但有历史工时/排期的旧事项予以保留；
   * 3. 工时明细按 workDate 合并，最新同日工时替换旧值，历史日期记录不被意外覆盖。
   */
  async function refresh(options?: { silent?: boolean; replaceAll?: boolean }) {
    if (loading.value) return;
    loading.value = true;

    const prevById = options?.replaceAll
      ? new Map<string, AitopItem>()
      : new Map(items.value.map((i) => [i.objectId, i]));
    const res = await fetchItems();

    if (!res.items.length) {
      error.value = res.error ?? '未取到事项数据（登录态可能已过期）';
      loading.value = false;
      if (items.value.length > 0 && !options?.silent) {
        showToast?.('刷新失败，继续使用本地缓存快照（请检查 AITOP 登录态）', 'warning');
      }
      return;
    }

    // 1. 以旧缓存为底，按 objectId 用最新拉取到的事项替换对应旧项（保留旧项已有 manHours 供后续按日期合并）
    const mergedById = new Map<string, AitopItem>(prevById);
    const freshIds = new Set<string>();
    for (const it of res.items) {
      freshIds.add(it.objectId);
      const prev = prevById.get(it.objectId);
      mergedById.set(
        it.objectId,
        prev?.manHours.length ? { ...it, manHours: prev.manHours } : it,
      );
    }

    // 2. 不在最新远端列表中的旧缓存项：仅保留有历史工时/日志的记录用于洞察复盘，并强制标为已归档（防止旧的「待处理/进行中」僵尸项继续卡在待排期）
    let nextItems: AitopItem[] = [];
    for (const it of mergedById.values()) {
      if (freshIds.has(it.objectId)) {
        nextItems.push(it);
        continue;
      }
      const hasHistory =
        it.manHours.length > 0 ||
        Object.values(state.logs).some((per) => (per[it.objectId] ?? 0) > 0);
      if (hasHistory) {
        nextItems.push(
          isClosed(it)
            ? it
            : {
                ...it,
                status: '已归档/已转出',
                statusType: 'Finished',
              },
        );
      }
      if (state.plan[it.objectId]) {
        delete state.plan[it.objectId];
      }
    }

    const ids = hoursTargets(nextItems);
    let hoursOk = nextItems.some((i) => i.manHours.length > 0);
    let manHours: Record<string, AitopManHour[]> = {};
    if (ids.length > 0) {
      const fetched = await fetchManHours(ids);
      manHours = fetched.manHours;
      if (Object.keys(manHours).length) {
        nextItems = nextItems.map((it) => {
          const fresh = manHours[it.objectId];
          if (!fresh) return it;
          return { ...it, manHours: mergeManHours(it.manHours, fresh) };
        });
      }
      hoursOk = fetched.ok || nextItems.some((i) => i.manHours.length > 0);
    }

    items.value = nextItems;
    // 自动清理已被远端覆盖/对齐的本地草稿工时（防止已写回或远端已有的记录长期挂着幽灵差异）
    const freshManHourIds = new Set(Object.keys(manHours));
    for (const it of nextItems) {
      if (!freshManHourIds.has(it.objectId)) continue;
      for (const [d, per] of Object.entries(state.logs)) {
        const local = per[it.objectId] ?? 0;
        if (local <= 0) continue;
        const remote = it.manHours.find((m) => m.workDate === d)?.hours ?? 0;
        if (remote >= local) {
          delete per[it.objectId];
          if (Object.keys(per).length === 0) delete state.logs[d];
        }
      }
    }
    // 自动清理已完结且无未写回本地工时的残留排期，减少手动整理
    for (const it of nextItems) {
      if (!isClosed(it) || !state.plan[it.objectId]) continue;
      const hasPendingLocal = Object.entries(state.logs).some(([d, per]) => {
        const local = per[it.objectId] ?? 0;
        if (local <= 0) return false;
        const remote = it.manHours.find((m) => m.workDate === d)?.hours ?? 0;
        return local !== remote;
      });
      if (!hasPendingLocal) {
        delete state.plan[it.objectId];
      }
    }
    source.value = res.source;
    error.value = res.error ?? '';
    hoursAvailable.value = hoursOk;
    syncedAt.value = Date.now();
    await persist();
    loading.value = false;

    if (!options?.silent) {
      const preserved = nextItems.length - freshIds.size;
      showToast?.(
        preserved > 0
          ? `已合并同步 ${freshIds.size} 条最新事项（保留 ${preserved} 条历史记录）`
          : `已合并同步 ${nextItems.length} 条事项`,
        'success',
      );
    }
  }

  /**
   * 0ms 缓存秒开 + 后台静默同步最新状态（Stale-While-Revalidate）：
   * - 有缓存立刻渲染首帧不白屏；
   * - 若缓存距今超过 60 秒，后台静默拉取 AITOP 最新状态，确保已关闭任务/缺陷自动更新。
   */
  async function initData() {
    settings.value = await loadSettings();
    const cache = await loadCache();
    if (cache && cache.items.length > 0) {
      if (cache.at >= syncedAt.value || items.value.length === 0) {
        items.value = cache.items;
        source.value = cache.source;
        syncedAt.value = cache.at;
        hoursAvailable.value = cache.items.some((i) => i.manHours.length > 0);
      }
      if (Date.now() - syncedAt.value > 60_000) {
        void refresh({ silent: true });
      }
      return;
    }
    if (items.value.length === 0) {
      await refresh({ silent: true });
    }
  }

  async function saveSetting(next?: BoardSettings) {
    const scopeChanged =
      !!next &&
      (next.jobNum !== settings.value.jobNum || next.workspaceKey !== settings.value.workspaceKey);
    if (next) settings.value = { ...next };
    await saveSettings(settings.value);
    await refresh({ replaceAll: scopeChanged });
  }

  function patchItem(objectId: string, patch: Partial<AitopItem>) {
    items.value = items.value.map((it) => (it.objectId === objectId ? { ...it, ...patch } : it));
  }

  return {
    items,
    source,
    sourceLabel,
    error,
    loading,
    syncedAt,
    cacheAgeLabel,
    isCacheStale,
    hoursAvailable,
    settings,
    persist,
    refresh,
    initData,
    saveSetting,
    patchItem,
  };
}
