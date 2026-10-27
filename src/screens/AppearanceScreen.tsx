import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Appearance, ColorChoice, FederationColours, presets, resolveTheme, TextSize, ThemeChoice } from '../ui/appearance';
import { Icon, makeStyles, radius, ScreenHeader, Section, space, touch, type, useUiTheme } from '../ui';

const THEMES: Array<{ value: ThemeChoice; label: string }> = [
  { value: 'system', label: 'Как в системе' },
  { value: 'light', label: 'Светлая' },
  { value: 'dark', label: 'Тёмная' },
];
const COLOURS: Array<{ value: ColorChoice; label: string }> = [{ value: 'federation', label: 'Как у федерации' }, ...presets.map(preset => ({ value: preset.id, label: preset.label }))];
const TEXT_SIZES: Array<{ value: TextSize; label: string }> = [
  { value: 'normal', label: 'Обычный' },
  { value: 'large', label: 'Крупный' },
];

type Props = { appearance: Appearance; federation: FederationColours | null; onChange: (next: Appearance) => void; onBack: () => void };

/** «Аккаунт» → «Оформление» (0.8.9): applies at once and only on this device. */
export function AppearanceScreen({ appearance, federation, onChange, onBack }: Props) {
  const { scheme } = useUiTheme();
  // The swatch shows the colour as it is drawn in the theme on screen now.
  const swatch = (color: ColorChoice) => resolveTheme({ ...appearance, theme: scheme, color }, scheme, federation).accent;
  return <View>
    <ScreenHeader title="Оформление" purpose="Тема, цвет и размер текста. Меняются сразу и только на этом устройстве: другие сотрудники их не видят." onBack={onBack} />
    <Section title="Тема">
      {THEMES.map(item => <Choice key={item.value} testID={`appearance-theme-${item.value}`} label={item.label} chosen={appearance.theme === item.value} onPress={() => onChange({ ...appearance, theme: item.value })} />)}
    </Section>
    <Section title="Цвет" hint="Кнопки, выбранные пункты и значок «ТКД», если у федерации нет логотипа.">
      {COLOURS.map(item => <Choice key={item.value} testID={`appearance-color-${item.value}`} label={item.label} swatch={swatch(item.value)} chosen={appearance.color === item.value} onPress={() => onChange({ ...appearance, color: item.value })} />)}
    </Section>
    <Section title="Размер текста">
      {TEXT_SIZES.map(item => <Choice key={item.value} testID={`appearance-text-${item.value}`} label={item.label} chosen={appearance.textSize === item.value} onPress={() => onChange({ ...appearance, textSize: item.value })} />)}
    </Section>
  </View>;
}

function Choice({ label, chosen, swatch, onPress, testID }: { label: string; chosen: boolean; swatch?: string; onPress: () => void; testID: string }) {
  const s = useStyles();
  const { accent, colors } = useUiTheme();
  return <Pressable testID={testID} accessibilityRole="radio" accessibilityState={{ checked: chosen }} onPress={onPress}
    style={({ pressed }) => [s.choice, chosen && { borderColor: accent }, pressed && { backgroundColor: colors.page }]}>
    {swatch ? <View style={[s.swatch, { backgroundColor: swatch }]} /> : null}
    <Text style={[s.label, chosen && s.chosenLabel]}>{label}</Text>
    {chosen ? <Icon name="check" color={colors.ink} size={20} /> : null}
  </Pressable>;
}

const useStyles = makeStyles(({ colors }) => ({
  choice: { flexDirection: 'row', alignItems: 'center', gap: space.m, minHeight: touch + 4, paddingHorizontal: space.l, paddingVertical: space.s, marginVertical: 4, borderRadius: radius.m, borderWidth: 2, borderColor: colors.line, backgroundColor: colors.card },
  swatch: { width: 28, height: 28, borderRadius: 14, borderWidth: 1, borderColor: colors.lineStrong },
  label: { flex: 1, color: colors.ink, fontSize: type.body },
  chosenLabel: { fontWeight: '800' },
}));
