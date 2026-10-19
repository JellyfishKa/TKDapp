import { Alert } from 'react-native';

/** Ask before a destructive or irreversible action. `action` is the verb on the confirm button. */
export function confirmAction(title: string, message: string, action: string, onConfirm: () => void, destructive = true): void {
  Alert.alert(title, message, [{ text: 'Отмена', style: 'cancel' }, { text: action, style: destructive ? 'destructive' : 'default', onPress: onConfirm }]);
}
