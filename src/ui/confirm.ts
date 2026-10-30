import { showAlert } from './dialog';

/** Ask before a destructive or irreversible action. `action` is the verb on the confirm button. */
export function confirmAction(title: string, message: string, action: string, onConfirm: () => void, destructive = true): void {
  showAlert(title, message, [{ text: 'Отмена', style: 'cancel' }, { text: action, style: destructive ? 'destructive' : 'default', onPress: onConfirm }]);
}
