import { onMounted, onUnmounted, ref } from 'vue';

export interface VideoPageContext {
  platform: 'YouTube' | 'Bilibili';
  videoId: string;
  url: string;
}

export function detectVideoPage(href: string): VideoPageContext | null {
  try {
    const url = new URL(href);
    const host = url.hostname.toLowerCase();

    if (host.includes('youtube.com') && url.pathname === '/watch') {
      const v = url.searchParams.get('v')?.trim();
      return v ? { platform: 'YouTube', videoId: v, url: href } : null;
    }

    if (host.includes('bilibili.com') && url.pathname.startsWith('/video/')) {
      const id = url.pathname.replace('/video/', '').split('/')[0]?.trim();
      return id ? { platform: 'Bilibili', videoId: id, url: href } : null;
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * Extract readable video metadata & any rendered transcript/chapter text from DOM.
 */
export function extractVideoPageContent(ctx: VideoPageContext): {
  title: string;
  channel: string;
  description: string;
  transcript: string;
} {
  if (ctx.platform === 'YouTube') {
    const title =
      document.querySelector<HTMLElement>('h1.ytd-watch-metadata yt-formatted-string')?.innerText?.trim() ||
      document.title.replace(/ - YouTube$/, '').trim();
    const channel =
      document.querySelector<HTMLElement>('#owner #channel-name a')?.innerText?.trim() || '';
    const description =
      document.querySelector<HTMLElement>('#description-inline-expander')?.innerText?.trim() ||
      document.querySelector<HTMLMetaElement>('meta[name="description"]')?.content ||
      '';

    // Collect rendered YouTube transcript segments if the transcript panel is open
    const segments = Array.from(
      document.querySelectorAll<HTMLElement>('ytd-transcript-segment-renderer'),
    );
    const transcript = segments
      .map((seg) => {
        const ts = seg.querySelector<HTMLElement>('.segment-timestamp')?.innerText?.trim() || '';
        const text = seg.querySelector<HTMLElement>('.segment-text')?.innerText?.trim() || '';
        return ts && text ? `[${ts}] ${text}` : text;
      })
      .filter(Boolean)
      .join('\n')
      .slice(0, 12000);

    return { title, channel, description: description.slice(0, 4000), transcript };
  }

  // Bilibili
  const title =
    document.querySelector<HTMLElement>('h1.video-title')?.innerText?.trim() ||
    document.title.replace(/_哔哩哔哩.*$/, '').trim();
  const channel =
    document.querySelector<HTMLElement>('.up-name')?.innerText?.trim() || '';
  const description =
    document.querySelector<HTMLElement>('.desc-info-text')?.innerText?.trim() ||
    document.querySelector<HTMLMetaElement>('meta[name="description"]')?.content ||
    '';

  return { title, channel, description: description.slice(0, 4000), transcript: '' };
}

/**
 * Jump the active HTML5 <video> element on the page to a given timestamp string (e.g. "03:25" or "1:02:10").
 */
export function seekHostVideo(timestamp: string): boolean {
  const parts = timestamp.split(':').map((n) => Number(n));
  if (parts.some((n) => Number.isNaN(n))) return false;
  let seconds = 0;
  if (parts.length === 2) {
    seconds = (parts[0] ?? 0) * 60 + (parts[1] ?? 0);
  } else if (parts.length === 3) {
    seconds = (parts[0] ?? 0) * 3600 + (parts[1] ?? 0) * 60 + (parts[2] ?? 0);
  } else {
    return false;
  }

  const video = document.querySelector<HTMLVideoElement>('video');
  if (!video) return false;
  video.currentTime = seconds;
  void video.play().catch(() => {
    // Ignore autoplay policy rejections
  });
  return true;
}

export function useVideoSummary() {
  const videoContext = ref<VideoPageContext | null>(null);
  let lastHref = '';
  let timer: ReturnType<typeof setInterval> | null = null;

  function sync() {
    if (window.location.href === lastHref) return;
    lastHref = window.location.href;
    videoContext.value = detectVideoPage(lastHref);
  }

  onMounted(() => {
    sync();
    timer = setInterval(sync, 1200);
  });

  onUnmounted(() => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  });

  return { videoContext };
}
