import { describe, expect, it } from 'vitest';
import type { Collections, Entity, Staff } from '../types';
import { attendanceReminderPlan, MAX_REMINDERS, outstandingLessons, reminderLessons } from './attendanceReminderRules';

const staff: Staff = { id: 7, fullName: 'Тренер', role: 'coach', groupIds: [1] };
const now = new Date(2026, 10, 30, 12).getTime();
const lesson = (id: number, day = 29, hour = 18, extra = {}): Entity => ({ id, groupId: 1,
  startsAt: new Date(2026, 10, day, hour).toISOString(), endsAt: new Date(2026, 10, day, hour + 1).toISOString(), ...extra });
const base: Collections = { lessons: [lesson(1)],
  athletes: [{ id: 10 }, { id: 11 }],
  memberships: [{ id: 1, groupId: 1, athleteId: 10, active: true }, { id: 2, groupId: 1, athleteId: 11, active: true }],
};

describe('attendance reminder planning', () => {
  it('keeps absent marks distinct from missing marks and resolves a fully marked lesson', () => {
    const data = { ...base, attendance: [{ id: 1, lessonId: 1, athleteId: 10, present: false }] };
    expect(outstandingLessons(data, staff, now)).toMatchObject([{ lessonId: '1', missing: 1, needsDecision: false }]);
    data.attendance.push({ id: 2, lessonId: 1, athleteId: 11, present: true });
    expect(outstandingLessons(data, staff, now)).toEqual([]);
  });

  it('reminds conducted lessons with unfinished attendance and ignores cancelled lessons', () => {
    expect(outstandingLessons({ ...base, lessons: [lesson(1, 29, 18, { conductedBy: 7 })] }, staff, now)[0].missing).toBe(2);
    expect(outstandingLessons({ ...base, lessons: [lesson(1, 29, 18, { cancelledAt: '2026-11-29' })] }, staff, now)).toEqual([]);
  });

  it('uses membership at lesson time, including former members and excluding later joiners', () => {
    const data = { ...base, membershipPeriods: [
      { id: 1, athleteId: 10, groupId: 1, startsAt: '2026-11-01', endsAt: '2026-11-29' },
      { id: 2, athleteId: 11, groupId: 1, startsAt: '2026-11-30' },
    ], memberships: [{ id: 2, groupId: 1, athleteId: 11, active: true }],
    attendance: [{ id: 1, lessonId: 1, athleteId: 10, present: false }] };
    expect(reminderLessons(data, staff)).toEqual([]);
  });

  it('requires a decision for untouched lessons even if no athletes were loaded', () => {
    const data = { lessons: [lesson(1)] };
    expect(outstandingLessons(data, staff, now)[0]).toMatchObject({ missing: 0, needsDecision: true });
  });

  it('scopes reminders to assigned coach and substitutions', () => {
    const data = { ...base, lessons: [lesson(1, 29, 18, { coachId: 8 }), lesson(2, 29, 18, { coachId: 8, conductedBy: 7 }),
      lesson(3, 29, 18, { groupId: 2 })] };
    expect(outstandingLessons(data, staff, now).map(row => row.lessonId)).toEqual(['2']);
    expect(outstandingLessons(base, { ...staff, role: 'federation_admin' }, now)).toEqual([]);
  });

  it('ignores guest marks for completing the regular roster', () => {
    const data = { ...base, attendance: [{ id: 1, lessonId: 1, athleteId: 10, guest: true, present: true }] };
    expect(outstandingLessons(data, staff, now)[0].missing).toBe(2);
  });

  it('reminds the actual substitute rather than both assigned coaches', () => {
    const data = { ...base, lessons: [lesson(1, 29, 18, { conductedBy: 9, coachId: 7 })] };
    expect(outstandingLessons(data, staff, now)).toEqual([]);
    expect(outstandingLessons(data, { ...staff, id: 9, groupIds: [] }, now)).toHaveLength(1);
  });
  it('sets first notification 15 minutes after end, never before', () => {
    const data = { ...base, lessons: [lesson(1, 30, 12)] };
    expect(outstandingLessons(data, staff, now)).toEqual([]);
    const first = attendanceReminderPlan(data, staff, now).find(item => item.lesson);
    expect(first?.at).toBe(new Date(2026, 10, 30, 13, 15).getTime());
  });

  it('begins daily follow-up on the next calendar day even for late evening lessons', () => {
    const data = { ...base, lessons: [lesson(1, 30, 22)] };
    const summaries = attendanceReminderPlan(data, staff, now).filter(item => !item.lesson);
    expect(summaries[0].at).toBe(new Date(2026, 11, 1, 20).getTime());
    expect(summaries.every(item => item.daily === undefined)).toBe(true);
  });

  it('avoids a second reminder on the same day even when reopened after the first one', () => {
    const data = { ...base, lessons: [lesson(1, 30, 12)] };
    const afterLesson = new Date(2026, 10, 30, 14).getTime();
    const plan = attendanceReminderPlan(data, staff, afterLesson, true);
    expect(plan).toEqual([{ key: 'follow-up:' + new Date(2026, 10, 30, 13, 15).getTime(),
      at: new Date(2026, 11, 1, 20).getTime(), followUpDueAt: new Date(2026, 10, 30, 13, 15).getTime() }]);
  });

  it('keeps one indefinite daily summary for existing backlog and cancels it when complete', () => {
    expect(attendanceReminderPlan(base, staff, now)).toEqual([{ key: 'daily', daily: { hour: 20, minute: 0 } }]);
    const complete = { ...base, lessons: [lesson(1, 29, 18, { cancelled: true })] };
    expect(attendanceReminderPlan(complete, staff, now)).toEqual([]);
  });

  it('bounds OS queue while retaining summary reminders on busy schedules', () => {
    const data = { ...base, lessons: Array.from({ length: 100 }, (_, i) => lesson(i + 1, 30 + Math.floor(i / 10), 13 + i % 10)) };
    const plan = attendanceReminderPlan(data, staff, now);
    expect(plan.length).toBeLessThanOrEqual(MAX_REMINDERS);
    expect(plan.some(item => item.key.startsWith('summary:'))).toBe(true);
  });
});
