import { browserDialog, DialogButton, DialogOptions } from '../platform/browserDialog';

/** Web: react-native-web's Alert.alert is a no-op, so alerts and confirmations use the browser's dialogs. */
export function showAlert(title: string, message?: string, buttons?: DialogButton[], options?: DialogOptions): void {
  browserDialog(title, message, buttons, options, { alert: text => window.alert(text), confirm: text => window.confirm(text) });
}
