import { onMounted, onUnmounted, ref } from 'vue';

export interface SearchQueryContext {
  engine: 'Google' | 'Bing' | 'Baidu' | 'DuckDuckGo';
  query: string;
}

export function detectSearchQuery(href: string): SearchQueryContext | null {
  try {
    const url = new URL(href);
    const host = url.hostname.toLowerCase();

    if (host.includes('google.') && url.pathname === '/search') {
      const q = url.searchParams.get('q')?.trim();
      return q ? { engine: 'Google', query: q } : null;
    }
    if (host.includes('bing.com') && url.pathname === '/search') {
      const q = url.searchParams.get('q')?.trim();
      return q ? { engine: 'Bing', query: q } : null;
    }
    if (host.includes('baidu.com') && url.pathname === '/s') {
      const q = (url.searchParams.get('wd') || url.searchParams.get('word'))?.trim();
      return q ? { engine: 'Baidu', query: q } : null;
    }
    if (host.includes('duckduckgo.com')) {
      const q = url.searchParams.get('q')?.trim();
      return q ? { engine: 'DuckDuckGo', query: q } : null;
    }
    return null;
  } catch {
    return null;
  }
}

export function useSearchEnhance() {
  const searchContext = ref<SearchQueryContext | null>(null);
  let lastHref = '';
  let timer: ReturnType<typeof setInterval> | null = null;

  function sync() {
    if (window.location.href === lastHref) return;
    lastHref = window.location.href;
    searchContext.value = detectSearchQuery(lastHref);
  }

  onMounted(() => {
    sync();
    // Lightweight SPA URL watcher for Google/Bing instant navigation
    timer = setInterval(sync, 1200);
  });

  onUnmounted(() => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  });

  return { searchContext };
}
