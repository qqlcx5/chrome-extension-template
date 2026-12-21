import { computed, ref } from 'vue';

/**
 * 通用列表多选管理器：支持单选、Shift 区间连选、分组全选/取消、清空。
 */
export function useBatchSelection() {
  const selectedIds = ref<Set<string>>(new Set());
  const lastAnchorId = ref<string | null>(null);

  const count = computed(() => selectedIds.value.size);
  const idsList = computed(() => [...selectedIds.value]);

  function isSelected(id: string): boolean {
    return selectedIds.value.has(id);
  }

  function toggle(id: string, opts?: { shiftKey?: boolean; orderedIds?: readonly string[] }) {
    const next = new Set(selectedIds.value);
    if (opts?.shiftKey && lastAnchorId.value && opts.orderedIds?.length) {
      const a = opts.orderedIds.indexOf(lastAnchorId.value);
      const b = opts.orderedIds.indexOf(id);
      if (a !== -1 && b !== -1) {
        const [start, end] = a < b ? [a, b] : [b, a];
        const shouldSelect = !next.has(id);
        for (let i = start; i <= end; i++) {
          const targetId = opts.orderedIds[i];
          if (!targetId) continue;
          if (shouldSelect) next.add(targetId);
          else next.delete(targetId);
        }
        selectedIds.value = next;
        lastAnchorId.value = id;
        return;
      }
    }
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    selectedIds.value = next;
    lastAnchorId.value = id;
  }

  function setMany(ids: readonly string[], checked: boolean) {
    const next = new Set(selectedIds.value);
    for (const id of ids) {
      if (checked) next.add(id);
      else next.delete(id);
    }
    selectedIds.value = next;
  }

  function toggleGroup(ids: readonly string[]) {
    if (!ids.length) return;
    const allIn = ids.every((id) => selectedIds.value.has(id));
    setMany(ids, !allIn);
  }

  function isGroupAllSelected(ids: readonly string[]): boolean {
    return ids.length > 0 && ids.every((id) => selectedIds.value.has(id));
  }

  function isGroupPartialSelected(ids: readonly string[]): boolean {
    if (!ids.length) return false;
    let hits = 0;
    for (const id of ids) {
      if (selectedIds.value.has(id)) hits++;
    }
    return hits > 0 && hits < ids.length;
  }

  function clear() {
    if (selectedIds.value.size === 0) return;
    selectedIds.value = new Set();
    lastAnchorId.value = null;
  }

  function prune(validIds: Set<string>) {
    let changed = false;
    const next = new Set<string>();
    for (const id of selectedIds.value) {
      if (validIds.has(id)) next.add(id);
      else changed = true;
    }
    if (changed) selectedIds.value = next;
  }

  return {
    selectedIds,
    count,
    idsList,
    isSelected,
    toggle,
    setMany,
    toggleGroup,
    isGroupAllSelected,
    isGroupPartialSelected,
    clear,
    prune,
  };
}
