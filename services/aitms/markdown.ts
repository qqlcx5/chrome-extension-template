import type {
  AitmsExportOptions,
  AitmsStepItem,
  AitmsTestCase,
} from './types';

const STATUS_LABELS: Record<string, string> = {
  Prepare: '未开始',
  Underway: '进行中',
  Completed: '已完成',
  Trash: '已删除',
};

const REVIEW_STATUS_LABELS: Record<string, string> = {
  Prepare: '未评审',
  Pass: '通过',
  UnPass: '未通过',
  Underway: '评审中',
  Again: '重新提审',
};

const EXECUTE_RESULT_LABELS: Record<string, string> = {
  Pass: '通过',
  Failure: '失败',
  Blocking: '阻塞',
  Skip: '跳过',
  UnPass: '未通过',
  Prepare: '未执行',
};

export function formatAitmsStatus(status?: string | null): string {
  if (!status) return '-';
  return STATUS_LABELS[status] ?? status;
}

export function formatAitmsReviewStatus(status?: string | null): string {
  if (!status) return '-';
  return REVIEW_STATUS_LABELS[status] ?? status;
}

export function formatAitmsExecuteResult(result?: string | null): string {
  if (!result) return '-';
  return EXECUTE_RESULT_LABELS[result] ?? result;
}

export function formatTimestamp(value?: number | string | null): string {
  if (value === null || value === undefined || value === '') return '-';
  const date = typeof value === 'number' ? new Date(value) : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function parseCaseTags(item: AitmsTestCase): string[] {
  const result: string[] = [];
  if (Array.isArray(item.tags)) {
    for (const t of item.tags) {
      if (typeof t === 'string' && t.trim()) result.push(t.trim());
    }
  } else if (typeof item.tags === 'string' && item.tags.trim()) {
    try {
      const parsed = JSON.parse(item.tags);
      if (Array.isArray(parsed)) {
        for (const t of parsed) {
          if (typeof t === 'string' && t.trim()) result.push(t.trim());
        }
      }
    } catch {
      const trimmed = item.tags.trim();
      if (trimmed && trimmed !== '[]') result.push(trimmed);
    }
  }

  if (Array.isArray(item.caseTags)) {
    for (const t of item.caseTags) {
      const label = typeof t === 'string' ? t : t?.name || t?.label;
      if (label && label.trim() && !result.includes(label.trim())) {
        result.push(label.trim());
      }
    }
  }
  return result;
}

export function parseCaseSteps(item: AitmsTestCase): AitmsStepItem[] {
  if (!item.steps) return [];
  if (Array.isArray(item.steps)) return item.steps;
  if (typeof item.steps === 'string' && item.steps.trim()) {
    try {
      const parsed = JSON.parse(item.steps);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      return [];
    }
  }
  return [];
}

function normalizeText(value?: string | null): string {
  if (!value) return '';
  return value.replace(/\r\n/g, '\n').trim();
}

function escapeTableCell(value?: string | null): string {
  const text = normalizeText(value);
  if (!text) return '-';
  return text
    .replace(/\|/g, '\\|')
    .replace(/\n/g, '<br>');
}

function getCaseCode(item: AitmsTestCase): string {
  const code = item.customNum ?? item.num ?? item.id;
  return code !== null && code !== undefined && String(code).trim() !== ''
    ? String(code).trim()
    : '-';
}

function computeRelativePath(nodePath: string | null | undefined, rootModulePath: string): string {
  const cleanNode = (nodePath || '').trim();
  const cleanRoot = (rootModulePath || '').trim();
  if (!cleanNode) return '未分组模块';
  if (!cleanRoot || cleanRoot === '/' || cleanRoot === '全部用例') {
    return cleanNode.replace(/^\/+/, '') || '未分组模块';
  }
  const normalizedRoot = cleanRoot.startsWith('/') ? cleanRoot : `/${cleanRoot}`;
  if (cleanNode === normalizedRoot) {
    return '当前模块直属用例';
  }
  if (cleanNode.startsWith(`${normalizedRoot}/`)) {
    return cleanNode.slice(normalizedRoot.length + 1) || '当前模块直属用例';
  }
  return cleanNode.replace(/^\/+/, '') || '未分组模块';
}

function renderCaseDetail(
  item: AitmsTestCase,
  headingLevel: number,
  options: AitmsExportOptions,
  showModulePath: boolean,
): string {
  const lines: string[] = [];
  const hashes = '#'.repeat(Math.min(6, Math.max(2, headingLevel)));
  const code = getCaseCode(item);
  lines.push(`${hashes} [${code}] ${normalizeText(item.name) || '未命名用例'}`);
  lines.push('');

  if (options.includeMeta) {
    const metaParts: string[] = [];
    if (showModulePath && item.nodePath) {
      metaParts.push(`**所属模块**: \`${item.nodePath}\``);
    }
    if (item.priority) metaParts.push(`**等级**: ${item.priority}`);
    metaParts.push(`**评审**: ${formatAitmsReviewStatus(item.reviewStatus)}`);
    metaParts.push(`**状态**: ${formatAitmsStatus(item.status)}`);
    if (item.lastExecuteResult) {
      metaParts.push(`**最近执行**: ${formatAitmsExecuteResult(item.lastExecuteResult)}`);
    }
    const owner = item.maintainerName || item.createName;
    if (owner) metaParts.push(`**责任人**: ${owner}`);
    if (item.updateTime) metaParts.push(`**更新时间**: ${formatTimestamp(item.updateTime)}`);

    lines.push(`- ${metaParts.join(' ｜ ')}`);

    const tags = parseCaseTags(item);
    if (tags.length > 0) {
      lines.push(`- **标签**: ${tags.map((t) => `\`${t}\``).join(' ')}`);
    }
    lines.push('');
  }

  if (options.includePrerequisite) {
    const pre = normalizeText(item.prerequisite);
    if (pre) {
      lines.push('**前置条件**');
      lines.push('');
      for (const line of pre.split('\n')) {
        lines.push(`> ${line}`);
      }
      lines.push('');
    }
  }

  if (options.includeSteps) {
    const steps = parseCaseSteps(item);
    if (steps.length > 0) {
      lines.push('**测试步骤与预期结果**');
      lines.push('');
      lines.push('| 步骤 | 操作描述 | 预期结果 |');
      lines.push('| :---: | :--- | :--- |');
      steps.forEach((step, idx) => {
        const num = step.num ?? idx + 1;
        lines.push(`| ${num} | ${escapeTableCell(step.desc)} | ${escapeTableCell(step.result)} |`);
      });
      lines.push('');
    } else {
      const desc = normalizeText(item.stepDescription);
      const expected = normalizeText(item.expectedResult);
      if (desc) {
        lines.push('**步骤描述**');
        lines.push('');
        lines.push(desc);
        lines.push('');
      }
      if (expected) {
        lines.push('**预期结果**');
        lines.push('');
        lines.push(expected);
        lines.push('');
      }
    }
  }

  if (options.includeRemark) {
    const remark = normalizeText(item.remark);
    if (remark) {
      lines.push(`**备注**：${remark}`);
      lines.push('');
    }
  }

  return lines.join('\n').trimEnd();
}

function renderSummaryStepsForTable(item: AitmsTestCase): string {
  const steps = parseCaseSteps(item);
  if (steps.length > 0) {
    return steps
      .map((s, idx) => {
        const n = s.num ?? idx + 1;
        const d = normalizeText(s.desc).replace(/\n+/g, ' ');
        const r = normalizeText(s.result).replace(/\n+/g, ' ');
        return `${n}. ${d || '-'}${r ? ` => ${r}` : ''}`;
      })
      .join('\n');
  }
  const parts: string[] = [];
  const desc = normalizeText(item.stepDescription);
  const expected = normalizeText(item.expectedResult);
  if (desc) parts.push(`步骤: ${desc}`);
  if (expected) parts.push(`预期: ${expected}`);
  return parts.join('\n') || '-';
}

export interface GenerateMarkdownParams {
  projectName: string;
  moduleName: string;
  modulePath: string;
  cases: AitmsTestCase[];
  options: AitmsExportOptions;
  exportedAt?: Date;
}

export function generateTestCaseMarkdown(params: GenerateMarkdownParams): string {
  const { projectName, moduleName, modulePath, cases, options } = params;
  const exportedAt = params.exportedAt ?? new Date();

  const priorityCounts = new Map<string, number>();
  for (const c of cases) {
    const p = c.priority || '未分级';
    priorityCounts.set(p, (priorityCounts.get(p) ?? 0) + 1);
  }
  const prioritySummary = Array.from(priorityCounts.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}: ${v}`)
    .join(' / ');

  const headerLines: string[] = [
    `# ${moduleName || '测试用例'} — 测试用例文档`,
    '',
    `- **所属项目**：${projectName || '-'}`,
    `- **导出模块**：\`${modulePath || moduleName || '全部用例'}\``,
    `- **包含子模块**：${options.includeSubmodules ? '是' : '否'}`,
    `- **用例总数**：${cases.length}${prioritySummary ? `（${prioritySummary}）` : ''}`,
    `- **导出时间**：${formatTimestamp(exportedAt.getTime())}`,
    '',
    '---',
    '',
  ];

  if (cases.length === 0) {
    headerLines.push('> 当前模块下暂无测试用例。');
    return `${headerLines.join('\n')}\n`;
  }

  if (options.layout === 'table') {
    const cols = ['ID', '所属模块', '用例名称'];
    if (options.includeMeta) cols.push('等级', '评审', '状态', '责任人');
    if (options.includePrerequisite) cols.push('前置条件');
    if (options.includeSteps) cols.push('步骤与预期');
    if (options.includeRemark) cols.push('备注');

    headerLines.push(`| ${cols.join(' | ')} |`);
    headerLines.push(`| ${cols.map(() => ':---').join(' | ')} |`);

    for (const item of cases) {
      const row = [
        escapeTableCell(getCaseCode(item)),
        escapeTableCell(computeRelativePath(item.nodePath, modulePath)),
        escapeTableCell(item.name),
      ];
      if (options.includeMeta) {
        row.push(
          escapeTableCell(item.priority || '-'),
          escapeTableCell(formatAitmsReviewStatus(item.reviewStatus)),
          escapeTableCell(formatAitmsStatus(item.status)),
          escapeTableCell(item.maintainerName || item.createName || '-'),
        );
      }
      if (options.includePrerequisite) {
        row.push(escapeTableCell(item.prerequisite));
      }
      if (options.includeSteps) {
        row.push(escapeTableCell(renderSummaryStepsForTable(item)));
      }
      if (options.includeRemark) {
        row.push(escapeTableCell(item.remark));
      }
      headerLines.push(`| ${row.join(' | ')} |`);
    }

    return `${headerLines.join('\n')}\n`;
  }

  if (options.layout === 'flat') {
    headerLines.push('## 测试用例列表', '');
    for (const item of cases) {
      headerLines.push(renderCaseDetail(item, 3, options, true));
      headerLines.push('');
    }
    return `${headerLines.join('\n').trimEnd()}\n`;
  }

  // Default: 'grouped' by relative module path
  const groups = new Map<string, AitmsTestCase[]>();
  for (const item of cases) {
    const relPath = computeRelativePath(item.nodePath, modulePath);
    const list = groups.get(relPath);
    if (list) list.push(item);
    else groups.set(relPath, [item]);
  }

  const sortedGroupKeys = Array.from(groups.keys()).sort((a, b) => {
    if (a === '当前模块直属用例') return -1;
    if (b === '当前模块直属用例') return 1;
    return a.localeCompare(b, 'zh-CN');
  });

  // Table of contents when multiple submodules exist
  if (sortedGroupKeys.length > 1) {
    headerLines.push('## 模块目录', '');
    sortedGroupKeys.forEach((key, idx) => {
      const count = groups.get(key)?.length ?? 0;
      headerLines.push(`${idx + 1}. **${key}**（${count} 条）`);
    });
    headerLines.push('', '---', '');
  }

  for (const groupKey of sortedGroupKeys) {
    const groupCases = groups.get(groupKey) ?? [];
    headerLines.push(`## ${groupKey}（${groupCases.length}）`, '');
    for (const item of groupCases) {
      headerLines.push(renderCaseDetail(item, 3, options, false));
      headerLines.push('');
    }
  }

  return `${headerLines.join('\n').trimEnd()}\n`;
}

export function buildMarkdownFilename(moduleName: string): string {
  const safe = (moduleName || '测试用例')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  return `${safe || '测试用例'}-测试用例-${stamp}.md`;
}
