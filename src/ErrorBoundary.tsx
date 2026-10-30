import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { recordError } from './errorReporting';
import { palettes } from './ui/appearance';
import { space, type } from './ui/tokens';

/** Always the light palette: this screen must not depend on the theme (themed-styles-codemod: skip). */
const colors = palettes.light;

type Props = { children: React.ReactNode; onRestart: () => void };
type State = { failed: boolean };

/**
 * 0.8.0 app-wide error screen: a rendering error anywhere below shows «Что-то пошло не так» instead of a blank app,
 * queues a scrubbed report (src/errorReporting.ts) and offers to restart the app's screens. Data on the phone (the
 * outbox included) is untouched: the restart only remounts the interface. Plain React Native here, no theme context:
 * the error may come from the theme or navigation themselves.
 */
export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { failed: false };
  static getDerivedStateFromError(): State { return { failed: true }; }
  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    void recordError('crash', error, { componentStack: info.componentStack || undefined });
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return <View style={s.page}>
      <Text style={s.title}>Что-то пошло не так</Text>
      <Text style={s.detail}>Приложение столкнулось с ошибкой. Ваши отметки и изменения сохранены на этом устройстве. Отчёт об ошибке без личных данных уйдёт администратору при следующей синхронизации.</Text>
      <Pressable testID="error-boundary-restart" accessibilityRole="button" style={({ pressed }) => [s.button, pressed && { opacity: .7 }]}
        onPress={() => { this.setState({ failed: false }); this.props.onRestart(); }}>
        <Text style={s.buttonText}>Перезапустить</Text>
      </Pressable>
    </View>;
  }
}

const s = StyleSheet.create({
  page: { flex: 1, justifyContent: 'center', padding: space.xl, backgroundColor: colors.page, gap: space.m },
  title: { color: colors.ink, fontSize: type.title, fontWeight: '800' },
  detail: { color: colors.muted, fontSize: type.body, lineHeight: 22 },
  button: { minHeight: 52, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.ink, marginTop: space.s },
  buttonText: { color: colors.card, fontSize: type.body, fontWeight: '800' },
});
