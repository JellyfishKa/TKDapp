import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { foregroundOn } from '../theme';
import { radius, touch, type } from './tokens';
import { makeStyles, useUiTheme } from './UiTheme';
import { hourChoices, minuteChoices, parseClock, withHour, withMinute } from './timePick';

type Props = {
  label: string;
  /** «ЧЧ:ММ» (or '' while nothing is chosen). */
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  testID?: string;
};

const pad = (value: number) => String(value).padStart(2, '0');

/**
 * 0.8.x time of day as two rows of chips — hours, then minutes every 5 — instead of typing «18:00». Plain Pressables:
 * the same on Android, the iPhone browser and the PC browser, no native module.
 */
export function TimePicker({ label, value, onChange, hint, testID = 'time' }: Props) {
  const s = useStyles();
  const { accent } = useUiTheme();
  const [allHours, setAllHours] = useState(false);
  const clock = parseClock(value);
  const chip = (key: string, text: string, chosen: boolean, onPress: () => void, a11y: string) => <Pressable key={key} testID={`${testID}-${key}`}
    accessibilityRole="radio" accessibilityState={{ checked: chosen }} aria-checked={chosen} accessibilityLabel={a11y} onPress={onPress}
    style={({ pressed }) => [s.chip, chosen && { backgroundColor: accent, borderColor: accent }, pressed && { opacity: .8 }]}>
    <Text style={[s.chipText, chosen && { color: foregroundOn(accent) }]}>{text}</Text>
  </Pressable>;
  return <View style={s.box}>
    <View style={s.head}>
      <Text style={s.label}>{label}</Text>
      <Text testID={`${testID}-value`} accessibilityLiveRegion="polite" style={[s.value, !clock && s.empty]}>{clock ? `${pad(clock.hour)}:${pad(clock.minute)}` : 'не выбрано'}</Text>
    </View>
    <Text style={s.small}>Часы</Text>
    <View accessibilityRole="radiogroup" accessibilityLabel={`${label}: часы`} style={s.grid}>
      {hourChoices(value, allHours).map(hour => chip(`h${pad(hour)}`, pad(hour), clock?.hour === hour, () => onChange(withHour(value, hour)), `${hour} ч`))}
      {!allHours ? <Pressable testID={`${testID}-all-hours`} accessibilityRole="button" onPress={() => setAllHours(true)} style={({ pressed }) => [s.chip, s.more, pressed && { opacity: .8 }]}>
        <Text style={s.moreText}>другой час</Text>
      </Pressable> : null}
    </View>
    <Text style={s.small}>Минуты</Text>
    <View accessibilityRole="radiogroup" accessibilityLabel={`${label}: минуты`} style={s.grid}>
      {minuteChoices(value).map(minute => chip(`m${pad(minute)}`, `:${pad(minute)}`, clock?.minute === minute, () => onChange(withMinute(value, minute)), `${minute} мин`))}
    </View>
    {hint ? <Text style={s.hint}>{hint}</Text> : null}
  </View>;
}

const useStyles = makeStyles(({ colors }) => ({
  box: { marginVertical: 8 },
  head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  label: { color: colors.ink, fontSize: type.small, fontWeight: '700' },
  value: { color: colors.ink, fontSize: type.lead, fontWeight: '800', fontVariant: ['tabular-nums'] },
  empty: { color: colors.muted, fontSize: type.small, fontWeight: '600' },
  small: { color: colors.muted, fontSize: type.caption, fontWeight: '700', marginTop: 6, marginBottom: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { minWidth: 52, minHeight: touch - 4, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: colors.lineStrong, borderRadius: radius.s, backgroundColor: colors.card },
  chipText: { color: colors.ink, fontSize: type.body, fontWeight: '700', fontVariant: ['tabular-nums'] },
  more: { borderStyle: 'dashed' },
  moreText: { color: colors.muted, fontSize: type.small, fontWeight: '700' },
  hint: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginTop: 6 },
}));
