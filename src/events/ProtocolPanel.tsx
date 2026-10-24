import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { deleteProtocol, protocolCheck, uploadProtocol } from '../api';
import { describeProblem } from '../errors';
import { withSession } from '../EventTools';
import { Entity } from '../types';
import { Button, Notice, Section, colors, confirmAction, radius, space, type } from '../ui';
import { base64Bytes } from './sendRules';
import {
  PROTOCOL_MAX_BYTES, PROTOCOL_PICKER_TYPES, ProtocolCheck, groupProtocolProblems, normalizeProtocolCheck, problemTitle, protocolFileProblem, protocolSummary,
} from './protocolRules';

type Props = {
  event: Entity; accent: string; notSynced: boolean;
  /** Reloads data from the server: categories of the protocol (`protocolPlacements`) come with it. */
  onChanged?: () => Promise<void>;
};

const OFFLINE = 'Нет интернета. Протокол загружается и проверяется только с интернетом — подключитесь (например, к Wi-Fi зала) и нажмите кнопку ещё раз.';
const OLD_SERVER = 'Сервер пока не умеет работать с протоколом организатора. Попробуйте позже.';
const problemText = (e: unknown) => (e as { status?: unknown } | null)?.status === 404 ? OLD_SERVER : describeProblem(e, OFFLINE).message;

/**
 * «Протокол организатора» (0.8.4; federation administrators, club leaders for club events): upload the organizer's
 * HTML protocol, remove it, and «Проверка протокола» — who is missing or differs from our application.
 */
export function ProtocolPanel({ event, accent, notSynced, onChanged }: Props) {
  const [check, setCheck] = useState<ProtocolCheck | null>(null);
  const [busy, setBusy] = useState<'' | 'check' | 'upload' | 'delete'>('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  async function load(quiet = false) {
    setBusy('check'); if (!quiet) { setError(''); setNotice(''); }
    try {
      const answer = normalizeProtocolCheck(await withSession((base, token) => protocolCheck(base, token, event.id)));
      if (mounted.current) setCheck(answer);
    } catch (e) {
      // Opening the screen in a hall without a signal must not greet the person with a red error.
      if (mounted.current && !quiet) setError(problemText(e));
    } finally { if (mounted.current) setBusy(''); }
  }
  useEffect(() => { if (!notSynced) void load(true); }, [event.id, notSynced]);

  async function upload() {
    if (busy) return;
    setBusy('upload'); setError(''); setNotice('');
    try {
      const picked = await DocumentPicker.getDocumentAsync({ type: [...PROTOCOL_PICKER_TYPES], copyToCacheDirectory: true, multiple: false });
      if (picked.canceled || !picked.assets?.length) return;
      const asset = picked.assets[0];
      const problem = protocolFileProblem({ name: asset.name, size: asset.size ?? null });
      if (problem) { setError(problem); return; }
      const base64 = await FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.Base64 });
      if (base64Bytes(base64) > PROTOCOL_MAX_BYTES) { setError(protocolFileProblem({ name: asset.name, size: base64Bytes(base64) }) || 'Файл больше 5 МБ.'); return; }
      await withSession((base, token) => uploadProtocol(base, token, event.id, { filename: asset.name, base64 }));
      setNotice('Протокол загружен. Категории спортсменов появятся в «Результатах».');
      try { await onChanged?.(); } catch { /* Categories arrive with the next sync. */ }
      await load(true);
    } catch (e) { setError(problemText(e)); }
    finally { if (mounted.current) setBusy(current => current === 'upload' ? '' : current); }
  }

  function askDelete() {
    if (busy) return;
    confirmAction('Удалить протокол?', 'Категории из протокола пропадут из «Результатов». Загрузить протокол можно снова в любой момент.', 'Удалить', () => void remove(), true);
  }
  async function remove() {
    setBusy('delete'); setError(''); setNotice('');
    try {
      await withSession((base, token) => deleteProtocol(base, token, event.id));
      setCheck(current => current ? { ...current, protocol: null, placements: 0, problems: [] } : current);
      setNotice('Протокол удалён.');
      try { await onChanged?.(); } catch { /* Refreshes on the next sync. */ }
    } catch (e) { setError(problemText(e)); }
    finally { if (mounted.current) setBusy(''); }
  }

  const protocol = check?.protocol ?? null;
  const groups = check && protocol ? groupProtocolProblems(check.problems) : [];
  return <Section title="Протокол организатора" hint="Протокол из программы организатора (файл .htm): приложение найдёт в нём категории наших спортсменов и проверит, всё ли совпадает с заявкой. Работает только с интернетом.">
    {protocol ? <Text testID="protocol-current" style={s.current}>{protocolSummary(protocol)}</Text>
      : <Text style={s.help}>{check ? 'Протокол ещё не загружен.' : busy === 'check' ? 'Узнаём, загружен ли протокол…' : 'Нажмите «Проверить протокол», чтобы узнать, загружен ли он (нужен интернет).'}</Text>}
    <Button testID="protocol-upload" title={busy === 'upload' ? 'Загружаем…' : protocol ? 'Загрузить новый протокол (.htm)' : 'Загрузить протокол (.htm)'} icon="plus" accent={accent}
      kind={protocol ? 'outline' : 'solid'} disabled={!!busy || notSynced} onPress={() => void upload()} accessibilityHint="Файл .htm или .html до 5 МБ. Нужен интернет." />
    {protocol ? <Button testID="protocol-delete" title={busy === 'delete' ? 'Удаляем…' : 'Удалить протокол'} kind="danger" accent={accent}
      disabled={!!busy || notSynced} onPress={askDelete} /> : null}
    {notSynced ? <Text style={s.help}>Турнир ещё не отправлен на сервер. Протокол можно будет загрузить после отправки.</Text> : null}
    {notice ? <Notice tone="success" title={notice} /> : null}
    {error ? <Notice tone="error" title="Не получилось" detail={error} /> : null}

    <Text accessibilityRole="header" style={s.subtitle}>Проверка протокола</Text>
    <Button testID="protocol-check" title={busy === 'check' ? 'Проверяем…' : 'Проверить протокол'} kind="outline" icon="check" accent={accent}
      disabled={!!busy || notSynced} onPress={() => void load()} accessibilityHint="Сравнивает протокол с нашей заявкой. Нужен интернет." />
    {check && protocol && !groups.length ? <Notice tone="success" title="Всё совпадает" detail={`Все наши спортсмены есть в протоколе${check.placements ? ` (строк с нашими спортсменами: ${check.placements})` : ''}.`} /> : null}
    {groups.map(group => <View key={group.kind} testID={`protocol-problems-${group.kind}`} style={s.group}>
      <Text style={s.groupTitle}>{`${group.title} — ${group.items.length}`}</Text>
      <Text style={s.help}>{group.explanation}</Text>
      {group.items.map((item, index) => <View key={`${group.kind}:${index}`} style={s.item}>
        <Text style={s.itemTitle}>{problemTitle(item)}</Text>
        {item.detail ? <Text style={s.help}>{item.detail}</Text> : null}
      </View>)}
    </View>)}
  </Section>;
}

const s = StyleSheet.create({
  help: { fontSize: type.small, color: colors.muted, lineHeight: 20 },
  current: { fontSize: type.body, color: colors.ink, fontWeight: '700' },
  subtitle: { fontSize: type.body, color: colors.ink, fontWeight: '800', marginTop: space.m },
  group: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.m, padding: space.m, marginTop: space.s, backgroundColor: colors.card, gap: 4 },
  groupTitle: { fontSize: type.body, color: colors.danger, fontWeight: '800' },
  item: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 6, marginTop: 4 },
  itemTitle: { fontSize: type.body, color: colors.ink, fontWeight: '600' },
});
