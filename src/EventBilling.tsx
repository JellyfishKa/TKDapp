import { foregroundOn } from './theme';
import React, { useEffect, useRef, useState } from 'react';
import * as Crypto from 'expo-crypto';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { createEventCharge, remindEventCharge } from './api';
import { dueDateEndIso, parseAmountKopecks } from './billingRules';
import { deleteMeta, getMeta, getSession, putMeta } from './local';
import { Collections, Entity, asText, entityName, sameId } from './types';

type Kind = 'event' | 'camp' | 'travel' | 'lodging';
type PendingCharge = { entryId: number; kind: Kind; amountKopecks: number; dueAt?: string; requestKey: string };
const PENDING_KEY = 'event-charge-pending';
const kindLabels: Record<Kind, string> = { event: 'Участие', camp: 'Сборы', travel: 'Проезд', lodging: 'Проживание' };
const formatMoney = (kopecks: number) => `${(kopecks / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₽`;

export function EventBilling({ collections, accent, onChanged }: { collections: Collections; accent: string; onChanged: () => Promise<void> }) {
  const entries = (collections.eventEntries || []).filter(entry => Number.isSafeInteger(Number(entry.id)) && Number(entry.id) > 0);
  const events = collections.events || [];
  const athletes = collections.athletes || [];
  const charges = (collections.charges || []).filter(charge => charge.eventEntryId);
  const [entryId, setEntryId] = useState('');
  const [kind, setKind] = useState<Kind>('event');
  const [amount, setAmount] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [pending, setPending] = useState<PendingCharge | null>(null);
  const [loadingPending, setLoadingPending] = useState(true);
  const [ledgerError, setLedgerError] = useState(false);
  const [created, setCreated] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyLock = useRef(false);
  useEffect(() => { void getMeta(PENDING_KEY).then(raw => {
    if (raw) setPending(JSON.parse(raw) as PendingCharge);
  }).catch(e => { setLedgerError(true); setError(asText((e as Error).message)); }).finally(() => setLoadingPending(false)); }, []);
  const selectedEntry = entries.find(entry => sameId(entry.id, entryId)) || entries[0];
  const selectedEvent = events.find(event => sameId(event.id, selectedEntry?.eventId));
  const kinds: Kind[] = selectedEvent?.type === 'camp' ? ['camp', 'travel', 'lodging'] : ['event', 'travel', 'lodging'];
  const selectedKind = kinds.includes(kind) ? kind : kinds[0];
  const selectedEntryCharges = charges.filter(charge => sameId(charge.eventEntryId, selectedEntry?.id));
  const alreadyHasBaseCharge = (selectedKind === 'event' || selectedKind === 'camp') && selectedEntryCharges.some(charge => charge.kind === selectedKind && charge.status === 'open');
  const amountKopecks = parseAmountKopecks(amount);
  const dueAt = dueDateEndIso(dueDate);

  function resetKey() { setCreated(false); }
  async function create() {
    if (busyLock.current || loadingPending || ledgerError || pending || !selectedEntry || amountKopecks === null || dueAt === null || alreadyHasBaseCharge || created) return;
    const charge: PendingCharge = { entryId: Number(selectedEntry.id), kind: selectedKind, amountKopecks, requestKey: Crypto.randomUUID(), ...(dueAt ? { dueAt } : {}) };
    await submit(charge, true);
  }
  async function submit(charge: PendingCharge, firstAttempt: boolean) {
    if (busyLock.current) return;
    busyLock.current = true; setBusy(true); setError('');
    let persisted = !firstAttempt;
    try {
      const session = await getSession();
      if (!session) throw new Error('Войдите в приложение снова');
      if (firstAttempt) { await putMeta(PENDING_KEY, JSON.stringify(charge)); persisted = true; setPending(charge); }
      await createEventCharge(session.base, session.token, charge.entryId, charge.kind, charge.amountKopecks, charge.requestKey, charge.dueAt);
      setCreated(true);
      await deleteMeta(PENDING_KEY); setPending(null);
      try { await onChanged(); } catch { /* Server accepted the charge; a later sync can refresh the list. */ }
      Alert.alert('Начисление создано', 'Сервер сохранил начисление. Если список не обновился, запустите синхронизацию.');
    } catch (e) {
      const status = (e as Error & { status?: number }).status;
      if (!persisted) setError(asText((e as Error).message));
      else if (status && status >= 400 && status < 500 && status !== 401 && status !== 429) {
        try { await deleteMeta(PENDING_KEY); setPending(null); setError(asText((e as Error).message)); }
        catch { setError('Не удалось сохранить результат проверки. Повторите эту же отправку.'); }
      } else setError('Ответ сервера не подтверждён. Повторите эту же отправку после подключения; сумма и ключ сохранены на устройстве.');
    }
    finally { busyLock.current = false; setBusy(false); }
  }
  async function remind(charge: Entity) {
    if (busyLock.current) return;
    busyLock.current = true; setBusy(true); setError('');
    try {
      const session = await getSession();
      if (!session) throw new Error('Войдите в приложение снова');
      const result = (await remindEventCharge(session.base, session.token, Number(charge.id))).data;
      const sent = result.recipients?.filter(person => person.status === 'sent').length || 0;
      Alert.alert('Напоминание', result.balanceKopecks === 0 ? 'Долг уже погашен.' : sent ? `Отправлено родителям: ${sent}.` : 'Не удалось отправить сообщение.');
    } catch (e) { setError(asText((e as Error).message)); }
    finally { busyLock.current = false; setBusy(false); }
  }
  const button = (title: string, onPress: () => void, disabled = false) => <Pressable accessibilityRole="button" disabled={busy || disabled} onPress={onPress} style={[s.button, { backgroundColor: accent }, (busy || disabled) && s.disabled]}><Text style={[s.buttonText, { color: foregroundOn(accent) }]}>{title}</Text></Pressable>;

  return <View style={s.container}>
    <Text style={s.title}>Расходы на мероприятия</Text>
    <Text style={s.help}>Создание начисления и отправка напоминания требуют подключения к интернету.</Text>
    {loadingPending ? <Text style={s.help}>Проверяем неотправленное начисление…</Text> : pending ? <View style={s.charge}><Text style={s.chargeText}>Нужно проверить начисление: {kindLabels[pending.kind]} · {formatMoney(pending.amountKopecks)} · заявка № {pending.entryId}</Text><Text style={s.help}>Повторная отправка использует тот же ключ и не создаст второй счёт.</Text>{button('Повторить проверку и отправку', () => void submit(pending, false))}</View> : entries.length ? <>
      <Text style={s.label}>Заявка спортсмена</Text>
      <ScrollView horizontal style={s.choices}>{entries.map(entry => {
        const athlete = athletes.find(item => sameId(item.id, entry.athleteId));
        const event = events.find(item => sameId(item.id, entry.eventId));
        return <Pressable key={asText(entry.id)} onPress={() => { setEntryId(asText(entry.id)); resetKey(); }} style={[s.choice, sameId(entry.id, selectedEntry?.id) && { backgroundColor: accent }]}><Text style={[s.choiceText, sameId(entry.id, selectedEntry?.id) && [s.chosenText, { color: foregroundOn(accent) }]]}>{entityName(athlete || { id: entry.athleteId as string })} · {entityName(event || { id: entry.eventId as string })}</Text></Pressable>;
      })}</ScrollView>
      <Text style={s.label}>Вид расхода</Text><ScrollView horizontal style={s.choices}>{kinds.map(value => <Pressable key={value} onPress={() => { setKind(value); resetKey(); }} style={[s.choice, value === selectedKind && { backgroundColor: accent }]}><Text style={[s.choiceText, value === selectedKind && [s.chosenText, { color: foregroundOn(accent) }]]}>{kindLabels[value]}</Text></Pressable>)}</ScrollView>
      <Text style={s.label}>Сумма, ₽</Text><TextInput style={s.input} value={amount} onChangeText={value => { setAmount(value); resetKey(); }} keyboardType="decimal-pad" placeholder="1500,00" />
      <Text style={s.label}>Оплатить до (ГГГГ-ММ-ДД), необязательно</Text><TextInput style={s.input} value={dueDate} onChangeText={value => { setDueDate(value); resetKey(); }} placeholder="2026-11-15" />
      {alreadyHasBaseCharge ? <Text style={s.help}>Начисление за участие уже есть у этой заявки.</Text> : null}
      {button(created ? 'Начисление создано' : 'Создать начисление', () => void create(), ledgerError || amountKopecks === null || dueAt === null || alreadyHasBaseCharge || created)}
      {selectedEntryCharges.length ? <><Text style={s.label}>Начисления этой заявки</Text>{selectedEntryCharges.map(charge => {
        const balance = Math.max(0, Number(charge.amountKopecks || 0) - Number(charge.paidKopecks || 0));
        return <View key={asText(charge.id)} style={s.charge}><Text style={s.chargeText}>{kindLabels[charge.kind as Kind] || asText(charge.kind)} · осталось {formatMoney(balance)}</Text>{charge.status === 'open' && balance > 0 ? button('Напомнить родителю в VK', () => void remind(charge)) : null}</View>;
      })}</> : null}
    </> : <Text style={s.help}>Сначала создайте заявку спортсмена на соревнование или сборы и синхронизируйте её.</Text>}
    {error ? <Text style={s.error}>{error}</Text> : null}
  </View>;
}

const s = StyleSheet.create({
  container: { marginTop: 24, paddingTop: 12, borderTopWidth: 1, borderColor: '#D9E1E6' }, title: { fontSize: 19, fontWeight: '800', color: '#15293B', marginBottom: 8 },
  help: { color: '#667887', fontSize: 13, lineHeight: 19, marginBottom: 8 }, label: { fontSize: 14, fontWeight: '700', color: '#15293B', marginTop: 10, marginBottom: 5 },
  choices: { marginVertical: 8, flexGrow: 0 }, choice: { borderWidth: 1, borderColor: '#CCD8DE', borderRadius: 20, paddingHorizontal: 12, paddingVertical: 8, marginRight: 7 },
  choiceText: { color: '#15293B' }, chosenText: { color: '#fff', fontWeight: '700' }, input: { borderWidth: 1, borderColor: '#D7E0E5', borderRadius: 10, minHeight: 44, paddingHorizontal: 12 },
  button: { minHeight: 43, borderRadius: 10, alignItems: 'center', justifyContent: 'center', padding: 10, marginTop: 8 }, buttonText: { color: '#fff', fontWeight: '800' }, disabled: { opacity: .45 },
  charge: { padding: 12, backgroundColor: '#F3F6F8', borderRadius: 8, marginTop: 7 }, chargeText: { color: '#15293B', fontWeight: '700' }, error: { padding: 12, color: '#9D342A', backgroundColor: '#FFF0EE', borderRadius: 8, marginTop: 10 },
});
