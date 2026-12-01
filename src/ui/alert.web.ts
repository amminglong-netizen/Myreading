/**
 * react-native-web's Alert is a no-op, so confirmations would silently do nothing in the
 * browser. This maps Alert.alert onto window.alert / window.confirm.
 */
interface AlertButton {
  text?: string;
  onPress?: () => unknown;
  style?: 'default' | 'cancel' | 'destructive';
}

export const Alert = {
  alert(title: string, message?: string, buttons?: AlertButton[]) {
    const body = message ? `${title}\n\n${message}` : title;
    if (!buttons || buttons.length <= 1) {
      window.alert(body);
      buttons?.[0]?.onPress?.();
      return;
    }
    const cancel = buttons.find((b) => b.style === 'cancel');
    const action = [...buttons].reverse().find((b) => b !== cancel) ?? buttons[buttons.length - 1];
    const ok = window.confirm(action.text ? `${body}\n\n(OK = ${action.text})` : body);
    if (ok) action.onPress?.();
    else cancel?.onPress?.();
  },
};
