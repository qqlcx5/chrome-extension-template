import remend from 'remend';

/**
 * Streamdown — Powered by Vercel's official `remend` library + block-level splitting.
 *
 * 1. `splitMarkdownBlocks` keeps completed top-level Markdown blocks immutable so
 *    Vue only re-renders the active trailing streaming block.
 * 2. `healStreamingMarkdown` delegates inline/math/link/HTML syntax healing to
 *    Vercel's `remend` package and closes unclosed fenced code blocks (``` / ~~~).
 */

interface FenceState {
  marker: '`' | '~';
  length: number;
}

function findUnclosedFence(markdown: string): FenceState | null {
  const lines = markdown.split('\n');
  let activeFence: FenceState | null = null;
  let inDisplayMath = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!inDisplayMath) {
      const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
      if (fenceMatch && fenceMatch[1] !== undefined) {
        const fence = fenceMatch[1];
        const marker = fence[0] as '`' | '~';
        const length = fence.length;
        const rest = (fenceMatch[2] ?? '').trim();
        if (!activeFence) {
          activeFence = { marker, length };
          continue;
        }
        if (marker === activeFence.marker && length >= activeFence.length && rest === '') {
          activeFence = null;
          continue;
        }
      }
    }

    if (!activeFence && trimmed === '$$') {
      inDisplayMath = !inDisplayMath;
    }
  }

  return activeFence;
}

/**
 * Split Markdown into top-level semantic blocks while keeping fenced code blocks
 * (``` / ~~~) and display math blocks ($$ ... $$) intact even if they contain blank lines.
 */
export function splitMarkdownBlocks(markdown: string): string[] {
  if (!markdown) return [];

  const lines = markdown.split('\n');
  const blocks: string[] = [];
  let current: string[] = [];
  let activeFence: FenceState | null = null;
  let inDisplayMath = false;

  const flush = () => {
    if (current.length > 0) {
      const joined = current.join('\n');
      if (joined.trim().length > 0) {
        blocks.push(joined);
      }
      current = [];
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (!inDisplayMath) {
      const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
      if (fenceMatch && fenceMatch[1] !== undefined) {
        const fence = fenceMatch[1];
        const marker = fence[0] as '`' | '~';
        const length = fence.length;
        const rest = (fenceMatch[2] ?? '').trim();

        if (!activeFence) {
          activeFence = { marker, length };
          current.push(line);
          continue;
        }
        if (marker === activeFence.marker && length >= activeFence.length && rest === '') {
          activeFence = null;
          current.push(line);
          continue;
        }
      }
    }

    if (!activeFence && trimmed === '$$') {
      inDisplayMath = !inDisplayMath;
      current.push(line);
      continue;
    }

    if (!activeFence && !inDisplayMath && trimmed === '') {
      flush();
      continue;
    }

    current.push(line);
  }

  flush();
  return blocks;
}

/**
 * Heal incomplete Markdown syntax in a streaming chunk using Vercel's `remend`
 * plus unclosed fenced code block completion.
 */
export function healStreamingMarkdown(markdown: string): string {
  if (!markdown) return '';

  const unclosedFence = findUnclosedFence(markdown);
  if (unclosedFence) {
    return `${markdown}\n${unclosedFence.marker.repeat(unclosedFence.length)}`;
  }

  return remend(markdown, {
    cjkAutolinkBoundary: true,
    linkMode: 'protocol',
  });
}

export { remend };
