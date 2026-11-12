import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Entity, Role, asText } from '../types';
import { Button, Card, Chips, Field, makeStyles, Notice, ScreenHeader, Section, date, maskDateInput, radius, space, touch, type } from '../ui';
import { foregroundOn } from '../theme';
import { OnCommand, useCommandRunner } from '../athletes/athleteUi';
import {
  GRADES, PROFILE_FIELDS, ProfileKey, RegisterCollections, SEX_LABELS, SPORT_RANKS, completeness, currentGrade, field, fioOf, gradeHistory,
  missingText, sexFromPatronymic, splitFullName, validityState,
} from './profileRules';
import { ErrorSource, errorPlacement, gradeLine } from './gradeFormView';
import { GradeForm, ProfileForm, buildGradeRecord, buildGradeVoid, buildProfileUpdate, canRecordGrade, canVoidGrade, editableFields, profileFormOf } from './profileCommands';

export type AthleteProfileFormProps = {
  athlete: Entity; collections: RegisterCollections; role: Role; accent: string;
  onCommand: OnCommand; onBack: () => void;
  /** Signed-in staff id: lets a coach cancel grade records they made themselves. */
  staffId?: string | number;
};

const DATE_FIELDS: readonly ProfileKey[] = ['sportRankDate', 'weightMeasuredOn', 'medicalValidUntil', 'insuranceValidUntil'];
const emptyGrade: GradeForm = { grade: '', examDate: '', dateUnknown: false, examiner: '', note: '' };
const validityText = { missing: 'не указана', expired: 'просрочена', soon: 'скоро закончится', ok: 'действует' } as const;

/** Athlete register profile: the draw-sheet data and the «Аттестация» history. Editors change everything; coaches the weight and grades. */
export function AthleteProfileForm({ athlete, collections, role, accent, onCommand, onBack, staffId }: AthleteProfileFormProps) {
  const s = useStyles();
  const [form, setForm] = useState<ProfileForm>(() => profileFormOf(athlete));
  const [grade, setGrade] = useState<GradeForm | null>(null);
  const [voiding, setVoiding] = useState<{ id: string; reason: string } | null>(null);
  const [notice, setNotice] = useState('');
  const [errorSource, setErrorSource] = useState<ErrorSource>('other');
  const { busy, error, setError, run } = useCommandRunner(onCommand);
  const editable = editableFields(role);
  const can = (key: ProfileKey) => editable.includes(key);
  const current = currentGrade(collections, athlete.id);
  const history = gradeHistory(collections, athlete.id);
  const check = completeness(athlete, current);
  const suggestedSex = sexFromPatronymic(form.patronymic);
  const name = fioOf(athlete) || `№ ${asText(athlete.id)}`;
  const shown = errorPlacement(error, errorSource);
  const pending = athlete.pendingSync === true;

  const set = (key: ProfileKey) => (value: string) => { setNotice(''); setError(''); setForm(prev => ({ ...prev, [key]: DATE_FIELDS.includes(key) ? maskDateInput(value) : value })); };
  const splitName = useMemo(() => splitFullName(field(athlete, 'fullName')), [athlete]);
  const nameEmpty = !form.lastName && !form.firstName && !form.patronymic;

  async function save() {
    setErrorSource('profile');
    if (await run([buildProfileUpdate(athlete, form, role)])) setNotice('Сохранено на этом устройстве. Отправится на сервер, когда будет интернет.');
  }
  async function saveGrade() {
    if (!grade) return;
    setErrorSource('grade');
    if (await run([buildGradeRecord(athlete.id, grade)])) { setGrade(null); setNotice(`Аттестация «${grade.grade}» записана.`); }
  }
  async function voidGrade(row: Entity) {
    if (!voiding) return;
    setErrorSource('other');
    if (await run([buildGradeVoid(row, voiding.reason)])) { setVoiding(null); setNotice('Запись об аттестации отменена.'); }
  }

  const text = (key: ProfileKey, extra?: Partial<React.ComponentProps<typeof Field>>) => can(key)
    ? <Field key={key} testID={`profile-${key}`} label={PROFILE_FIELDS[key]} value={form[key]} onChangeText={set(key)}
      placeholder={DATE_FIELDS.includes(key) ? 'ДД.ММ.ГГГГ' : undefined} keyboardType={DATE_FIELDS.includes(key) ? 'number-pad' : undefined} maxLength={100} {...extra} />
    : <ReadOnly key={key} label={PROFILE_FIELDS[key]} value={form[key]} />;

  return <ScrollView style={s.screen} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
    <ScreenHeader title={name} purpose="Данные для листа жеребьёвки и аттестации." onBack={onBack} />
    {check.complete
      ? <Notice tone="success" title="Всё заполнено для листа жеребьёвки" detail={check.warnings.join('; ') || undefined} />
      : <Notice tone="warning" title={missingText(check.missing)} detail={check.warnings.join('; ') || undefined} />}
    {pending ? <Notice tone="info" title="Изменения ждут отправки на сервер" /> : null}
    {notice ? <Notice tone="success" title={notice} /> : null}
    {shown.top ? <Notice tone="error" title={shown.top} /> : null}
    {!editable.length ? <Text style={s.help}>Изменять данные может руководитель клуба или администратор.</Text>
      : role === 'coach' ? <Text style={s.help}>Тренер записывает вес и аттестации. Паспорт, ФИО, пол и разряд меняет руководитель клуба.</Text> : null}

    <Section title="ФИО и пол">
      {can('lastName') && nameEmpty && splitName.lastName
        ? <Button testID="profile-split-name" kind="outline" accent={accent} title={`Разобрать «${field(athlete, 'fullName')}»`}
          accessibilityHint="Заполнит фамилию, имя и отчество из имени в карточке. Проверьте результат."
          onPress={() => setForm(prev => ({ ...prev, lastName: splitName.lastName, firstName: splitName.firstName, patronymic: splitName.patronymic }))} />
        : null}
      {text('lastName')}{text('firstName')}{text('patronymic', { hint: 'Нужно для проверки пола в листе жеребьёвки' })}
      {can('sex')
        ? <Chips label="Пол" value={form.sex as 'm' | 'f' | ''} onChange={value => set('sex')(value)}
          items={[{ value: 'm', label: 'м', testID: 'profile-sex-m' }, { value: 'f', label: 'ж', testID: 'profile-sex-f' }]} />
        : <ReadOnly label="Пол" value={form.sex === 'm' || form.sex === 'f' ? SEX_LABELS[form.sex] : ''} />}
      {can('sex') && suggestedSex && form.sex !== suggestedSex
        ? <Button testID="profile-sex-suggest" kind="quiet" accent={accent} title={`По отчеству: ${SEX_LABELS[suggestedSex]}. Выбрать`} onPress={() => set('sex')(suggestedSex)} />
        : null}
      <ReadOnly label="Дата рождения" value={date(field(athlete, 'birthDate'))} />
    </Section>

    <Section title="Спортивные данные">
      {text('sportsPassportNo', { keyboardType: 'number-pad', maxLength: 32 })}
      {can('sportRank')
        ? <Chips label="Спортивная квалификация" value={form.sportRank} onChange={set('sportRank')}
          items={SPORT_RANKS.map(rank => ({ value: rank, label: rank, testID: `profile-rank-${rank}` }))} />
        : <ReadOnly label="Спортивная квалификация" value={form.sportRank} />}
      {form.sportRank && form.sportRank !== 'НЕТ' ? text('sportRankDate') : null}
      {text('department', { placeholder: 'например, СамФСО' })}
    </Section>

    <Section title="Вес и допуск">
      {text('weightKg', { keyboardType: 'decimal-pad', maxLength: 6, hint: 'Для весовой категории турнира' })}
      {text('weightMeasuredOn', { hint: 'Пусто — сегодня' })}
      {text('medicalValidUntil', { hint: `Медсправка ${validityText[validityState(field(athlete, 'medicalValidUntil'))]}` })}
      {text('insuranceValidUntil', { hint: `Страховка ${validityText[validityState(field(athlete, 'insuranceValidUntil'))]}` })}
    </Section>
    {editable.length ? <Button testID="profile-save" title={busy ? 'Сохраняем…' : 'Сохранить'} accent={accent} disabled={busy} onPress={() => void save()} /> : null}
    {shown.profile ? <Notice tone="error" title={shown.profile} /> : null}

    <Section title="Аттестация" hint={current ? `Текущая: ${current}` : 'Аттестаций пока нет'}
      action={canRecordGrade(role) && !grade ? 'Записать аттестацию' : undefined} onAction={() => { setNotice(''); setError(''); setGrade({ ...emptyGrade }); }}>
      {grade ? <Card>
        <Chips label="Гуп / дан" value={grade.grade} onChange={value => setGrade({ ...grade, grade: value })}
          items={GRADES.map(item => ({ value: item, label: item, testID: `grade-option-${item}` }))} />
        <Pressable testID="grade-date-unknown" accessibilityRole="checkbox" accessibilityState={{ checked: grade.dateUnknown }} style={s.checkbox}
          onPress={() => { setError(''); setGrade({ ...grade, dateUnknown: !grade.dateUnknown }); }}>
          <View style={[s.box, grade.dateUnknown && { backgroundColor: accent, borderColor: accent }]}>{grade.dateUnknown ? <Text style={[s.tick, { color: foregroundOn(accent) }]}>✓</Text> : null}</View>
          <Text style={s.checkboxText}>Дата неизвестна</Text>
        </Pressable>
        {grade.dateUnknown ? null : <Field testID="grade-exam-date" label="Дата аттестации" value={grade.examDate} placeholder="ДД.ММ.ГГГГ" keyboardType="number-pad"
          onChangeText={value => setGrade({ ...grade, examDate: maskDateInput(value) })} />}
        <Field testID="grade-examiner" label="Кто принимал" value={grade.examiner} maxLength={255} onChangeText={value => setGrade({ ...grade, examiner: value })} />
        <Field testID="grade-note" label="Примечание" value={grade.note} maxLength={1000} onChangeText={value => setGrade({ ...grade, note: value })} />
        <View style={s.actions}>
          <Button testID="grade-save" title="Записать" accent={accent} disabled={busy} onPress={() => void saveGrade()} />
          <Button testID="grade-cancel" title="Отмена" kind="quiet" accent={accent} onPress={() => setGrade(null)} />
        </View>
        {shown.grade ? <Notice tone="error" title={shown.grade} /> : null}
      </Card> : null}
      {history.map(row => {
        const id = asText(row.id); const voided = row.voided === true || !!field(row, 'voidedAt');
        return <View key={id} style={s.gradeRow} testID={`grade-row-${id}`}>
          <Text style={[s.strong, voided && s.voided]}>{gradeLine(field(row, 'grade'), field(row, 'examDate'))}</Text>
          <Text style={s.help}>{[field(row, 'examiner') && `принимал: ${field(row, 'examiner')}`, field(row, 'note'),
            field(row, 'recordedByName') && `записал(а): ${field(row, 'recordedByName')}`,
            voided && `отменено${field(row, 'voidReason') ? `: ${field(row, 'voidReason')}` : ''}`].filter(Boolean).join(' · ')}</Text>
          {!voided && row.pendingSync !== true && canVoidGrade(role, row, staffId) ? (voiding?.id === id
            ? <View>
              <Field testID={`grade-void-reason-${id}`} label="Причина отмены" value={voiding.reason} onChangeText={reason => setVoiding({ id, reason })} />
              <View style={s.actions}>
                <Button testID={`grade-void-confirm-${id}`} kind="danger" title="Отменить запись" disabled={busy} onPress={() => void voidGrade(row)} />
                <Button title="Не отменять" kind="quiet" accent={accent} onPress={() => setVoiding(null)} />
              </View>
            </View>
            : <Button testID={`grade-void-${id}`} kind="quiet" accent={accent} title="Ошибочная запись" onPress={() => setVoiding({ id, reason: '' })} />) : null}
        </View>;
      })}
    </Section>
  </ScrollView>;
}

function ReadOnly({ label, value }: { label: string; value: string }) {
  const s = useStyles();
  return <View style={s.readOnly} accessible accessibilityLabel={`${label}: ${value || 'не заполнено'}`}>
    <Text style={s.help}>{label}</Text>
    <Text style={[s.strong, !value && s.missing]}>{value || 'не заполнено'}</Text>
  </View>;
}

const useStyles = makeStyles(({ colors }) => ({
  screen: { flex: 1, backgroundColor: colors.page },
  content: { paddingHorizontal: space.l, paddingTop: space.s, paddingBottom: 40, gap: space.s },
  help: { fontSize: type.small, color: colors.muted, lineHeight: 20 },
  strong: { fontSize: type.body, color: colors.ink, fontWeight: '700' },
  missing: { color: colors.danger, fontWeight: '400' },
  voided: { textDecorationLine: 'line-through', color: colors.muted },
  readOnly: { paddingVertical: space.s },
  gradeRow: { paddingVertical: space.s, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  checkbox: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: touch, paddingVertical: 8 },
  box: { width: 28, height: 28, borderRadius: radius.s, borderWidth: 2, borderColor: colors.lineStrong, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
  tick: { fontWeight: '800', fontSize: type.body },
  checkboxText: { flex: 1, color: colors.ink, fontSize: type.body },
  actions: { flexDirection: 'row', gap: space.s, flexWrap: 'wrap' },
}));
