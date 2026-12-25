export interface ObserveElementOptions {
  /** 仅在 URL 匹配时执行注入（留空表示所有匹配页面都执行） */
  matchUrl?: RegExp | ((url: string) => boolean);
  /** 幂等标记属性名，防止 MutationObserver 重复处理同一节点 */
  marker?: string;
  /** 监听根节点，默认 document.documentElement */
  root?: ParentNode;
}

/**
 * 面向 SPA 动态网页的幂等元素观察器：
 * - 自动在首次扫描及 DOM 变更后匹配新增节点
 * - 通过 data-* 标记避免重复挂载与 MutationObserver 死循环
 * - 返回 stop() 便于在路由切换或插件卸载时清理
 */
export function observeElement<T extends Element = HTMLElement>(
  selector: string,
  onMatch: (el: T) => void,
  options: ObserveElementOptions = {},
): () => void {
  const marker = options.marker ?? 'data-ext-enhanced';
  const root = options.root ?? document.documentElement;

  const isUrlMatched = () => {
    if (!options.matchUrl) return true;
    const href = window.location.href;
    return typeof options.matchUrl === 'function' ? options.matchUrl(href) : options.matchUrl.test(href);
  };

  const scan = () => {
    if (!isUrlMatched()) return;
    const nodes = root.querySelectorAll<T>(selector);
    for (const el of nodes) {
      if (el.hasAttribute(marker)) continue;
      el.setAttribute(marker, '1');
      onMatch(el);
    }
  };

  scan();

  const observer = new MutationObserver(() => {
    scan();
  });
  observer.observe(root, { childList: true, subtree: true });

  return () => observer.disconnect();
}
