import React, { useCallback, useRef, useState } from 'react';
import { Pressable, Text, TextInput, TextInputProps, View } from 'react-native';
import { foregroundOn, readableAccent } from '../theme';
import { Entity } from '../types';
import { CommandDraft } from './athleteForm';
import { showAlert } from '../ui/dialog';
import { makeStyles, radius, space, tint, touch, type, useUiTheme } from '../ui';

// Building blocks for the athlete screens, aligned with src/ui tokens and surface hierarchy.


type BtnKind = 'primary' | 'outline' | 'quiet' | 'danger';
export function Btn({ title, onPress, accent, kind = 'outline', disabled, accessibilityLabel, testID }: { title: string; onPress: () => void; accent: string; kind?: BtnKind; disabled?: boolean; accessibilityLabel?: string; testID?: string }) {
  const { colors } = useUiTheme();
  const ui = useUi();
  const background = kind === 'primary' ? accent : kind === 'danger' ? colors.dangerBg : kind === 'outline' ? colors.card : 'transparent';
  const color = kind === 'primary' ? foregroundOn(accent) : kind === 'danger' ? colors.danger : readableAccent(accent, colors);
  const border = kind === 'primary' ? accent : kind === 'danger' ? tint(colors.danger, 0.4) : kind === 'outline' ? accent : 'transparent';
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [ui.btn, { backgroundColor: background, borderColor: border }, (pressed || disabled) && { opacity: disabled ? 0.45 : 0.78 }]}>
    <Text style={[ui.btnText, { color }]}>{title}</Text>
  </Pressable>;
}
export function Chip({ label, selected, onPress, accent, detail, testID }: { label: string; selected: boolean; onPress: () => void; accent: string; detail?: string; testID?: string }) {
  const ui = useUi();
  return <Pressable testID={testID} accessibilityRole="radio" accessibilityState={{ selected }} onPress={onPress}
    style={[ui.chip, selected && { backgroundColor: accent, borderColor: accent }]}>
    <Text style={[ui.chipText, selected && { color: foregroundOn(accent) }]}>{label}</Text>
    {detail ? <Text style={[ui.chipDetail, selected && { color: foregroundOn(accent) }]}>{detail}</Text> : null}
  </Pressable>;
}
export function Section({ title, children, hint }: { title: string; children: React.ReactNode; hint?: string }) {
  const ui = useUi();
  return <View style={ui.section}><Text accessibilityRole="header" style={ui.sectionTitle}>{title}</Text>{hint ? <Text style={ui.help}>{hint}</Text> : null}{children}</View>;
}
export function Field({ label, error, ...props }: TextInputProps & { label: string; error?: string }) {
  const { colors } = useUiTheme();
  const ui = useUi();
  return <View style={ui.field}><Text style={ui.label}>{label}</Text>
    <TextInput accessibilityLabel={label} placeholderTextColor={colors.faint} {...props} style={[ui.input, !!error && { borderColor: colors.danger }]} />
    {error ? <Text style={ui.error}>{error}</Text> : null}</View>;
}
export type OnCommand = (type: string, payload: Record<string, unknown>, entity?: Entity) => Promise<void> | void;
/** Sends command drafts one after another with a double-tap lock; returns true when all were queued. */
export function useCommandRunner(onCommand: OnCommand) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const lock = useRef(false);
  const run = useCallback(async (drafts: CommandDraft[]): Promise<boolean> => {
    const failed = drafts.find(draft => !draft.ok);
    if (failed && !failed.ok) { setError(failed.error); return false; }
    if (lock.current) return false;
    lock.current = true; setBusy(true); setError('');
    try {
      for (const draft of drafts) if (draft.ok) await onCommand(draft.type, draft.payload, draft.entity);
      return true;
    } catch (e) { setError((e as Error)?.message || 'Не удалось сохранить. Попробуйте ещё раз.'); return false; }
    finally { lock.current = false; setBusy(false); }
  }, [onCommand]);
  return { busy, error, setError, run };
}
/** Asks before a destructive action; resolves only on confirm. */
export function confirmAction(title: string, message: string, confirmText: string, onConfirm: () => void) {
  showAlert(title, message, [{ text: 'Отмена', style: 'cancel' }, { text: confirmText, style: 'destructive', onPress: onConfirm }]);
}

export const useUi = makeStyles(({ colors }) => ({
  screen: { flex: 1, backgroundColor: colors.page },
  // The route overlay (src/shell/routes.tsx routeOverlay) already pads the top safe-area inset of these self-scrolling screens; 8 matches other stack screens.
  content: { paddingHorizontal: space.l, paddingTop: space.s, paddingBottom: 40 },
  title: { fontSize: 24, fontWeight: '800', color: colors.ink },
  text: { fontSize: type.body, lineHeight: 22, color: colors.ink },
  strong: { fontSize: type.body, lineHeight: 22, color: colors.ink, fontWeight: '700' },
  help: { fontSize: type.small, lineHeight: 20, color: colors.muted, marginVertical: 4 },
  error: { fontSize: type.small, lineHeight: 20, color: colors.danger, backgroundColor: colors.dangerBg, padding: 10, borderRadius: radius.s, marginVertical: 6, overflow: 'hidden' },
  section: { marginTop: space.xl },
  sectionTitle: { fontSize: type.title, fontWeight: '800', color: colors.ink, marginBottom: space.s },
  row: { paddingVertical: 12, borderBottomWidth: 1, borderColor: colors.line, minHeight: touch, justifyContent: 'center' },
  rowLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.m },
  card: { backgroundColor: colors.card, borderRadius: radius.l, borderWidth: 1, borderColor: colors.line, padding: space.l, marginVertical: 6 },
  badge: { alignSelf: 'flex-start', borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 5, marginTop: 8 },
  badgeText: { fontSize: type.small, fontWeight: '700' },
  btn: { minHeight: touch, borderWidth: 1.5, borderRadius: radius.m, paddingHorizontal: 18, paddingVertical: 10, alignItems: 'center', justifyContent: 'center', marginVertical: 5 },
  btnText: { fontSize: type.body, fontWeight: '700', textAlign: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 6 },
  chip: { minHeight: touch, borderWidth: 1.5, borderColor: colors.lineStrong, backgroundColor: colors.card, borderRadius: radius.pill, paddingHorizontal: 16, paddingVertical: 8, justifyContent: 'center' },
  chipText: { fontSize: type.body, color: colors.ink, fontWeight: '600' },
  chipDetail: { fontSize: type.caption, color: colors.muted, marginTop: 2 },
  field: { marginVertical: 7 },
  label: { fontSize: type.small, fontWeight: '700', color: colors.ink, marginBottom: 6 },
  input: { minHeight: touch + 4, borderWidth: 1.5, borderColor: colors.lineStrong, backgroundColor: colors.card, borderRadius: radius.s, paddingHorizontal: 14, paddingVertical: 10, fontSize: type.body, color: colors.ink },
  link: { minHeight: touch, justifyContent: 'center' },
}));
