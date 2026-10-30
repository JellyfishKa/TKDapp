import React, { useRef, useState } from 'react';
import { Text } from 'react-native';
import type { Collections, Entity, Staff } from '../types';
import { Button, Card, Chips, dateInputError, dateInputToIso, Field, makeStyles, maskDateInput, Notice, TimePicker, type } from '../ui';
import { LESSON_NOTE_MAX, LessonEditForm, buildLessonUpdate, lessonCoachOptions, lessonEditBlocker, lessonEditFormOf, lessonTimeLocked } from './lessonEdit';

type Props = {
  lesson: Entity;
  /** Attendance incl. pending taps: the time of a lesson with marks stays as it is. */
  attendance: Entity[];
  collections: Collections;
  staff: Staff;
  onCommand: (type: string, payload: Record<string, unknown>, entity?: Entity) => Promise<void>;
};

const DURATIONS = [45, 60, 90, 120];

/**
 * «Изменить занятие» on the attendance screen for a lesson added by hand: day, start (time picker), length, planned
 * coach and note. Offline: lesson.update is queued and the lesson shows the change at once (offlineQueue projection).
 */
export function LessonEditPanel({ lesson, attendance, collections, staff, onCommand }: Props) {
  const s = useStyles();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<LessonEditForm>(() => lessonEditFormOf(lesson));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const coach = String(lesson.coachName ?? lesson.coach_name ?? '');
  const note = String(lesson.note ?? '');
  const info = [coach ? `Тренер: ${coach}` : '', note ? `Заметка: ${note}` : ''].filter(Boolean);
  if (lessonEditBlocker(lesson)) return info.length ? <Text testID="lesson-info" style={s.help}>{info.join(' · ')}</Text> : null;
  const timeLocked = lessonTimeLocked(lesson, attendance);
  const coaches = lessonCoachOptions(collections, lesson, staff);
  const patch = (next: Partial<LessonEditForm>) => { setError(''); setForm(current => ({ ...current, ...next })); };
  const durations = [...new Set([...DURATIONS, form.minutes])].sort((a, b) => a - b);

  async function save() {
    if (lock.current) return;
    const draft = buildLessonUpdate(lesson, form, attendance, collections.lessons || []);
    if (!draft.ok) { setError(draft.error); return; }
    lock.current = true; setBusy(true);
    try { await onCommand(draft.type, draft.payload, lesson); setOpen(false); }
    catch (e) { setError((e as Error).message); } finally { lock.current = false; setBusy(false); }
  }

  if (!open) return <>
    {info.length ? <Text testID="lesson-info" style={s.help}>{info.join(' · ')}{lesson.pendingSync === true ? ' · ждёт отправки' : ''}</Text> : null}
    <Button testID="lesson-edit" title="Изменить занятие" kind="quiet" icon="settings" onPress={() => { setForm(lessonEditFormOf(lesson)); setError(''); setOpen(true); }} />
  </>;
  return <Card>
    <Text accessibilityRole="header" style={s.title}>Изменить занятие</Text>
    <Text style={s.help}>Занятие добавлено вручную: можно поправить время, длительность, тренера и заметку. Сохранится и без интернета.</Text>
    {timeLocked ? <Notice tone="info" title="Время не меняется" detail="На занятии уже отмечено посещение. Тренера и заметку изменить можно." /> : <>
      <Field testID="lesson-edit-day" label="Дата" value={form.day} onChangeText={text => patch({ day: maskDateInput(text) })} keyboardType="numeric" maxLength={10}
        placeholder="19.10.2026" error={form.day.trim() && !dateInputToIso(form.day) ? dateInputError : undefined} />
      <TimePicker testID="lesson-edit-time" label="Начало" value={form.clock} onChange={clock => patch({ clock })} />
      <Chips<string> label="Длительность" items={durations.map(minutes => ({ value: String(minutes), label: `${minutes} мин`, testID: `lesson-edit-duration-${minutes}` }))}
        value={String(form.minutes)} onChange={value => patch({ minutes: Number(value) })} />
    </>}
    <Chips<string> label="Тренер" items={[{ value: '', label: 'Не указан', testID: 'lesson-edit-coach-none' }, ...coaches.map(option => ({ value: option.id, label: option.name, testID: `lesson-edit-coach-${option.id}` }))]}
      value={form.coachId} onChange={coachId => patch({ coachId })} />
    <Field testID="lesson-edit-note" label="Заметка" value={form.note} onChangeText={value => patch({ note: value })} maxLength={LESSON_NOTE_MAX} multiline placeholder="Например: спарринги, взять лапы" />
    {error ? <Notice tone="error" title="Не получилось сохранить" detail={error} /> : null}
    <Button testID="lesson-edit-save" title={busy ? 'Сохраняем…' : 'Сохранить'} disabled={busy} onPress={() => void save()} />
    <Button title="Отмена" kind="quiet" onPress={() => { setOpen(false); setError(''); }} />
  </Card>;
}

const useStyles = makeStyles(({ colors }) => ({
  title: { color: colors.ink, fontSize: type.body, fontWeight: '800' },
  help: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginVertical: 6 },
}));
