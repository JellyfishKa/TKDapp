import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { EVENT_ARCHIVED_TEXT, isEventArchived } from '../archive';
import { OnCommand, useCommandRunner } from '../athletes/athleteUi';
import { completeness, currentGrade, fioOf, missingText, weightOf } from '../register/profileRules';
import { foregroundOn } from '../theme';
import { Entity, Role, asText, entityName, sameId } from '../types';
import { Button, Chips, Empty, Field, makeStyles, Notice, ScreenHeader, Section, confirmAction, date, radius, space, touch, type } from '../ui';
import {
  DISCIPLINES, DISCIPLINE_LABELS, DisciplineCode, EntryCollections, EntryForm, buildDisciplinesSet, buildEntryWithdraw, canEditApplication, deadlinePassed,
  athleteClubIds, disciplinesBlockReason, entryDisciplines, entryFormOf, entryProblems, isLocalId, suggestForAthlete, weightOptions,
} from './entryRules';
import { categoryFits } from './categoryRules';
import { sparringAdmission } from './sparringRules';

export type EntryEditorProps = {
  entryId: string | number; collections: EntryCollections; role: Role; accent: string;
  onCommand: OnCommand; onBack: () => void;
  /** «Заполнить профиль»: the athlete's register profile (route athleteProfile). */
  onOpenProfile: (athleteId: string | number) => void;
};

/** One athlete in a tournament application: disciplines, weight category for масоги, judging. Saved through the outbox. */
export function EntryEditorScreen({ entryId, collections, role, accent, onCommand, onBack, onOpenProfile }: EntryEditorProps) {
  const s = useStyles();
  const entry = (collections.eventEntries || []).find(row => sameId(row.id, entryId));
  const event = (collections.events || []).find(row => sameId(row.id, entry?.eventId ?? entry?.event_id));
  const athlete = (collections.athletes || []).find(row => sameId(row.id, entry?.athleteId ?? entry?.athlete_id));
  const [form, setForm] = useState<EntryForm>(() => entry ? entryFormOf(collections, entry) : { disciplines: [], weightCategory: '', judge: false });
  const [notice, setNotice] = useState('');
  const { busy, error, setError, run } = useCommandRunner(onCommand);
  // Migration 040: the tournament's categories for this athlete's sex and age (categories for everyone included).
  const options = useMemo(() => weightOptions(collections, event?.id, category => categoryFits(category, athlete, event)), [collections, event, athlete]);

  if (!entry) return <ScrollView style={s.screen} contentContainerStyle={s.content}>
    <ScreenHeader title="Заявка" onBack={onBack} />
    <Empty title="Заявка не найдена" detail="Возможно, её удалили на сервере. Вернитесь назад и обновите данные." />
  </ScrollView>;

  const grade = athlete ? currentGrade(collections, athlete.id) : '';
  const check = athlete ? completeness(athlete, grade) : null;
  const sparring = form.disciplines.includes('sparring');
  const eventStart = asText(event?.startsOn ?? event?.starts_on).slice(0, 10);
  const current = entryDisciplines(collections, entry.id).map(item => item.discipline as string);
  // Each sparring discipline the entry does not have yet is checked the same way (масоги and командные масоги).
  const blockedFor = (code: DisciplineCode) => athlete && eventStart ? sparringAdmission([code], current, athlete.birthDate ?? athlete.birth_date, grade, eventStart) : null;
  const problems = entryProblems(athlete, grade, form.disciplines.map(discipline => ({ discipline, weightCategory: discipline === 'sparring' ? form.weightCategory : '', categoryId: null })), undefined, athlete ? athleteClubIds(collections, athlete.id).length > 0 : undefined, eventStart || undefined);
  const suggestion = suggestForAthlete(athlete, options);
  const weight = athlete ? weightOf(athlete) : null;
  // 0.8.5: an archived tournament is read-only.
  const archived = isEventArchived(event);
  const editable = !archived && canEditApplication(role, event);
  const local = isLocalId(entry.id);
  const blocked = disciplinesBlockReason(athlete, event);
  const name = athlete ? fioOf(athlete) || entityName(athlete) : `Спортсмен № ${asText(entry.athleteId)}`;

  const change = (next: Partial<EntryForm>) => { setNotice(''); setError(''); setForm(prev => ({ ...prev, ...next })); };
  const toggle = (code: DisciplineCode) => change({ disciplines: form.disciplines.includes(code) ? form.disciplines.filter(item => item !== code) : [...form.disciplines, code] });
  async function save() {
    if (await run([buildDisciplinesSet(entry!, form, { role, event, options, athlete, grade, current })])) setNotice('Сохранено на этом устройстве. Отправится на сервер, когда будет интернет.');
  }
  const withdrawn = asText(entry.status) === 'withdrawn';
  const withdraw = buildEntryWithdraw(collections, entry, { role, event });
  function askWithdraw() {
    if (busy) return;
    if (!withdraw.ok) { setError(withdraw.error); return; }
    confirmAction('Убрать из заявки?', `${name} пропадёт из заявки, листа жеребьёвки и «Результатов». Вернуть можно: снова добавьте спортсмена в заявку на вкладке «Турниры».`, 'Убрать',
      () => void run([withdraw]).then(done => { if (done) onBack(); }));
  }

  return <ScrollView style={s.screen} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
    <ScreenHeader title={name} purpose={event ? `Заявка на «${entityName(event)}»` : 'Заявка на турнир'} onBack={onBack} />
    {check ? check.complete
      ? <Notice tone="success" title="Профиль заполнен для листа жеребьёвки" detail={check.warnings.join('; ') || undefined} />
      : <Notice tone="warning" title={missingText(check.missing)} detail={check.warnings.join('; ') || undefined} />
      : <Notice tone="warning" title="Спортсмена нет в данных этого устройства" detail="Обновите данные, потянув экран вниз на главной." />}
    {athlete ? <Button testID="entry-open-profile" kind="outline" accent={accent} title="Заполнить профиль" accessibilityHint="Паспорт, ФИО, пол, разряд, вес и аттестации" onPress={() => onOpenProfile(athlete.id)} /> : null}
    {archived ? <Notice tone="info" title="Турнир в архиве" detail={EVENT_ARCHIVED_TEXT} />
      : !editable ? <Notice tone="warning" title="Срок подачи заявок истёк" detail={`Заявки принимались до ${date(asText(event?.registrationDeadline))}. Изменить заявку может только администратор федерации.`} />
      : deadlinePassed(event) ? <Notice tone="info" title="Срок подачи заявок истёк" detail="Вы администратор федерации и можете изменить заявку." /> : null}
    {blocked ? <Notice tone="warning" title={blocked} detail="До начала турнира дисциплины такого спортсмена не меняются." /> : null}
    {local ? <Notice tone="info" title="Заявка ещё не на сервере" detail="Дисциплины можно выбрать, когда заявка отправится. Обновите данные при интернете." /> : null}
    {entry.pendingSync === true ? <Notice tone="info" title="Изменения ждут отправки на сервер" /> : null}
    {withdrawn ? <Notice tone="warning" title="Снят с заявки" detail="Спортсмена нет в заявке и листе жеребьёвки. Чтобы вернуть его, добавьте спортсмена в заявку на вкладке «Турниры»." /> : null}

    <Section title="Дисциплины" hint="Нажмите, чтобы выбрать или снять. Можно выбрать несколько.">
      <View style={s.wrap}>
        {DISCIPLINES.map(code => {
          const chosen = form.disciplines.includes(code);
          // 0.8.x ITF admission: масоги is not offered to an athlete who is not admitted (an entry that has it keeps it).
          const refusal = blockedFor(code);
          const locked = !!refusal && !chosen;
          return <Pressable key={code} testID={`entry-discipline-${code}`} accessibilityRole="checkbox" accessibilityState={{ checked: chosen, disabled: !editable || locked }} aria-checked={chosen} disabled={!editable || locked}
            accessibilityHint={locked ? refusal! : undefined}
            onPress={() => toggle(code)} style={[s.chip, chosen && { backgroundColor: accent, borderColor: accent }, (!editable || locked) && s.disabled]}>
            <Text style={[s.chipText, chosen && { color: foregroundOn(accent) }]}>{chosen ? '✓ ' : ''}{DISCIPLINE_LABELS[code]}</Text>
          </Pressable>;
        })}
      </View>
      {(['sparring', 'team_sparring'] as const).filter(code => !form.disciplines.includes(code)).map(code => ({ code, text: blockedFor(code) })).filter(item => item.text)
        .map(item => <Text key={item.code} testID={`entry-${item.code === 'sparring' ? 'sparring' : 'team-sparring'}-blocked`} style={s.help}>{item.text}</Text>)}
    </Section>

    {sparring ? <Section title="Весовая категория для масоги" hint={weight !== null ? `Последний вес спортсмена: ${String(weight).replace('.', ',')} кг.` : 'Вес спортсмена не записан. Его можно указать в профиле.'}>
      {editable && options.length ? <Chips label="Категории турнира" value={options.some(o => o.value === form.weightCategory) ? form.weightCategory : ''} onChange={value => change({ weightCategory: value })}
        items={options.map(o => ({ value: o.value, label: o.value, testID: `entry-weight-option-${o.value}` }))} /> : null}
      {editable ? <Field testID="entry-weight-input" label="Весовая категория" value={form.weightCategory} onChangeText={value => change({ weightCategory: value })} maxLength={32}
        placeholder="например, -42 кг" hint={options.length ? 'Выберите категорию выше или впишите свою.' : 'У турнира нет списка категорий — впишите категорию из положения.'} />
        : <Text style={s.strong}>{form.weightCategory || 'не указана'}</Text>}
      {editable && suggestion && suggestion !== form.weightCategory
        ? <Button testID="entry-weight-suggest" kind="quiet" accent={accent} title={`По весу подходит «${suggestion}». Выбрать`} onPress={() => change({ weightCategory: suggestion })} />
        : null}
    </Section> : null}

    <Section title="Судейство">
      <Pressable testID="entry-judge-toggle" accessibilityRole="checkbox" accessibilityState={{ checked: form.judge, disabled: !editable }} disabled={!editable}
        onPress={() => change({ judge: !form.judge })} style={[s.checkbox, !editable && s.disabled]}>
        <View style={[s.box, form.judge && { backgroundColor: accent, borderColor: accent }]}>{form.judge ? <Text style={[s.tick, { color: foregroundOn(accent) }]}>✓</Text> : null}</View>
        <Text style={s.checkboxText}>Судья: спортсмен участвует в судействе турнира</Text>
      </Pressable>
    </Section>

    {problems.length
      ? <Notice tone="warning" title="Что поправить для листа жеребьёвки" detail={problems.join('; ')} />
      : <Notice tone="success" title="Готово для листа жеребьёвки" />}
    {notice ? <Notice tone="success" title={notice} /> : null}
    {error ? <Notice tone="error" title={error} /> : null}
    {editable && !withdrawn ? <Button testID="entry-save" title={busy ? 'Сохраняем…' : 'Сохранить заявку'} large accent={accent} disabled={busy || local || !!blocked} onPress={() => void save()} /> : null}
    <Text style={s.help}>Сохранить можно и без интернета: заявка уйдёт на сервер позже.</Text>
    {editable && !withdrawn && !local ? <Section title="Убрать из заявки" hint={withdraw.ok ? 'Если спортсмен не едет на турнир. Можно и без интернета.' : withdraw.error}>
      <Button testID="entry-withdraw" title={busy ? 'Сохраняем…' : 'Убрать из заявки'} kind="danger" disabled={busy || !withdraw.ok} onPress={askWithdraw} />
    </Section> : null}
  </ScrollView>;
}

const useStyles = makeStyles(({ colors }) => ({
  screen: { flex: 1, backgroundColor: colors.page },
  content: { paddingHorizontal: space.l, paddingTop: space.s, paddingBottom: 40, gap: space.s },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s, marginTop: space.s },
  chip: { minHeight: touch, justifyContent: 'center', borderWidth: 1.5, borderColor: colors.lineStrong, backgroundColor: colors.card, borderRadius: radius.pill, paddingHorizontal: 16 },
  chipText: { color: colors.ink, fontSize: type.body, fontWeight: '600' },
  disabled: { opacity: 0.5 },
  checkbox: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: touch, paddingVertical: 8 },
  box: { width: 28, height: 28, borderRadius: radius.s, borderWidth: 2, borderColor: colors.lineStrong, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
  tick: { fontWeight: '800', fontSize: type.body },
  checkboxText: { flex: 1, color: colors.ink, fontSize: type.body },
  strong: { fontSize: type.body, color: colors.ink, fontWeight: '700' },
  help: { fontSize: type.small, color: colors.muted, lineHeight: 20 },
}));
