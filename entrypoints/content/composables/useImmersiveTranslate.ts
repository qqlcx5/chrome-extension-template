import { onUnmounted, ref } from 'vue';
import { translateContent } from '@/services/ai';

const TRANS_ATTR = 'data-ai-bilingual-trans';
const HOST_ATTR = 'data-ai-bilingual-host';

export function useImmersiveTranslate() {
  const isTranslating = ref(false);
  const isActive = ref(false);
  const progress = ref({ done: 0, total: 0 });
  let abortController: AbortController | null = null;

  function collectTranslatableBlocks(): HTMLElement[] {
    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>('article p, main p, p, h1, h2, h3, h4, li, blockquote'),
    );
    const seen = new Set<HTMLElement>();
    const results: HTMLElement[] = [];

    for (const el of candidates) {
      if (seen.has(el)) continue;
      seen.add(el);
      if (el.hasAttribute(TRANS_ATTR) || el.closest(`[${TRANS_ATTR}]`)) continue;
      if (el.closest('nav, header, footer, aside, pre, code, script, style, noscript, svg')) continue;
      if (el.hasAttribute(HOST_ATTR)) continue;

      const text = (el.innerText || '').trim();
      if (text.length < 24 || text.length > 2000) continue;
      // Skip elements that have nested block paragraphs to avoid duplicating translations
      if (el.querySelector('p, h1, h2, h3, h4')) continue;

      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;

      results.push(el);
      if (results.length >= 40) break;
    }

    return results;
  }

  function createTranslationNode(): HTMLDivElement {
    const div = document.createElement('div');
    div.setAttribute(TRANS_ATTR, 'true');
    Object.assign(div.style, {
      marginTop: '6px',
      marginBottom: '8px',
      padding: '6px 10px',
      borderLeft: '3px solid rgb(0, 122, 255)',
      backgroundColor: 'rgba(0, 122, 255, 0.06)',
      borderRadius: '0 8px 8px 0',
      fontSize: '0.94em',
      lineHeight: '1.65',
      color: 'inherit',
      fontFamily: 'inherit',
    });
    div.textContent = '正在翻译...';
    return div;
  }

  async function startImmersiveTranslate(targetLang = '中文'): Promise<{ count: number }> {
    if (isTranslating.value) {
      stopImmersiveTranslate();
      onUnmounted(() => {
    stopImmersiveTranslate();
  });

  return { count: 0 };
    }

    const blocks = collectTranslatableBlocks();
    if (blocks.length === 0) {
      onUnmounted(() => {
    stopImmersiveTranslate();
  });

  return { count: 0 };
    }

    isTranslating.value = true;
    isActive.value = true;
    progress.value = { done: 0, total: blocks.length };
    abortController = new AbortController();
    const signal = abortController.signal;

    // Process 3 paragraphs concurrently for fast perceived responsiveness
    const concurrency = 3;
    let cursor = 0;

    const worker = async () => {
      while (cursor < blocks.length && !signal.aborted) {
        const idx = cursor++;
        const el = blocks[idx];
        if (!el) continue;

        const sourceText = (el.innerText || '').trim();
        el.setAttribute(HOST_ATTR, 'true');
        const transNode = createTranslationNode();
        el.insertAdjacentElement('afterend', transNode);

        try {
          const handle = translateContent(sourceText, targetLang, {
            signal,
            onChunk: (_delta, acc) => {
              transNode.textContent = acc;
            },
            onFinish: (full) => {
              transNode.textContent = full.trim() || sourceText;
            },
            onError: (err) => {
              transNode.style.borderLeftColor = 'rgb(255, 59, 48)';
              transNode.style.color = 'rgb(255, 59, 48)';
              transNode.textContent = `翻译失败: ${err.message}`;
            },
          });
          await handle.promise;
        } catch {
          // Handled in onError / abort
        } finally {
          progress.value.done += 1;
        }
      }
    };

    try {
      await Promise.all(Array.from({ length: Math.min(concurrency, blocks.length) }, () => worker()));
    } finally {
      isTranslating.value = false;
    }

    onUnmounted(() => {
    stopImmersiveTranslate();
  });

  return { count: blocks.length };
  }

  function stopImmersiveTranslate() {
    abortController?.abort();
    abortController = null;
    isTranslating.value = false;
  }

  function clearImmersiveTranslate() {
    stopImmersiveTranslate();
    document.querySelectorAll(`[${TRANS_ATTR}]`).forEach((n) => n.remove());
    document.querySelectorAll(`[${HOST_ATTR}]`).forEach((n) => n.removeAttribute(HOST_ATTR));
    isActive.value = false;
    progress.value = { done: 0, total: 0 };
  }

  onUnmounted(() => {
    stopImmersiveTranslate();
  });

  return {
    isTranslating,
    isActive,
    progress,
    startImmersiveTranslate,
    stopImmersiveTranslate,
    clearImmersiveTranslate,
  };
}
