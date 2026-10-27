import React, { useEffect, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { updateFederationTheme } from './api';
import { getSession } from './local';
import { Federation, asText } from './types';
import { Button, Card, makeStyles, Notice, UiThemeProvider, radius, touch, type, useUiTheme } from './ui';

const hex = /^#[0-9a-fA-F]{6}$/;

/** Text input without auto-capitalisation (links and color codes must not change case). */
function PlainField({ label, value, onChangeText, hint, placeholder }: { label: string; value: string; onChangeText: (value: string) => void; hint: string; placeholder?: string }) {
  const { colors } = useUiTheme();
  const s = useStyles();
  return <View style={s.field}>
    <Text style={s.label}>{label}</Text>
    <TextInput accessibilityLabel={label} accessibilityHint={hint} style={s.input} value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={colors.faint} autoCapitalize="none" autoCorrect={false} />
    <Text style={s.hint}>{hint}</Text>
  </View>;
}

export function FederationThemeSettings({ federation, accent, onChanged }: { federation: Federation; accent: string; onChanged: (theme: Federation) => Promise<void> }) {
  const s = useStyles();
  const [name, setName] = useState(federation.name);
  const [logoUrl, setLogoUrl] = useState(federation.logoUrl || '');
  const [primaryColor, setPrimaryColor] = useState(federation.primaryColor || '#0A6580');
  const [secondaryColor, setSecondaryColor] = useState(federation.secondaryColor || '#E8B44B');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setName(federation.name); setLogoUrl(federation.logoUrl || '');
    setPrimaryColor(federation.primaryColor || '#0A6580'); setSecondaryColor(federation.secondaryColor || '#E8B44B');
  }, [federation.name, federation.logoUrl, federation.primaryColor, federation.secondaryColor]);
  const change = (setter: (value: string) => void) => (text: string) => { setter(text); setSaved(false); };
  async function save() {
    if (busy) return;
    if (name.trim().length < 2 || !hex.test(primaryColor) || !hex.test(secondaryColor) || (logoUrl.trim() && !/^https:\/\/[^\s]+$/i.test(logoUrl.trim()))) {
      setError('Проверьте поля: название не короче двух букв, цвета в виде #RRGGBB (например #0A6580), ссылка на логотип начинается с https://'); return;
    }
    setBusy(true); setError('');
    try {
      const session = await getSession();
      if (!session) throw new Error('Войдите в приложение снова');
      const updated = await updateFederationTheme(session.base, session.token, name.trim(), logoUrl.trim(), primaryColor, secondaryColor);
      setSaved(true);
      await onChanged(updated);
    } catch (e) { setError(asText((e as Error).message)); }
    finally { setBusy(false); }
  }
  return <UiThemeProvider accent={accent}><View>
    <Text style={s.intro}>Название, логотип и цвета видят все сотрудники в приложении. Тарифы при этом не меняются.</Text>
    <PlainField label="Название федерации" value={name} onChangeText={change(setName)} hint="Так федерация называется в приложении." />
    <PlainField label="Ссылка на логотип" value={logoUrl} onChangeText={change(setLogoUrl)} hint="Адрес картинки в интернете, начинается с https://. Можно оставить пустым." placeholder="https://" />
    <PlainField label="Основной цвет" value={primaryColor} onChangeText={change(setPrimaryColor)} hint="Цвет кнопок и выделения. Код вида #RRGGBB, например #0A6580." placeholder="#0A6580" />
    <PlainField label="Дополнительный цвет" value={secondaryColor} onChangeText={change(setSecondaryColor)} hint="Цвет мелких акцентов. Код вида #RRGGBB, например #E8B44B." placeholder="#E8B44B" />
    <Card style={s.preview}>
      <View accessibilityLabel="Образец основного цвета" style={[s.swatch, { backgroundColor: hex.test(primaryColor) ? primaryColor : '#CCCCCC' }]} />
      <View accessibilityLabel="Образец дополнительного цвета" style={[s.swatch, { backgroundColor: hex.test(secondaryColor) ? secondaryColor : '#CCCCCC' }]} />
      <Text style={s.hint}>Так будут выглядеть цвета. Серый квадрат значит, что код записан неверно.</Text>
    </Card>
    <Button title={busy ? 'Сохраняем…' : 'Сохранить оформление'} large disabled={busy} onPress={() => void save()} />
    {saved ? <Notice tone="success" title="Оформление сохранено" detail="Новые цвета и название видят все сотрудники." /> : null}
    {error ? <Notice tone="error" title="Не получилось сохранить" detail={error} /> : null}
  </View></UiThemeProvider>;
}

const useStyles = makeStyles(({ colors }) => ({
  intro: { color: colors.muted, fontSize: type.body, lineHeight: 23, marginBottom: 4 },
  field: { marginVertical: 8 },
  label: { color: colors.ink, fontSize: type.small, fontWeight: '700', marginBottom: 6 },
  input: { backgroundColor: colors.card, borderWidth: 1.5, borderColor: colors.lineStrong, borderRadius: radius.s, minHeight: touch + 4, paddingHorizontal: 14, paddingVertical: 10, color: colors.ink, fontSize: type.body },
  hint: { color: colors.muted, fontSize: type.small, lineHeight: 20, flexShrink: 1, marginTop: 5 },
  preview: { flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: 12 },
  swatch: { width: 36, height: 36, borderRadius: radius.s, borderWidth: 1, borderColor: colors.line },
}));
