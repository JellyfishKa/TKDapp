import { Alert } from 'react-native';
import type { DialogButton, DialogOptions } from '../platform/browserDialog';

/**
 * Alert / confirmation used by every screen. Native: React Native's Alert. Web (dialog.web.ts): the browser's own
 * alert / confirm, because react-native-web's Alert.alert does nothing.
 */
export function showAlert(title: string, message?: string, buttons?: DialogButton[], options?: DialogOptions): void {
  Alert.alert(title, message, buttons, options);
}
