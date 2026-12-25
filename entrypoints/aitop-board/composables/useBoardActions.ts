import { computed, ref, type ComputedRef, type Ref } from 'vue';
import dayjs from 'dayjs';
import type { AitopItem } from '@/types/aitop';
import {
  checkTransitions,
  fetchItemValue,
  fetchItemWorkflow,
  fetchManHours,
  runItemTransition,
  saveManHours,
  updateItemFields,
  type BoardSettings,
} from '@/services/aitop/source';
import {
  checkDailyTotal,
  checkWritable,
  isStatusBlocked,
  requiredStatus,
  type ReconcileItem,
  type WriteCheck,
} from '@/services/aitop/writable';
import { isClosed, isDefect, itemLoggedOn, type ReconcileRow } from '@/services/aitop/plan';
import { effectiveTotalHours, roundHours, sumManHours } from '@/services/aitop/hours';
import {
  pickPreferredClosingOption,
  toTransitionOptions,
  transitionsFrom,
  type TransitionOption,
} from '@/services/aitop/transition';

export type BatchActionMode = 'active' | 'log' | 'complete' | 'pipeline';

export interface BatchWorkflowConfig {
  /** 步骤 1：如果状态阻塞无法登记工时，自动先扭转到「处理中 / 进行中」 */
  toActive: boolean;
  /** 步骤 2：批量记录工时 */
  logHours: boolean;
  hoursDate: string;
  hoursValue: number;
  hoursMode: 'add' | 'set';
  /** 记录工时后是否同步写回 AITOP */
  writeHoursRemote: boolean;
  /** 步骤 3：切换为完成/已处理/已解决等收尾状态 */
  toClosing: boolean;
  /** 缺陷收尾时的解决方案 */
  solution: string;
}

export interface BatchWorkflowItemResult {
  ok: boolean;
  steps: Array<{ label: string; ok: boolean; detail?: string }>;
  reason?: string;
}

export function useBoardActions(deps: {
  items: Ref<AitopItem[]>;
  byId: ComputedRef<Map<string, AitopItem>>;
  settings: Ref<BoardSettings>;
  reconcile: ComputedRef<ReconcileRow[]>;
  patchItem: (objectId: string, patch: Partial<AitopItem>) => void;
  persist: () => Promise<void>;
  showToast: (msg: string, type?: 'success' | 'info' | 'warning' | 'error') => void;
  getLogs?: () => Record<string, Record<string, number>>;
  setLocalHours?: (date: string, objectId: string, hours: number) => void;
}) {
  const writingKey = ref('');
  const writingAll = ref(false);
  const batchRunning = ref(false);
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

  const activeGapRows = computed(() =>
    reconcileRows.value.filter((r) => {
      if (r.gap <= 0) return false;
      const item = deps.byId.value.get(r.objectId);
      return !item || !isClosed(item);
    }),
  );
  const gapCount = computed(() => activeGapRows.value.length);
  const totalGapHours = computed(
    () => Math.round(activeGapRows.value.reduce((s, r) => s + r.gap, 0) * 10) / 10,
  );

  const pendingText = computed(() =>
    deps.reconcile.value
      .filter((r) => r.gap > 0)
      .map((p) => `${p.date}\t${p.key}\t${p.name}\t需补登 ${p.gap}h（本地 ${p.local}h / AITOP ${p.remote}h）`)
      .join('\n'),
  );

  async function writeHours(
    objectId: string,
    date: string,
    hours: number,
    opts?: { silent?: boolean },
  ): Promise<boolean> {
    const item = deps.byId.value.get(objectId);
    if (!item) return false;
    const check = writeCheck(item, date, hours);
    if (!check.ok) {
      if (!opts?.silent) deps.showToast(check.reason ?? '不能写回', 'warning');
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
      let records = manHours[objectId];
      if (!records) {
        // 远端回读失败时先按本次写入结果乐观更新本地明细，避免 UI 显示旧值
        const others = (item.manHours ?? []).filter((r) => r.workDate !== date);
        records = hours > 0 ? [...others, { workDate: date, hours: Math.round(hours * 10) / 10 }] : others;
      }
      const totalHours = sumManHours(records);
      // 与 AITOP 原生前端完全一致：写完 man-hours/record 后同步更新 Completion_time（总完成用时）
      const compRes = await updateItemFields({
        objectId,
        values: { Completion_time: totalHours },
      });
      deps.patchItem(objectId, { manHours: records, doneHours: totalHours });
      await deps.persist();
      if (!opts?.silent) {
        deps.showToast(
          compRes.ok
            ? `已写回 ${item.key} · ${date} · ${hours}h（总完成 ${totalHours}h）`
            : `已写按日工时 ${hours}h，但总完成用时同步失败：${compRes.error}`,
          compRes.ok ? 'success' : 'warning',
        );
      }
    } else {
      const next = new Set(failedWriteKeys.value);
      next.add(key);
      failedWriteKeys.value = next;
      if (!opts?.silent) deps.showToast(`写回失败：${res.error}`, 'error');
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
      if (await writeHours(row.objectId, row.date, row.local, { silent: true })) done++;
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
      const totalHours = sumManHours(records);
      await updateItemFields({ objectId, values: { Completion_time: totalHours } });
      deps.patchItem(objectId, { manHours: records, doneHours: totalHours });
      onCleared?.();
      await deps.persist();
      deps.showToast(`已清除 ${item.key} · ${date} 的 AITOP 工时（总完成 ${totalHours}h）`);
    } else {
      deps.showToast(`清除失败：${res.error}`, 'error');
    }
    writingKey.value = '';
    return res.ok;
  }

  async function updateItemDates(
    objectId: string,
    input: {
      planStart?: string;
      planEnd?: string;
      planHours?: number | null;
      actualStart?: string;
      actualEnd?: string;
    },
  ): Promise<boolean> {
    const item = deps.byId.value.get(objectId);
    if (!item) return false;
    const values: Record<string, number | null> = {};
    const localPatch: Partial<AitopItem> = {};

    // 计划起止：本地先校验合法性，且任一端变化时成对提交，避免服务端用旧值做区间校验报错
    const planStartChanged = input.planStart !== undefined && input.planStart !== (item.planStart ?? '');
    const planEndChanged = input.planEnd !== undefined && input.planEnd !== (item.planEnd ?? '');
    const nextPlanStart = input.planStart !== undefined ? input.planStart : (item.planStart ?? '');
    const nextPlanEnd = input.planEnd !== undefined ? input.planEnd : (item.planEnd ?? '');
    if (nextPlanStart && nextPlanEnd && nextPlanEnd < nextPlanStart) {
      deps.showToast(`参数错误：计划完成（${nextPlanEnd}）不能早于计划开始（${nextPlanStart}）`, 'warning');
      return false;
    }
    if (planStartChanged || planEndChanged) {
      values.PlanStartTime = nextPlanStart ? dayjs(nextPlanStart).startOf('day').valueOf() : null;
      values.PlanFinishTime = nextPlanEnd ? dayjs(nextPlanEnd).endOf('day').valueOf() : null;
      localPatch.planStart = nextPlanStart || undefined;
      localPatch.planEnd = nextPlanEnd || undefined;
    }
    if (input.planHours !== undefined) {
      if (input.planHours !== null && (!Number.isFinite(input.planHours) || input.planHours < 0 || input.planHours > 240)) {
        deps.showToast('参数错误：计划用时需在 0–240h 之间', 'warning');
        return false;
      }
      const rounded = input.planHours === null ? null : Math.round(input.planHours * 10) / 10;
      if (rounded !== (item.planHours ?? null)) {
        values.PlanTime = rounded;
        localPatch.planHours = rounded ?? undefined;
      }
    }
    // 实际起止：同样成对提交，且结束时间用 endOf('day') 确保同日区间也满足 AITOP「完成 > 开始」校验
    const actualStartChanged = input.actualStart !== undefined && input.actualStart !== (item.actualStart ?? '');
    const actualEndChanged = input.actualEnd !== undefined && input.actualEnd !== (item.actualEnd ?? '');
    const nextActualStart = input.actualStart !== undefined ? input.actualStart : (item.actualStart ?? '');
    const nextActualEnd = input.actualEnd !== undefined ? input.actualEnd : (item.actualEnd ?? '');
    if (nextActualStart && nextActualEnd && nextActualEnd < nextActualStart) {
      deps.showToast(`参数错误：实际完成（${nextActualEnd}）不能早于实际开始（${nextActualStart}）`, 'warning');
      return false;
    }
    if (actualStartChanged || actualEndChanged) {
      const endMs = nextActualEnd ? dayjs(nextActualEnd).endOf('day').valueOf() : null;
      values.Actual_start_time = nextActualStart ? dayjs(nextActualStart).startOf('day').valueOf() : null;
      if (isDefect(item)) {
        values.Actual_end_time = endMs;
      } else {
        // 任务(rewu)实际完成时间字段为 Actual_completion_time，同时兼容写入 Actual_end_time（样本 11-task-date-fields-489-live.json）
        values.Actual_completion_time = nextActualEnd ? dayjs(nextActualEnd).startOf('day').valueOf() : null;
        values.Actual_end_time = endMs;
      }
      localPatch.actualStart = nextActualStart || undefined;
      localPatch.actualEnd = nextActualEnd || undefined;
    }

    if (Object.keys(values).length === 0) return true;

    const FIELD_META: Array<{ apiKey: string; patchKey: keyof AitopItem; label: string; re: RegExp }> = [
      { apiKey: 'PlanStartTime', patchKey: 'planStart', label: '计划开始时间', re: /计划开始|PlanStartTime/i },
      { apiKey: 'PlanFinishTime', patchKey: 'planEnd', label: '计划完成时间', re: /计划完成|PlanFinishTime/i },
      { apiKey: 'PlanTime', patchKey: 'planHours', label: '计划用时', re: /计划用时|计划工时|PlanTime/i },
      { apiKey: 'Actual_start_time', patchKey: 'actualStart', label: '实际开始时间', re: /实际开始|Actual_start_time/i },
      { apiKey: 'Actual_completion_time', patchKey: 'actualEnd', label: '实际完成时间', re: /实际完成|Actual_completion_time/i },
      { apiKey: 'Actual_end_time', patchKey: 'actualEnd', label: '实际完成时间', re: /实际完成|Actual_end_time/i },
    ];

    savingPlanHours.value = true;
    const skippedLabels: string[] = [];
    let res = await updateItemFields({ objectId, values: values as Record<string, number> });

    // 若服务端校验脚本报「完成时间应大于开始时间」，自动分两步独立写入（已实测 AITOP 会用内部旧值校验 Actual_start_time）
    if (
      !res.ok &&
      /大于.*开始|开始.*大于|完成时间.*开始时间/i.test(res.error ?? '') &&
      'Actual_start_time' in values &&
      'Actual_end_time' in values
    ) {
      const endRes = await updateItemFields({
        objectId,
        values: { Actual_end_time: values.Actual_end_time as number },
      });
      const startRes = await updateItemFields({
        objectId,
        values: { Actual_start_time: values.Actual_start_time as number },
      });
      if (endRes.ok && startRes.ok) {
        res = startRes;
      } else if (endRes.ok && !startRes.ok) {
        // 结束时间已成功落库，先同步本地 end，再明确提示 start 被服务端拦截
        savingPlanHours.value = false;
        deps.patchItem(objectId, { actualEnd: localPatch.actualEnd });
        await deps.persist();
        deps.showToast(
          `实际完成时间已更新为 ${nextActualEnd}；但实际开始时间（${nextActualStart}）被 AITOP 服务端校验拦截：${startRes.error}（请先刷新或在 AITOP 原页面核对完成时间）`,
          'warning',
        );
        return false;
      } else if (!endRes.ok && startRes.ok) {
        savingPlanHours.value = false;
        deps.patchItem(objectId, { actualStart: localPatch.actualStart });
        await deps.persist();
        deps.showToast(
          `实际开始时间已更新为 ${nextActualStart}；但实际完成时间（${nextActualEnd}）被 AITOP 服务端校验拦截：${endRes.error}`,
          'warning',
        );
        return false;
      } else {
        res = startRes;
      }
    }

    // 若 AITOP 提示某些字段只读，自动剔除只读字段并重试写入其余可写字段
    for (let attempt = 0; !res.ok && attempt < 4; attempt++) {
      const err = res.error ?? '';
      if (!/只读|read.?only|不可编辑/i.test(err)) break;
      const matched = FIELD_META.find((m) => m.apiKey in values && m.re.test(err));
      if (!matched) break;
      delete values[matched.apiKey];
      delete localPatch[matched.patchKey];
      skippedLabels.push(matched.label);
      if (Object.keys(values).length === 0) break;
      res = await updateItemFields({ objectId, values: values as Record<string, number> });
    }

    savingPlanHours.value = false;
    if (Object.keys(values).length === 0 && skippedLabels.length > 0) {
      deps.showToast(`${skippedLabels.join('、')}在当前状态（${item.status}）下为只读，无法修改`, 'warning');
      return false;
    }
    if (!res.ok) {
      const paramParts: string[] = [];
      if ('PlanStartTime' in values || 'PlanFinishTime' in values) {
        paramParts.push(`计划 ${nextPlanStart || '-'}~${nextPlanEnd || '-'}`);
      }
      if ('Actual_start_time' in values || 'Actual_end_time' in values) {
        paramParts.push(`实际 ${nextActualStart || '-'}~${nextActualEnd || '-'}`);
      }
      if ('PlanTime' in values) {
        paramParts.push(`计划用时 ${values.PlanTime ?? '-'}h`);
      }
      const paramHint = paramParts.length ? `（参数：${paramParts.join('，')}）` : '';
      deps.showToast(`写回时间/计划失败：${res.error}${paramHint}`, 'error');
      return false;
    }
    deps.patchItem(objectId, localPatch);
    await deps.persist();
    if (skippedLabels.length > 0) {
      deps.showToast(`已更新 ${item.key}（${skippedLabels.join('、')}当前只读，已跳过）`, 'warning');
    } else {
      deps.showToast(`已更新 ${item.key} 的时间与计划`);
    }
    return true;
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
    opts?: { silent?: boolean },
  ): Promise<boolean> {
    if (!item?.statusId) return false;
    transitioning.value = true;

    const fieldsToPatch: Record<string, number | string | string[]> = { ...(payload.extraFields ?? {}) };
    // 任务(rewu)的实际完成时间字段为 Actual_completion_time，收尾时同步补齐避免服务端校验拿到旧值报 code:142
    if (
      fieldsToPatch.Actual_end_time != null &&
      fieldsToPatch.Actual_completion_time == null &&
      !isDefect(item)
    ) {
      fieldsToPatch.Actual_completion_time = dayjs(Number(fieldsToPatch.Actual_end_time)).startOf('day').valueOf();
    }
    const todayStartMs = dayjs().startOf('day').valueOf();
    if (!item.actualStart) {
      fieldsToPatch.Actual_start_time = Date.now();
    }
    if (!item.planStart && fieldsToPatch.PlanStartTime == null) {
      fieldsToPatch.PlanStartTime = todayStartMs;
    }
    if (!item.planEnd && fieldsToPatch.PlanFinishTime == null) {
      fieldsToPatch.PlanFinishTime =
        typeof fieldsToPatch.PlanStartTime === 'number'
          ? fieldsToPatch.PlanStartTime
          : item.planStart
            ? dayjs(item.planStart).startOf('day').valueOf()
            : todayStartMs;
    }

    if (Object.keys(fieldsToPatch).length > 0) {
      const patch = await updateItemFields({
        objectId: item.objectId,
        values: fieldsToPatch,
      });
      if (!patch.ok) {
        transitioning.value = false;
        if (!opts?.silent) deps.showToast(`补齐前置字段失败：${patch.error}`, 'error');
        return false;
      }
      const localPatch: Partial<AitopItem> = {};
      if (fieldsToPatch.Actual_start_time != null) {
        const landed = await fetchItemValue(item.objectId, 'Actual_start_time');
        if (!landed.ok || landed.value == null) {
          transitioning.value = false;
          if (!opts?.silent) deps.showToast(`实际开始时间没写进去：${landed.error ?? '接口返回成功但字段仍为空'}`, 'error');
          return false;
        }
        localPatch.actualStart = dayjs(Number(fieldsToPatch.Actual_start_time)).format('YYYY-MM-DD');
      }
      if (typeof fieldsToPatch.PlanStartTime === 'number') {
        localPatch.planStart = dayjs(fieldsToPatch.PlanStartTime).format('YYYY-MM-DD');
      }
      if (typeof fieldsToPatch.PlanFinishTime === 'number') {
        localPatch.planEnd = dayjs(fieldsToPatch.PlanFinishTime).format('YYYY-MM-DD');
      }
      if (fieldsToPatch.Actual_end_time != null) {
        localPatch.actualEnd = dayjs(Number(fieldsToPatch.Actual_end_time)).format('YYYY-MM-DD');
      }
      if (typeof fieldsToPatch.Completion_time === 'number') {
        localPatch.doneHours = fieldsToPatch.Completion_time;
      }
      if (Object.keys(localPatch).length > 0) {
        deps.patchItem(item.objectId, localPatch);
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
      if (!opts?.silent) deps.showToast(`扭转失败：${res.error}`, 'error');
      return false;
    }
    const next = res.status;
    deps.patchItem(item.objectId, {
      status: next?.name ?? payload.option.targetName,
      statusId: next?.objectId ?? payload.option.targetId,
      statusType: next?.type ?? payload.option.targetType ?? item.statusType,
    });
    await deps.persist();
    if (!opts?.silent) deps.showToast(`${item.key} 已扭到「${next?.name ?? payload.option.targetName}」`);
    return true;
  }

  async function writeItemSchedule(input: {
    objectId: string;
    startDate: string;
    endDate: string;
    hours: number;
  }): Promise<{ ok: boolean; error?: string; message?: string }> {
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
    const FIELD_META: Array<{ apiKey: string; label: string; re: RegExp }> = [
      { apiKey: 'PlanStartTime', label: '计划开始时间', re: /计划开始|PlanStartTime/i },
      { apiKey: 'PlanFinishTime', label: '计划完成时间', re: /计划完成|PlanFinishTime/i },
      { apiKey: 'PlanTime', label: '计划用时', re: /计划用时|计划工时|PlanTime/i },
    ];

    savingPlanHours.value = true;
    const skippedLabels: string[] = [];
    let res = await updateItemFields({ objectId: input.objectId, values });

    for (let attempt = 0; !res.ok && attempt < 3; attempt++) {
      const err = res.error ?? '';
      if (!/只读|read.?only|不可编辑/i.test(err)) break;
      const matched = FIELD_META.find((m) => m.apiKey in values && m.re.test(err));
      if (!matched) break;
      delete values[matched.apiKey];
      skippedLabels.push(matched.label);
      if (Object.keys(values).length === 0) break;
      res = await updateItemFields({ objectId: input.objectId, values });
    }

    if (Object.keys(values).length === 0 && skippedLabels.length > 0) {
      savingPlanHours.value = false;
      return {
        ok: false,
        error: `${skippedLabels.join('、')}在当前状态（${item.status}）下为只读，AITOP 不允许修改`,
      };
    }
    if (!res.ok) {
      savingPlanHours.value = false;
      return { ok: false, error: res.error ?? '写回 AITOP 失败' };
    }

    // 写后回读校验：仅校验本次实际写入的字段
    const patch: Partial<AitopItem> = {};
    const checks: Array<Promise<void>> = [];
    const missing: string[] = [];
    let readErr = '';

    if ('PlanStartTime' in values) {
      checks.push(
        fetchItemValue(input.objectId, 'PlanStartTime').then((r) => {
          if (!r.ok) readErr ||= r.error ?? '回读失败';
          else if (r.value == null) missing.push('计划开始时间');
          else patch.planStart = dayjs(Number(r.value)).isValid() ? dayjs(Number(r.value)).format('YYYY-MM-DD') : input.startDate;
        }),
      );
    }
    if ('PlanFinishTime' in values) {
      checks.push(
        fetchItemValue(input.objectId, 'PlanFinishTime').then((r) => {
          if (!r.ok) readErr ||= r.error ?? '回读失败';
          else if (r.value == null) missing.push('计划完成时间');
          else patch.planEnd = dayjs(Number(r.value)).isValid() ? dayjs(Number(r.value)).format('YYYY-MM-DD') : endDate;
        }),
      );
    }
    if ('PlanTime' in values) {
      checks.push(
        fetchItemValue(input.objectId, 'PlanTime').then((r) => {
          if (!r.ok) readErr ||= r.error ?? '回读失败';
          else if (r.value == null) missing.push('计划用时');
          else patch.planHours = Number(r.value);
        }),
      );
    }

    await Promise.all(checks);
    savingPlanHours.value = false;

    if (readErr) {
      return { ok: false, error: `排期写后回读校验失败：${readErr}` };
    }
    if (missing.length > 0) {
      return {
        ok: false,
        error: `排期字段未落库（${missing.join('、')}），可能受事项类型权限限制`,
      };
    }

    deps.patchItem(input.objectId, patch);
    await deps.persist();
    const message =
      skippedLabels.length > 0
        ? `已写回 ${item.key} 部分排期（${skippedLabels.join('、')}当前只读，已跳过）`
        : `已将 ${item.key} 排期写回 AITOP`;
    return { ok: true, message };
  }

  async function transitionSingleToActive(
    item: AitopItem,
  ): Promise<{ ok: boolean; statusName?: string; reason?: string }> {
    if (!item.statusId) return { ok: false, reason: '缺少当前状态 ID' };
    const targetName = requiredStatus(item);
    const wfRes = await fetchItemWorkflow(item.objectId);
    if (!wfRes.ok || !wfRes.workflow) {
      return { ok: false, reason: wfRes.error ?? '获取工作流失败' };
    }
    const workflow = wfRes.workflow;
    const fromList = transitionsFrom(workflow, item.statusId);
    const checkRes = await checkTransitions(
      fromList.map((t) => ({ itemId: item.objectId, workflowId: workflow.objectId, transitionId: t.id })),
    );
    const options = toTransitionOptions(workflow, item.statusId, checkRes.results ?? {}, item.objectId);
    const match =
      options.find((o) => o.runnable && targetName && o.targetName === targetName) ??
      options.find((o) => o.runnable && !o.isClosing && /处理中|进行中/.test(o.targetName));

    if (!match) {
      const blockedOpt = options.find((o) => targetName && o.targetName === targetName) ?? options[0];
      return { ok: false, reason: blockedOpt?.reason ?? '无可用的自动开工流转，请在 AITOP 原页处理' };
    }
    const ok = await confirmTransition(item, { workflowId: workflow.objectId, option: match }, { silent: true });
    return ok
      ? { ok: true, statusName: match.targetName }
      : { ok: false, reason: '平台流转接口执行失败' };
  }

  async function transitionSingleToClosing(
    item: AitopItem,
    opts?: { solution?: string; completionHours?: number },
  ): Promise<{ ok: boolean; statusName?: string; reason?: string }> {
    const latest = deps.byId.value.get(item.objectId) ?? item;
    if (isClosed(latest)) {
      return { ok: true, statusName: latest.status };
    }
    if (!latest.statusId) return { ok: false, reason: '缺少当前状态 ID' };
    const wfRes = await fetchItemWorkflow(latest.objectId);
    if (!wfRes.ok || !wfRes.workflow) {
      return { ok: false, reason: wfRes.error ?? '获取工作流失败' };
    }
    const workflow = wfRes.workflow;
    const fromList = transitionsFrom(workflow, latest.statusId);
    const checkRes = await checkTransitions(
      fromList.map((t) => ({ itemId: latest.objectId, workflowId: workflow.objectId, transitionId: t.id })),
    );
    const options = toTransitionOptions(workflow, latest.statusId, checkRes.results ?? {}, latest.objectId);
    const match = pickPreferredClosingOption(options, isDefect(latest));

    if (!match) {
      const blockedClosing = options.find((o) => o.isClosing);
      return {
        ok: false,
        reason: blockedClosing?.reason ?? '当前状态无可用的完成/收尾流转，请先扭转到处理中或在 AITOP 原页处理',
      };
    }

    const extraFields: Record<string, number | string | string[]> = {
      Actual_end_time: Date.now(),
    };
    if (isDefect(latest) && opts?.solution) {
      extraFields.solution = [opts.solution];
    }
    const mergedTotal =
      opts?.completionHours != null && Number.isFinite(opts.completionHours)
        ? roundHours(opts.completionHours)
        : effectiveTotalHours(latest, deps.getLogs?.());
    if (mergedTotal > 0) {
      extraFields.Completion_time = mergedTotal;
    }

    const ok = await confirmTransition(
      latest,
      { workflowId: workflow.objectId, option: match, extraFields },
      { silent: true },
    );
    return ok
      ? { ok: true, statusName: match.targetName }
      : { ok: false, reason: '平台收尾流转接口执行失败' };
  }

  async function runBatchWorkflowItem(
    rawItem: AitopItem,
    config: BatchWorkflowConfig,
  ): Promise<BatchWorkflowItemResult> {
    const steps: Array<{ label: string; ok: boolean; detail?: string }> = [];
    const getCurrent = () => deps.byId.value.get(rawItem.objectId) ?? rawItem;

    // 校验未来日期硬规则
    const todayStr = dayjs().format('YYYY-MM-DD');
    if (config.logHours && (!config.hoursDate || config.hoursDate > todayStr)) {
      return {
        ok: false,
        steps: [{ label: '校验日期', ok: false, detail: '不能登记超过今天的工时' }],
        reason: '不能登记超过今天的工时',
      };
    }

    // 步骤 1：自动扭转到开工状态（处理中 / 进行中）
    if (config.toActive) {
      const cur = getCurrent();
      if (isClosed(cur)) {
        steps.push({ label: '跳过开工', ok: true, detail: `当前已是「${cur.status}」` });
      } else if (isStatusBlocked(cur)) {
        const tr = await transitionSingleToActive(cur);
        if (!tr.ok) {
          steps.push({ label: '开工失败', ok: false, detail: tr.reason });
          return { ok: false, steps, reason: tr.reason ?? '扭转到处理中/进行中失败' };
        }
        steps.push({ label: `→ ${tr.statusName ?? requiredStatus(cur) ?? '进行中'}`, ok: true });
      } else {
        steps.push({ label: `已在「${cur.status}」`, ok: true });
      }
    }

    // 步骤 2：记录工时（本地草稿 + 可选写回 AITOP）
    if (config.logHours) {
      const cur = getCurrent();
      const delta = roundHours(Number(config.hoursValue) || 0);
      if (delta <= 0) {
        steps.push({ label: '跳过工时', ok: true, detail: '工时为 0' });
      } else {
        const logs = deps.getLogs?.() ?? {};
        const prevLocal = logs[config.hoursDate]?.[cur.objectId] ?? 0;
        const targetHours =
          config.hoursMode === 'set' ? delta : roundHours(prevLocal + delta);

        if (config.writeHoursRemote) {
          const check = writeCheck(cur, config.hoursDate, targetHours);
          if (!check.ok) {
            steps.push({ label: '写回工时失败', ok: false, detail: check.reason });
            return { ok: false, steps, reason: check.reason ?? '不满足工时写回校验规则' };
          }
          const wrote = await writeHours(cur.objectId, config.hoursDate, targetHours, { silent: true });
          if (!wrote) {
            steps.push({ label: '写回工时失败', ok: false, detail: 'AITOP 接口写回失败' });
            return { ok: false, steps, reason: '写回 AITOP 工时失败，请检查登录态或原单状态' };
          }
          deps.setLocalHours?.(config.hoursDate, cur.objectId, targetHours);
          steps.push({ label: `已写回 ${targetHours}h`, ok: true });
        } else {
          deps.setLocalHours?.(config.hoursDate, cur.objectId, targetHours);
          steps.push({ label: `本地已记 ${targetHours}h`, ok: true });
        }
      }
    }

    // 步骤 3：切换完成 / 收尾流转
    if (config.toClosing) {
      const cur = getCurrent();
      if (isClosed(cur)) {
        steps.push({ label: `已是「${cur.status}」`, ok: true });
      } else {
        const mergedTotal = effectiveTotalHours(cur, deps.getLogs?.());
        const tr = await transitionSingleToClosing(cur, {
          solution: config.solution,
          completionHours: mergedTotal > 0 ? mergedTotal : undefined,
        });
        if (!tr.ok) {
          steps.push({ label: '完成失败', ok: false, detail: tr.reason });
          return { ok: false, steps, reason: tr.reason ?? '收尾流转失败' };
        }
        steps.push({ label: `→ ${tr.statusName ?? '已完成'}`, ok: true });
      }
    }

    return { ok: true, steps };
  }

  async function batchTransitionToActive(objectIds: readonly string[]): Promise<{ done: number; skipped: number; failed: number }> {
    const targets = objectIds
      .map((id) => deps.byId.value.get(id))
      .filter((i): i is AitopItem => Boolean(i && isStatusBlocked(i) && i.statusId));

    if (!targets.length) {
      deps.showToast('没有需要扭转到处理中/进行中的事项', 'info');
      return { done: 0, skipped: objectIds.length, failed: 0 };
    }

    batchRunning.value = true;
    let done = 0;
    let skipped = objectIds.length - targets.length;
    let failed = 0;

    for (const item of targets) {
      const res = await transitionSingleToActive(item);
      if (res.ok) done++;
      else failed++;
    }

    batchRunning.value = false;
    const summary = `批量扭状态完成：成功 ${done} 条${skipped ? `，跳过 ${skipped} 条` : ''}${failed ? `，失败 ${failed} 条` : ''}`;
    deps.showToast(summary, failed > 0 ? 'warning' : done > 0 ? 'success' : 'info');
    return { done, skipped, failed };
  }

  async function transitionAndWriteRow(row: ReconcileItem): Promise<boolean> {
    const item = deps.byId.value.get(row.objectId);
    if (!item) return false;
    batchRunning.value = true;
    if (isStatusBlocked(item)) {
      const tr = await transitionSingleToActive(item);
      if (!tr.ok) {
        batchRunning.value = false;
        deps.showToast(`${item.key} 扭状态失败：${tr.reason ?? '请检查原单'}`, 'error');
        return false;
      }
    }
    const ok = await writeHours(row.objectId, row.date, row.local);
    batchRunning.value = false;
    return ok;
  }

  async function batchTransitionAndWrite(rows: readonly ReconcileItem[]): Promise<{ done: number; total: number }> {
    if (!rows.length) return { done: 0, total: 0 };
    batchRunning.value = true;
    let done = 0;
    for (const row of rows) {
      const item = deps.byId.value.get(row.objectId);
      if (!item) continue;
      if (isStatusBlocked(item)) {
        const tr = await transitionSingleToActive(item);
        if (!tr.ok) continue;
      }
      if (await writeHours(row.objectId, row.date, row.local, { silent: true })) {
        done++;
      }
    }
    batchRunning.value = false;
    deps.showToast(
      `一键扭转并写回完成：成功 ${done}/${rows.length} 条`,
      done === rows.length ? 'success' : 'warning',
    );
    return { done, total: rows.length };
  }

  async function batchWriteHours(
    objectIds: readonly string[],
    date: string,
    localHoursOf: (objectId: string) => number,
  ): Promise<{ done: number; total: number }> {
    const targets: Array<{ item: AitopItem; hours: number }> = [];
    for (const id of objectIds) {
      const item = deps.byId.value.get(id);
      if (!item) continue;
      const local = localHoursOf(id);
      const remote = itemLoggedOn(item, date);
      if (local <= 0 || local === remote) continue;
      if (!writeCheck(item, date, local).ok) continue;
      targets.push({ item, hours: local });
    }

    if (!targets.length) {
      deps.showToast(`选中项在 ${date} 没有可写回的本地工时差额`, 'info');
      return { done: 0, total: 0 };
    }

    batchRunning.value = true;
    let done = 0;
    for (const t of targets) {
      if (await writeHours(t.item.objectId, date, t.hours, { silent: true })) done++;
    }
    batchRunning.value = false;
    deps.showToast(
      `批量写回完成：成功 ${done}/${targets.length} 条`,
      done === targets.length ? 'success' : 'warning',
    );
    return { done, total: targets.length };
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
    batchRunning,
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
    updateItemDates,
    updatePlanHours,
    updateSolution,
    writeItemSchedule,
    writeAllPending,
    transitionSingleToActive,
    transitionSingleToClosing,
    runBatchWorkflowItem,
    batchTransitionToActive,
    transitionAndWriteRow,
    batchTransitionAndWrite,
    batchWriteHours,
    confirmTransition,
    copyPending,
  };
}
