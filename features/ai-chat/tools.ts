import { tool, type ToolSet } from 'ai';
import { z } from 'zod';

/**
 * Real enterprise browser-extension tools built with Vercel AI SDK `tool()` + Zod.
 * Lazy-imports extension services so pure Node unit tests never pull in browser globals.
 */
export function createExtensionTools(): ToolSet {
  return {
    search_knowledge_base: tool({
      description:
        '检索用户本地离线知识库（已剪藏/归档的网页文章与笔记），返回匹配的标题、链接与正文片段。当用户询问之前收藏、归档或保存过的资料时调用。',
      inputSchema: z.object({
        query: z.string().min(1).describe('检索关键词'),
        limit: z.number().int().min(1).max(10).default(5).describe('返回结果条数上限'),
      }),
      execute: async ({ query, limit }) => {
        const { db } = await import('@/services/db');
        const allArticles = await db.articles.orderBy('createdAt').reverse().toArray();
        const kw = query.trim().toLowerCase();

        const matched = allArticles.filter((a) => {
          const hay = `${a.title || ''}\n${a.content || ''}\n${(a.tags || []).join(' ')}`.toLowerCase();
          return hay.includes(kw);
        });

        return {
          query,
          totalMatched: matched.length,
          items: matched.slice(0, limit).map((a) => ({
            id: a.id,
            title: a.title,
            url: a.url,
            tags: a.tags || [],
            createdAt: a.createdAt,
            snippet: (a.content || '').slice(0, 260),
          })),
        };
      },
    }),

    extract_current_page: tool({
      description:
        '读取用户当前浏览器活跃标签页的标题、URL 并提取纯净正文内容。当用户要求总结、分析、翻译或基于“当前页面/这个网页”回答问题时调用。',
      inputSchema: z.object({
        maxChars: z
          .number()
          .int()
          .min(500)
          .max(12000)
          .default(4000)
          .describe('返回正文最大字符数'),
      }),
      execute: async ({ maxChars }) => {
        const [{ sendToBackground }, { fetchAndExtractWebContent }] = await Promise.all([
          import('@/utils/messaging'),
          import('@/services/extractor'),
        ]);

        const tab = await sendToBackground('GET_CURRENT_TAB');
        if (!tab?.url) {
          throw new Error('未能获取当前活跃标签页地址');
        }

        const extracted = await fetchAndExtractWebContent(tab.url);
        return {
          title: extracted.title || tab.title || '当前网页',
          url: tab.url,
          author: extracted.author || '',
          wordCount: extracted.wordCount || extracted.content.length,
          excerpt: extracted.content.slice(0, maxChars),
        };
      },
    }),

    save_to_memo: tool({
      description:
        '将结构化结论、待办或摘要追加保存到用户的持久化随手便笺中。仅在用户明确要求“记下来/存入便笺/保存笔记”时调用。',
      inputSchema: z.object({
        title: z.string().min(1).describe('笔记标题'),
        content: z.string().min(1).describe('要保存的 Markdown 正文'),
      }),
      execute: async ({ title, content }) => {
        const { useSettingsStore } = await import('@/stores');
        const store = useSettingsStore();
        const entry = `\n\n### ${title}\n${content}`;
        store.memoNote = (store.memoNote || '') + entry;
        return {
          saved: true,
          title,
          totalLength: store.memoNote.length,
        };
      },
    }),
  };
}
