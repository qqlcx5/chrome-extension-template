export interface AitmsModuleNode {
  id: string | number;
  name: string;
  label?: string;
  path?: string;
  parentId?: string | null;
  level?: number;
  caseNum?: number;
  children?: AitmsModuleNode[];
}

export interface AitmsFlatModule {
  id: string;
  name: string;
  path: string;
  level: number;
  caseNum: number;
  descendantIds: string[];
  isAll: boolean;
}

export interface AitmsSelectedModule {
  id: string;
  name: string;
  path: string;
  caseNum: number;
  descendantIds: string[];
  isAll: boolean;
}

export interface AitmsStepItem {
  num?: number;
  desc?: string;
  result?: string;
}

export interface AitmsTestCase {
  id: string;
  num?: number | string | null;
  customNum?: number | string | null;
  name: string;
  nodeId?: string | null;
  nodePath?: string | null;
  projectId?: number | string | null;
  projectName?: string | null;
  priority?: string | null;
  status?: string | null;
  reviewStatus?: string | null;
  lastExecuteResult?: string | null;
  tags?: string | string[] | null;
  caseTags?: Array<{ name?: string; label?: string } | string> | null;
  maintainerName?: string | null;
  createName?: string | null;
  createTime?: number | string | null;
  updateTime?: number | string | null;
  stepModel?: 'STEP' | 'TEXT' | string | null;
  prerequisite?: string | null;
  steps?: string | AitmsStepItem[] | null;
  stepDescription?: string | null;
  expectedResult?: string | null;
  remark?: string | null;
}

export type AitmsMarkdownLayout = 'grouped' | 'flat' | 'table';

export interface AitmsExportOptions {
  layout: AitmsMarkdownLayout;
  includeSubmodules: boolean;
  includeMeta: boolean;
  includePrerequisite: boolean;
  includeSteps: boolean;
  includeRemark: boolean;
}

export interface AitmsFetchProgress {
  loaded: number;
  total: number;
  page: number;
  totalPages: number;
}

export const DEFAULT_AITMS_EXPORT_OPTIONS: AitmsExportOptions = {
  layout: 'grouped',
  includeSubmodules: true,
  includeMeta: true,
  includePrerequisite: true,
  includeSteps: true,
  includeRemark: true,
};
