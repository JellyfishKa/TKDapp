import React from 'react';
import { Pressable, StyleProp, Text, View, ViewStyle } from 'react-native';
import { foregroundOn, readableAccent } from '../theme';
import { Icon, IconName } from './Icon';
import { radius, tint, touch, type } from './tokens';
import { makeStyles, useUiTheme } from './UiTheme';

export type ButtonKind = 'solid' | 'outline' | 'quiet' | 'danger';
type ButtonProps = {
  title: string;
  onPress: () => void;
  accent?: string;
  kind?: ButtonKind;
  disabled?: boolean;
  icon?: IconName;
  large?: boolean;
  accessibilityHint?: string;
  /** What TalkBack reads instead of the title; needed when the title is only a symbol such as «‹». */
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

/** Text button. `solid` is the one primary action of a screen; `danger` is for destructive actions (confirm before running them). */
export function Button({ title, onPress, accent, kind = 'solid', disabled, icon, large, accessibilityHint, accessibilityLabel, style, testID }: ButtonProps) {
  const s = useStyles();
  const { accent: themeAccent, colors } = useUiTheme();
  const color = accent || themeAccent;
  const background = kind === 'solid' ? color : kind === 'danger' ? colors.dangerBg : kind === 'outline' ? colors.card : 'transparent';
  const foreground = kind === 'solid' ? foregroundOn(color) : kind === 'danger' ? colors.danger : readableAccent(color, colors);
  return <Pressable
    testID={testID}
    accessibilityRole="button"
    accessibilityState={{ disabled: !!disabled }}
    accessibilityHint={accessibilityHint}
    accessibilityLabel={accessibilityLabel}
    disabled={disabled}
    onPress={onPress}
    style={({ pressed }) => [s.button, large && s.large, { backgroundColor: background }, kind === 'outline' && { borderWidth: 1.5, borderColor: color }, kind === 'danger' && { borderWidth: 1, borderColor: tint(colors.danger, .4) }, pressed && { opacity: .8 }, disabled && { opacity: .45 }, style]}>
    <View style={s.inner}>
      {icon ? <Icon name={icon} color={foreground} size={large ? 22 : 20} /> : null}
      <Text style={[s.text, large && s.largeText, { color: foreground }]}>{title}</Text>
    </View>
  </Pressable>;
}

/** Square icon-only button. `label` is mandatory: it is what TalkBack reads. */
export function IconButton({ icon, label, onPress, color, style, testID }: { icon: IconName; label: string; onPress: () => void; color?: string; style?: StyleProp<ViewStyle>; testID?: string }) {
  const { colors } = useUiTheme();
  const s = useStyles();
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} hitSlop={4} onPress={onPress} style={({ pressed }) => [s.iconButton, pressed && { backgroundColor: colors.page }, style]}>
    <Icon name={icon} color={color ?? colors.ink} />
  </Pressable>;
}

const useStyles = makeStyles(() => ({
  button: { minHeight: touch, borderRadius: radius.m, justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 10, marginVertical: 5 },
  large: { minHeight: 56, borderRadius: radius.m },
  inner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  text: { fontSize: type.body, fontWeight: '700', textAlign: 'center' },
  largeText: { fontSize: type.lead, fontWeight: '800' },
  iconButton: { width: touch, height: touch, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
}));
