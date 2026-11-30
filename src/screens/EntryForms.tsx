import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { localIdFor } from '../offlineQueue';
import { nextFullHour, usualLessonMinutes } from '../lessonRules';
import { eligibleIndividualAthlete } from '../training';
import { Collections, Entity, Role, entityName, sameId } from '../types';
import { buildEventCreate, FEDERATION_EVENT_LABEL } from '../events/federationEvents';
import { eventFormHasText } from '../events/eventEditRules';
import { live } from '../archive';
import { useBlockStyles, Button, Chips, chargeLabel, confirmAction, dateInputError, dateInputToIso, dateTimeInputError, dateTimeInputOf, dateTimeInputToDate, disciplineLabel, Field, id, isoToDateInput, makeStyles, maskDateInput, ScreenHeader, space, TimePicker } from '../ui';
import { localClockOf, localDayOf } from '../ui/timePick';
import { webForm } from '../ui/webLayout';
import type { AddCommand, FormInit, FormKind } from './shared';

type Props = {
  form: FormKind | null;
  /** Increments every time a form is opened, so `init` is applied again. */
  openCount: number;
  init: FormInit;
  onClose: () => void;
  collections: Collections;
  selectedGroupEntity?: Entity;
  groupRoster: Entity[];
  selectedClubId: unknown;
  /** Signed-in role: an administrator chooses who a competition is for (the whole federation by default). */
  role?: Role;
  onSelectGroup: (groupId: string) => void;
  add: AddCommand;
  onLessonQueued: (localLessonId: string) => void;
  /** 0.9.1: a created tournament / camp opens its screen at once (by its `local:` id until the sync). */
  onEventQueued?: (localEventId: string, kind: 'competition' | 'camp') => void;
};

const titles: Record<FormKind, string> = {
  lesson: 'Новое занятие группы',
  individualLesson: 'Индивидуальное занятие',
  competition: 'Новый турнир',
  camp: 'Новые сборы',
  performance: 'Новое выступление',
  result: 'Итог выступления',
  settlement: 'Принять оплату',
};
const purposes: Record<FormKind, string> = {
  lesson: 'Занятие появится в списке, и можно будет отметить посещение.',
  individualLesson: 'Занятие с одним спортсменом из выбранной группы.',
  competition: 'После создания добавьте спортсменов в заявку.',
  camp: 'Место на сборах подтверждается после ответа родителя.',
  performance: 'Дисциплина и категория, в которой выступает спортсмен.',
  result: 'Занятое место и награда. Оставьте место пустым, если его ещё нет.',
  settlement: 'Отметьте оплату, полученную наличными или переводом.',
};

const disciplines = (['tul', 'sparring', 'power', 'special_technique', 'traditional_sparring', 'power_breaking'] as const).map(value => [value, disciplineLabel(value)] as const);

/** «Сегодня», «Завтра» and the next days as «ДД.ММ.ГГГГ» values for the manual lesson form. */
function dayChoices(now = new Date()): Array<{ key: string; value: string; label: string }> {
  return [0, 1, 2].map(offset => {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    const value = isoToDateInput(localDayOf(day));
    return { key: String(offset), value, label: offset === 0 ? 'Сегодня' : offset === 1 ? 'Завтра' : value.slice(0, 5) };
  });
}

export function EntryForms({ form, openCount, init, onClose, collections, selectedGroupEntity, groupRoster, selectedClubId, onSelectGroup, add, onLessonQueued, onEventQueued, role }: Props) {
  const blockStyles = useBlockStyles();
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const groups = live(collections.groups);
  const [error, setError] = useState('');
  /** 0.8.x: the day is typed (or «Сегодня» / «Завтра»), the time is picked from chips. */
  const [lessonDay, setLessonDay] = useState('');
  const [lessonClock, setLessonClock] = useState('');
  /** 0.8.5: the end is the start plus a chosen length (the group's usual one by default) instead of a second typed date. */
  const [lessonMinutes, setLessonMinutes] = useState(60);
  const [individualAthlete, setIndividualAthlete] = useState('');
  const [eventName, setEventName] = useState('');
  const [eventStart, setEventStart] = useState('');
  const [eventEnd, setEventEnd] = useState('');
  const [eventPlace, setEventPlace] = useState('');
  const [eventCapacity, setEventCapacity] = useState('');
  /** Administrator: 'federation' or a club id; '' = the default for the form (federation for a competition). */
  const [eventScope, setEventScope] = useState('');
  const [performanceEntry, setPerformanceEntry] = useState('');
  const [performanceId, setPerformanceId] = useState('');
  const [discipline, setDiscipline] = useState('tul');
  const [category, setCategory] = useState('');
  const [dojang, setDojang] = useState('');
  const [placing, setPlacing] = useState('');
  const [award, setAward] = useState('');
  const [settlementCharge, setSettlementCharge] = useState('');
  const [settlementAmount, setSettlementAmount] = useState('');
  const [settlementMethod, setSettlementMethod] = useState<'cash' | 'transfer'>('cash');

  // Same per-open resets the single-file App did before `setForm(...)`.
  const saved = useRef(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!form) return;
    saved.current = false;
    setSaving(false);
    setError('');
    if (form === 'individualLesson') setIndividualAthlete('');
    // 0.8.5: a manual lesson starts prefilled (today, next full hour, the group's usual length) on every opening.
    if (form === 'lesson' || form === 'individualLesson') { const start = nextFullHour(); setLessonDay(init.lessonDay || isoToDateInput(localDayOf(start))); setLessonClock(localClockOf(start)); setLessonMinutes(usualLessonMinutes(collections, selectedGroupEntity?.id)); }
    if (form === 'performance') { setPerformanceEntry(init.performanceEntry || ''); setCategory(''); setDojang(''); }
    // A new competition / camp starts empty: the previous event's name and dates must not be saved a second time.
    if (form === 'competition' || form === 'camp') { setEventScope(''); setEventName(''); setEventStart(''); setEventEnd(''); setEventPlace(''); setEventCapacity(''); }
    if (form === 'result') { setPerformanceId(init.performanceId || ''); setPlacing(init.placing || ''); setAward(init.award || ''); }
    if (form === 'settlement') { setSettlementCharge(init.settlementCharge || ''); setSettlementAmount(init.settlementAmount || ''); }
  }, [openCount]);

  const groupChips = <Chips label="Группа" items={groups.map(g => ({ value: id(g), label: entityName(g) }))} value={selectedGroupEntity ? id(selectedGroupEntity) : ''} onChange={value => { onSelectGroup(value); setIndividualAthlete(''); setLessonMinutes(usualLessonMinutes(collections, value)); }} />;
  const lessonStartDate = dateTimeInputToDate(`${lessonDay} ${lessonClock}`);
  const lessonEndDate = lessonStartDate ? new Date(lessonStartDate.getTime() + lessonMinutes * 60000) : null;
  const durations = [...new Set([usualLessonMinutes(collections, selectedGroupEntity?.id), 45, 60, 90, 120, lessonMinutes])].sort((a, b) => a - b);

  async function save() {
    // A double tap on «Сохранить» must not create the tournament (or lesson, payment) twice before the form closes (spec 5.4).
    if (saved.current || !form) return;
    let command: Parameters<AddCommand>;
    let afterSave: (() => void) | undefined;
    if (form === 'lesson' || form === 'individualLesson') {
      const start = lessonStartDate; const end = lessonEndDate;
      if (!start || !end) { setError(dateTimeInputError); return; }
      if (!selectedGroupEntity || end <= start || (form === 'individualLesson' && !eligibleIndividualAthlete(individualAthlete, groupRoster))) { setError('Проверьте группу, спортсмена и время: конец занятия должен быть позже начала.'); return; }
      command = ['lesson.create', { groupId: selectedGroupEntity.id, ...(form === 'individualLesson' ? { athleteId: Number(individualAthlete) } : {}), startsAt: start.toISOString(), endsAt: end.toISOString() }, undefined, commandId => { afterSave = () => onLessonQueued(localIdFor(commandId)); }];
    } else if (form === 'performance') {
      if (!performanceEntryEntity) { setError('Заявка не найдена. Откройте её заново.'); return; }
      if (!category.trim()) { setError('Укажите категорию выступления.'); return; }
      command = ['event.performance.create', { entryId: performanceEntryEntity.id, discipline, category: category.trim(), dojang: dojang.trim() || null }];
    } else if (form === 'result') {
      const original = (collections.performances || []).find(p => id(p) === performanceId);
      if (!original || (placing && (!Number.isSafeInteger(Number(placing)) || Number(placing) < 1))) { setError('Место должно быть целым числом: 1, 2, 3…'); return; }
      command = ['event.performance.result', { performanceId: original.id, placing: placing || null, award: award.trim() || null }, original];
    } else if (form === 'settlement') {
      if (!settlementChargeEntity) { setError('Счёт не найден. Выберите его ещё раз.'); return; }
      const amount = Number(settlementAmount.replace(',', '.'));
      const kopecks = Math.round(amount * 100);
      if (!Number.isFinite(amount) || kopecks < 1 || Math.abs(amount * 100 - kopecks) > 0.001) { setError('Укажите сумму в рублях, например 1500 или 1500,50.'); return; }
      command = ['charge.settle', { chargeId: settlementChargeEntity.id, amountKopecks: kopecks, method: settlementMethod }];
    } else {
      const startsOn = dateInputToIso(eventStart); const endsOn = dateInputToIso(eventEnd);
      if (!eventName.trim() || !startsOn || (form === 'camp' && !(Number.isInteger(Number(eventCapacity)) && Number(eventCapacity) >= 1))) { setError(form === 'camp' ? 'Укажите название, дату начала (ДД.ММ.ГГГГ) и количество мест целым числом.' : 'Укажите название и дату начала (ДД.ММ.ГГГГ).'); return; }
      if (endsOn === null || (endsOn && endsOn < startsOn)) { setError(endsOn === null ? dateInputError : 'Дата окончания не может быть раньше даты начала.'); return; }
      const built = buildEventCreate({ form: form === 'camp' ? 'camp' : 'competition', role: role || '', scope: eventScope, defaultClubId: selectedClubId, title: eventName.trim(), startsOn, endsOn: endsOn || startsOn, location: eventPlace.trim(), capacity: Number(eventCapacity) });
      if (!built.ok) { setError(built.error); return; }
      const kind = form === 'camp' ? 'camp' : 'competition';
      command = ['event.create', built.payload, undefined, commandId => { afterSave = () => onEventQueued?.(localIdFor(commandId), kind); }];
    }
    saved.current = true;
    setSaving(true);
    setError('');
    try {
      await add(...command);
    } catch (failure) {
      saved.current = false;
      setSaving(false);
      setError(failure instanceof Error ? failure.message : 'Не удалось сохранить. Попробуйте ещё раз.');
      return;
    }
    onClose();
    afterSave?.();
  }

  const dateHint = 'День.месяц.год, например 15.11.2026';
  const settlementChargeEntity = (collections.charges || []).find(c => sameId(c.id, settlementCharge));
  const settlementAthlete = (collections.athletes || []).find(a => sameId(a.id, settlementChargeEntity?.athleteId));
  const performanceEntryEntity = (collections.eventEntries || []).find(e => sameId(e.id, performanceEntry));
  const performanceAthlete = (collections.athletes || []).find(a => sameId(a.id, performanceEntryEntity?.athleteId));
  const performanceEvent = (collections.events || []).find(e => sameId(e.id, performanceEntryEntity?.eventId));
  /** Esc (web), Android «Назад» and the header arrow: a half-typed tournament / camp is not dropped without asking (web fix 10). */
  function leave() {
    if (saved.current) return;
    const close = () => { if (!saved.current) onClose(); };
    if ((form === 'competition' || form === 'camp') && eventFormHasText({ name: eventName, start: eventStart, end: eventEnd, place: eventPlace, capacity: eventCapacity })) {
      confirmAction(form === 'camp' ? 'Закрыть «Новые сборы»?' : 'Закрыть «Новый турнир»?', 'Введённое не сохранится.', 'Закрыть', close);
    } else close();
  }
  return <Modal visible={!!form} animationType="slide" onRequestClose={leave}>
    <KeyboardAvoidingView style={s.modal} behavior="padding">
      <ScrollView contentContainerStyle={[s.content, webForm, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 40 }]} keyboardShouldPersistTaps="handled">
        {form ? <ScreenHeader title={titles[form]} purpose={purposes[form]} onBack={leave} /> : null}

        {(form === 'lesson' || form === 'individualLesson') ? <>
          {groupChips}
          {form === 'individualLesson' ? (groupRoster.length
            ? <Chips label="Спортсмен" items={groupRoster.map(a => ({ value: id(a), label: entityName(a) }))} value={individualAthlete} onChange={setIndividualAthlete} />
            : <Text style={blockStyles.help}>В этой группе нет спортсменов. Выберите другую группу.</Text>) : null}
          <Chips<string> label="День" items={dayChoices().map(choice => ({ value: choice.value, label: choice.label, testID: `lesson-day-${choice.key}` }))}
            value={dayChoices().some(choice => choice.value === lessonDay) ? lessonDay : ''} onChange={setLessonDay} />
          <Field testID="lesson-day-input" label="Дата" value={lessonDay} onChangeText={text => setLessonDay(maskDateInput(text))} keyboardType="numeric" maxLength={10} placeholder="19.10.2026"
            error={lessonDay.trim() && !dateInputToIso(lessonDay) ? dateInputError : undefined} hint="Можно указать прошедшую дату. После создания отметьте, проводилось ли занятие, и посещение." />
          <TimePicker testID="lesson-time" label="Начало" value={lessonClock} onChange={setLessonClock} />
          <Chips<string> label="Длительность" items={durations.map(minutes => ({ value: String(minutes), label: `${minutes} мин`, testID: `lesson-duration-${minutes}` }))} value={String(lessonMinutes)} onChange={value => setLessonMinutes(Number(value))} />
          <Text style={blockStyles.help}>{lessonEndDate ? `Конец: ${dateTimeInputOf(lessonEndDate)}` : 'Конец посчитается, когда начало будет указано полностью.'}</Text>
        </> : null}

        {(form === 'competition' || form === 'camp') ? <>
          {role === 'federation_admin' ? <Chips<string> label={form === 'camp' ? 'Клуб' : 'Для кого турнир'} value={eventScope || (form === 'competition' ? 'federation' : id((collections.clubs || []).find(c => sameId(c.id, selectedClubId)) || { id: '' }))} onChange={setEventScope}
            items={[...(form === 'competition' ? [{ value: 'federation', label: 'Для всей федерации', testID: 'event-scope-federation' }] : []), ...live(collections.clubs).map(c => ({ value: id(c), label: entityName(c), testID: `event-scope-club-${id(c)}` }))]} />
            : <Text style={blockStyles.help}>Клуб: {entityName((collections.clubs || []).find(c => sameId(c.id, selectedClubId)) || { id: selectedClubId as string })}</Text>}
          {role === 'federation_admin' && form === 'competition' && (eventScope === '' || eventScope === 'federation') ? <Text style={blockStyles.help}>{FEDERATION_EVENT_LABEL}: его видят все тренеры и руководители, каждый клуб добавляет своих спортсменов.</Text> : null}
          <Field label="Название" value={eventName} onChangeText={setEventName} />
          <Field label="Дата начала" value={eventStart} onChangeText={text => setEventStart(maskDateInput(text))} keyboardType="numeric" maxLength={10} placeholder="15.11.2026" hint={dateHint} />
          <Field label="Дата окончания" value={eventEnd} onChangeText={text => setEventEnd(maskDateInput(text))} keyboardType="numeric" maxLength={10} placeholder="16.11.2026" hint="Можно не заполнять, если один день" />
          <Field label="Место проведения" value={eventPlace} onChangeText={setEventPlace} />
          {form === 'camp' ? <Field label="Количество мест" value={eventCapacity} onChangeText={setEventCapacity} keyboardType="numeric" /> : null}
        </> : null}

        {form === 'performance' ? <>
          <Text style={blockStyles.help}>{performanceEntryEntity ? `Заявка: ${performanceAthlete ? entityName(performanceAthlete) : 'спортсмен'}${performanceEvent ? `, ${entityName(performanceEvent)}` : ''}` : 'Заявка не найдена. Закройте форму и откройте её заново.'}</Text>
          <Chips label="Дисциплина" items={disciplines.map(([value, label]) => ({ value, label }))} value={discipline as typeof disciplines[number][0]} onChange={setDiscipline} />
          <Field label="Категория" value={category} onChangeText={setCategory} hint="Весовая, возрастная или техническая" />
          <Field label="Доянг (площадка)" value={dojang} onChangeText={setDojang} hint="Можно не заполнять" />
        </> : null}

        {form === 'result' ? <>
          <Field label="Занятое место" value={placing} onChangeText={setPlacing} keyboardType="numeric" />
          <Field label="Награда" value={award} onChangeText={setAward} hint="Например: медаль, кубок, грамота" />
        </> : null}

        {form === 'settlement' ? <>
          <Text style={blockStyles.help}>{settlementChargeEntity ? `Счёт: ${chargeLabel(settlementChargeEntity)}${settlementAthlete ? `, ${entityName(settlementAthlete)}` : ''}` : 'Счёт не найден. Закройте форму и откройте её заново.'}</Text>
          <Field label="Сумма, ₽" value={settlementAmount} onChangeText={setSettlementAmount} keyboardType="decimal-pad" />
          <Chips label="Как оплатили" items={[{ value: 'cash' as const, label: 'Наличные' }, { value: 'transfer' as const, label: 'Перевод' }]} value={settlementMethod} onChange={setSettlementMethod} />
        </> : null}

        {error ? <Text accessibilityLiveRegion="assertive" style={blockStyles.error}>{error}</Text> : null}
        <View style={{ marginTop: space.l }}>
          <Button title={saving ? 'Сохраняем…' : form === 'settlement' ? 'Записать оплату' : 'Сохранить'} large disabled={saving} onPress={save} />
          <Button title="Отмена" kind="quiet" disabled={saving} onPress={leave} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  </Modal>;
}

const useStyles = makeStyles(({ colors }) => ({
  modal: { flex: 1, backgroundColor: colors.page },
  content: { paddingHorizontal: 20 },
}));
