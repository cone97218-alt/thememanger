import { reactive } from 'vue';

export interface DialogState {
  open: boolean;
  mode: 'confirm' | 'prompt';
  title: string;
  message: string;
  placeholder: string;
  inputValue: string;
  danger: boolean;
  confirmText: string;
}

let activeResolver: ((value: boolean | string | null) => void) | null = null;

export const dialogStore = reactive<DialogState>({
  open: false,
  mode: 'confirm',
  title: '',
  message: '',
  placeholder: '',
  inputValue: '',
  danger: false,
  confirmText: '确定',
});

function closePrevious(): void {
  if (activeResolver) {
    const prev = activeResolver;
    activeResolver = null;
    prev(dialogStore.mode === 'confirm' ? false : null);
  }
}

export function openConfirmDialog(
  message: string,
  options?: { title?: string; danger?: boolean; confirmText?: string },
): Promise<boolean> {
  closePrevious();
  dialogStore.mode = 'confirm';
  dialogStore.title = options?.title || '确认操作';
  dialogStore.message = message;
  dialogStore.danger = Boolean(options?.danger);
  dialogStore.confirmText = options?.confirmText || '确定';
  dialogStore.open = true;

  return new Promise<boolean>((resolve) => {
    activeResolver = (val) => resolve(Boolean(val));
  });
}

export function openPromptDialog(
  title: string,
  defaultValue = '',
  placeholder = '',
): Promise<string | null> {
  closePrevious();
  dialogStore.mode = 'prompt';
  dialogStore.title = title;
  dialogStore.message = '';
  dialogStore.inputValue = defaultValue;
  dialogStore.placeholder = placeholder;
  dialogStore.danger = false;
  dialogStore.confirmText = '确定';
  dialogStore.open = true;

  return new Promise<string | null>((resolve) => {
    activeResolver = (val) => resolve(typeof val === 'string' ? val : null);
  });
}

export function resolveDialogConfirm(): void {
  const resolver = activeResolver;
  activeResolver = null;
  dialogStore.open = false;
  if (resolver) {
    resolver(dialogStore.mode === 'confirm' ? true : dialogStore.inputValue);
  }
}

export function resolveDialogCancel(): void {
  const resolver = activeResolver;
  activeResolver = null;
  dialogStore.open = false;
  if (resolver) {
    resolver(dialogStore.mode === 'confirm' ? false : null);
  }
}
