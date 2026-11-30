import { beforeEach, expect, it, vi } from 'vitest';
import type { Collections, Staff } from '../types';

const h = vi.hoisted(() => ({
  values: new Map<string, string>(), scheduled: new Map<string, any>(), shown: [] as any[],
  unasked: false, granted: true, blockedChannel: false, request: vi.fn(), schedule: vi.fn(), cancel: vi.fn(), dismiss: vi.fn(),
  followUp: vi.fn(), response: null as any, listener: undefined as ((response: any) => void) | undefined,
}));
vi.mock('./scheduleFollowUp', () => ({ scheduleFollowUp: (...args: unknown[]) => h.followUp(...args) }));
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('../secureStore', () => ({
  getItemAsync: vi.fn(async (key: string) => h.values.get(key) || null),
  setItemAsync: vi.fn(async (key: string, value: string) => { h.values.set(key, value); }),
}));
vi.mock('expo-notifications', () => ({
  AndroidImportance: { NONE: 0, DEFAULT: 3 }, SchedulableTriggerInputTypes: { DAILY: 'daily', DATE: 'date', TIME_INTERVAL: 'timeInterval' },
  setNotificationHandler: vi.fn(), setNotificationChannelAsync: vi.fn(async () => {}),
  getPermissionsAsync: vi.fn(async () => ({ granted: h.granted, canAskAgain: true, status: h.unasked ? 'undetermined' : h.granted ? 'granted' : 'denied' })),
  getNotificationChannelAsync: vi.fn(async () => ({ importance: h.blockedChannel ? 0 : 3 })),
  requestPermissionsAsync: (...args: unknown[]) => h.request(...args),
  getAllScheduledNotificationsAsync: vi.fn(async () => [...h.scheduled.values()]),
  scheduleNotificationAsync: (...args: unknown[]) => h.schedule(...args),
  cancelScheduledNotificationAsync: (...args: unknown[]) => h.cancel(...args),
  getPresentedNotificationsAsync: vi.fn(async () => h.shown),
  dismissNotificationAsync: (...args: unknown[]) => h.dismiss(...args),
  clearLastNotificationResponseAsync: vi.fn(async () => {}),
  addNotificationResponseReceivedListener: vi.fn((listener: (response: any) => void) => { h.listener = listener; return { remove: vi.fn() }; }),
  getLastNotificationResponseAsync: vi.fn(async () => h.response),
}));

const staff: Staff = { id: 7, fullName: 'Тренер', role: 'coach', groupIds: [1] };
const data: Collections = { lessons: [{ id: 1, groupId: 1, startsAt: '2026-11-01T15:00:00Z', endsAt: '2026-11-01T16:00:00Z' }],
  memberships: [{ id: 1, athleteId: 10, groupId: 1, active: true }] };

beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks();
  h.values.clear(); h.scheduled.clear(); h.shown = []; h.granted = true; h.unasked = false; h.blockedChannel = false; h.response = null;
  h.followUp.mockImplementation(async (identifier: string) => { h.scheduled.set(identifier, { identifier }); return identifier; });
  h.schedule.mockImplementation(async (input: any) => { h.scheduled.set(input.identifier, input); return input.identifier; });
  h.cancel.mockImplementation(async (id: string) => { h.scheduled.delete(id); });
  h.request.mockImplementation(async () => { h.granted = true; return { granted: true }; });
});

it('keeps OS queue stable on repeated sync and removes the recurring reminder on completion', async () => {
  const api = await import('./attendanceNotifications');
  await api.syncAttendanceReminders('server|7', data, staff);
  expect(h.schedule).toHaveBeenCalledOnce();
  expect(h.schedule.mock.calls[0][0].trigger).toEqual({ type: 'daily', channelId: 'attendance-reminders', hour: 20, minute: 0 });
  await api.syncAttendanceReminders('server|7', data, staff);
  expect(h.schedule).toHaveBeenCalledOnce();
  await api.syncAttendanceReminders('server|7', { ...data, attendance: [{ id: 1, lessonId: 1, athleteId: 10, present: false }] }, staff);
  expect(h.scheduled.size).toBe(0);
  h.shown = [{ request: { identifier: 'tkd-attendance:old', content: { data: { kind: 'attendance-reminder', account: 'server|7', lessonId: '1' } } } }];
  await api.syncAttendanceReminders('server|7', { ...data, lessons: [] }, staff);
  expect(h.dismiss).toHaveBeenCalledWith('tkd-attendance:old');
});

it('offers the OS permission on first use with actual assigned training and respects refusal or opting out', async () => {
  // New Android installs already report denied even though the first prompt is available.
  h.unasked = false; h.granted = false;
  const api = await import('./attendanceNotifications');
  await api.syncAttendanceReminders('server|7', {}, staff, true);
  expect(h.request).not.toHaveBeenCalled();
  await api.syncAttendanceReminders('server|7', data, staff, true);
  expect(h.request).toHaveBeenCalledTimes(1);
  h.unasked = false; h.granted = false;
  await api.syncAttendanceReminders('server|7', data, staff, true);
  await api.setAttendanceRemindersEnabled('server|7', false, data, staff);
  h.unasked = true;
  await api.syncAttendanceReminders('server|7', data, staff, true);
  expect(h.request).toHaveBeenCalledTimes(1);
});

it('keeps an intentional test notification through a roster refresh, and clears it when disabled', async () => {
  const api = await import('./attendanceNotifications');
  await api.testAttendanceReminder('server|7');
  await api.syncAttendanceReminders('server|7', data, staff);
  expect([...h.scheduled.keys()]).toContain('tkd-attendance:test:server%7C7');
  await api.setAttendanceRemindersEnabled('server|7', false, data, staff);
  expect(h.scheduled.size).toBe(0);
});

it('programs one deferred repeating native alarm for a future lesson and removes it on cancellation', async () => {
  const api = await import('./attendanceNotifications');
  const tomorrow = new Date(Date.now() + 86400000).toISOString();
  const lessons = [{ ...data.lessons![0], startsAt: tomorrow, endsAt: tomorrow }];
  await api.syncAttendanceReminders('server|7', { ...data, lessons }, staff);
  expect(h.followUp).toHaveBeenCalledOnce();
  expect(h.scheduled.size).toBe(2);
  await api.syncAttendanceReminders('server|7', { ...data, lessons: [{ ...lessons[0], cancelled: true }] }, staff);
  expect(h.scheduled.size).toBe(0);
});

it('does not schedule when notifications or their channel are blocked', async () => {
  const api = await import('./attendanceNotifications');
  h.granted = false;
  await api.syncAttendanceReminders('server|7', data, staff);
  expect(h.schedule).not.toHaveBeenCalled();
  h.granted = true; h.blockedChannel = true;
  await api.syncAttendanceReminders('server|7', data, staff);
  expect(h.schedule).not.toHaveBeenCalled();
});

it('clears only attendance notifications on logout and clears displayed private reminders', async () => {
  const api = await import('./attendanceNotifications');
  h.scheduled.set('another-feature', { identifier: 'another-feature' });
  await api.syncAttendanceReminders('server|7', data, staff);
  h.shown = [{ request: { identifier: 'tkd-attendance:old' } }, { request: { identifier: 'another-feature' } }];
  await api.clearAttendanceReminders();
  expect([...h.scheduled.keys()]).toEqual(['another-feature']);
  expect(h.dismiss).toHaveBeenCalledExactlyOnceWith('tkd-attendance:old');
});

it('persists the disable setting per account and leaves a different account enabled', async () => {
  const api = await import('./attendanceNotifications');
  await api.setAttendanceRemindersEnabled('server|7', false, data, staff);
  await api.syncAttendanceReminders('server|7', data, staff);
  expect(h.schedule).not.toHaveBeenCalled();
  await api.syncAttendanceReminders('server|8', data, staff);
  expect(h.schedule).toHaveBeenCalledOnce();
});

it('uses the newest loaded roster if sync finishes while the OS permission prompt is open', async () => {
  const api = await import('./attendanceNotifications');
  h.granted = false;
  await api.syncAttendanceReminders('server|7', data, staff);
  let release!: () => void;
  h.request.mockImplementationOnce(() => new Promise(resolve => { release = () => { h.granted = true; resolve({ granted: true }); }; }));
  const enable = api.setAttendanceRemindersEnabled('server|7', true, data, staff);
  await vi.waitFor(() => expect(h.request).toHaveBeenCalledOnce());
  const complete = { ...data, attendance: [{ id: 1, lessonId: 1, athleteId: 10, present: false }] };
  await api.syncAttendanceReminders('server|7', complete, staff);
  release(); await enable;
  expect(h.scheduled.size).toBe(0);
});

it('does not restore old-account reminders when permission returns after logout', async () => {
  const api = await import('./attendanceNotifications');
  h.granted = false;
  let release!: () => void;
  h.request.mockImplementationOnce(() => new Promise(resolve => { release = () => { h.granted = true; resolve({ granted: true }); }; }));
  const enable = api.setAttendanceRemindersEnabled('server|7', true, data, staff);
  await vi.waitFor(() => expect(h.request).toHaveBeenCalledOnce());
  await api.clearAttendanceReminders();
  release(); await enable;
  expect(h.schedule).not.toHaveBeenCalled();
});
