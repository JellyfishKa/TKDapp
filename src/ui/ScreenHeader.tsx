import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { readableAccent } from '../theme';
import { touch, type } from './tokens';
import { makeStyles, useUiTheme } from './UiTheme';

/**
 * The one header of every screen: optional «‹ Назад» (stack screens), title, one-line purpose.
 * Same API as before: `onBack` shows the back button, `right` sits next to the title.
 */
export function ScreenHeader({ title, purpose, onBack, right }: { title: string; purpose?: string; onBack?: () => void; right?: React.ReactNode }) {
  const s = useStyles();
  const { accent, colors } = useUiTheme();
  const color = readableAccent(accent, colors);
  return <View style={s.wrap}>
    {onBack ? <Pressable testID="header-back" accessibilityRole="button" accessibilityLabel="Назад" hitSlop={4} onPress={onBack} style={({ pressed }) => [s.back, pressed && { backgroundColor: colors.page }]}>
      <Text importantForAccessibility="no" style={[s.chevron, { color }]}>‹</Text>
      <Text importantForAccessibility="no" style={[s.backText, { color }]}>Назад</Text>
    </Pressable> : null}
    <View style={s.titleRow}>
      <Text accessibilityRole="header" style={s.title}>{title}</Text>
      {right}
    </View>
    {purpose ? <Text style={s.purpose}>{purpose}</Text> : null}
  </View>;
}

const useStyles = makeStyles(({ colors }) => ({
  wrap: { marginBottom: 8 },
  back: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: touch, minWidth: touch, paddingRight: 14, marginLeft: -4, borderRadius: 24 },
  chevron: { fontSize: 34, lineHeight: 38, fontWeight: '400', marginTop: -4, paddingHorizontal: 4 },
  backText: { fontSize: type.lead, fontWeight: '700' },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  title: { color: colors.ink, fontSize: type.heading, lineHeight: 32, fontWeight: '800', flexShrink: 1 },
  purpose: { color: colors.muted, fontSize: type.body, lineHeight: 23, marginTop: 6 },
}));
