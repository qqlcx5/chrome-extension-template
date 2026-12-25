import type { AitopItem, PlanEntry } from '@/types/aitop';
import type { AgingInfo } from '@/services/aitop/flowMetrics';

export type QuadrantKey = 'all' | 'Q1' | 'Q2' | 'Q3' | 'Q4';

export interface ScoredNode {
  item: AitopItem;
  entry?: PlanEntry;
  rank: number;
  tier: 0 | 1 | 2;
  pinned: boolean;
  pinIndex: number;
  eevdfEligible: boolean;
  agingSeverity: AgingInfo['severity'];
  defect: boolean;
  effort: number;
  hasEstimate: boolean;
  ageDays: number;
  isAging: boolean;
  severityPart: number;
  agingPart: number;
  statePart: number;
  valueWeight: number;
  urgency: number;
  wspt: number;
  quadrant: Exclude<QuadrantKey, 'all'>;
  isPareto: boolean;
  cumHours: number;
}
