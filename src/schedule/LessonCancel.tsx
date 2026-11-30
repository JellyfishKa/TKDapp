import React, { useRef, useState } from 'react';
import { Text } from 'react-native';
import type { Entity } from '../types';
import { Button, Card, Chips, Field, makeStyles, Notice, type } from '../ui';
import { CANCEL_PRESETS, CancelPreset, cancelBlocker, cancelledLessonLabel, cancelledText, cancelReason, isCancelled } from './daysOff';

type Props = {
  lesson: Entity;
  /** Attendance incl. pending taps: a lesson with marks cannot be cancelled. */
  attendance: Entity[];
  onCommand: (type: string, payload: Record<string, unknown>, entity?: Entity) => Promise<void>;
};

/**
 * 0.7.0 «Отменить занятие» / «Вернуть занятие» on the attendance screen. Works offline: the command is queued and the
 * lesson shows cancelled at once (offlineQueue projection). The server refuses conducted lessons and lessons with marks.
 */
export function LessonCancelPanel({ lesson, attendance, onCommand }: Props) {
  const s = useStyles();
  const [open, setOpen] = useState(false);
  const [preset, setPreset] = useState<CancelPreset | ''>('');
  const [other, setOther] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const cancelled = isCancelled(lesson);
  const past = cancelledLessonLabel(lesson) === 'Не проведено';
  const action = past ? 'Занятие не проводилось' : 'Отменить занятие';
  const pending = busy || lesson.cancelPending === true;
  const reason = cancelReason(preset, other);

  async function send(kind: 'lesson.cancel' | 'lesson.restore') {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      await onCommand(kind, kind === 'lesson.cancel' ? { lessonId: lesson.id, reason } : { lessonId: lesson.id }, lesson);
      setOpen(false); setPreset(''); setOther('');
    } catch (e) { setError((e as Error).message); } finally { lock.current = false; setBusy(false); }
  }

  if (cancelled) return <Card style={s.muted}>
    <Text accessibilityRole="header" style={s.title}>Занятие отменено</Text>
    <Text style={s.help}>{cancelledText(lesson)}{lesson.cancelPending ? ' · ждёт отправки' : ''}. Посещение на отменённом занятии не отмечается и в отчёты не входит.</Text>
    <Button testID="lesson-restore" title="Вернуть занятие" kind="outline" icon="refresh" disabled={busy} onPress={() => void send('lesson.restore')} />
    {error ? <Notice tone="error" title="Не получилось сохранить" detail={error} /> : null}
  </Card>;

  // Conducted lessons and lessons with marks cannot be cancelled (same rule as the server): nothing to offer.
  if (cancelBlocker(lesson, attendance)) return past ? <Text style={s.help}>Чтобы отметить занятие непроведённым, сначала проверьте отметку тренера и посещения. Существующие отметки сохраняются.</Text> : null;
  if (!open) return <Button testID="lesson-cancel" title={action} kind="quiet" disabled={pending} onPress={() => setOpen(true)} />;
  return <Card>
    <Text accessibilityRole="header" style={s.title}>{action}</Text>
    <Text style={s.help}>{past ? 'Сохранится отметка «Не проведено» с причиной. Посещения на этом занятии не учитываются. Занятие можно восстановить.' : 'Отменённое занятие останется в расписании серым, посещение на нём не отмечается. Вернуть его можно в любой момент.'}</Text>
    <Chips label="Причина" value={preset} onChange={setPreset}
      items={CANCEL_PRESETS.map(item => ({ value: item.value, label: item.label, testID: `lesson-cancel-reason-${item.value}` }))} />
    {preset === 'other' ? <Field testID="lesson-cancel-reason-text" label="Опишите причину" value={other} onChangeText={setOther} maxLength={500} placeholder="Например: соревнования в зале" /> : null}
    <Button testID="lesson-cancel-confirm" title={action} kind="danger" disabled={!reason || pending} onPress={() => void send('lesson.cancel')} />
    <Button title="Не отменять" kind="quiet" onPress={() => { setOpen(false); setPreset(''); setOther(''); setError(''); }} />
    {error ? <Notice tone="error" title="Не получилось сохранить" detail={error} /> : null}
  </Card>;
}

const useStyles = makeStyles(({ colors }) => ({
  muted: { backgroundColor: colors.page },
  title: { color: colors.ink, fontSize: type.body, fontWeight: '800' },
  help: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginVertical: 6 },
}));
