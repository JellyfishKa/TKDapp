import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { readableAccent, foregroundOn } from '../theme';
import { Icon, IconName } from './Icon';
import { statusToneColors, StatusTone } from './Blocks';
import { radius, tint, type } from './tokens';
import { makeStyles, useUiTheme } from './UiTheme';

type RowProps = {
  title: string;
  subtitle?: string;
  right?: string;
  onPress?: () => void;
  selected?: boolean;
  icon?: IconName;
  badge?: number;
  /** Highlight the `right` text as an action (accent color) instead of a value. */
  rightIsAction?: boolean;
  /** 0.8.5: show `right` as a colored status chip (payments: paid / debt / partial / unpaid). */
  rightTone?: StatusTone;
  accessibilityHint?: string;
  testID?: string;
  /** A row that folds a list open / shut: read out as expanded or collapsed (aria-expanded on the web). */
  expanded?: boolean;
};

/** List row. Tappable rows show a chevron and get a 56 dp minimum height. */
export function Row({ title, subtitle, right, onPress, selected, icon, badge, rightIsAction, rightTone, accessibilityHint, testID, expanded }: RowProps) {
  const s = useStyles();
  const { accent, colors } = useUiTheme();
  const label = [title, subtitle, right, badge ? `${badge}` : ''].filter(Boolean).join(', ');
  return <Pressable
    testID={testID}
    accessibilityRole={onPress ? 'button' : undefined}
    accessibilityLabel={label}
    accessibilityHint={accessibilityHint}
    accessibilityState={selected || expanded !== undefined ? { ...(selected ? { selected: true } : {}), ...(expanded !== undefined ? { expanded } : {}) } : undefined}
    aria-expanded={expanded}
    onPress={onPress}
    disabled={!onPress}
    style={({ pressed }) => [s.row, selected && { backgroundColor: tint(accent, .1), borderColor: tint(accent, .45) }, pressed && { backgroundColor: colors.page }]}>
    {icon ? <View style={[s.iconWrap, { backgroundColor: tint(accent, .12) }]}><Icon name={icon} color={readableAccent(accent, colors)} size={22} /></View> : null}
    <View style={{ flex: 1 }}>
      <Text style={s.title}>{title}</Text>
      {subtitle ? <Text style={s.sub}>{subtitle}</Text> : null}
    </View>
    {badge ? <View style={[s.badge, { backgroundColor: colors.danger }]}><Text style={[s.badgeText, { color: foregroundOn(colors.danger) }]}>{badge}</Text></View> : null}
    {right && rightTone ? <Text style={[s.right, s.chip, { color: statusToneColors(colors, rightTone)[1], backgroundColor: statusToneColors(colors, rightTone)[0] }]}>{right}</Text>
      : right ? <Text style={[s.right, rightIsAction && { color: readableAccent(accent, colors) }]}>{right}</Text> : null}
    {onPress ? <Icon name="chevron" color={colors.muted} size={18} /> : null}
  </Pressable>;
}

const useStyles = makeStyles(({ colors }) => ({
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingVertical: 12, paddingHorizontal: 14, gap: 12, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: radius.m, marginVertical: 4 },
  iconWrap: { width: 40, height: 40, borderRadius: radius.s, alignItems: 'center', justifyContent: 'center' },
  title: { color: colors.ink, fontSize: type.body, fontWeight: '700', lineHeight: 21 },
  sub: { color: colors.muted, fontSize: type.small, marginTop: 3, lineHeight: 19 },
  right: { color: colors.muted, fontSize: type.small, fontWeight: '700', maxWidth: 140, textAlign: 'right' },
  chip: { borderRadius: radius.s, paddingHorizontal: 8, paddingVertical: 4, overflow: 'hidden', textAlign: 'center' },
  badge: { minWidth: 24, height: 24, paddingHorizontal: 6, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: type.caption, fontWeight: '800' },
}));
