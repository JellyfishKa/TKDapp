import React from 'react';
import { Pressable, ScrollView, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { foregroundOn } from '../theme';
import { Button } from './Button';
import { Icon, IconName } from './Icon';
import { colors, radius, space, touch, type } from './tokens';
import { useUiTheme } from './UiTheme';

/** Empty state: says what is missing and what to do next. Optional single action. */
export function Empty({ title, detail, action, onAction }: { title: string; detail: string; action?: string; onAction?: () => void }) {
  return <View style={s.empty}>
    <Text style={s.emptyTitle}>{title}</Text>
    <Text style={s.emptyDetail}>{detail}</Text>
    {action && onAction ? <Button title={action} kind="outline" onPress={onAction} style={{ marginTop: space.m, alignSelf: 'flex-start' }} /> : null}
  </View>;
}

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[s.card, style]}>{children}</View>;
}

/** Section of a screen: heading, optional count, optional one-line hint and optional text action on the right. */
export function Section({ title, count, hint, hintTestID, action, onAction, children }: { title: string; count?: number; hint?: string; hintTestID?: string; action?: string; onAction?: () => void; children?: React.ReactNode }) {
  const { accent } = useUiTheme();
  return <View style={s.section}>
    <View style={s.sectionHead}>
      <Text accessibilityRole="header" style={s.sectionTitle}>{title}{count !== undefined ? <Text style={s.sectionCount}>{`  ${count}`}</Text> : null}</Text>
      {action && onAction ? <Button title={action} kind="quiet" icon="plus" onPress={onAction} accent={accent} style={{ marginVertical: 0, paddingHorizontal: 10 }} /> : null}
    </View>
    {hint ? <Text testID={hintTestID} style={s.sectionHint}>{hint}</Text> : null}
    {children}
  </View>;
}

export type NoticeTone = 'info' | 'warning' | 'error' | 'success';
const toneColors: Record<NoticeTone, [string, string]> = { info: [colors.infoBg, colors.info], warning: [colors.warningBg, colors.warning], error: [colors.dangerBg, colors.danger], success: [colors.successBg, colors.success] };

/** Inline message. When `onPress` is given the whole notice is a button. */
export function Notice({ tone = 'info', title, detail, onPress, icon }: { tone?: NoticeTone; title: string; detail?: string; onPress?: () => void; icon?: IconName }) {
  const [bg, fg] = toneColors[tone];
  const content = <>
    <Icon name={icon || (tone === 'success' ? 'check' : tone === 'info' ? 'list' : 'warning')} color={fg} size={22} />
    <View style={{ flex: 1 }}>
      <Text style={[s.noticeTitle, { color: fg }]}>{title}</Text>
      {detail ? <Text style={[s.noticeDetail, { color: fg }]}>{detail}</Text> : null}
    </View>
  </>;
  return onPress
    ? <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [s.notice, { backgroundColor: bg }, pressed && { opacity: .85 }]}>{content}</Pressable>
    : <View accessibilityLiveRegion="polite" style={[s.notice, { backgroundColor: bg }]}>{content}</View>;
}

/** 0.8.5: colored status chips (payment completeness): [background, text]. */
export type StatusTone = 'success' | 'warning' | 'partial' | 'error' | 'neutral';
export const statusToneColors: Record<StatusTone, [string, string]> = { success: [colors.successBg, colors.success], warning: [colors.warningBg, colors.warning], partial: [colors.partialBg, colors.partial], error: [colors.dangerBg, colors.danger], neutral: [colors.page, colors.muted] };
export function StatusChip({ label, tone, testID }: { label: string; tone: StatusTone; testID?: string }) {
  const [bg, fg] = statusToneColors[tone];
  return <Text testID={testID} style={[s.statusChip, { backgroundColor: bg, color: fg }]}>{label}</Text>;
}

/** Horizontal single-choice chips (groups, lessons, disciplines…). */
export function Chips<T extends string>({ items, value, onChange, label }: { items: Array<{ value: T; label: string; testID?: string }>; value: T | ''; onChange: (value: T) => void; label?: string }) {
  const { accent } = useUiTheme();
  return <View>
    {label ? <Text style={s.chipsLabel}>{label}</Text> : null}
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.chips} contentContainerStyle={{ gap: 8, paddingRight: 8 }}>
      {items.map(item => {
        const chosen = item.value === value;
        return <Pressable key={item.value} testID={item.testID} accessibilityRole="radio" accessibilityState={{ checked: chosen }} onPress={() => onChange(item.value)} style={[s.chip, chosen && { backgroundColor: accent, borderColor: accent }]}>
          <Text style={[s.chipText, chosen && { color: foregroundOn(accent) }]}>{item.label}</Text>
        </Pressable>;
      })}
    </ScrollView>
  </View>;
}

/** Small big-number tile for counters on the home screen. */
export function CounterTile({ label, value, hint, tone = 'neutral', onPress, testID }: { label: string; value: number; hint: string; tone?: 'neutral' | 'warning' | 'error'; onPress?: () => void; testID?: string }) {
  const active = value > 0 && tone !== 'neutral';
  const [bg, fg] = active ? toneColors[tone === 'error' ? 'error' : 'warning'] : [colors.card, colors.ink];
  return <Pressable testID={testID} accessibilityRole={onPress ? 'button' : undefined} accessibilityLabel={`${label}: ${value}. ${hint}`} disabled={!onPress} onPress={onPress} style={({ pressed }) => [s.tile, { backgroundColor: bg, borderColor: active ? bg : colors.line }, pressed && { opacity: .85 }]}>
    <Text style={[s.tileValue, { color: fg }]}>{value}</Text>
    <Text maxFontSizeMultiplier={1.2} style={[s.tileLabel, { color: fg }]}>{label}</Text>
    <Text maxFontSizeMultiplier={1.2} style={[s.tileHint, { color: active ? fg : colors.muted }]}>{hint}</Text>
  </Pressable>;
}

export const blockStyles = StyleSheet.create({
  help: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginVertical: 6 },
  error: { backgroundColor: colors.dangerBg, color: colors.danger, padding: 12, borderRadius: radius.s, marginVertical: 8, fontSize: type.body, lineHeight: 22 },
});

const s = StyleSheet.create({
  empty: { backgroundColor: colors.card, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.lineStrong, padding: space.xl, borderRadius: radius.m, marginVertical: space.m },
  emptyTitle: { color: colors.ink, fontWeight: '800', fontSize: type.body },
  emptyDetail: { color: colors.muted, lineHeight: 22, fontSize: type.body, marginTop: 6 },
  card: { backgroundColor: colors.card, borderRadius: radius.l, borderWidth: 1, borderColor: colors.line, padding: space.l, marginVertical: space.s },
  section: { marginTop: space.xxl },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 32 },
  sectionTitle: { color: colors.ink, fontSize: type.title, fontWeight: '800', flexShrink: 1 },
  sectionCount: { color: colors.muted, fontSize: type.body, fontWeight: '700' },
  sectionHint: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginTop: 4, marginBottom: 8 },
  notice: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', padding: 14, borderRadius: radius.m, marginVertical: 6 },
  noticeTitle: { fontSize: type.body, fontWeight: '700', lineHeight: 22 },
  noticeDetail: { fontSize: type.small, lineHeight: 20, marginTop: 2 },
  statusChip: { alignSelf: 'flex-start', fontSize: type.small, fontWeight: '700', borderRadius: radius.s, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden', marginVertical: 4 },
  chipsLabel: { color: colors.ink, fontSize: type.small, fontWeight: '700', marginTop: 8 },
  chips: { marginVertical: 8, flexGrow: 0 },
  chip: { minHeight: touch, justifyContent: 'center', borderWidth: 1.5, borderColor: colors.lineStrong, backgroundColor: colors.card, borderRadius: radius.pill, paddingHorizontal: 16 },
  chipText: { color: colors.ink, fontSize: type.body, fontWeight: '600' },
  tile: { flexGrow: 1, flexShrink: 1, flexBasis: 96, minWidth: 96, minHeight: 112, borderRadius: radius.m, borderWidth: 1, padding: 12 },
  tileValue: { fontSize: 30, fontWeight: '800', fontVariant: ['tabular-nums'] },
  tileLabel: { fontSize: type.caption, lineHeight: 18, fontWeight: '800', marginTop: 2 },
  tileHint: { fontSize: type.caption, lineHeight: 17, marginTop: 4 },
});
