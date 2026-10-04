import { foregroundOn } from './theme';
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { getSession, saveSession } from './local';
import { refreshToken } from './api';
import { dueDateEndIso } from './billingRules';
import { shareXlsx } from './reports';
import { defaultReportYear, PeriodKind } from './reportYears';
import { Entity, asText } from './types';

type EventUpdate = { eventId: string | number; title: string; location: string; organizer: string; description: string; registrationDeadline: string | null; paymentRequired: boolean };

async function exportFile(path: string, label: string): Promise<void> {
  const session = await getSession();
  if (!session) throw new Error('Войдите в приложение снова');
  try { await shareXlsx(session.base, session.token, path, label); }
  catch (error) {
    if ((error as Error & { status?: number }).status !== 401 || !session.refreshToken) throw error;
    const renewed = await refreshToken(session.base, session.refreshToken);
    await saveSession(session.base, renewed.token);
    await shareXlsx(session.base, renewed.token, path, label);
  }
}

export function EventTools({ event, accent, onUpdate }: { event: Entity; accent: string; onUpdate: (payload: EventUpdate) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [location, setLocation] = useState('');
  const [organizer, setOrganizer] = useState('');
  const [description, setDescription] = useState('');
  const [deadline, setDeadline] = useState('');
  const [paymentRequired, setPaymentRequired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setTitle(asText(event.title)); setLocation(asText(event.location)); setOrganizer(asText(event.organizer));
    setDescription(asText(event.description));
    const savedDeadline = event.registrationDeadline ? new Date(asText(event.registrationDeadline)) : null;
    setDeadline(savedDeadline && !Number.isNaN(savedDeadline.getTime()) ? `${savedDeadline.getFullYear()}-${String(savedDeadline.getMonth() + 1).padStart(2, '0')}-${String(savedDeadline.getDate()).padStart(2, '0')}` : '');
    setPaymentRequired(event.paymentRequired === true);
  }, [event.id, event.version]);
  const button = (label: string, action: () => void, disabled = false) => <Pressable accessibilityRole="button" disabled={busy || disabled} onPress={action} style={[s.button, { backgroundColor: accent }, (busy || disabled) && s.disabled]}><Text style={[s.buttonText, { color: foregroundOn(accent) }]}>{label}</Text></Pressable>;
  const field = (label: string, value: string, onChangeText: (value: string) => void) => <View style={s.field}><Text style={s.label}>{label}</Text><TextInput style={s.input} value={value} onChangeText={onChangeText} /></View>;
  async function save() {
    if (busy) return;
    const deadlineIso = dueDateEndIso(deadline);
    if (title.trim().length < 2 || deadlineIso === null) { setError('Проверьте название и срок заявки'); return; }
    setBusy(true); setError('');
    try {
      await onUpdate({ eventId: event.id, title: title.trim(), location: location.trim(), organizer: organizer.trim(), description: description.trim(), registrationDeadline: deadlineIso || null, paymentRequired });
      setEditing(false);
    } catch (e) { setError(asText((e as Error).message)); }
    finally { setBusy(false); }
  }
  async function exportXlsx(kind: 'application' | 'results') {
    setBusy(true); setError('');
    try {
      if (!Number.isSafeInteger(Number(event.id))) throw new Error('Сначала синхронизируйте соревнование');
      await exportFile(`/api/mobile/events/${event.id}/export?kind=${kind}`, `event-${event.id}-${kind}`);
    } catch (e) { setError(asText((e as Error).message)); }
    finally { setBusy(false); }
  }
  return <View style={s.container}>
    <Text style={s.title}>Настройки турнира и файлы</Text>
    {button(editing ? 'Скрыть настройки' : 'Изменить сведения турнира', () => setEditing(!editing))}
    {editing ? <>
      {field('Название', title, setTitle)}{field('Место', location, setLocation)}{field('Организатор', organizer, setOrganizer)}
      {field('Срок заявки, ГГГГ-ММ-ДД', deadline, setDeadline)}{field('Описание', description, setDescription)}
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: paymentRequired }} onPress={() => setPaymentRequired(!paymentRequired)} style={s.checkbox}><Text style={s.label}>{paymentRequired ? '☑' : '□'} Оплата обязательна для рабочего списка</Text></Pressable>
      {button('Сохранить изменения', () => void save())}
      <Text style={s.help}>Изменения можно сохранить без сети; при конфликте появятся обе версии в разделе «Ещё».</Text>
    </> : null}
    {button('Выгрузить заявку XLSX', () => void exportXlsx('application'), !Number.isSafeInteger(Number(event.id)))}
    {button('Выгрузить итоги XLSX', () => void exportXlsx('results'), !Number.isSafeInteger(Number(event.id)))}
    {error ? <Text style={s.error}>{error}</Text> : null}
  </View>;
}

export function PeriodReports({ accent }: { accent: string }) {
  const [kind, setKind] = useState<PeriodKind>('season');
  const [year, setYear] = useState(String(defaultReportYear('season', new Date())));
  const [month, setMonth] = useState(String(new Date().getMonth() + 1));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function exportPeriod() {
    setBusy(true); setError('');
    try {
      const y = Number(year), m = Number(month);
      if (!Number.isInteger(y) || y < 2000 || y > 2100 || (kind === 'month' && (!Number.isInteger(m) || m < 1 || m > 12))) throw new Error('Проверьте год и месяц');
      await exportFile(`/api/mobile/events/reports/period?kind=${kind}&year=${y}${kind === 'month' ? `&month=${m}` : ''}`, `period-${kind}-${y}`);
    } catch (e) { setError(asText((e as Error).message)); }
    finally { setBusy(false); }
  }
  return <View style={s.container}><Text style={s.title}>Сводный отчёт XLSX</Text><Text style={s.help}>Год сезона — год его начала в сентябре. Для весеннего периода укажите год января.</Text>
    <View style={s.periods}>{([['month','Месяц'],['autumn','Сен–дек'],['spring','Янв–май'],['season','Сезон']] as const).map(([value,label]) => <Pressable key={value} onPress={() => { setKind(value); setYear(String(defaultReportYear(value, new Date()))); }} style={[s.period, kind === value && { backgroundColor: accent }]}><Text style={[s.periodText, kind === value && { color: foregroundOn(accent) }]}>{label}</Text></Pressable>)}</View>
    <Text style={s.label}>Год</Text><TextInput style={s.input} value={year} onChangeText={setYear} keyboardType="numeric" />
    {kind === 'month' ? <><Text style={s.label}>Номер месяца</Text><TextInput style={s.input} value={month} onChangeText={setMonth} keyboardType="numeric" /></> : null}
    <Pressable accessibilityRole="button" disabled={busy} onPress={() => void exportPeriod()} style={[s.button, { backgroundColor: accent }, busy && s.disabled]}><Text style={[s.buttonText, { color: foregroundOn(accent) }]}>{busy ? 'Формируем…' : 'Выгрузить отчёт'}</Text></Pressable>
    {error ? <Text style={s.error}>{error}</Text> : null}
  </View>;
}

const s = StyleSheet.create({
  container: { marginTop: 20, paddingTop: 12, borderTopWidth: 1, borderColor: '#D9E1E6' }, title: { fontSize: 18, fontWeight: '800', color: '#15293B', marginBottom: 10 },
  label: { fontSize: 14, fontWeight: '700', color: '#15293B', marginTop: 8, marginBottom: 5 }, field: { marginTop: 5 }, input: { borderWidth: 1, borderColor: '#D7E0E5', borderRadius: 10, minHeight: 44, paddingHorizontal: 12 },
  button: { minHeight: 43, borderRadius: 10, alignItems: 'center', justifyContent: 'center', padding: 10, marginTop: 8 }, buttonText: { color: '#fff', fontWeight: '800' }, disabled: { opacity: .45 },
  help: { fontSize: 13, lineHeight: 19, color: '#667887', marginTop: 8 }, error: { color: '#9D342A', backgroundColor: '#FFF0EE', padding: 12, borderRadius: 8, marginTop: 8 },
  checkbox: { paddingVertical: 10 }, periods: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 }, period: { borderWidth: 1, borderColor: '#CCD8DE', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 8 }, periodText: { color: '#15293B' },
});
