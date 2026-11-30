import type { NotificationContentInput } from 'expo-notifications';
import { requireNativeModule } from 'expo-modules-core';

/** Android schedules and persists daily follow-ups once, including the first eligible calendar day. */
export function scheduleFollowUp(id: string, content: NotificationContentInput, channel: string, dueAt: number): Promise<string> {
  return requireNativeModule<{ scheduleFollowUp: (id: string, content: NotificationContentInput, channel: string, dueAt: number) => Promise<string> }>('TkdAttendanceClock')
    .scheduleFollowUp(id, content, channel, dueAt);
}
