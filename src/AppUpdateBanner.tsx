import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, Modal, ScrollView, Text, View } from 'react-native';
import { checkForUpdate, isSafeDownloadUrl, RecheckReason, remindLater, shouldRecheck, UpdateCheck, UpdateStorage } from './appUpdate';
import { getMeta, putMeta } from './local';
import { Button, Card, makeStyles, Notice, radius, space, type } from './ui';

const storage: UpdateStorage = { get: getMeta, put: putMeta };

/**
 * Update prompt. Put it once, near the top of the signed-in app, with the federation address.
 * - optional: a card «Доступна версия X» with notes, «Скачать» and «Позже» (asks again in 24 h);
 * - required (installed code below the server minimum): a blocking screen with «Скачать» only.
 * Nothing is shown when offline, when nothing is published or when the app is up to date.
 */
export function AppUpdateBanner({ base, refreshKey = 0 }: { base: string | null; /** Bumped by App on a manual refresh: asks again at once. */ refreshKey?: number }) {
  const s = useStyles();
  const [check, setCheck] = useState<UpdateCheck | null>(null);
  const [failed, setFailed] = useState(false);
  const lastCheckAt = useRef<number | null>(null);
  const run = useRef<(reason: RecheckReason) => void>(() => undefined);
  run.current = reason => {
    if (!base || !shouldRecheck(reason, lastCheckAt.current)) return;
    lastCheckAt.current = Date.now();
    checkForUpdate({ base, storage }).then(result => setCheck(result), () => undefined);
  };

  // On launch / another server, after a manual refresh, and (throttled) on return to the foreground.
  useEffect(() => { lastCheckAt.current = null; run.current('launch'); }, [base]);
  const firstRefresh = useRef(true);
  useEffect(() => {
    if (firstRefresh.current) { firstRefresh.current = false; return; }
    run.current('manual');
  }, [refreshKey]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') run.current('resume'); });
    return () => subscription.remove();
  }, []);

  const download = useCallback(async () => {
    const url = check?.info?.downloadUrl;
    setFailed(false);
    try {
      if (!isSafeDownloadUrl(url)) throw new Error('unsafe link');
      await Linking.openURL(url);
    } catch { setFailed(true); }
  }, [check]);

  const later = useCallback(async () => {
    if (check?.info) await remindLater(storage, check.info.latestVersionCode);
    setCheck({ ...check!, status: 'none' });
  }, [check]);

  if (!check || check.status === 'none' || !check.info) return null;
  const { info, status, installed } = check;
  const problem = failed ? <Notice tone="error" title="Не удалось открыть ссылку" detail="Скопируйте ссылку у администратора федерации и откройте её в браузере." /> : null;

  if (status === 'required') {
    return <Modal visible animationType="fade" onRequestClose={() => undefined}>
      <ScrollView style={s.page} contentContainerStyle={s.pageContent}>
        <Text accessibilityRole="header" style={s.title}>Нужно обновить приложение</Text>
        <Text style={s.lead}>Эта версия ({installed.versionName}) больше не поддерживается. Установите версию {info.latestVersion}, чтобы продолжить работу.</Text>
        {info.notes ? <Card><Text style={s.notes}>{info.notes}</Text></Card> : null}
        <Card>
          <Text style={s.stepsTitle}>Как обновить</Text>
          <Text style={s.step}>1. Нажмите «Скачать»: откроется файл на Google Диске.</Text>
          <Text style={s.step}>2. Скачайте его (приложение «Google Диск» или браузер) и откройте скачанный файл.</Text>
          <Text style={s.step}>3. Если телефон спросит, разрешите установку из этого источника.</Text>
          <Text style={s.step}>4. Установите поверх старой версии: данные и вход сохранятся. Удалять приложение не нужно.</Text>
        </Card>
        {problem}
        <Button title="Скачать" icon="send" large onPress={download} testID="update-download" />
      </ScrollView>
    </Modal>;
  }

  return <Card style={s.card}>
    <Text accessibilityRole="header" style={s.cardTitle}>{`Доступна версия ${info.latestVersion}`}</Text>
    <Text style={s.cardMeta}>У вас установлена {installed.versionName}</Text>
    {info.notes ? <Text style={s.notes}>{info.notes}</Text> : null}
    {problem}
    <View style={s.actions}>
      <Button title="Скачать" onPress={download} style={s.action} testID="update-download" />
      <Button title="Позже" kind="quiet" onPress={later} style={s.action} testID="update-later" />
    </View>
  </Card>;
}

const useStyles = makeStyles(({ colors }) => ({
  page: { flex: 1, backgroundColor: colors.page },
  pageContent: { padding: space.l, paddingTop: space.xxl, gap: space.m },
  title: { fontSize: type.heading, fontWeight: '800', color: colors.ink },
  lead: { fontSize: type.body, lineHeight: 23, color: colors.ink },
  stepsTitle: { fontSize: type.body, fontWeight: '700', color: colors.ink, marginBottom: space.s },
  step: { fontSize: type.small, lineHeight: 21, color: colors.muted, marginBottom: space.xs },
  notes: { fontSize: type.small, lineHeight: 21, color: colors.ink },
  card: { borderColor: colors.info, borderRadius: radius.l },
  cardTitle: { fontSize: type.lead, fontWeight: '800', color: colors.ink },
  cardMeta: { fontSize: type.caption, color: colors.muted, marginBottom: space.s },
  actions: { flexDirection: 'row', gap: space.s, marginTop: space.s },
  action: { flex: 1 },
}));
