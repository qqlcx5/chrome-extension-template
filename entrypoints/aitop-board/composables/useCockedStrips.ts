import { computed, ref } from 'vue';

export const COCKED_STORAGE_KEY = 'aitop_board_cocked_v1';
export const COCKED_CHANGED_EVENT = 'aitop:cocked-changed';
export const COCKED_SOFT_LIMIT = 3;

export interface CockedEntry {
  nextAction: string;
  ifThen?: string;
  updatedAt: number;
}

export interface CockedStoragePayload {
  ids: string[];
  notes: Record<string, CockedEntry>;
}

export interface CockedActionResult {
  cocked: boolean;
  count: number;
  overLimit: boolean;
  warning?: string;
}

function normalizePayload(raw: unknown): CockedStoragePayload {
  if (Array.isArray(raw)) {
    const ids = Array.from(new Set(raw.filter((x): x is string => typeof x === 'string' && x.length > 0)));
    const notes: Record<string, CockedEntry> = {};
    const now = Date.now();
    for (const id of ids) {
      notes[id] = { nextAction: '', updatedAt: now };
    }
    return { ids, notes };
  }
  if (!raw || typeof raw !== 'object') {
    return { ids: [], notes: {} };
  }
  const obj = raw as Record<string, unknown>;
  const ids = Array.isArray(obj.ids)
    ? Array.from(new Set(obj.ids.filter((x): x is string => typeof x === 'string' && x.length > 0)))
    : [];
  const rawNotes = obj.notes && typeof obj.notes === 'object' ? (obj.notes as Record<string, unknown>) : {};
  const notes: Record<string, CockedEntry> = {};

  for (const id of ids) {
    const entry = rawNotes[id];
    if (entry && typeof entry === 'object') {
      const rec = entry as Record<string, unknown>;
      const nextAction = typeof rec.nextAction === 'string' ? rec.nextAction : '';
      const ifThen = typeof rec.ifThen === 'string' && rec.ifThen.trim() ? rec.ifThen : undefined;
      const updatedAt = typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : Date.now();
      notes[id] = { nextAction, ifThen, updatedAt };
    } else {
      notes[id] = { nextAction: '', updatedAt: Date.now() };
    }
  }

  return { ids, notes };
}

export function loadCockedState(): CockedStoragePayload {
  if (typeof localStorage === 'undefined') {
    return { ids: [], notes: {} };
  }
  try {
    const raw = localStorage.getItem(COCKED_STORAGE_KEY);
    if (!raw) return { ids: [], notes: {} };
    return normalizePayload(JSON.parse(raw));
  } catch {
    return { ids: [], notes: {} };
  }
}

const initial = loadCockedState();
const cockedIdsRef = ref<string[]>(initial.ids);
const cockedNotesRef = ref<Record<string, CockedEntry>>(initial.notes);

let listenersBound = false;

function syncFromStorage() {
  const latest = loadCockedState();
  cockedIdsRef.value = latest.ids;
  cockedNotesRef.value = latest.notes;
}

function bindGlobalListeners() {
  if (listenersBound || typeof window === 'undefined') return;
  listenersBound = true;

  window.addEventListener(COCKED_CHANGED_EVENT, (ev: Event) => {
    const custom = ev as CustomEvent<CockedStoragePayload | undefined>;
    if (custom.detail && Array.isArray(custom.detail.ids)) {
      const normalized = normalizePayload(custom.detail);
      cockedIdsRef.value = normalized.ids;
      cockedNotesRef.value = normalized.notes;
    } else {
      syncFromStorage();
    }
  });

  window.addEventListener('storage', (ev: StorageEvent) => {
    if (ev.key === COCKED_STORAGE_KEY) {
      syncFromStorage();
    }
  });
}

function persistAndBroadcast(payload: CockedStoragePayload) {
  const normalized = normalizePayload(payload);
  cockedIdsRef.value = normalized.ids;
  cockedNotesRef.value = normalized.notes;

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(COCKED_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      /* ignore quota errors */
    }
  }

  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(
        new CustomEvent<CockedStoragePayload>(COCKED_CHANGED_EVENT, {
          detail: normalized,
        }),
      );
    } catch {
      /* ignore dispatch errors */
    }
  }
}

/**
 * ATC「歪斜锚点（Cocked Strip）」+ 微缩 I-PASS 断点卡状态管理
 * - 软上限 ≤ 3（超限时返回友好提示，不硬阻断）
 * - 持久化至 localStorage (`aitop_board_cocked_v1`)
 * - 派发/监听 `window` 自定义事件 `aitop:cocked-changed` 实现跨组件实时联动
 */
export function useCockedStrips() {
  bindGlobalListeners();

  const cockedIds = computed(() => cockedIdsRef.value);
  const cockedNotes = computed(() => cockedNotesRef.value);
  const cockedSet = computed(() => new Set(cockedIdsRef.value));
  const cockedCount = computed(() => cockedIdsRef.value.length);
  const isOverSoftLimit = computed(() => cockedIdsRef.value.length > COCKED_SOFT_LIMIT);
  const softLimitHint = computed(() =>
    isOverSoftLimit.value
      ? `当前已错位 ${cockedIdsRef.value.length} 条（建议 ≤ ${COCKED_SOFT_LIMIT} 条，避免断点过多失焦）`
      : null,
  );

  function isCocked(objectId: string): boolean {
    return cockedSet.value.has(objectId);
  }

  function getCockedNote(objectId: string): CockedEntry | undefined {
    return cockedNotesRef.value[objectId];
  }

  function cock(
    objectId: string,
    note?: { nextAction?: string; ifThen?: string },
  ): CockedActionResult {
    const ids = cockedIdsRef.value.includes(objectId)
      ? [...cockedIdsRef.value]
      : [...cockedIdsRef.value, objectId];
    const prev = cockedNotesRef.value[objectId];
    const nextAction =
      note?.nextAction !== undefined ? note.nextAction.trim() : (prev?.nextAction ?? '');
    const ifThenRaw =
      note?.ifThen !== undefined ? note.ifThen.trim() : (prev?.ifThen ?? '');

    const notes: Record<string, CockedEntry> = {
      ...cockedNotesRef.value,
      [objectId]: {
        nextAction,
        ifThen: ifThenRaw || undefined,
        updatedAt: Date.now(),
      },
    };

    persistAndBroadcast({ ids, notes });

    const count = ids.length;
    const overLimit = count > COCKED_SOFT_LIMIT;
    return {
      cocked: true,
      count,
      overLimit,
      warning: overLimit
        ? `已错位 ${count} 条（建议同时保持 ≤ ${COCKED_SOFT_LIMIT} 条歪斜锚点，完成后及时归位）`
        : undefined,
    };
  }

  function uncock(objectId: string): CockedActionResult {
    const ids = cockedIdsRef.value.filter((id) => id !== objectId);
    const notes = { ...cockedNotesRef.value };
    delete notes[objectId];
    persistAndBroadcast({ ids, notes });

    const count = ids.length;
    return {
      cocked: false,
      count,
      overLimit: count > COCKED_SOFT_LIMIT,
    };
  }

  function toggleCock(
    objectId: string,
    defaultNextAction?: string,
  ): CockedActionResult {
    if (isCocked(objectId)) {
      return uncock(objectId);
    }
    return cock(objectId, defaultNextAction ? { nextAction: defaultNextAction } : undefined);
  }

  function updateCockedNote(
    objectId: string,
    patch: { nextAction?: string; ifThen?: string },
  ): void {
    cock(objectId, patch);
  }

  function replaceCockedIds(ids: readonly string[]): void {
    const unique = Array.from(new Set(ids.filter((x) => typeof x === 'string' && x.length > 0)));
    const now = Date.now();
    const notes: Record<string, CockedEntry> = {};
    for (const id of unique) {
      notes[id] = cockedNotesRef.value[id] ?? { nextAction: '', updatedAt: now };
    }
    persistAndBroadcast({ ids: unique, notes });
  }

  function clearAllCocked(): void {
    persistAndBroadcast({ ids: [], notes: {} });
  }

  return {
    cockedIds,
    cockedNotes,
    cockedSet,
    cockedCount,
    isOverSoftLimit,
    softLimitHint,
    isCocked,
    getCockedNote,
    cock,
    uncock,
    toggleCock,
    updateCockedNote,
    replaceCockedIds,
    clearAllCocked,
  };
}
