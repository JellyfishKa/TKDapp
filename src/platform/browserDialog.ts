/** The subset of React Native's AlertButton the app uses. */
export type DialogButton = { text?: string; style?: 'default' | 'cancel' | 'destructive'; onPress?: () => void };
export type DialogOptions = { cancelable?: boolean; onDismiss?: () => void };
export type BrowserDialogs = { alert: (text: string) => void; confirm: (text: string) => boolean };

/**
 * Maps an Alert.alert call onto the browser's alert / confirm (pure: the dialogs are passed in, for tests).
 * - no buttons or one button: alert(), then that button's onPress;
 * - a cancel button and actions: confirm() per action (the browser's «OK» = that action) until one is accepted;
 *   refusing all of them presses the cancel button (or calls onDismiss when there is none).
 * The question names the action, because the browser's buttons only say «OK» / «Отмена».
 */
export function browserDialog(title: string, message: string | undefined, buttons: DialogButton[] | undefined, options: DialogOptions | undefined, dialogs: BrowserDialogs): void {
  const text = message ? `${title}\n\n${message}` : title;
  const list = buttons?.length ? buttons : [{ text: 'OK' }];
  if (list.length === 1) { dialogs.alert(text); list[0].onPress?.(); return; }
  const cancel = list.find(button => button.style === 'cancel') ?? (list.length === 2 ? list[0] : undefined);
  const actions = list.filter(button => button !== cancel);
  for (const action of actions) {
    const cancelHint = cancel?.text && cancel.text !== 'Отмена' ? `, «Отмена» — «${cancel.text}»` : '';
    const hint = action.text ? `\n\n«OK» — «${action.text}»${cancelHint}.` : '';
    if (dialogs.confirm(text + hint)) { action.onPress?.(); return; }
  }
  if (cancel) cancel.onPress?.(); else options?.onDismiss?.();
}
