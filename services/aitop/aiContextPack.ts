import { browser } from 'wxt/browser';
import type { AitopItem, PlanEntry } from '@/types/aitop';
import type { AitopComment, AitopItemDetail } from './source';

export const AITMS_LAST_EXPORT_KEY = 'aitms_last_export_context';

export interface AitmsCachedContext {
  moduleName: string;
  modulePath: string;
  count: number;
  markdownExcerpt: string;
  exportedAt: string;
}

export async function saveAitmsExportContext(ctx: AitmsCachedContext): Promise<void> {
  try {
    await browser.storage.local.set({ [AITMS_LAST_EXPORT_KEY]: ctx });
  } catch {}
}

export async function loadAitmsExportContext(): Promise<AitmsCachedContext | null> {
  try {
    const raw = await browser.storage.local.get(AITMS_LAST_EXPORT_KEY);
    return (raw[AITMS_LAST_EXPORT_KEY] as AitmsCachedContext | undefined) ?? null;
  } catch {
    return null;
  }
}

function stripHtml(html: string): string {
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<img[^>]*>/gi, '[图片]')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function truncateWithNotice(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars).trimEnd()}\n…（已按预算截断，原文 ${text.length} 字符）`;
}

export function buildAiDevContextPack(params: {
  item: AitopItem;
  itemUrl: string;
  entry?: PlanEntry | null;
  detail?: AitopItemDetail | null;
  comments?: AitopComment[];
  aitmsContext?: AitmsCachedContext | null;
  /** 可选总字符预算，默认 6000 字符，避免长 HTML 撑爆上下文窗口 */
  maxChars?: number;
}): string {
  const { item, itemUrl, entry, detail, comments, aitmsContext, maxChars = 6000 } = params;
  const lines: string[] = [
    `# AI 开发 / 排查上下文包：${item.key}`,
    '',
    `- **标题**：${item.name}`,
    `- **类型 / 状态**：${item.itemType} · ${item.status}`,
    `- **原单链接**：${itemUrl}`,
  ];

  if (item.planStart || item.planEnd || item.planHours != null) {
    lines.push(
      `- **排期与工时**：${item.planStart || '?'} ~ ${item.planEnd || '?'} ｜ 计划 ${item.planHours ?? '-'}h ｜ 已完成 ${item.doneHours ?? '-'}h`,
    );
  }
  if (detail?.environment || detail?.testPhase || detail?.solution) {
    const meta = [
      detail.environment && `环境: ${detail.environment}`,
      detail.testPhase && `阶段: ${detail.testPhase}`,
      detail.solution && `解决方案: ${detail.solution}`,
    ]
      .filter(Boolean)
      .join(' ｜ ');
    if (meta) lines.push(`- **定位信息**：${meta}`);
  }

  if (entry?.nextStep || entry?.handoff?.recommendation || entry?.handoff?.situation) {
    lines.push('', '## 当前断点与上下文', '');
    if (entry.handoff?.situation) lines.push(`- **现状**：${entry.handoff.situation}`);
    if (entry.nextStep || entry.handoff?.recommendation) {
      lines.push(`- **下一步**：${entry.nextStep || entry.handoff?.recommendation}`);
    }
    if (entry.handoff?.need) lines.push(`- **所需协助**：${entry.handoff.need}`);
  }

  if (detail?.descriptionHtml) {
    const plain = stripHtml(detail.descriptionHtml);
    if (plain) {
      lines.push('', '## 需求 / 缺陷原文描述', '', truncateWithNotice(plain, Math.min(2600, Math.floor(maxChars * 0.45))));
    }
  }

  if (comments && comments.length > 0) {
    lines.push('', '## 最新评论（近 5 条）', '');
    for (const c of comments.slice(-5)) {
      const text = stripHtml(c.contentHtml);
      if (text) {
        lines.push(`- **${c.author}**${c.createdAt ? ` (${c.createdAt.slice(0, 16)})` : ''}：${truncateWithNotice(text, 400)}`);
      }
    }
  }

  if (aitmsContext?.markdownExcerpt) {
    lines.push(
      '',
      `## 关联 AITMS 测试用例参考（模块：${aitmsContext.moduleName}，共 ${aitmsContext.count} 条）`,
      '',
      truncateWithNotice(aitmsContext.markdownExcerpt.trim(), Math.min(1800, Math.floor(maxChars * 0.3))),
    );
  }

  const footer = [
    '',
    '---',
    '请基于以上上下文：1) 梳理核心改动点与边界条件；2) 指出潜在回归风险；3) 给出最小可行实现与自测清单。',
  ].join('\n');

  const bodyBudget = Math.max(400, maxChars - footer.length - 1);
  const body = truncateWithNotice(lines.join('\n'), bodyBudget);
  return `${body}${footer}\n`;
}
