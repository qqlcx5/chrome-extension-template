import { onMounted, onUnmounted, ref } from 'vue';

export interface ActiveEditableTarget {
  element: HTMLTextAreaElement | HTMLElement;
  isTextarea: boolean;
  rect: { x: number; y: number };
}

function isEditableHostElement(el: Element | null): el is HTMLTextAreaElement | HTMLElement {
  if (!el) return false;
  // Ignore elements inside our own WXT Shadow DOM host
  if (
    el.closest('[data-wxt-shadow-root]') ||
    el.closest('#wxt-shadow-ui') ||
    el.tagName === 'WXT-SHADOW-UI'
  ) {
    return false;
  }
  if (el instanceof HTMLTextAreaElement) {
    return !el.readOnly && !el.disabled && el.offsetWidth >= 140 && el.offsetHeight >= 40;
  }
  if (el instanceof HTMLElement && el.isContentEditable) {
    return el.offsetWidth >= 140 && el.offsetHeight >= 36;
  }
  return false;
}

export function readEditableText(target: ActiveEditableTarget): string {
  if (target.isTextarea) {
    return (target.element as HTMLTextAreaElement).value || '';
  }
  return target.element.innerText || target.element.textContent || '';
}

export function writeEditableText(
  target: ActiveEditableTarget,
  text: string,
  mode: 'replace' | 'append',
): void {
  const el = target.element;
  el.focus();

  if (target.isTextarea) {
    const ta = el as HTMLTextAreaElement;
    const nextValue = mode === 'append' && ta.value ? `${ta.value}\n\n${text}` : text;
    // Use native prototype setter so React / Vue controlled textareas detect the change
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    if (setter) {
      setter.call(ta, nextValue);
    } else {
      ta.value = nextValue;
    }
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }

  // ContentEditable (Gmail, Notion, X, Slack, etc.)
  const current = el.innerText || '';
  const nextValue = mode === 'append' && current.trim() ? `${current}\n\n${text}` : text;
  el.innerText = nextValue;
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
}

export function useInlineCompose() {
  const activeTarget = ref<ActiveEditableTarget | null>(null);
  const panelOpen = ref(false);

  function updateTarget(el: Element | null) {
    if (!isEditableHostElement(el)) return;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    activeTarget.value = {
      element: el,
      isTextarea: el instanceof HTMLTextAreaElement,
      rect: {
        x: Math.min(window.innerWidth - 36, Math.max(20, rect.right - 14)),
        y: Math.min(window.innerHeight - 36, Math.max(20, rect.bottom - 14)),
      },
    };
  }

  function onFocusIn(e: FocusEvent) {
    const target = e.target as Element | null;
    if (isEditableHostElement(target)) {
      updateTarget(target);
    }
  }

  function onKeydown(e: KeyboardEvent) {
    // Alt + J opens inline AI compose on the currently focused input box
    if (e.altKey && e.key.toLowerCase() === 'j' && activeTarget.value) {
      e.preventDefault();
      panelOpen.value = !panelOpen.value;
    }
  }

  function closePanel() {
    panelOpen.value = false;
  }

  onMounted(() => {
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('keydown', onKeydown, true);
  });

  onUnmounted(() => {
    document.removeEventListener('focusin', onFocusIn, true);
    document.removeEventListener('keydown', onKeydown, true);
  });

  return {
    activeTarget,
    panelOpen,
    closePanel,
  };
}
