import { browser } from 'wxt/browser';
import {
  AITOP_PENDING_QUICK_ADD_KEY,
  AITOP_SESSION_KEY,
  aitopBridge,
  buildAitopAuthHeaders,
  formatAitopHttpError,
} from '@/services/aitop/bridge';

const CURRENT_USER_KEY = 'Parse/ANTA/currentUser';
const BAR_ID = 'aitop-workbench-refined-bar';
const ITEM_URL_RE = /\/_team\/[^/]+\/item\/([^/?#]+)/i;

function readSession(): { token: string; username?: string; userId?: string } | null {
  try {
    const raw = localStorage.getItem(CURRENT_USER_KEY);
    if (!raw) return null;
    const user = JSON.parse(raw) as { sessionToken?: string; username?: string; objectId?: string };
    if (!user.sessionToken) return null;
    return { token: user.sessionToken, username: user.username, userId: user.objectId };
  } catch {
    return null;
  }
}

/** 把登录态存进扩展存储：之后即使没有打开 AITOP 标签页，看板也能直接取数 */
function persistSession(): void {
  const session = readSession();
  if (!session) return;
  void browser.storage.local.set({ [AITOP_SESSION_KEY]: { ...session, savedAt: new Date().toISOString() } });
}

function getCurrentItemKey(): string | null {
  const match = location.pathname.match(ITEM_URL_RE);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

function scrapeItemContextPack(itemKey: string): string {
  const titleEl =
    document.querySelector('h1, [class*="title"] input, [data-testid*="title"]') ??
    document.querySelector('input[value]');
  const title =
    (titleEl instanceof HTMLInputElement ? titleEl.value : titleEl?.textContent)?.trim() ||
    document.title.replace(/\s*[-|].*$/, '').trim();
  const descEl = document.querySelector('[class*="description"], [class*="editor"], .w-e-text, .ProseMirror');
  const desc = (descEl?.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 2400);

  return [
    `# AI 排查上下文包：${itemKey}`,
    '',
    `- **标题**：${title || itemKey}`,
    `- **原单链接**：${location.href}`,
    desc ? `\n## 原文摘要\n\n${desc}` : '',
    '',
    '---',
    '请基于以上上下文：1) 梳理核心改动点与边界条件；2) 指出潜在回归风险；3) 给出最小可行实现与自测清单。',
  ]
    .filter((line) => line !== undefined)
    .join('\n')
    .trim() + '\n';
}

function mountRefinedBar(): void {
  const itemKey = getCurrentItemKey();
  const existing = document.getElementById(BAR_ID);

  if (!itemKey) {
    existing?.remove();
    return;
  }
  if (existing && existing.getAttribute('data-aitop-wb-key') === itemKey) {
    return;
  }
  existing?.remove();

  const bar = document.createElement('div');
  bar.id = BAR_ID;
  bar.setAttribute('data-aitop-wb-key', itemKey);
  bar.style.cssText = [
    'position:fixed',
    'right:20px',
    'bottom:20px',
    'z-index:99999',
    'display:flex',
    'align-items:center',
    'gap:6px',
    'padding:6px 8px',
    'border-radius:999px',
    'background:rgba(24,24,27,0.88)',
    'color:#f4f4f5',
    'font:500 12px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
    'box-shadow:0 8px 24px rgba(0,0,0,0.22)',
    'backdrop-filter:blur(12px)',
    'border:1px solid rgba(255,255,255,0.12)',
  ].join(';');

  const keyTag = document.createElement('span');
  keyTag.textContent = itemKey;
  keyTag.style.cssText = 'padding:0 6px;color:#a5b4fc;font-weight:600;letter-spacing:0.01em;';

  const makeBtn = (label: string) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.style.cssText = [
      'appearance:none',
      'border:0',
      'border-radius:999px',
      'padding:6px 10px',
      'background:rgba(255,255,255,0.12)',
      'color:#fafafa',
      'cursor:pointer',
      'font:500 12px/1 inherit',
      'transition:background 0.15s ease',
    ].join(';');
    btn.onmouseenter = () => { btn.style.background = 'rgba(255,255,255,0.22)'; };
    btn.onmouseleave = () => { btn.style.background = 'rgba(255,255,255,0.12)'; };
    return btn;
  };

  const copyBtn = makeBtn('复制 AI 上下文');
  copyBtn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(scrapeItemContextPack(itemKey));
      copyBtn.textContent = '已复制 ✓';
      setTimeout(() => { copyBtn.textContent = '复制 AI 上下文'; }, 1600);
    } catch {
      copyBtn.textContent = '复制失败';
      setTimeout(() => { copyBtn.textContent = '复制 AI 上下文'; }, 1600);
    }
  };

  const queueBtn = makeBtn('加入今日排期');
  queueBtn.onclick = async () => {
    await browser.storage.local.set({
      [AITOP_PENDING_QUICK_ADD_KEY]: { key: itemKey, url: location.href, at: Date.now() },
    });
    queueBtn.textContent = '已标记 ✓';
    setTimeout(() => { queueBtn.textContent = '加入今日排期'; }, 1600);
  };

  bar.append(keyTag, copyBtn, queueBtn);
  document.documentElement.appendChild(bar);
}

/** 轻量 SPA 路由监听（Refined GitHub 模式：MutationObserver + 幂等标记） */
function startRefinedObserver(): void {
  let scheduled = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      mountRefinedBar();
    });
  };

  schedule();
  const observer = new MutationObserver(schedule);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('popstate', schedule);
  window.addEventListener('hashchange', schedule);
}

export default defineContentScript({
  matches: ['https://aitop.anta.com/*'],
  runAt: 'document_start',
  main() {
    persistSession();

    aitopBridge.onMessage('aitopPing', () => {
      const session = readSession();
      if (!session) return { ok: false };
      persistSession();
      return { ok: true, username: session.username, userId: session.userId };
    });

    aitopBridge.onMessage('aitopFetch', async ({ data }) => {
      const session = readSession();
      if (!session) {
        return { ok: false, status: 0, error: 'AITOP 页面未登录' };
      }
      persistSession();

      try {
        const res = await fetch(data.url, {
          method: data.method,
          headers: buildAitopAuthHeaders(session.token),
          body: data.method === 'GET' ? undefined : data.body,
          credentials: 'include',
        });
        const text = await res.text();
        let json: unknown;
        try {
          json = JSON.parse(text);
        } catch {
          return { ok: false, status: res.status, error: formatAitopHttpError(res.status, true) };
        }
        if (res.status === 401) {
          return { ok: false, status: 401, json, error: formatAitopHttpError(401) };
        }
        return { ok: res.ok, status: res.status, json };
      } catch (err) {
        return { ok: false, status: 0, error: String(err) };
      }
    });

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', startRefinedObserver, { once: true });
    } else {
      startRefinedObserver();
    }
  },
});
