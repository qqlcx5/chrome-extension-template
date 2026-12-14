import { reactive } from 'vue';

export type ToastType = 'success' | 'info' | 'warning' | 'error';

export const TOAST_ICONS: Record<ToastType, string> = {
  success: 'i-lucide-check-circle-2',
  info: 'i-lucide-info',
  warning: 'i-lucide-triangle-alert',
  error: 'i-lucide-circle-alert',
};

export function useToast() {
  const toast = reactive({
    show: false,
    message: '',
    type: 'success' as ToastType,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;

  function showToast(message: string, type: ToastType = 'success') {
    toast.message = message;
    toast.type = type;
    toast.show = true;
    clearTimeout(timer);
    timer = setTimeout(() => {
      toast.show = false;
    }, 2600);
  }

  return { toast, showToast };
}
