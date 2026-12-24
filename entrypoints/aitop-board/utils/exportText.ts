import dayjs from 'dayjs';
import type { AitopItem } from '@/types/aitop';
import { isDefect, itemLoggedOn } from '@/services/aitop/plan';
import { itemDetailPageUrl, type AitopItemDetail } from '@/services/aitop/source';
import { remainingHours } from '@/services/aitop/goal';

export interface ExportContext {
  date: string;
  workspaceKey: string;
  localHoursOf: (objectId: string) => number;
}

export type CopyFormat = 'keys' | 'keys-csv' | 'keys-title' | 'keys-links' | 'ai' | 'report';

export interface CopyFormatMeta {
  value: CopyFormat;
  label: string;
  shortLabel: string;
  icon: string;
  description: string;
}

export const COPY_FORMAT_META: readonly CopyFormatMeta[] = [
  {
    value: 'keys',
    label: '纯 Key（换行）',
    shortLabel: '复制 Key',
    icon: 'i-lucide-copy',
    description: '每行一个单号，适合搜索或脚本批量处理',
  },
  {
    value: 'keys-csv',
    label: '纯 Key（逗号分隔）',
    shortLabel: 'Key 逗号',
    icon: 'i-lucide-list',
    description: '如 APP-1, APP-2，适合 IQL 或群聊筛选',
  },
  {
    value: 'keys-title',
    label: 'Key + 标题',
    shortLabel: 'Key+标题',
    icon: 'i-lucide-align-left',
    description: '每行单号加事项标题',
  },
  {
    value: 'keys-links',
    label: 'Key + 标题 + 链接',
    shortLabel: '带链接',
    icon: 'i-lucide-link',
    description: '含 AITOP 原单跳转地址',
  },
  {
    value: 'ai',
    label: 'AI 核查 Prompt',
    shortLabel: 'AI 核查',
    icon: 'i-lucide-sparkles',
    description: '按缺陷/任务分组并附带状态与原单链接',
  },
  {
    value: 'report',
    label: '日报格式',
    shortLabel: '日报',
    icon: 'i-lucide-file-text',
    description: '结构化站会/日报清单（含工时汇总）',
  },
];

const COPY_FORMAT_STORAGE_KEY = 'aitop-board:preferred-copy-format';

export function getCopyFormatMeta(mode: CopyFormat): CopyFormatMeta {
  return COPY_FORMAT_META.find((m) => m.value === mode) ?? COPY_FORMAT_META[0]!;
}

export function loadPreferredCopyFormat(): CopyFormat {
  try {
    const raw = localStorage.getItem(COPY_FORMAT_STORAGE_KEY);
    if (raw && COPY_FORMAT_META.some((m) => m.value === raw)) {
      return raw as CopyFormat;
    }
  } catch {}
  return 'keys';
}

export function savePreferredCopyFormat(mode: CopyFormat): void {
  try {
    localStorage.setItem(COPY_FORMAT_STORAGE_KEY, mode);
  } catch {}
}

/** 1. 纯 Key 列表（每行一个） */
export function formatPureKeys(items: AitopItem[]): string {
  return items.map((i) => i.key).filter(Boolean).join('\n');
}

/** 2. 纯 Key 逗号分隔 */
export function formatKeysCsv(items: AitopItem[]): string {
  return items.map((i) => i.key).filter(Boolean).join(', ');
}

/** 3. 极简 Key + 标题清单（application-148-1890 xxx） */
export function formatKeysList(items: AitopItem[]): string {
  return items.map((i) => `${i.key} ${i.name || ''}`.trim()).join('\n');
}

/** 4. Key + 标题 + 原单链接 */
export function formatKeysWithLinks(items: AitopItem[], workspaceKey: string): string {
  return items
    .map((i) => `${i.key} ${i.name || ''}\n${itemDetailPageUrl(workspaceKey, i)}`.trim())
    .join('\n\n');
}

/** 5. AI 核查 Prompt（按缺陷/任务分组，附带状态、剩余工时与原单链接，直接粘贴给 AI 排查核实） */
export function formatAiVerifyPrompt(items: AitopItem[], ctx: ExportContext): string {
  const defects = items.filter(isDefect);
  const tasks = items.filter((i) => !isDefect(i));

  const formatLine = (i: AitopItem) => {
    const rem = remainingHours(i);
    const sev = i.severity ? `/${i.severity}` : '';
    const remText = rem !== null ? ` · 剩${rem}h` : '';
    const url = itemDetailPageUrl(ctx.workspaceKey, i);
    return `- ${i.key} ${i.name || ''} [${i.status}${sev}${remText}]\n  链接：${url}`;
  };

  const parts: string[] = [
    `请帮我核实并梳理以下 ${ctx.date} 的 AITOP 事项（共 ${items.length} 条），结合代码仓库检查当前实现、潜在风险或遗漏点：`,
    '',
  ];

  if (defects.length) {
    parts.push(`### 缺陷修复（${defects.length} 条）`);
    parts.push(...defects.map(formatLine));
    parts.push('');
  }
  if (tasks.length) {
    parts.push(`### 研发任务（${tasks.length} 条）`);
    parts.push(...tasks.map(formatLine));
    parts.push('');
  }

  return parts.join('\n').trim();
}

/** 6. 结构化站会/日报导出 */
export function formatDailyReport(items: AitopItem[], ctx: ExportContext): string {
  const defects = items.filter(isDefect);
  const tasks = items.filter((i) => !isDefect(i));

  const hoursTag = (i: AitopItem) => {
    const logged = Math.max(ctx.localHoursOf(i.objectId), itemLoggedOn(i, ctx.date));
    return logged > 0 ? `（${logged}h）` : '';
  };

  const totalHours =
    Math.round(
      items.reduce((s, i) => s + Math.max(ctx.localHoursOf(i.objectId), itemLoggedOn(i, ctx.date)), 0) * 10,
    ) / 10;

  const lines: string[] = [`【${ctx.date} 工作日报】共 ${items.length} 条 · 登记 ${totalHours}h`, ''];
  if (defects.length) {
    lines.push('一、缺陷修复');
    defects.forEach((d, idx) => {
      lines.push(`${idx + 1}. ${d.key} ${d.name || ''} [${d.status}]${hoursTag(d)}`);
    });
    lines.push('');
  }
  if (tasks.length) {
    lines.push('二、研发任务');
    tasks.forEach((t, idx) => {
      lines.push(`${idx + 1}. ${t.key} ${t.name || ''} [${t.status}]${hoursTag(t)}`);
    });
  }
  return lines.join('\n').trim();
}

/** 统一按 CopyFormat 导出 */
export function formatItemsByMode(items: AitopItem[], mode: CopyFormat, ctx: ExportContext): string {
  switch (mode) {
    case 'keys':
      return formatPureKeys(items);
    case 'keys-csv':
      return formatKeysCsv(items);
    case 'keys-title':
      return formatKeysList(items);
    case 'keys-links':
      return formatKeysWithLinks(items, ctx.workspaceKey);
    case 'ai':
      return formatAiVerifyPrompt(items, ctx);
    case 'report':
      return formatDailyReport(items, ctx);
  }
}

/** 单条事项完整 AI 上下文（含已加载的正文纯文本描述与环境信息） */
export function formatSingleItemForAi(
  item: AitopItem,
  workspaceKey: string,
  detail?: AitopItemDetail | null,
): string {
  const plainDesc = detail?.descriptionHtml
    ? detail.descriptionHtml
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    : '';

  const meta = [
    `类型：${item.itemType}`,
    `状态：${item.status}`,
    item.severity ? `严重度：${item.severity}` : '',
    detail?.environment ? `环境：${detail.environment}` : '',
    detail?.testPhase ? `阶段：${detail.testPhase}` : '',
    detail?.solution ? `解决方案：${detail.solution}` : '',
  ]
    .filter(Boolean)
    .join(' | ');

  const lines = [
    `${item.key} ${item.name || ''}`.trim(),
    meta,
    `原单链接：${itemDetailPageUrl(workspaceKey, item)}`,
  ];
  if (plainDesc) {
    lines.push('', '详细描述：', plainDesc);
  }
  return lines.join('\n');
}

export interface CommitMatch {
  key: string;
  item?: AitopItem;
  commits: string[];
}

/** 从 git log / MR / 群聊文本中提取 AITOP 单号（如 application-148-1890）并匹配看板事项 */
export function parseCommitMatches(rawText: string, allItems: AitopItem[]): CommitMatch[] {
  const byKey = new Map(allItems.map((i) => [i.key.toLowerCase(), i]));
  const map = new Map<string, { key: string; item?: AitopItem; commits: string[] }>();
  const keyRegex = /\b([a-zA-Z][a-zA-Z0-9_]*-\d+-\d+|[A-Z]{2,}-\d+)\b/g;

  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const matches = line.match(keyRegex);
    if (!matches) continue;
    const uniqueKeys = [...new Set(matches)];
    for (const k of uniqueKeys) {
      const lower = k.toLowerCase();
      const item = byKey.get(lower);
      const canonicalKey = item?.key ?? k;
      const bucket = map.get(lower) ?? { key: canonicalKey, item, commits: [] };
      if (!bucket.commits.includes(line)) bucket.commits.push(line);
      map.set(lower, bucket);
    }
  }

  return [...map.values()].sort((a, b) => Number(!!b.item) - Number(!!a.item));
}

export const GIT_TODAY_CMD = `git log --since="${dayjs().format('YYYY-MM-DD')} 00:00" --oneline`;
