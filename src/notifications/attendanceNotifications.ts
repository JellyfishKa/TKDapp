import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import * as SecureStore from '../secureStore';
import { createSerialQueue } from '../writeQueue';
import { Collections, Staff } from '../types';
import { scheduleFollowUp } from './scheduleFollowUp';
import { attendanceReminderPlan, outstandingLessons } from './attendanceReminderRules';

const PREFIX = 'tkd-attendance:';
const CHANNEL = 'attendance-reminders';
const PREFERENCES = 'tkdapp.attendance.reminders';
const ASKED = 'tkdapp.attendance.permission.asked';
const serial = createSerialQueue();
let generation = 0;
let latest: { account: string; collections: Collections; staff: Staff } | null = null;

export type ReminderStatus = { supported: boolean; enabled: boolean; granted: boolean; canAskAgain: boolean; scheduled: number };
export type ReminderTarget = { account: string; lessonId: string; groupId: string };

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldPlaySound: true, shouldSetBadge: false, shouldShowBanner: true, shouldShowList: true }),
});

async function preferences(): Promise<Record<string, boolean>> {
  const stored = await SecureStore.getItemAsync(PREFERENCES);
  if (!stored) return {};
  try {
    const parsed = JSON.parse(stored);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}

async function channel(): Promise<void> {
  if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: 'Посещаемость тренировок', importance: Notifications.AndroidImportance.DEFAULT, sound: 'default',
  });
}

function belongs(id: string): boolean { return id.startsWith(PREFIX); }

export async function attendanceReminderStatus(account: string): Promise<ReminderStatus> {
  const [stored, permission, scheduled] = await Promise.all([
    preferences(), Notifications.getPermissionsAsync(), Notifications.getAllScheduledNotificationsAsync(),
  ]);
  const androidChannel = Platform.OS === 'android' ? await Notifications.getNotificationChannelAsync(CHANNEL) : null;
  return { supported: true, enabled: stored[account] !== false,
    granted: permission.granted && androidChannel?.importance !== Notifications.AndroidImportance.NONE,
    canAskAgain: permission.canAskAgain && !permission.granted, scheduled: scheduled.filter(item => belongs(item.identifier)).length };
}

/** Each new state invalidates queued old work, including writes started before sign-out. */
export function syncAttendanceReminders(account: string, collections: Collections, staff: Staff, askOnFirstUse = false): Promise<void> {
  latest = { account, collections, staff };
  const since = ++generation;
  return serial(async () => {
    if (since !== generation) return;
    let status = await attendanceReminderStatus(account);
    const candidates = status.enabled ? attendanceReminderPlan(collections, staff, Date.now(), Platform.OS === 'android') : [];
    // Android 13+ can report 'denied' even before the first prompt because app notifications start disabled.
    if (askOnFirstUse && candidates.length && !status.granted && status.canAskAgain &&
        !await SecureStore.getItemAsync(ASKED) && since === generation) {
      await channel();
      await SecureStore.setItemAsync(ASKED, '1');
      await Notifications.requestPermissionsAsync();
      status = await attendanceReminderStatus(account);
    }
    const plan = status.granted ? candidates : [];
    const desired = new Map(plan.map(item => [PREFIX + encodeURIComponent(account) + ':' + item.key, item]));
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    if (since !== generation) return;
    const existing = new Set(scheduled.map(item => item.identifier));
    for (const item of scheduled) {
      if (since !== generation) return;
      if (belongs(item.identifier) && !desired.has(item.identifier) &&
          !(item.identifier === PREFIX + 'test:' + encodeURIComponent(account) && status.enabled && status.granted)) await Notifications.cancelScheduledNotificationAsync(item.identifier);
    }
    if (plan.length) await channel();
    for (const [identifier, item] of desired) {
      if (since !== generation) return;
      if (existing.has(identifier)) continue;
      const content: Notifications.NotificationContentInput = { title: 'Заполните посещаемость',
          body: item.lesson ? 'Занятие закончилось. Отметьте посещения или укажите, что занятие не проведено.'
            : 'Проверьте незаполненные занятия и отметьте посещения или причину, по которой занятие не проведено.',
          sound: 'default', data: { kind: 'attendance-reminder', account,
            lessonId: item.lesson?.lessonId || '', groupId: item.lesson?.groupId || '' } };
      if (item.followUpDueAt !== undefined) {
        await scheduleFollowUp(identifier, content, CHANNEL, item.followUpDueAt);
        continue;
      }
      await Notifications.scheduleNotificationAsync({ identifier, content,
        trigger: item.daily ? { type: Notifications.SchedulableTriggerInputTypes.DAILY, channelId: CHANNEL, ...item.daily }
          : { type: Notifications.SchedulableTriggerInputTypes.DATE, channelId: CHANNEL, date: item.at! },
      });
    }
    if (since !== generation) return;
    const shown = (await Notifications.getPresentedNotificationsAsync())
      .filter(item => belongs(item.request.identifier) && item.request.content.data?.kind === 'attendance-reminder');
    if (shown.length) {
      const pending = new Set(outstandingLessons(collections, staff).map(lesson => lesson.lessonId));
      for (const item of shown) {
        if (since !== generation) return;
        const info = item.request.content.data;
        if (!info) continue;
        if (info.account !== account || !status.enabled || !status.granted ||
            (info.lessonId ? !pending.has(String(info.lessonId)) : !pending.size)) {
          await Notifications.dismissNotificationAsync(item.request.identifier);
        }
      }
    }
  });
}

export function clearAttendanceReminders(): Promise<void> {
  latest = null;
  ++generation;
  return serial(async () => {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    for (const item of scheduled) if (belongs(item.identifier)) await Notifications.cancelScheduledNotificationAsync(item.identifier);
    const displayed = await Notifications.getPresentedNotificationsAsync();
    for (const item of displayed) if (belongs(item.request.identifier)) await Notifications.dismissNotificationAsync(item.request.identifier);
    await Notifications.clearLastNotificationResponseAsync();
  });
}

export async function setAttendanceRemindersEnabled(account: string, enabled: boolean, collections: Collections, staff: Staff): Promise<void> {
  const since = generation;
  await serial(async () => {
    const stored = await preferences();
    stored[account] = enabled;
    await SecureStore.setItemAsync(PREFERENCES, JSON.stringify(stored));
  });
  if (enabled) {
    await channel();
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted && permission.canAskAgain) {
      await SecureStore.setItemAsync(ASKED, '1');
      await Notifications.requestPermissionsAsync();
    }
  }
  if (since !== generation) {
    if (latest?.account === account) await syncAttendanceReminders(account, latest.collections, latest.staff);
    return;
  }
  await syncAttendanceReminders(account, collections, staff);
}

export async function testAttendanceReminder(account: string): Promise<void> {
  const status = await attendanceReminderStatus(account);
  if (!status.granted) throw new Error('Разрешите уведомления приложения в настройках телефона.');
  await channel();
  await Notifications.scheduleNotificationAsync({ identifier: PREFIX + 'test:' + encodeURIComponent(account),
    content: { title: 'Напоминания работают', body: 'Так приложение напомнит о незаполненной посещаемости.', sound: 'default' },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, channelId: CHANNEL, seconds: 5 },
  });
}

function target(response: Notifications.NotificationResponse | null): ReminderTarget | null {
  const data = response?.notification.request.content.data;
  return data?.kind === 'attendance-reminder' && typeof data.account === 'string'
    ? { account: data.account, lessonId: typeof data.lessonId === 'string' ? data.lessonId : '', groupId: typeof data.groupId === 'string' ? data.groupId : '' } : null;
}

export function subscribeAttendanceReminderOpen(listener: (value: ReminderTarget) => void): () => void {
  let active = true;
  const subscription = Notifications.addNotificationResponseReceivedListener(response => {
    const value = target(response);
    if (active && value) listener(value);
  });
  void Notifications.getLastNotificationResponseAsync().then(response => {
    const value = target(response);
    if (active && value) listener(value);
  }).catch(() => {});
  return () => { active = false; subscription.remove(); };
}

export async function consumeAttendanceReminderOpen(): Promise<void> { await Notifications.clearLastNotificationResponseAsync(); }
