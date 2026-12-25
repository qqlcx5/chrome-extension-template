import type { AitopItem, PlanEntry } from '@/types/aitop';

export type BlueprintHorizonKey = 'all' | 'thisWeek' | 'nextWeek' | 'unplanned' | 'done';

export interface BlueprintWeekBounds {
  thisWeekStart: string;
  thisWeekEnd: string;
  nextWeekStart: string;
  nextWeekEnd: string;
}

export interface BlueprintCard {
  item: AitopItem;
  entry?: PlanEntry;
  theme: string;
  defect: boolean;
  closed: boolean;
  blocked: boolean;
  hours: number;
  horizon: Exclude<BlueprintHorizonKey, 'all'>;
  pipelineStage: 'unplanned' | 'ready' | 'doing' | 'done';
}

export interface ThemeSwimlane {
  theme: string;
  totalCount: number;
  doneCount: number;
  openHours: number;
  progressPct: number;
  unplanned: BlueprintCard[];
  thisWeek: BlueprintCard[];
  nextWeek: BlueprintCard[];
  done: BlueprintCard[];
}

export function sumBlueprintHours(cards: BlueprintCard[]): number {
  return Math.round(cards.reduce((s, c) => s + c.hours, 0) * 10) / 10;
}
