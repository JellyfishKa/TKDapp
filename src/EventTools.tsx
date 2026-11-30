import React, { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { getSession, saveSession, sessionEpoch } from './local';
import { refreshToken } from './api';
import { shareXlsx } from './reports';
import { defaultReportYear, PeriodKind } from './reportYears';
import { Entity, asText } from './types';
import { foregroundOn } from './theme';
import { EVENT_DESCRIPTION_MAX, EVENT_LOCATION_MAX, EVENT_ORGANIZER_MAX, eventDatesUpdate } from './events/federationEvents';
import { checkOrganizerEmails } from './events/sendRules';
import { EventFormKey, EventFormValues, eventChangedNotice, eventEditFields, eventFormOf, mergeEventForm, registrationDeadlineProblem, versionChangeAction } from './events/eventEditRules';
import { EVENT_LEVELS, EVENT_LEVEL_LABELS, EventLevel, eventLevelOf, festivalDisciplinesOf } from './events/eventLevel';
import { DISCIPLINES, DISCIPLINE_LABELS, DisciplineCode } from './events/entryRules';
import { FEATURE_OFF_TEXT, featureOn } from './license';
import { useLicense } from './licenseContext';
import { Button, Chips, Field, makeStyles, Notice, Section, UiThemeProvider, dateInputError, dateInputToIso, isoToDateInput, maskDateInput, radius, touch, type } from './ui';

type EventUpdate = { eventId: string | number; title: string; location: string; organizer: string; description: string; registrationDeadline: string | null; paymentRequired: boolean;
  /** Draw-sheet header (0.4.0); sent only by federation administrators. */
  region?: string | null; department?: string | null; drawSheetTitle?: string | null;
  /** «Отправить организатору» (0.5.0); sent by club leaders and federation administrators. */
  organizerEmail?: string | null; organizerEmailCc?: string | null;
  /** 0.8.4: tournament dates (YYYY-MM-DD), sent only when changed. */
  startsOn?: string; endsOn?: string;
  /** Migration 040: tournament level (null = not set) and the disciplines with a festival stage. */
  level?: EventLevel | null; festivalDisciplines?: DisciplineCode[] };

/** Runs a REST call with the saved session; on 401 renews the token once and repeats it. */
export async function withSession<T>(call: (base: string, token: string) => Promise<T>): Promise<T> {
  // 0.8.3: read before the session, so a renewal answered after «Выйти» is not written back.
  const epoch = sessionEpoch();
  const session = await getSession();
  if (!session) throw new Error('Войдите в приложение снова');
  try { return await call(session.base, session.token); }
  catch (error) {
    if ((error as Error & { status?: number }).status !== 401 || !session.refreshToken) throw error;
    const renewed = await refreshToken(session.base, session.refreshToken, epoch);
    await saveSession(session.base, renewed.token, undefined, epoch);
    return call(session.base, renewed.token);
  }
}

function exportFile(path: string, label: string): Promise<void> {
  return withSession((base, token) => shareXlsx(base, token, path, label));
}

export function EventTools({ event, accent, onUpdate, isAdmin = false, canEditOrganizerEmail = isAdmin, canEdit = true, readOnlyText }: { event: Entity; accent: string; onUpdate: (payload: EventUpdate) => Promise<void>; isAdmin?: boolean; canEditOrganizerEmail?: boolean;
  /** false for a federation tournament seen by a non-administrator (the server answers 403). */ canEdit?: boolean;
  /** Why the event cannot be edited, when it is not the federation rule (e.g. it is in the archive). */ readOnlyText?: string }) {
  const s = useStyles();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [location, setLocation] = useState('');
  const [organizer, setOrganizer] = useState('');
  const [description, setDescription] = useState('');
  const [deadline, setDeadline] = useState('');
  const [startsOn, setStartsOn] = useState('');
  const [endsOn, setEndsOn] = useState('');
  const [paymentRequired, setPaymentRequired] = useState(false);
  const [region, setRegion] = useState('');
  const [department, setDepartment] = useState('');
  const [drawSheetTitle, setDrawSheetTitle] = useState('');
  const [organizerEmail, setOrganizerEmail] = useState('');
  const [organizerEmailCc, setOrganizerEmailCc] = useState('');
  const [level, setLevel] = useState<EventLevel | ''>('');
  const [festival, setFestival] = useState<DisciplineCode[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [changed, setChanged] = useState(false);
  const seeded = useRef<{ id: unknown; version: unknown } | null>(null);
  const camp = asText(event.type) === 'camp';
  // 0.9.1: a camp has no level, festival, obligatory payment, organizer e-mail or draw sheet.
  const fields = eventEditFields({ camp, isAdmin, canEditOrganizerEmail });
  const touched = useRef<Set<EventFormKey>>(new Set());
  const fresh = (): EventFormValues => eventFormOf(event, eventLevelOf(event) ?? '', festivalDisciplinesOf(event), isoToDateInput as (value: unknown) => string);
  const apply = (f: EventFormValues) => {
    setTitle(f.title); setLocation(f.location); setOrganizer(f.organizer); setDescription(f.description); setDeadline(f.deadline);
    setStartsOn(f.startsOn); setEndsOn(f.endsOn); setOrganizerEmail(f.organizerEmail); setOrganizerEmailCc(f.organizerEmailCc);
    setRegion(f.region); setDepartment(f.department); setDrawSheetTitle(f.drawSheetTitle); setLevel(f.level as EventLevel | '');
    setFestival(f.festival as DisciplineCode[]); setPaymentRequired(f.paymentRequired);
  };
  const seed = () => { seeded.current = { id: event.id, version: event.version }; touched.current = new Set(); setChanged(false); apply(fresh()); };
  // Marks a field as edited by the user, so a newer event version does not overwrite it.
  const edit = <T,>(key: EventFormKey, set: (value: T) => void) => (value: T) => { touched.current.add(key); set(value); };
  useEffect(() => {
    // A newer version of the same event (web fix 3): untouched fields take the new values, typed ones stay; say so only if a typed one differs.
    const action = versionChangeAction(seeded.current, event, editing);
    if (action === 'keep') {
      seeded.current = { id: event.id, version: event.version };
      const current: EventFormValues = { title, location, organizer, description, deadline, startsOn, endsOn, organizerEmail, organizerEmailCc, region, department, drawSheetTitle, level, festival, paymentRequired };
      const merged = mergeEventForm(current, touched.current, fresh());
      apply(merged.form);
      setChanged(merged.notice);
    } else if (action === 'seed') seed();
  }, [event.id, event.version]);
  const saving = useRef(false);
  async function save() {
    if (busy) return;
    // 0.8.3: a plain YYYY-MM-DD is the end of that day in Moscow on the server (no device-timezone instant).
    const deadlineDay = dateInputToIso(deadline);
    if (title.trim().length < 2 || deadlineDay === null) { setError('Проверьте название и срок подачи заявок: дата пишется как ДД.ММ.ГГГГ, например 15.11.2026.'); return; }
    const deadlineProblem = registrationDeadlineProblem(deadlineDay || '', dateInputToIso(startsOn) || '');
    if (deadlineProblem) { setError(deadlineProblem); return; }
    if (location.trim().length > EVENT_LOCATION_MAX || organizer.trim().length > EVENT_ORGANIZER_MAX || description.trim().length > EVENT_DESCRIPTION_MAX) { setError('Слишком длинный текст: место и организатор — не больше 500 символов, описание — не больше 10000.'); return; }
    const emails = checkOrganizerEmails(organizerEmail, organizerEmailCc);
    if (fields.organizerEmail && !emails.ok) { setError('Проверьте почту организатора.'); return; }
    const dates = eventDatesUpdate(event, startsOn, endsOn);
    if (!dates.ok) { setError(dates.error); return; }
    if (saving.current) return;
    saving.current = true;
    setBusy(true); setError('');
    try {
      await onUpdate({ eventId: event.id, title: title.trim(), location: location.trim(), organizer: organizer.trim(), description: description.trim(), registrationDeadline: deadlineDay || null, paymentRequired,
        ...dates.changes, level: level || null, festivalDisciplines: festival,
        ...(fields.drawSheetHeader ? { region: region.trim() || null, department: department.trim() || null, drawSheetTitle: drawSheetTitle.trim() || null } : {}),
        ...(fields.organizerEmail && emails.ok ? { organizerEmail: emails.organizerEmail, organizerEmailCc: emails.organizerEmailCc } : {}) });
      setEditing(false); setChanged(false);
    } catch (e) { setError(asText((e as Error).message)); }
    finally { saving.current = false; setBusy(false); }
  }
  // A double tap must not start a second download before the busy state reaches the buttons (spec 5.4).
  const exporting = useRef(false);
  async function exportXlsx(kind: 'application' | 'results') {
    if (exporting.current) return;
    exporting.current = true;
    setBusy(true); setError('');
    try {
      if (!Number.isSafeInteger(Number(event.id))) throw new Error('Сначала обновите данные: турнир ещё не отправлен на сервер');
      await exportFile(`/api/mobile/events/${event.id}/export?kind=${kind}`, `event-${event.id}-${kind}`);
    } catch (e) { setError(asText((e as Error).message)); }
    finally { exporting.current = false; setBusy(false); }
  }
  const notSynced = !Number.isSafeInteger(Number(event.id));
  const emailCheck = checkOrganizerEmails(organizerEmail, organizerEmailCc);
  // 0.8.0: Excel files are a feature of the individual tariff.
  const excelOn = featureOn(useLicense().license, 'excelReports');
  return <UiThemeProvider accent={accent}><Section title={camp ? "Сборы: сведения и файлы" : "Турнир: сведения и файлы"} hint="Здесь можно поправить название, даты, место и срок заявок или получить файлы Excel, чтобы отправить их в мессенджер.">
    {canEdit ? <Button title={editing ? 'Скрыть сведения' : camp ? 'Изменить сведения о сборах' : 'Изменить сведения о турнире'} kind="outline" disabled={busy} onPress={() => { if (!editing) seed(); setEditing(!editing); }} />
      : <Text style={s.help}>{readOnlyText || 'Это турнир федерации: сведения о нём меняет администратор федерации.'}</Text>}
    {editing && canEdit ? <>
      {changed ? <Notice tone="info" title={eventChangedNotice(event)} /> : null}
      <Field label="Название" value={title} onChangeText={edit('title', setTitle)} />
      <Field testID="event-starts-on" label="Дата начала" value={startsOn} onChangeText={text => edit('startsOn', setStartsOn)(maskDateInput(text))} keyboardType="numeric" maxLength={10} placeholder="25.10.2026"
        error={startsOn.trim() && !dateInputToIso(startsOn) ? dateInputError : undefined} hint={fields.startHint} />
      <Field testID="event-ends-on" label="Дата окончания" value={endsOn} onChangeText={text => edit('endsOn', setEndsOn)(maskDateInput(text))} keyboardType="numeric" maxLength={10} placeholder="26.10.2026"
        error={endsOn.trim() && dateInputToIso(endsOn) === null ? dateInputError : undefined} hint={fields.endHint} />
      {fields.level ? <Chips<EventLevel | 'none'> label="Уровень турнира" value={level || 'none'} onChange={value => edit('level', setLevel)(value === 'none' ? '' : value)}
        items={[{ value: 'none', label: 'Не указан', testID: 'event-level-none' }, ...EVENT_LEVELS.map(value => ({ value, label: EVENT_LEVEL_LABELS[value], testID: `event-level-${value}` }))]} /> : null}
      {fields.festival ? <>
      <Text style={s.label}>Фестиваль (четвёрки) в дисциплинах</Text>
      <Text style={s.help}>Сначала спортсмены выступают четвёрками: медаль фестиваля получает каждый, в основную часть выходит только 1 место. Обычно это туль.</Text>
      <View style={s.wrap}>
        {DISCIPLINES.map(code => {
          const chosen = festival.includes(code);
          return <Pressable key={code} testID={`event-festival-${code}`} accessibilityRole="checkbox" accessibilityState={{ checked: chosen }}
            onPress={() => { touched.current.add('festival'); setFestival(current => chosen ? current.filter(item => item !== code) : DISCIPLINES.filter(item => item === code || current.includes(item))); }}
            style={[s.chip, chosen && { backgroundColor: accent, borderColor: accent }]}>
            <Text style={[s.chipText, chosen && { color: foregroundOn(accent) }]}>{chosen ? '✓ ' : ''}{DISCIPLINE_LABELS[code]}</Text>
          </Pressable>;
        })}
      </View>
      </> : null}
      <Field label="Место проведения" value={location} onChangeText={edit('location', setLocation)} maxLength={EVENT_LOCATION_MAX} />
      <Field label="Организатор" value={organizer} onChangeText={edit('organizer', setOrganizer)} maxLength={EVENT_ORGANIZER_MAX} />
      <Field label="Принимаем заявки до" value={deadline} onChangeText={text => edit('deadline', setDeadline)(maskDateInput(text))} keyboardType="numeric" maxLength={10} placeholder="15.11.2026" error={deadline.trim() && dateInputToIso(deadline) === null ? dateInputError : undefined} hint="День.месяц.год, например 15.11.2026. Если срока нет, оставьте пустым." />
      <Field label="Описание" value={description} onChangeText={edit('description', setDescription)} multiline maxLength={EVENT_DESCRIPTION_MAX} />
      {fields.organizerEmail ? <>
        <Field testID="event-organizer-email" label="Почта организатора" value={organizerEmail} onChangeText={edit('organizerEmail', setOrganizerEmail)} keyboardType="email-address" maxLength={255} placeholder="org@example.ru"
          error={emailCheck.ok ? undefined : emailCheck.emailError} hint="Сюда уйдёт заявка кнопкой «Отправить организатору» в разделе «Подготовка турнира» → «Лист жеребьёвки»." />
        <Field testID="event-organizer-cc" label="Копия" value={organizerEmailCc} onChangeText={edit('organizerEmailCc', setOrganizerEmailCc)} keyboardType="email-address" maxLength={500} placeholder="Необязательно"
          error={emailCheck.ok ? undefined : emailCheck.ccError} hint="Ещё адреса через запятую, например судейская коллегия. Можно оставить пустым." />
      </> : null}
      {fields.drawSheetHeader ? <>
        <Field testID="event-draw-title" label="Название для листа жеребьёвки" value={drawSheetTitle} onChangeText={edit('drawSheetTitle', setDrawSheetTitle)} maxLength={255} hint="Если пусто, в лист попадёт название турнира." />
        <Field testID="event-region" label="Регион" value={region} onChangeText={edit('region', setRegion)} maxLength={255} placeholder="Республика Мордовия" hint="Пишется в шапке листа жеребьёвки." />
        <Field testID="event-department" label="Ведомство по умолчанию" value={department} onChangeText={edit('department', setDepartment)} maxLength={255} placeholder="СамФСО" hint="Для спортсменов, у которых ведомство не указано в профиле." />
      </> : null}
      {fields.paymentRequired ? <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: paymentRequired }} aria-checked={paymentRequired} onPress={() => edit('paymentRequired', setPaymentRequired)(!paymentRequired)} style={s.checkbox}>
        <View style={[s.box, paymentRequired && { backgroundColor: accent, borderColor: accent }]}>{paymentRequired ? <Text style={[s.tick, { color: foregroundOn(accent) }]}>✓</Text> : null}</View>
        <Text style={s.checkboxText}>Оплата обязательна: без неё спортсмен не попадёт в рабочий список</Text>
      </Pressable> : null}
      <Button title="Сохранить изменения" large disabled={busy} onPress={() => void save()} />
      <Text style={s.help}>Сохранить можно и без интернета: изменения уйдут на сервер позже. Если {camp ? 'сборы' : 'турнир'} успели изменить в другом месте, вы увидите обе версии в разделе «Ещё».</Text>
    </> : null}
    <Button title="Список заявок в Excel" kind="outline" icon="report" disabled={busy || notSynced || !excelOn} onPress={() => void exportXlsx('application')} />
    {camp ? null : <Button title="Итоги турнира в Excel" kind="outline" icon="report" disabled={busy || notSynced || !excelOn} onPress={() => void exportXlsx('results')} />}
    {!excelOn ? <Text style={s.help}>{FEATURE_OFF_TEXT}</Text> : null}
    {notSynced ? <Text style={s.help}>Файлы станут доступны, когда турнир отправится на сервер.</Text> : null}
    {error ? <Notice tone="error" title="Не получилось" detail={error} /> : null}
  </Section></UiThemeProvider>;
}

export function PeriodReports({ accent }: { accent: string }) {
  const [kind, setKind] = useState<PeriodKind>('season');
  const [year, setYear] = useState(String(defaultReportYear('season', new Date())));
  const [month, setMonth] = useState(String(new Date().getMonth() + 1));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const excelOn = featureOn(useLicense().license, 'excelReports');
  async function exportPeriod() {
    setBusy(true); setError('');
    try {
      const y = Number(year), m = Number(month);
      if (!Number.isInteger(y) || y < 2000 || y > 2100 || (kind === 'month' && (!Number.isInteger(m) || m < 1 || m > 12))) throw new Error('Проверьте год и номер месяца (от 1 до 12)');
      await exportFile(`/api/mobile/events/reports/period?kind=${kind}&year=${y}${kind === 'month' ? `&month=${m}` : ''}`, `period-${kind}-${y}`);
    } catch (e) { setError(asText((e as Error).message)); }
    finally { setBusy(false); }
  }
  return <UiThemeProvider accent={accent}><View>
    <Chips<PeriodKind> label="За какой период" items={[{ value: 'month', label: 'Месяц' }, { value: 'autumn', label: 'Сен–дек' }, { value: 'spring', label: 'Янв–май' }, { value: 'season', label: 'Сезон' }]} value={kind} onChange={value => { setKind(value); setYear(String(defaultReportYear(value, new Date()))); }} />
    <Field label="Год" value={year} onChangeText={setYear} keyboardType="numeric" hint="Сезон идёт с сентября по май, его год — год сентября: сезон 2025/26 это 2025. Для периода «Янв–май» укажите год января, например 2026." />
    {kind === 'month' ? <Field label="Номер месяца" value={month} onChangeText={setMonth} keyboardType="numeric" hint="От 1 (январь) до 12 (декабрь)." /> : null}
    <Button title={busy ? 'Формируем…' : 'Скачать отчёт в Excel'} large icon="report" disabled={busy || !excelOn} onPress={() => void exportPeriod()} />
    {!excelOn ? <Notice tone="info" title={FEATURE_OFF_TEXT} detail="Отчёты в Excel входят в индивидуальный тариф. Отчёты в приложении («Ещё» → «Отчёты») доступны всегда." /> : null}
    {error ? <Notice tone="error" title="Не получилось" detail={error} /> : null}
  </View></UiThemeProvider>;
}

const useStyles = makeStyles(({ colors }) => ({
  help: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginTop: 8 },
  label: { color: colors.ink, fontSize: type.small, fontWeight: '700', marginTop: 12 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8, marginBottom: 4 },
  chip: { minHeight: touch, justifyContent: 'center', borderWidth: 1.5, borderColor: colors.lineStrong, backgroundColor: colors.card, borderRadius: radius.pill, paddingHorizontal: 14 },
  chipText: { color: colors.ink, fontSize: type.body, fontWeight: '600' },
  checkbox: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: touch, paddingVertical: 8 },
  box: { width: 28, height: 28, borderRadius: radius.s, borderWidth: 2, borderColor: colors.lineStrong, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
  tick: { color: '#fff', fontWeight: '800', fontSize: type.body },
  checkboxText: { flex: 1, color: colors.ink, fontSize: type.body },
}));
