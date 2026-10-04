import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { updateFederationTheme } from './api';
import { getSession } from './local';
import { Federation, asText } from './types';
import { foregroundOn } from './theme';

export function FederationThemeSettings({ federation, accent, onChanged }: { federation: Federation; accent: string; onChanged: (theme: Federation) => Promise<void> }) {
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
  const field = (label: string, value: string, onChangeText: (value: string) => void) => <View style={s.field}><Text style={s.label}>{label}</Text><TextInput style={s.input} value={value} onChangeText={text => { onChangeText(text); setSaved(false); }} autoCapitalize="none" /></View>;
  async function save() {
    if (busy) return;
    if (name.trim().length < 2 || !/^#[0-9a-fA-F]{6}$/.test(primaryColor) || !/^#[0-9a-fA-F]{6}$/.test(secondaryColor) || (logoUrl.trim() && !/^https:\/\/[^\s]+$/i.test(logoUrl.trim()))) {
      setError('Укажите название, цвета в формате #RRGGBB и HTTPS-ссылку на логотип'); return;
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
  return <View style={s.container}><Text style={s.title}>Вид федерации</Text><Text style={s.help}>Название, логотип и цвета загружаются с сервера. Тарифы при сохранении темы не меняются.</Text>
    {field('Название федерации', name, setName)}{field('Логотип, HTTPS-ссылка', logoUrl, setLogoUrl)}
    {field('Основной цвет, #RRGGBB', primaryColor, setPrimaryColor)}{field('Дополнительный цвет, #RRGGBB', secondaryColor, setSecondaryColor)}
    <View style={s.preview}><View style={[s.swatch, { backgroundColor: /^#[0-9a-fA-F]{6}$/.test(primaryColor) ? primaryColor : '#ccc' }]} /><View style={[s.swatch, { backgroundColor: /^#[0-9a-fA-F]{6}$/.test(secondaryColor) ? secondaryColor : '#ccc' }]} /><Text style={s.help}>Предпросмотр цветов</Text></View>
    <Pressable accessibilityRole="button" disabled={busy} onPress={() => void save()} style={[s.button, { backgroundColor: accent }, busy && s.disabled]}><Text style={[s.buttonText, { color: foregroundOn(accent) }]}>{busy ? 'Сохраняем…' : 'Сохранить тему'}</Text></Pressable>
    {saved ? <Text style={s.help}>Тема сохранена на сервере.</Text> : null}{error ? <Text style={s.error}>{error}</Text> : null}
  </View>;
}

const s = StyleSheet.create({
  container: { marginTop: 20, paddingTop: 12, borderTopWidth: 1, borderColor: '#D9E1E6' }, title: { fontSize: 18, fontWeight: '800', color: '#15293B' },
  help: { color: '#667887', fontSize: 13, lineHeight: 19, marginTop: 8 }, label: { color: '#15293B', fontSize: 14, fontWeight: '700', marginBottom: 5 },
  field: { marginTop: 12 }, input: { borderWidth: 1, borderColor: '#D7E0E5', borderRadius: 10, minHeight: 44, paddingHorizontal: 12 },
  preview: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 }, swatch: { width: 28, height: 28, borderRadius: 6 },
  button: { minHeight: 43, borderRadius: 10, alignItems: 'center', justifyContent: 'center', padding: 10, marginTop: 12 }, buttonText: { color: '#fff', fontWeight: '800' }, disabled: { opacity: .45 },
  error: { color: '#9D342A', backgroundColor: '#FFF0EE', padding: 12, borderRadius: 8, marginTop: 10 },
});
