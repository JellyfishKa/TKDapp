import type { Collections, Staff } from '../types';
import type { ReminderStatus, ReminderTarget } from './attendanceNotifications';

/** Browser reminders are shown in the app; background system notifications require a separate push service. */
export async function attendanceReminderStatus(_account: string): Promise<ReminderStatus> {
  return { supported: false, enabled: false, granted: false, canAskAgain: false, scheduled: 0 };
}
export async function syncAttendanceReminders(_account: string, _collections: Collections, _staff: Staff, _askOnFirstUse = false): Promise<void> {}
export async function clearAttendanceReminders(): Promise<void> {}
export async function setAttendanceRemindersEnabled(_account: string, _enabled: boolean, _collections: Collections, _staff: Staff): Promise<void> {}
export async function testAttendanceReminder(_account: string): Promise<void> {}
export function subscribeAttendanceReminderOpen(_listener: (value: ReminderTarget) => void): () => void { return () => {}; }
export async function consumeAttendanceReminderOpen(): Promise<void> {}
