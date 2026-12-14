import { computed, onUnmounted, ref } from 'vue';
import dayjs from 'dayjs';
import type { AitopItem, BoardState } from '@/types/aitop';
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
  showToast?: (msg: string, type?: 'success' | 'info' | 'warning' | 'error') => void,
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
  onUnmounted(() => clearInterval(tickTimer));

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
   * 原子无闪烁同步：
   * 1. 先在后台拉全量事项 + 工时明细，不清空当前视图；
   * 2. Token 过期或拉取失败时保留现有本地缓存，只给出柔和提示；
   * 3. 全部就绪后一次性原子替换，彻底避免「刚打开先闪 0h 几秒后再跳出来」。
   */
  async function refresh(options?: { silent?: boolean }) {
    if (loading.value) return;
    loading.value = true;

    const prevById = new Map(items.value.map((i) => [i.objectId, i]));
    const res = await fetchItems();

    if (!res.items.length) {
      error.value = res.error ?? '未取到事项数据（登录态可能已过期）';
      loading.value = false;
      if (items.value.length > 0 && !options?.silent) {
        showToast?.('刷新失败，继续使用本地缓存快照（请检查 AITOP 登录态）', 'warning');
      }
      return;
    }

    // 先继承旧缓存里已有工时，再拉最新工时覆盖
    let nextItems = res.items.map((it) => {
      const prev = prevById.get(it.objectId);
      return prev?.manHours.length ? { ...it, manHours: prev.manHours } : it;
    });

    const ids = hoursTargets(nextItems);
    let hoursOk = nextItems.some((i) => i.manHours.length > 0);
    if (ids.length > 0) {
      const { ok, manHours } = await fetchManHours(ids);
      if (Object.keys(manHours).length) {
        nextItems = nextItems.map((it) => {
          const fresh = manHours[it.objectId];
          return fresh ? { ...it, manHours: fresh } : it;
        });
      }
      hoursOk = ok || nextItems.some((i) => i.manHours.length > 0);
    }

    items.value = nextItems;
    source.value = res.source;
    error.value = res.error ?? '';
    hoursAvailable.value = hoursOk;
    syncedAt.value = Date.now();
    await persist();
    loading.value = false;

    if (!options?.silent) {
      showToast?.(`已同步 ${nextItems.length} 条事项`, 'success');
    }
  }

  /**
   * 本地优先启动：
   * - 有本地缓存直接秒开，绝不擅自自动重抓；
   * - 仅首次打开无任何缓存时自动拉取一次；
   * - 之后仅在用户手动点刷新、按 R 键、改设置时才重新拉取。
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
      return;
    }
    if (items.value.length === 0) {
      await refresh({ silent: true });
    }
  }

  async function saveSetting(next?: BoardSettings) {
    if (next) settings.value = { ...next };
    await saveSettings(settings.value);
    await refresh();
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
