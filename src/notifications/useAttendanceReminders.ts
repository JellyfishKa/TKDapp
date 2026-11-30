import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { AppData } from '../sync';
import { outstandingLessons, reminderLessons } from './attendanceReminderRules';
import { clearAttendanceReminders, consumeAttendanceReminderOpen, ReminderTarget, subscribeAttendanceReminderOpen, syncAttendanceReminders } from './attendanceNotifications';

export function attendanceReminderAccount(server: string, staffId: string | number): string { return server + '|' + staffId; }

/** Keeps local reminders during the PIN screen and clears them when the account is removed. */
export function useAttendanceReminders(data: AppData | null, server: string, phase: string,
  onOpen: (target: { lessonId: string; groupId: string }) => void): void {
  const account = data ? attendanceReminderAccount(server, data.staff.id) : '';
  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  const [target, setTarget] = useState<ReminderTarget | null>(null);
  const [resume, setResume] = useState(0);
  useEffect(() => subscribeAttendanceReminderOpen(setTarget), []);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') setResume(value => value + 1); });
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    // During startup data has not been restored yet. Do not clear saved OS reminders before the PIN screen loads.
    if (!data) {
      if (phase === 'connect' || phase === 'login') void clearAttendanceReminders().catch(error => console.warn('Clearing attendance reminders failed:', error));
      return;
    }
    void syncAttendanceReminders(account, data.collections, data.staff, phase === 'ready' && AppState.currentState === 'active').catch(error => console.warn('Planning attendance reminders failed:', error));
  }, [account, data?.collections, data?.staff, phase, resume]);
  useEffect(() => {
    if (!target || !data || phase !== 'ready') return;
    setTarget(null);
    void consumeAttendanceReminderOpen().catch(() => {});
    if (target.account !== account) return;
    const lesson = target.lessonId
      ? reminderLessons(data.collections, data.staff).find(row => row.lessonId === target.lessonId)
      : outstandingLessons(data.collections, data.staff)[0];
    if (lesson) openRef.current(lesson);
  }, [target, account, data, phase]);
}
