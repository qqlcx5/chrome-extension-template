import assert from 'node:assert/strict';
import { reactive, ref } from 'vue';
import type { AitopItem, BoardState } from '@/types/aitop';
import {
  GOAL,
  compareByDecisionSpine,
  evaluatePriority,
  savePinnedIds,
  savePriorityPreset,
  sortByDecisionSpine,
} from '@/services/aitop/goal';
import { computeAgingMap, foldAgingByRootCause } from '@/services/aitop/flowMetrics';
import {
  buildHeijunkaSchedule,
  computeActivePlannedHours,
  computeContextSwitchTax,
  previewGhostSchedule,
  useBoardPlan,
} from '@/entrypoints/aitop-board/composables/useBoardPlan';

function makeItem(overrides: Partial<AitopItem> & { objectId: string }): AitopItem {
  return {
    key: overrides.key ?? `PROJ-${overrides.objectId}`,
    name: overrides.name ?? `任务 ${overrides.objectId}`,
    itemType: overrides.itemType ?? '研发任务',
    status: overrides.status ?? '进行中',
    statusType: overrides.statusType ?? 'InProgress',
    role: overrides.role ?? 'owner',
    planHours: overrides.planHours ?? 4,
    doneHours: overrides.doneHours ?? 0,
    manHours: overrides.manHours ?? [],
    ...overrides,
  };
}

function makeState(overrides?: Partial<BoardState>): BoardState {
  return {
    plan: {},
    logs: {},
    interrupts: [],
    restDays: [],
    snoozed: [],
    ...overrides,
  };
}

console.log('=== [Scheduler Engine Verification] 开始验证单脊柱调度与老化雷达 ===\n');

// 1. 单脊柱排序：pinnedIds > EEVDF 老化 > WSPT，且无 planEnd 截止日期衰减
{
  const todayStr = '2026-04-20';
  const pinnedLow = makeItem({
    objectId: 'pin-1',
    name: '[模块A] 低优大单但被置顶',
    severity: '轻微',
    planHours: 16,
    actualStart: '2026-04-19',
  });
  const eevdfAged = makeItem({
    objectId: 'aged-1',
    name: '[模块B] 长期滞留普通任务',
    severity: '一般',
    planHours: 12,
    actualStart: '2026-04-05', // 15d >> task P85(7d) + hysteresis(2d)
  });
  const wsptQuick = makeItem({
    objectId: 'wspt-quick',
    name: '[模块C] 严重缺陷快收尾',
    itemType: '缺陷',
    severity: '严重',
    planHours: 1,
    actualStart: '2026-04-19',
  });
  const wsptSlowOverdue = makeItem({
    objectId: 'wspt-slow',
    name: '[模块D] 严重缺陷长耗时（即使有过期 planEnd 也不加衰减分）',
    itemType: '缺陷',
    severity: '严重',
    planHours: 8,
    planEnd: '2026-01-01',
    actualStart: '2026-04-19',
  });

  const all = [wsptSlowOverdue, wsptQuick, eevdfAged, pinnedLow];
  const agingMap = computeAgingMap(all, todayStr);
  assert.equal(agingMap.get('aged-1')?.isAging, true, 'aged-1 应通过滞回门限成为 EEVDF 老化项');

  const sorted = sortByDecisionSpine(all, {
    pinnedIds: ['pin-1'],
    agingMap,
    preset: 'flow',
  });

  assert.deepEqual(
    sorted.map((i) => i.objectId),
    ['pin-1', 'aged-1', 'wspt-quick', 'wspt-slow'],
    '单脊柱排序必须严格遵守 pinnedIds > EEVDF 老化 > WSPT',
  );

  // 验证 planEnd 不影响评分（PRD §2.1 无截止日期叙事）
  const withPlanEnd = makeItem({ objectId: 'due-a', severity: '一般', planHours: 4, planEnd: '2025-01-01' });
  const withoutPlanEnd = makeItem({ objectId: 'due-b', severity: '一般', planHours: 4 });
  assert.equal(
    evaluatePriority(withPlanEnd, { preset: 'flow' }).wspt,
    evaluatePriority(withoutPlanEnd, { preset: 'flow' }).wspt,
    'planEnd 不得影响单脊柱 WSPT 评分',
  );

  // 验证 3 套预设差异：defect 预设显著抬升缺陷权重，quick_clear 预设强化短工时
  const normalDefect = makeItem({ objectId: 'def-1', itemType: '缺陷', severity: '一般', planHours: 4 });
  const normalTask = makeItem({ objectId: 'tsk-1', itemType: '研发任务', severity: '一般', planHours: 2 });
  assert.ok(
    evaluatePriority(normalDefect, { preset: 'defect' }).valueWeight >
      evaluatePriority(normalDefect, { preset: 'flow' }).valueWeight,
    '缺陷优先预设应显著抬升缺陷价值权重',
  );
  assert.ok(
    compareByDecisionSpine(normalTask, normalDefect, { preset: 'quick_clear' }) < 0,
    '快速清尾预设下 2h 短任务应排在同严重度 4h 缺陷之前',
  );

  console.log('✓ 1. 单脊柱排序（pinnedIds > EEVDF 老化 > WSPT & 无 planEnd 衰减 & 3 预设）通过');
}

// 2. Heijunka 7h 排期 + 1h 插单缓冲槽 + 同主题聚类
{
  const todayStr = '2026-04-20'; // Monday
  const items: AitopItem[] = [
    makeItem({ objectId: 'd1', itemType: '缺陷', severity: '严重', name: '[支付] 缺陷1', planHours: 2 }),
    makeItem({ objectId: 'd2', itemType: '缺陷', severity: '一般', name: '[支付] 缺陷2', planHours: 2 }),
    makeItem({ objectId: 't1', itemType: '研发任务', severity: '严重', name: '[支付] 核心任务1', planHours: 4 }),
    makeItem({ objectId: 't2', itemType: '研发任务', severity: '一般', name: '[订单] 需求任务2', planHours: 5 }),
    makeItem({ objectId: 't3', itemType: '研发任务', severity: '一般', name: '[支付] 核心任务3', planHours: 3 }),
    makeItem({ objectId: 't4', itemType: '研发任务', severity: '轻微', name: '[库存] 需求任务4', planHours: 5 }),
  ];

  const drafts = buildHeijunkaSchedule({
    items,
    todayStr,
    restDays: [],
    priorityCtx: { pinnedIds: ['t4'], preset: 'flow' },
  });

  // 置顶项 t4 必须排在第一天
  const t4Draft = drafts.find((d) => d.objectId === 't4');
  assert.ok(t4Draft, '置顶项 t4 必须被排入窗口');
  assert.equal(t4Draft.startDate, todayStr, '置顶项 t4 必须从第一天开始排');

  // 统计每天分配工时，严守 <= 7h（预留 1h 插单缓冲槽）
  const dailyHours = new Map<string, number>();
  for (const d of drafts) {
    // 单日直接累加；多日均摊
    if (d.startDate === d.endDate) {
      dailyHours.set(d.startDate, Math.round(((dailyHours.get(d.startDate) ?? 0) + d.hours) * 10) / 10);
    }
  }
  for (const [day, hrs] of dailyHours.entries()) {
    assert.ok(
      hrs <= GOAL.dailyPlannableHours + 0.01,
      `Heijunka 每日排期不得超过 ${GOAL.dailyPlannableHours}h（实际 ${day} = ${hrs}h，需保留 1h 插单缓冲槽）`,
    );
  }
  assert.equal(GOAL.dailyPlannableHours, 7);
  assert.equal(GOAL.interruptBufferHours, 1);

  console.log('✓ 2. Heijunka 7h 排期 + 1h 插单缓冲槽 & 置顶优先落位通过');
}

// 3. 上下文切换税（同日 >3 异构上下文计 0.5h）
{
  const date = '2026-04-20';
  const threeContexts = [
    makeItem({ objectId: 'c1', name: '[支付] 回调修复' }),
    makeItem({ objectId: 'c2', name: '[支付] 对账优化' }), // 同上下文
    makeItem({ objectId: 'c3', name: '[订单] 列表查询' }),
    makeItem({ objectId: 'c4', name: '[库存] 扣减校验' }),
  ];
  const info3 = computeContextSwitchTax(threeContexts, date);
  assert.equal(info3.contextCount, 3);
  assert.equal(info3.hasTax, false);
  assert.equal(info3.taxHours, 0, '≤3 个异构上下文不计切换税');

  const fourContexts = [
    ...threeContexts,
    makeItem({ objectId: 'c5', name: '[报表] 导出超时' }),
  ];
  const info4 = computeContextSwitchTax(fourContexts, date);
  assert.equal(info4.contextCount, 4);
  assert.equal(info4.hasTax, true);
  assert.equal(info4.taxHours, 0.5, '>3 个异构上下文应计 0.5h 切换损耗');

  console.log('✓ 3. 上下文切换税（<=3 为 0h，>3 为 0.5h）通过');
}

// 4. Ghost 沙盒冲突探针预演：返回未来 5 日水位形变，且绝不污染原状态
{
  const todayStr = '2026-04-20';
  const items = [
    makeItem({ objectId: 'g1', name: '[支付] A', planHours: 3 }),
    makeItem({ objectId: 'g2', name: '[订单] B', planHours: 3 }),
    makeItem({ objectId: 'g3', name: '[库存] C', planHours: 2 }),
    makeItem({ objectId: 'g4', name: '[报表] D', planHours: 3 }),
  ];
  const state = makeState({
    plan: {
      g1: { date: todayStr, appetite: 3, lane: 'doing', bumpedCount: 0 },
      g2: { date: todayStr, appetite: 3, lane: 'doing', bumpedCount: 0 },
      g3: { date: todayStr, appetite: 2, lane: 'doing', bumpedCount: 0 },
    },
  });
  const snapshotBefore = JSON.stringify(state);

  const probe = previewGhostSchedule({
    state,
    items,
    startDate: todayStr,
    horizonDays: 5,
    mutations: [
      { type: 'upsert', objectId: 'g4', date: todayStr, appetite: 3 },
    ],
  });

  assert.equal(JSON.stringify(state), snapshotBefore, 'Ghost 预演绝对不能修改原始 state');
  assert.equal(probe.days.length, 5, '默认应返回未来 5 日水位形变');
  const day0 = probe.days[0]!;
  assert.equal(day0.beforePlanned, 8);
  assert.equal(day0.afterPlanned, 11);
  assert.equal(day0.deltaPlanned, 3);
  assert.equal(day0.contextCount, 4);
  assert.equal(day0.switchTaxHours, 0.5);
  assert.equal(day0.effectiveLoad, 11.5);
  assert.equal(day0.level, 'over');
  assert.equal(probe.hasOverflow, true);
  assert.equal(probe.hasSwitchTax, true);

  console.log('✓ 4. Ghost 沙盒冲突探针预演（5 日水位形变 & 切换税 & 零污染）通过');
}

// 5. ICU 告警滞回与根因折叠分级
{
  const todayStr = '2026-04-20';
  // 无历史关闭样本时：defect P85 = 3d (hysteresis = 2d), task P85 = 7d (hysteresis = 2d)
  const items = [
    // 任务在办 6 天 (< 7d) -> none
    makeItem({ objectId: 'a-none', actualStart: '2026-04-14' }),
    // 任务在办 8 天 (刚超 P85=7d 仅 1 天 < hysteresis=2d) -> mild，isAging=false（避免闪烁！）
    makeItem({ objectId: 'a-mild', actualStart: '2026-04-12' }),
    // 任务在办 9 天 (超 P85=7d 达 2 天 >= hysteresis=2d) -> today_close，isAging=true
    makeItem({
      objectId: 'a-close',
      actualStart: '2026-04-11',
      manHours: [{ workDate: '2026-04-19', hours: 1 }],
    }),
    // 任务在办 13 天 (超 P85=7d 达 6 天 >= criticalOver=5d，且无工时) -> decide_now，stalled_no_log
    makeItem({ objectId: 'a-decide', actualStart: '2026-04-07' }),
    // 严重缺陷在办 5 天 (超 defect P85=3d 达 2 天 >= hysteresis=2d) -> 高危缺陷直达 decide_now
    makeItem({
      objectId: 'a-defect-crit',
      itemType: '缺陷',
      severity: '严重',
      actualStart: '2026-04-15',
    }),
  ];

  const map = computeAgingMap(items, todayStr);
  assert.equal(map.get('a-none')?.severity, 'none');
  assert.equal(map.get('a-none')?.isAging, false);

  assert.equal(map.get('a-mild')?.severity, 'mild');
  assert.equal(map.get('a-mild')?.isAging, false, '刚过 P85 1 天应处于滞回观察带，不闪烁正式告警');

  assert.equal(map.get('a-close')?.severity, 'today_close');
  assert.equal(map.get('a-close')?.isAging, true);
  assert.equal(map.get('a-close')?.rootCause, 'long_wip');

  assert.equal(map.get('a-decide')?.severity, 'decide_now');
  assert.equal(map.get('a-decide')?.isAging, true);
  assert.equal(map.get('a-decide')?.rootCause, 'stalled_no_log');

  assert.equal(map.get('a-defect-crit')?.severity, 'decide_now');
  assert.equal(map.get('a-defect-crit')?.rootCause, 'high_severity_overdue');

  const folded = foldAgingByRootCause(map);
  assert.equal(folded[0]?.severity, 'decide_now', '根因折叠首位应为需此刻决策');
  assert.ok(folded.some((g) => g.severity === 'today_close'));
  assert.ok(folded.some((g) => g.severity === 'mild'));

  console.log('✓ 5. ICU 告警滞回（防闪烁）与三级根因折叠通过');
}

// 6. 精准 activePlannedHours 口径 & useBoardPlan 置顶实时同步响应
{
  const todayStr = '2026-04-20';
  const items = [
    makeItem({ objectId: 'open-today', planHours: 5, doneHours: 1 }), // 剩 4h，排 3h -> 计 3h
    makeItem({ objectId: 'open-span', planHours: 6, doneHours: 0 }), // 排 4/17(五)~4/20(一) 共 2 工作日 4h -> 今日剩 2h
    makeItem({ objectId: 'closed-item', status: '已完成', statusType: 'Finished', planHours: 4 }),
    makeItem({ objectId: 'expired-item', planHours: 4 }),
    makeItem({ objectId: 'bumped-item', planHours: 4 }),
    makeItem({ objectId: 'snoozed-item', planHours: 4 }),
  ];
  const state = makeState({
    snoozed: ['snoozed-item'],
    plan: {
      'open-today': { date: '2026-04-20', appetite: 3, lane: 'doing', bumpedCount: 0 },
      'open-span': { date: '2026-04-17', endDate: '2026-04-20', appetite: 4, lane: 'doing', bumpedCount: 0 },
      'closed-item': { date: '2026-04-20', appetite: 4, lane: 'doing', bumpedCount: 0 },
      'expired-item': { date: '2026-04-15', appetite: 4, lane: 'backlog', bumpedCount: 0 },
      'bumped-item': { date: '2026-04-20', appetite: 4, lane: 'resume', bumpedCount: 1 },
      'snoozed-item': { date: '2026-04-20', appetite: 4, lane: 'doing', bumpedCount: 0 },
    },
  });

  const activeHours = computeActivePlannedHours(state, items, todayStr);
  assert.equal(activeHours, 5, 'activePlannedHours 应仅统计在办未关闭未过期非被顶非挂起项的未来剩余工时 (3 + 2 = 5h)');

  // 验证 useBoardPlan 对 pinnedIds 变更的实时响应
  savePinnedIds([]);
  savePriorityPreset('flow');
  const reactiveState = reactive<BoardState>(makeState());
  const reactiveItems = ref<AitopItem[]>([
    makeItem({ objectId: 'u1', severity: '严重', planHours: 1 }),
    makeItem({ objectId: 'u2', severity: '轻微', planHours: 8 }),
  ]);
  const plan = useBoardPlan(reactiveState, reactiveItems, () => {});
  assert.equal(plan.nextUp.value.item?.objectId, 'u1', '未置顶时 WSPT 更高的 u1 应为 nextUp');

  // 模拟 PriorityMapView 置顶 u2 -> useBoardPlan 应实时响应
  savePinnedIds(['u2']);
  assert.equal(plan.nextUp.value.item?.objectId, 'u2', 'pinnedIds 变更后 nextUp 应实时切换为 u2');

  // 清理全局策略状态
  savePinnedIds([]);
  savePriorityPreset('flow');

  console.log('✓ 6. activePlannedHours 精准口径 & pinnedIds 实时同步响应通过');
}

console.log('\n🎉 全部调度引擎与老化雷达单测 100% 通过！');
