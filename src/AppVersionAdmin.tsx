import React, { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { buildAppVersion, fetchAppVersion, installedVersion, saveAppVersion } from './appUpdate';
import { getSession as getStoredSession } from './local';
import { Button, Card, Field, makeStyles, Notice, ScreenHeader, Section, space, type } from './ui';

/**
 * «Ещё → Обновление приложения» (federation administrator). After publishing a new APK
 * the administrator enters the version, its versionCode and the link here;
 * every phone then offers the update. «Минимальный код» forces the update for builds below it.
 */
export function AppVersionAdmin({ base, onBack, getSession = getStoredSession }: { base: string; onBack: () => void; getSession?: () => Promise<{ token: string } | null> }) {
  const s = useStyles();
  const installed = installedVersion();
  const [form, setForm] = useState({ latestVersion: '', latestVersionCode: '', minVersionCode: '', downloadUrl: '', notes: '' });
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (value: string) => { setSaved(false); setError(''); setForm(f => ({ ...f, [key]: value })); };

  useEffect(() => {
    let alive = true;
    fetchAppVersion(base).then(info => {
      if (alive && info) setForm({ latestVersion: info.latestVersion, latestVersionCode: String(info.latestVersionCode), minVersionCode: String(info.minVersionCode), downloadUrl: info.downloadUrl, notes: info.notes });
    });
    return () => { alive = false; };
  }, [base]);

  const submit = async () => {
    const built = buildAppVersion(form);
    if (!built.ok) { setError(built.error); return; }
    setBusy(true); setError(''); setSaved(false);
    try {
      // The token is read at save time: the sync may have renewed it since the screen opened.
      const session = await getSession();
      if (!session) throw new Error('Войдите в аккаунт снова.');
      await saveAppVersion(base, session.token, built.payload); setSaved(true);
    }
    catch (e) { setError(e instanceof Error ? e.message : 'Не удалось сохранить. Нужен интернет.'); }
    finally { setBusy(false); }
  };

  return <>
    <ScreenHeader title="Обновление приложения" purpose="Укажите версию и общедоступную ссылку на APK с сайта федерации или Google Диска." onBack={onBack} />
    <Card><Text style={s.meta}>{`На этом телефоне: версия ${installed.versionName}, код ${installed.versionCode}`}</Text></Card>
    <Section title="Новая версия">
      <Field label="Версия" value={form.latestVersion} onChangeText={set('latestVersion')} placeholder="0.3.0" keyboardType="numbers-and-punctuation" maxLength={16} testID="update-version" />
      <Field label="Код версии" value={form.latestVersionCode} onChangeText={set('latestVersionCode')} placeholder="6" keyboardType="number-pad" maxLength={10} hint="versionCode сборки: больше, чем у установленной версии." testID="update-code" />
      <Field label="Минимальный код (необязательно)" value={form.minVersionCode} onChangeText={set('minVersionCode')} placeholder="0" keyboardType="number-pad" maxLength={10} hint="Сборки с меньшим кодом получат экран «Нужно обновить» без кнопки «Позже»." testID="update-min" />
      <Field label="Ссылка на APK" value={form.downloadUrl} onChangeText={set('downloadUrl')} placeholder="https://itftkdrm.ru/app/releases/…" urlField maxLength={2048} testID="update-url" />
      <Field label="Что нового" value={form.notes} onChangeText={set('notes')} multiline maxLength={2000} testID="update-notes" />
    </Section>
    {error ? <Notice tone="error" title={error} /> : null}
    {saved ? <Notice tone="success" title="Сохранено" detail="Телефоны увидят обновление при следующем запуске." /> : null}
    <Button title={busy ? 'Сохраняем…' : 'Опубликовать'} large onPress={submit} disabled={busy} testID="update-save" />
  </>;
}

const useStyles = makeStyles(({ colors }) => ({
  meta: { fontSize: type.small, color: colors.muted, marginVertical: space.xs },
}));
