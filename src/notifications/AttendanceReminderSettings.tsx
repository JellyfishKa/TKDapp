import React, { useEffect, useState } from 'react';
import { AppState, Linking, Text, View } from 'react-native';
import type { AppData } from '../sync';
import { Button, makeStyles, Notice, Section, type } from '../ui';
import { attendanceReminderStatus, ReminderStatus, setAttendanceRemindersEnabled, testAttendanceReminder } from './attendanceNotifications';
import { outstandingLessons } from './attendanceReminderRules';
import { attendanceReminderAccount } from './useAttendanceReminders';

export function AttendanceReminderSettings({ data, server }: { data: AppData; server: string }) {
  const s = useStyles();
  const account = attendanceReminderAccount(server, data.staff.id);
  const [status, setStatus] = useState<ReminderStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const waiting = outstandingLessons(data.collections, data.staff).length;
  useEffect(() => {
    let live = true;
    const read = () => { void attendanceReminderStatus(account).then(value => { if (live) setStatus(value); }).catch(() => { if (live) setError('Не удалось проверить разрешение уведомлений.'); }); };
    read();
    const subscription = AppState.addEventListener('change', phase => { if (phase === 'active') read(); });
    return () => { live = false; subscription.remove(); };
  }, [account]);

  async function change(enabled: boolean) {
    if (busy) return;
    setBusy(true); setError(''); setNote('');
    try {
      await setAttendanceRemindersEnabled(account, enabled, data.collections, data.staff);
      setStatus(await attendanceReminderStatus(account));
    } catch { setError('Не удалось сохранить напоминания. Повторите попытку.'); }
    finally { setBusy(false); }
  }
  async function test() {
    if (busy) return;
    setBusy(true); setError(''); setNote('');
    try { await testAttendanceReminder(account); setNote('Проверочное уведомление появится через 5 секунд.'); }
    catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }

  return <Section title="Напоминания о посещаемости">
    <Text style={s.help}>Занятий, требующих отметок: {waiting}.</Text>
    {status?.supported === false ? <Text style={s.help}>В браузере список незаполненных занятий доступен на экране «Сегодня». Системные напоминания работают в Android-приложении.</Text> : <>
      <Text style={s.help}>Первое напоминание — через 15 минут после занятия. Затем ежедневная сводка в 20:00 по времени телефона, пока остаются незаполненные занятия.</Text>
      <Text style={s.help}>Напоминания используют занятия, загруженные на этот телефон. Для будущих занятий план обновляется на 28 дней при открытии приложения.</Text>
      {status ? <Text style={s.status} accessibilityLiveRegion="polite">{!status.enabled ? 'Напоминания выключены.' : status.granted ? 'Уведомления разрешены.' : 'Уведомления не разрешены в настройках телефона.'}</Text> : null}
      <View>
        <Button testID="attendance-reminders-enable" title={busy ? 'Сохраняем…' : status?.enabled && status.granted ? 'Выключить напоминания' : 'Включить напоминания'} disabled={busy || !status}
          onPress={() => void change(!(status?.enabled && status.granted))} />
        {status?.enabled && status.granted ? <Button testID="attendance-reminders-test" title="Проверить уведомление" kind="outline" disabled={busy} onPress={() => void test()} /> : null}
        {status && !status.granted ? <Button title="Настройки уведомлений телефона" kind="quiet" disabled={busy} onPress={() => { void Linking.openSettings().catch(() => setError('Откройте настройки уведомлений телефона вручную.')); }} /> : null}
      </View>
    </>}
    {error ? <Notice tone="error" title={error} /> : null}
    {note ? <Text style={s.status} accessibilityLiveRegion="polite">{note}</Text> : null}
  </Section>;
}

const useStyles = makeStyles(({ colors }) => ({
  help: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginVertical: 4 },
  status: { color: colors.ink, fontSize: type.small, lineHeight: 20, marginVertical: 6 },
}));
