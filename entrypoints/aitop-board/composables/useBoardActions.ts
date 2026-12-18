import { computed, ref, type ComputedRef, type Ref } from 'vue';
import dayjs from 'dayjs';
import type { AitopItem } from '@/types/aitop';
import {
  fetchItemValue,
  fetchManHours,
  runItemTransition,
  saveManHours,
  updateItemFields,
  type BoardSettings,
} from '@/services/aitop/source';
import {
  checkDailyTotal,
  checkWritable,
  type ReconcileItem,
  type WriteCheck,
} from '@/services/aitop/writable';
import type { ReconcileRow } from '@/services/aitop/plan';
import type { TransitionOption } from '@/services/aitop/transition';

export function useBoardActions(deps: {
  items: Ref<AitopItem[]>;
  byId: ComputedRef<Map<string, AitopItem>>;
  settings: Ref<BoardSettings>;
  reconcile: ComputedRef<ReconcileRow[]>;
  patchItem: (objectId: string, patch: Partial<AitopItem>) => void;
  persist: () => Promise<void>;
  showToast: (msg: string, type?: 'success' | 'info' | 'warning' | 'error') => void;
}) {
  const writingKey = ref('');
  const writingAll = ref(false);
  const transitioning = ref(false);
  const savingPlanHours = ref(false);
  const savingSolution = ref(false);
  const copied = ref(false);
  const failedWriteKeys = ref<Set<string>>(new Set());
  const writeFailedCount = computed(() => failedWriteKeys.value.size);

  const isWriting = (objectId: string, date: string) => writingKey.value === `${date}-${objectId}`;

  function writeCheck(item: AitopItem, date: string, hours: number): WriteCheck {
    const base = checkWritable(item, deps.settings.value.jobNum, date, hours);
    return base.ok ? checkDailyTotal(deps.items.value, date, item.objectId, hours) : base;
  }

  const reconcileRows = computed<ReconcileItem[]>(() =>
    deps.reconcile.value.map((row) => {
      const item = deps.byId.value.get(row.objectId);
      return {
        ...row,
        check: item ? writeCheck(item, row.date, row.local) : { ok: false, reason: '事项已不在列表里' },
        writing: isWriting(row.objectId, row.date),
      };
    }),
  );

  const gapCount = computed(() => reconcileRows.value.filter((r) => r.gap > 0).length);
  const totalGapHours = computed(
    () => Math.round(reconcileRows.value.filter((r) => r.gap > 0).reduce((s, r) => s + r.gap, 0) * 10) / 10,
  );

  const pendingText = computed(() =>
    deps.reconcile.value
      .filter((r) => r.gap > 0)
      .map((p) => `${p.date}\t${p.key}\t${p.name}\t需补登 ${p.gap}h（本地 ${p.local}h / AITOP ${p.remote}h）`)
      .join('\n'),
  );

  async function writeHours(objectId: string, date: string, hours: number): Promise<boolean> {
    const item = deps.byId.value.get(objectId);
    if (!item) return false;
    const check = writeCheck(item, date, hours);
    if (!check.ok) {
      deps.showToast(check.reason ?? '不能写回', 'warning');
      return false;
    }

    const key = `${date}-${objectId}`;
    writingKey.value = key;
    const res = await saveManHours({ objectId, itemTypeId: item.itemTypeId!, workDate: date, hours });
    if (res.ok) {
      if (failedWriteKeys.value.has(key)) {
        const next = new Set(failedWriteKeys.value);
        next.delete(key);
        failedWriteKeys.value = next;
      }
      const { manHours } = await fetchManHours([objectId]);
      const records = manHours[objectId];
      if (records) {
        deps.patchItem(objectId, { manHours: records });
        await deps.persist();
      }
      deps.showToast(`已写回 ${item.key} · ${date} · ${hours}h`);
    } else {
      const next = new Set(failedWriteKeys.value);
      next.add(key);
      failedWriteKeys.value = next;
      deps.showToast(`写回失败：${res.error}`, 'error');
    }
    writingKey.value = '';
    return res.ok;
  }

  async function writeAllPending() {
    const rows = reconcileRows.value.filter((r) => r.gap > 0 && r.check.ok);
    if (!rows.length) return;
    writingAll.value = true;
    let done = 0;
    for (const row of rows) {
      if (await writeHours(row.objectId, row.date, row.local)) done++;
    }
    writingAll.value = false;
    deps.showToast(`写回 ${done}/${rows.length} 条`, done === rows.length ? 'success' : 'warning');
  }

  async function clearHours(objectId: string, date: string, onCleared?: () => void): Promise<boolean> {
    const item = deps.byId.value.get(objectId);
    if (!item?.itemTypeId) {
      deps.showToast('没取到事项类型 ID，无法清除远端工时', 'warning');
      return false;
    }
    const key = `${date}-${objectId}`;
    writingKey.value = key;
    const res = await saveManHours({ objectId, itemTypeId: item.itemTypeId, workDate: date, hours: null });
    if (res.ok) {
      if (failedWriteKeys.value.has(key)) {
        const next = new Set(failedWriteKeys.value);
        next.delete(key);
        failedWriteKeys.value = next;
      }
      const { manHours } = await fetchManHours([objectId]);
      const records = manHours[objectId] ?? item.manHours.filter((r) => r.workDate !== date);
      deps.patchItem(objectId, { manHours: records });
      onCleared?.();
      await deps.persist();
      deps.showToast(`已清除 ${item.key} · ${date} 的 AITOP 工时`);
    } else {
      deps.showToast(`清除失败：${res.error}`, 'error');
    }
    writingKey.value = '';
    return res.ok;
  }

  async function updatePlanHours(objectId: string, hours: number): Promise<boolean> {
    const item = deps.byId.value.get(objectId);
    if (!item) return false;
    if (!Number.isFinite(hours) || hours < 0 || hours > 240) {
      deps.showToast('计划工时需在 0–240h 之间', 'warning');
      return false;
    }
    const rounded = Math.round(hours * 10) / 10;
    savingPlanHours.value = true;
    const res = await updateItemFields({ objectId, values: { PlanTime: rounded } });
    if (!res.ok) {
      savingPlanHours.value = false;
      deps.showToast(`写回计划工时失败：${res.error}`, 'error');
      return false;
    }
    const landed = await fetchItemValue(objectId, 'PlanTime');
    savingPlanHours.value = false;
    if (!landed.ok || landed.value == null) {
      deps.showToast(`计划工时未落库：${landed.error ?? '该事项类型可能不允许修改 PlanTime'}`, 'warning');
      return false;
    }
    deps.patchItem(objectId, { planHours: Number(landed.value) });
    await deps.persist();
    deps.showToast(`已更新 ${item.key} 计划工时为 ${landed.value}h`);
    return true;
  }

  async function updateSolution(objectId: string, solution: string): Promise<boolean> {
    const item = deps.byId.value.get(objectId);
    if (!item || !solution.trim()) return false;
    savingSolution.value = true;
    const res = await updateItemFields({ objectId, values: { solution: [solution] } });
    if (!res.ok) {
      savingSolution.value = false;
      deps.showToast(`写回解决方案失败：${res.error}`, 'error');
      return false;
    }
    const landed = await fetchItemValue(objectId, 'solution');
    savingSolution.value = false;
    const landedVal = Array.isArray(landed.value) ? landed.value[0] : landed.value;
    if (!landed.ok || !landedVal || String(landedVal) !== solution) {
      deps.showToast(
        `解决方案未落库：${landed.error ?? '接口返回成功但回读值未生效'}`,
        'warning',
      );
      return false;
    }
    deps.showToast(`已将 ${item.key} 解决方案写回为「${solution}」`);
    return true;
  }

  async function confirmTransition(
    item: AitopItem | null,
    payload: {
      workflowId: string;
      option: TransitionOption;
      extraFields?: Record<string, number | string | string[]>;
    },
  ): Promise<boolean> {
    if (!item?.statusId) return false;
    transitioning.value = true;

    const fieldsToPatch: Record<string, number | string | string[]> = { ...(payload.extraFields ?? {}) };
    if (!item.actualStart) {
      fieldsToPatch.Actual_start_time = Date.now();
    }

    if (Object.keys(fieldsToPatch).length > 0) {
      const patch = await updateItemFields({
        objectId: item.objectId,
        values: fieldsToPatch,
      });
      if (!patch.ok) {
        transitioning.value = false;
        deps.showToast(`补齐前置字段失败：${patch.error}`, 'error');
        return false;
      }
      if (fieldsToPatch.Actual_start_time != null) {
        const landed = await fetchItemValue(item.objectId, 'Actual_start_time');
        if (!landed.ok || landed.value == null) {
          transitioning.value = false;
          deps.showToast(`实际开始时间没写进去：${landed.error ?? '接口返回成功但字段仍为空'}`, 'error');
          return false;
        }
        deps.patchItem(item.objectId, { actualStart: dayjs(Number(fieldsToPatch.Actual_start_time)).format('YYYY-MM-DD') });
      }
      if (fieldsToPatch.Actual_end_time != null) {
        deps.patchItem(item.objectId, { actualEnd: dayjs(Number(fieldsToPatch.Actual_end_time)).format('YYYY-MM-DD') });
      }
      if (typeof fieldsToPatch.Completion_time === 'number') {
        deps.patchItem(item.objectId, { doneHours: fieldsToPatch.Completion_time });
      }
      await deps.persist();
    }

    const res = await runItemTransition({
      itemId: item.objectId,
      workflowId: payload.workflowId,
      currentState: item.statusId,
      transition: payload.option.name,
    });
    transitioning.value = false;
    if (!res.ok) {
      deps.showToast(`扭转失败：${res.error}`, 'error');
      return false;
    }
    const next = res.status;
    deps.patchItem(item.objectId, {
      status: next?.name ?? payload.option.targetName,
      statusId: next?.objectId ?? payload.option.targetId,
      statusType: next?.type ?? payload.option.targetType ?? item.statusType,
    });
    await deps.persist();
    deps.showToast(`${item.key} 已扭到「${next?.name ?? payload.option.targetName}」`);
    return true;
  }

  async function writeItemSchedule(input: {
    objectId: string;
    startDate: string;
    endDate: string;
    hours: number;
  }): Promise<{ ok: boolean; error?: string }> {
    const item = deps.byId.value.get(input.objectId);
    if (!item) return { ok: false, error: '事项不存在' };
    const endDate = input.endDate >= input.startDate ? input.endDate : input.startDate;
    const startMs = dayjs(input.startDate).startOf('day').valueOf();
    const endMs = dayjs(endDate).startOf('day').valueOf();
    const planHours = Math.round(Math.max(0.5, Math.min(24, Number(input.hours) || 1)) * 10) / 10;

    const values: Record<string, number> = {
      PlanStartTime: startMs,
      PlanFinishTime: endMs,
      PlanTime: planHours,
    };
    const res = await updateItemFields({ objectId: input.objectId, values });
    if (!res.ok) {
      return { ok: false, error: res.error ?? '写回 AITOP 失败' };
    }

    // 写后回读校验：防网关静默丢字段（与 updatePlanHours / confirmTransition 策略对齐）
    const [landedStart, landedEnd, landedPlanTime] = await Promise.all([
      fetchItemValue(input.objectId, 'PlanStartTime'),
      fetchItemValue(input.objectId, 'PlanFinishTime'),
      fetchItemValue(input.objectId, 'PlanTime'),
    ]);
    if (!landedStart.ok || !landedEnd.ok || !landedPlanTime.ok) {
      const err = landedStart.error ?? landedEnd.error ?? landedPlanTime.error ?? '回读校验失败';
      return { ok: false, error: `排期写后回读校验失败：${err}` };
    }

    const missing: string[] = [];
    if (landedStart.value == null) missing.push('PlanStartTime');
    if (landedEnd.value == null) missing.push('PlanFinishTime');
    if (landedPlanTime.value == null) missing.push('PlanTime');
    if (missing.length > 0) {
      return {
        ok: false,
        error: `排期字段未落库（${missing.join('、')}），可能受事项类型权限限制或被网关静默丢弃`,
      };
    }

    const verifiedStart = dayjs(Number(landedStart.value)).isValid()
      ? dayjs(Number(landedStart.value)).format('YYYY-MM-DD')
      : input.startDate;
    const verifiedEnd = dayjs(Number(landedEnd.value)).isValid()
      ? dayjs(Number(landedEnd.value)).format('YYYY-MM-DD')
      : endDate;
    const verifiedHours = Number(landedPlanTime.value);
    if (!Number.isFinite(verifiedHours) || Math.abs(verifiedHours - planHours) > 0.05) {
      return {
        ok: false,
        error: `计划工时回读不一致（期望 ${planHours}h，实际 ${String(landedPlanTime.value)}）`,
      };
    }

    deps.patchItem(input.objectId, {
      planStart: verifiedStart,
      planEnd: verifiedEnd,
      planHours: verifiedHours,
    });
    await deps.persist();
    return { ok: true };
  }

  async function copyPending() {
    await navigator.clipboard.writeText(pendingText.value);
    copied.value = true;
    setTimeout(() => {
      copied.value = false;
    }, 1600);
  }

  return {
    writingKey,
    writingAll,
    transitioning,
    savingPlanHours,
    savingSolution,
    copied,
    isWriting,
    writeCheck,
    reconcileRows,
    gapCount,
    totalGapHours,
    writeFailedCount,
    writeHours,
    clearHours,
    updatePlanHours,
    updateSolution,
    writeItemSchedule,
    writeAllPending,
    confirmTransition,
    copyPending,
  };
}
