import { reactive } from 'vue';

export type ToastType = 'success' | 'info' | 'warning' | 'error';

export const TOAST_ICONS: Record<ToastType, string> = {
  success: 'i-lucide-check-circle-2',
  info: 'i-lucide-info',
  warning: 'i-lucide-triangle-alert',
  error: 'i-lucide-circle-alert',
};

export interface ToastOptions {
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

export function useToast() {
  const toast = reactive({
    show: false,
    message: '',
    type: 'success' as ToastType,
    actionLabel: '' as string,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let currentAction: (() => void) | undefined;

  function showToast(message: string, type: ToastType = 'success', opts?: ToastOptions) {
    toast.message = message;
    toast.type = type;
    toast.actionLabel = opts?.actionLabel ?? '';
    currentAction = opts?.onAction;
    toast.show = true;
    clearTimeout(timer);
    const defaultMs = opts?.onAction ? 4500 : type === 'error' || type === 'warning' ? 4200 : 2600;
    timer = setTimeout(() => {
      toast.show = false;
      toast.actionLabel = '';
      currentAction = undefined;
    }, opts?.durationMs ?? defaultMs);
  }

  function triggerToastAction() {
    const fn = currentAction;
    clearTimeout(timer);
    toast.show = false;
    toast.actionLabel = '';
    currentAction = undefined;
    fn?.();
  }

  return { toast, showToast, triggerToastAction };
}
