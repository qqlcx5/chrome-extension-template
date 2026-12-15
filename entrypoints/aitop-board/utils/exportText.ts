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

/** 1. 极简 Key + 标题清单（application-148-1890 xxx），最适合直接丢给 AI 核实 */
export function formatKeysList(items: AitopItem[]): string {
  return items.map((i) => `${i.key} ${i.name || ''}`.trim()).join('\n');
}

/** 2. AI 核查 Prompt（按缺陷/任务分组，附带状态、剩余工时与原单链接，直接粘贴给 AI 排查核实） */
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

/** 3. 结构化站会/日报导出 */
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

/** 4. 单条事项完整 AI 上下文（含已加载的正文纯文本描述与环境信息） */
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
