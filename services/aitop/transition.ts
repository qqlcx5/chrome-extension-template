import type { AitopWorkflow, AitopWorkflowTransition } from '@/types/aitop';

export const SOLUTION_OPTIONS = [
  { value: '已解决', label: '已解决' },
  { value: '重复缺陷', label: '重复缺陷' },
  { value: '设计如此', label: '设计如此' },
  { value: '无法复现', label: '无法复现' },
  { value: '外部原因', label: '外部原因' },
  { value: '不予解决', label: '不予解决' },
  { value: '延期处理', label: '延期处理' },
  { value: '转需求', label: '转需求' },
];

export interface TransitionOption {
  id: string;
  name: string;
  targetId: string;
  targetName: string;
  targetType?: string;
  /** 是否属于收尾类流转（需要补 solution / Actual_end_time / Completion_time） */
  isClosing?: boolean;
  /** 平台放行、或属于可通过看板自动补齐收尾字段的流转 */
  runnable: boolean;
  reason?: string;
  /** 平台校验提示（例如缺失字段，将在流转前由看板自动补齐） */
  hint?: string;
}

export interface TransitionCheckResult {
  result?: boolean;
  message?: string;
}

/** checkTransition 接口的返回是「itemId$workflowId$transitionId」拼出来的 key */
export const checkKey = (itemId: string, workflowId: string, transitionId: string): string =>
  `${itemId}$${workflowId}$${transitionId}`;

/** 从当前状态出发的流转 */
export function transitionsFrom(workflow: AitopWorkflow, statusId?: string): AitopWorkflowTransition[] {
  if (!statusId) return [];
  return (workflow.transitions ?? []).filter((t) => t.source?.key === statusId);
}

export function toTransitionOptions(
  workflow: AitopWorkflow,
  statusId: string | undefined,
  checks: Record<string, TransitionCheckResult>,
  itemId: string,
): TransitionOption[] {
  const nodeById = new Map((workflow.nodes ?? []).map((n) => [n.statusId ?? n.id, n]));

  return transitionsFrom(workflow, statusId).map((t) => {
    const targetId = t.target?.key ?? '';
    const node = nodeById.get(targetId);
    const check = checks[checkKey(itemId, workflow.objectId, t.id)];
    const targetName = node?.name ?? t.target?.name ?? targetId;
    const isClosing =
      node?.key === 'Finished' ||
      /已处理|已完成|已解决|已关闭|处理完成|待验证|提交测试|修复完成/.test(`${t.name} ${targetName}`);
    const isStarting =
      !isClosing &&
      /进行中|处理中|修复中|开始处理|开始研发|开工/.test(`${t.name} ${targetName}`);
    const hasScript = !!t.parameters?.scriptValidator;
    const hasScreen = !!t.parameters?.screen?.key;

    let runnable = false;
    let reason: string | undefined;
    let hint: string | undefined;

    if (!check) {
      reason = '没拿到平台校验结果';
    } else if (hasScript) {
      reason = '这条流转要跑平台校验脚本，得在 AITOP 页面里做';
    } else if (check.result !== true) {
      // 收尾流转常因缺 solution / Actual_end_time / Completion_time 被预校验拦下，允许在弹窗里补齐后再提交
      if (isClosing) {
        runnable = true;
        hint = check.message ? `流转前将自动补齐前置字段（平台提示：${check.message}）` : '流转前请先填写下方收尾字段';
      } else if (isStarting || /计划开始|计划完成|计划时间|实际开始/.test(check.message ?? '')) {
        runnable = true;
        hint = check.message
          ? `流转前将自动补齐计划/实际时间（平台提示：${check.message}）`
          : '流转前将自动补齐实际开始与计划起止时间';
      } else {
        reason = check.message ?? '平台不允许现在做这条流转';
      }
    } else if (hasScreen && !isClosing && !isStarting) {
      reason = '这条流转要补自定义表单，得在 AITOP 页面里做';
    } else {
      runnable = true;
    }

    return {
      id: t.id,
      name: t.name,
      targetId,
      targetName,
      targetType: node?.key,
      isClosing,
      runnable,
      reason,
      hint,
    };
  });
}

/** 从流转列表中挑选最合适的收尾/完成目标（缺陷优先已处理/已解决/修复完成，任务优先已完成/处理完成） */
export function pickPreferredClosingOption(
  options: readonly TransitionOption[],
  isDefectItem: boolean,
): TransitionOption | undefined {
  const runnableClosing = options.filter((o) => o.runnable && o.isClosing);
  if (!runnableClosing.length) return undefined;
  const preferredOrder = isDefectItem
    ? [/已处理/, /已解决/, /修复完成/, /处理完成/, /已完成/, /待验证/, /提交测试/, /已关闭/]
    : [/已完成/, /处理完成/, /已处理/, /已解决/, /待验证/, /提交测试/, /已关闭/];
  for (const re of preferredOrder) {
    const found = runnableClosing.find((o) => re.test(o.targetName) || re.test(o.name));
    if (found) return found;
  }
  return runnableClosing[0];
}
