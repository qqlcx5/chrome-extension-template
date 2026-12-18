export interface AitopManHour {
  workDate: string;
  hours: number;
}

export type AitopRole = 'repair' | 'owner' | 'both';

export interface AitopItem {
  objectId: string;
  key: string;
  name: string;
  itemType: string;
  status: string;
  /** 状态 objectId：状态流转时要用它当 currentState */
  statusId?: string;
  /** Start | InProgress | Finished */
  statusType?: string;
  createdAt?: string;
  updatedAt?: string;
  role: AitopRole;
  planHours?: number;
  doneHours?: number;
  aiHours?: number;
  workloadDays?: number;
  planStart?: string;
  planEnd?: string;
  actualStart?: string;
  actualEnd?: string;
  severity?: string;
  defectType?: string;
  version?: string;
  itemTypeId?: string;
  itemTypeKey?: string;
  /** 角色字段名 -> 该字段上的工号列表，用于登记工时的权限判断 */
  roleUsers?: Record<string, string[]>;
  manHours: AitopManHour[];
  syncedAt?: string;
}

export interface AitopBlock {
  id: string;
  label: string;
  role: Exclude<AitopRole, 'both'>;
  iql: string;
}

/** 从 AITOP 页面 localStorage 里读到的登录态，供没有打开 AITOP 标签页时直连取数 */
export interface AitopSession {
  token: string;
  username?: string;
  userId?: string;
  savedAt: string;
}

export interface AitopWorkflowNode {
  id: string;
  key?: string;
  name: string;
  statusId?: string;
}

export interface AitopWorkflowTransition {
  id: string;
  name: string;
  source?: { id?: string; key?: string; name?: string };
  target?: { id?: string; key?: string; name?: string };
  /** screen / scriptValidator 说明这条流转必须在 AITOP 页面里补表单或跑脚本 */
  parameters?: { screen?: { key?: string } | null; scriptValidator?: unknown } | null;
  properties?: Array<{ key?: string; value?: string }> | null;
}

/** 事项所属工作流：nodes 是状态，transitions 是允许的流转 */
export interface AitopWorkflow {
  objectId: string;
  name?: string;
  nodes: AitopWorkflowNode[];
  transitions: AitopWorkflowTransition[];
}

export type Lane = 'doing' | 'resume' | 'backlog';
export type Priority = 'P0' | 'P1' | 'P2' | 'P3';

/** 被顶掉的事项回来时要用的交接单（SBAR） */
export interface Handoff {
  situation: string;
  background: string;
  recommendation: string;
  need: string;
}

export interface PlanEntry {
  /** 排期开始日期（YYYY-MM-DD） */
  date: string;
  /** 排期结束日期（YYYY-MM-DD，含当天）；缺省或等于 date 时表示单日排期 */
  endDate?: string;
  /** 本区间计划投入总工时（小时）；跨多天时按有效工作日均摊到每日负载 */
  appetite: number;
  lane: Lane;
  priority?: Priority;
  nextStep?: string;
  handoff?: Handoff;
  bumpedCount: number;
  bumpedAt?: string;
  /** 当时为什么这么估 —— 复盘时用来对照预期与实际 */
  reason?: string;
}

/** 日历格悬浮详情里的一条事项 */
export interface DayItem {
  objectId: string;
  key: string;
  name: string;
  itemType: string;
  status: string;
  defect: boolean;
  /** 当天排了多少小时；没排期但有工时的为 0 */
  appetite: number;
  /** 当天 AITOP 已登记工时 */
  logged: number;
  /** 当天是否排进了计划 */
  planned: boolean;
}

/** 插单分诊 5 问 */
export interface TriageAnswers {
  production: boolean;
  blocksOthers: boolean;
  hardDeadline: boolean;
  onlyMe: boolean;
  deferrable: boolean;
}

export interface InterruptRecord {
  date: string;
  at: string;
  incomingId: string;
  bumpedId: string;
  appetite: number;
  priority: Priority;
  triage: TriageAnswers;
  score: number;
  /** 令牌用完仍强行插单 */
  overrode: boolean;
}

/** date -> objectId -> 本地登记工时 */
export type LocalLogs = Record<string, Record<string, number>>;

/** 混合逻辑时钟（HLC）时间戳，用于多端确定性冲突收敛 */
export interface HlcTimestamp {
  ts: number;
  cnt: number;
  node: string;
}

/** 字段级 LWW 值容器 */
export interface LwwField<T = unknown> {
  value: T;
  hlc: HlcTimestamp;
}

/** PlanEntry 字段级 LWW + 条目级墓碑记录 */
export interface LwwPlanRecord {
  _deleted?: boolean;
  _hlc: HlcTimestamp;
  fields?: Partial<Record<keyof PlanEntry, LwwField>>;
}

/** 标量条目（如 localLogs）LWW + 墓碑记录 */
export interface LwwScalarRecord<T = number> {
  value?: T;
  _deleted?: boolean;
  _hlc: HlcTimestamp;
}

/** 集合元素（restDays / snoozed / pinnedIds / cockedIds）LWW + 墓碑记录 */
export interface LwwSetRecord {
  _deleted?: boolean;
  _hlc: HlcTimestamp;
}

/** 多端同步元数据账本（可选，向后兼容旧版无元数据备份） */
export interface BoardSyncMeta {
  schemaVersion: 2;
  clock: HlcTimestamp;
  plan: Record<string, LwwPlanRecord>;
  localLogs: Record<string, LwwScalarRecord<number>>;
  restDays: Record<string, LwwSetRecord>;
  snoozed: Record<string, LwwSetRecord>;
  pinnedIds: Record<string, LwwSetRecord>;
  cockedIds: Record<string, LwwSetRecord>;
}

export interface BoardState {
  plan: Record<string, PlanEntry>;
  logs: LocalLogs;
  /** @deprecated 旧的缓冲容量；现在每天固定排 8h、上限 10h，读到也不再使用 */
  capacity?: { dayHours: number; bufferHours: number; auto?: boolean };
  interrupts: InterruptRecord[];
  /** 本地标记的休息日 / 请假：当天不排活 */
  restDays: string[];
  /** 本地挂起 / 延后（Someday）的事项 ID：移出活跃在办与自动排期，随时可恢复 */
  snoozed?: string[];
  /** Wave 2 预留：歪斜锚点事项 ID 列表（Cocked Strip） */
  cockedIds?: string[];
  /** 多端确定性同步元数据（HLC + LWW-Map + Tombstone） */
  _sync?: BoardSyncMeta;
}
