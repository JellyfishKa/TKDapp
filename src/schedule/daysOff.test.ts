import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectPending } from '../offlineQueue';
import { lessonTallies } from '../lessonRules';
import { Collections, Command, Staff } from '../types';
import { activeDaysOff, cancelBlocker, cancelledLessonLabel, cancelledText, cancelReason, canEditDayOff, dayOffClubLabel, dayOffCovers, dayOffError, dayOffRange, isCancelled, lessonsToCancel } from './daysOff';
import { buildMonthReport, reportText } from './reports';

const at = (month: number, day: number, hour = 18) => new Date(2026, month - 1, day, hour).toISOString();
const coach: Staff = { id: 4, fullName: 'Иван Тренер', role: 'coach', groupIds: [10] };
const command = (type: string, payload: Record<string, unknown>, id = `${type}-1`): Command => ({ id, type, payload });
const base = (): Collections => ({
  clubs: [{ id: 3, name: 'Клуб Север' }, { id: 4, name: 'Клуб Юг' }],
  points: [{ id: 1, clubId: 3, name: 'Зал Север' }, { id: 2, clubId: 4, name: 'Зал Юг' }],
  groups: [{ id: 10, name: 'Младшие', pointId: 1 }, { id: 20, name: 'Старшие', pointId: 2 }],
  lessons: [
    { id: 1, groupId: 10, startsAt: at(12, 31), version: 1 },
    { id: 2, groupId: 10, startsAt: at(1 + 12, 2), version: 1 },
    { id: 3, groupId: 20, startsAt: at(12, 31), version: 1 },
    { id: 4, groupId: 10, startsAt: at(12, 30), conductedBy: 4, version: 2 },
    { id: 5, groupId: 10, startsAt: at(12, 31, 10), version: 1 },
  ],
  attendance: [{ id: '5:100', lessonId: 5, athleteId: 100, present: false }],
  daysOff: [],
});

describe('lesson cancel rules', () => {
  it('builds the reason from a preset or the typed text for «Другое»', () => {
    expect(cancelReason('holiday', '')).toBe('Праздник');
    expect(cancelReason('coach-ill', 'x')).toBe('Болезнь тренера');
    expect(cancelReason('hall-closed', '')).toBe('Зал закрыт');
    expect(cancelReason('other', ' ')).toBe('');
    expect(cancelReason('other', '  Соревнования в зале ')).toBe('Соревнования в зале');
    expect(cancelReason('', 'текст')).toBe('');
  });

  it('refuses conducted lessons, lessons with marks (also absent ones) and cancelled lessons like the server', () => {
    const c = base();
    expect(cancelBlocker(c.lessons![0], c.attendance)).toBeNull();
    expect(cancelBlocker(c.lessons![3], c.attendance)).toBe('Занятие уже проведено: отменить его нельзя');
    expect(cancelBlocker(c.lessons![4], c.attendance)).toBe('На занятии уже отмечено посещение: отменить его нельзя');
    expect(cancelBlocker({ id: 9, cancelledAt: '2026-10-01T10:00:00Z' }, [])).toBe('Занятие уже отменено');
  });

  it('reads the server row and the pending flags', () => {
    expect(isCancelled({ id: 1, cancelledAt: '2026-10-01T10:00:00Z' })).toBe(true);
    expect(isCancelled({ id: 1, cancelledAt: null })).toBe(false);
    expect(isCancelled({ id: 1, cancelled: true })).toBe(true);
    // A pending restore wins over the stale server value.
    expect(isCancelled({ id: 1, cancelledAt: '2026-10-01T10:00:00Z', cancelled: false })).toBe(false);
    expect(cancelledText({ id: 1, cancelReason: 'Праздник', cancelledByName: 'Иван Тренер' })).toBe('Отменено: Праздник (Иван Тренер)');
  });
});

describe('offline projection of lesson.cancel / lesson.restore', () => {
  it('shows the lesson cancelled with the reason and the actor at once, and restored again', () => {
    const cancelled = projectPending(base(), [command('lesson.cancel', { lessonId: 1, reason: 'Праздник' })], () => null, coach);
    expect(cancelled.lessons![0]).toMatchObject({ id: 1, cancelled: true, cancelReason: 'Праздник', cancelledBy: 4, cancelledByName: 'Иван Тренер', cancelPending: true });
    expect(isCancelled(cancelled.lessons![0])).toBe(true);
    expect(cancelled.lessons!.slice(1).every(lesson => !isCancelled(lesson))).toBe(true);
    const restored = projectPending({ ...base(), lessons: [{ ...base().lessons![0], cancelledAt: '2026-10-01T10:00:00Z', cancelReason: 'Праздник' }] },
      [command('lesson.restore', { lessonId: 1 })], () => null, coach);
    expect(restored.lessons![0]).toMatchObject({ cancelled: false, cancelledAt: null, cancelReason: null });
    expect(isCancelled(restored.lessons![0])).toBe(false);
  });

  it('follows a lesson created offline through its local id', () => {
    const local = { ...base(), lessons: [...base().lessons!, { id: 'local:abc', groupId: 10, startsAt: at(11, 3), version: 0 }] };
    const projected = projectPending(local, [command('lesson.cancel', { lessonId: 'local:abc', reason: 'Зал закрыт' })], () => null, coach);
    expect(isCancelled(projected.lessons!.find(lesson => lesson.id === 'local:abc')!)).toBe(true);
  });
});

describe('days off', () => {
  // Day offs cancel only lessons that have not started yet: the fixtures (31.12.2026 – 02.01.2027) are in the future.
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 9, 20, 12)); });
  afterEach(() => { vi.useRealTimers(); });
  const wide ={ id: 40, clubId: null, dateFrom: '2026-12-31', dateTo: '2027-01-08', title: 'Новогодние каникулы', archivedAt: null, version: 1 };
  const north = { ...wide, id: 41, clubId: 3, title: 'Каникулы Север' };

  it('covers lessons by local date and club; federation-wide covers every club', () => {
    const c = base();
    expect(c.lessons!.map(lesson => dayOffCovers(c, wide, lesson))).toEqual([true, true, true, false, true]);
    expect(c.lessons!.map(lesson => dayOffCovers(c, north, lesson))).toEqual([true, true, false, false, true]);
    // Not conducted, without marks, not cancelled yet.
    expect(lessonsToCancel(c, wide).map(lesson => lesson.id)).toEqual([1, 2, 3]);
  });

  it('never cancels a lesson that has already started (it may have been held offline), like the server', () => {
    const c = base();
    // 31.12 at 19:00: lessons 1 and 3 (31.12, 18:00) have started; lesson 2 (02.01) has not.
    expect(lessonsToCancel(c, wide, Date.parse(at(12, 31, 19))).map(lesson => lesson.id)).toEqual([2]);
    expect(lessonsToCancel(c, wide, Date.parse(at(12, 31, 17))).map(lesson => lesson.id)).toEqual([1, 2, 3]);
  });

  it('dayoff.create offline leaves lessons that have already started alone', () => {
    vi.setSystemTime(new Date(at(12, 31, 19)));
    const projected = projectPending(base(), [command('dayoff.create', { clubId: null, dateFrom: '2026-12-31', dateTo: '2027-01-08', title: 'Каникулы' }, 'c2')], () => null, coach);
    expect(projected.lessons!.filter(isCancelled).map(lesson => lesson.id)).toEqual([2]);
  });

  it('validates the form like the server', () => {
    expect(dayOffError({ dateFrom: '2026-12-31', dateTo: '2027-01-08', title: 'Каникулы' })).toBe('');
    expect(dayOffError({ dateFrom: '2026-12-31', dateTo: '2026-12-30', title: 'Каникулы' })).toMatch(/последний не раньше первого/);
    expect(dayOffError({ dateFrom: '2026-02-30', dateTo: '2026-03-01', title: 'Каникулы' })).toMatch(/первый и последний/);
    expect(dayOffError({ dateFrom: '2026-01-01', dateTo: '2027-06-01', title: 'Каникулы' })).toBe('Выходные не могут быть длиннее года');
    expect(dayOffError({ dateFrom: '2026-12-31', dateTo: '2026-12-31', title: ' ' })).toMatch(/Укажите название/);
  });

  it('labels, ranges and who may edit', () => {
    const c = base();
    expect(dayOffClubLabel(c, wide)).toBe('Вся федерация');
    expect(dayOffClubLabel(c, north)).toBe('Клуб Север');
    expect(dayOffRange(wide)).toBe('31.12.2026 – 08.01.2027');
    expect(dayOffRange({ ...wide, dateTo: '2026-12-31' })).toBe('31.12.2026');
    expect(canEditDayOff('federation_admin', wide)).toBe(true);
    expect(canEditDayOff('club_leader', wide)).toBe(false);
    expect(canEditDayOff('club_leader', north)).toBe(true);
    expect(canEditDayOff('coach', north)).toBe(false);
    expect(canEditDayOff('federation_admin', { ...north, id: 'local:x', pendingSync: true })).toBe(false);
    expect(activeDaysOff({ daysOff: [north, { ...wide, archivedAt: '2026-10-01' }] }).map(row => row.id)).toEqual([41]);
  });

  it('dayoff.create offline adds the day off and cancels its lessons with the title', () => {
    const projected = projectPending(base(), [command('dayoff.create', { clubId: 3, dateFrom: '2026-12-31', dateTo: '2027-01-08', title: 'Каникулы Север' }, 'c1')], () => null, coach);
    expect(projected.daysOff).toEqual([expect.objectContaining({ id: 'local:c1', clubId: 3, title: 'Каникулы Север', pendingSync: true })]);
    expect(projected.lessons!.filter(isCancelled).map(lesson => [lesson.id, lesson.cancelReason])).toEqual([[1, 'Каникулы Север'], [2, 'Каникулы Север']]);
  });

  it('dayoff.archive offline restores the lessons it cancelled; another day off keeps its own', () => {
    const c = base();
    c.daysOff = [north, { ...wide, id: 42, dateFrom: '2027-01-01', dateTo: '2027-01-02', title: 'Новый год' }];
    c.lessons = c.lessons!.map(lesson => [1, 2].includes(Number(lesson.id)) ? { ...lesson, cancelledAt: '2026-10-20T10:00:00Z', cancelReason: 'Каникулы Север' }
      : lesson.id === 3 ? { ...lesson, cancelledAt: '2026-10-19T10:00:00Z', cancelReason: 'Болезнь тренера' } : lesson);
    const projected = projectPending(c, [command('dayoff.archive', { dayOffId: 41 })], () => null, coach);
    expect(projected.daysOff!.find(row => row.id === 41)).toMatchObject({ archivedAt: 'pending', pendingSync: true });
    const state = Object.fromEntries(projected.lessons!.map(lesson => [lesson.id, isCancelled(lesson) ? lesson.cancelReason : 'идёт']));
    // Lesson 1 (31.12) comes back; lesson 2 (02.01) is inside «Новый год», lesson 3 was cancelled by hand.
    expect(state).toEqual({ 1: 'идёт', 2: 'Новый год', 3: 'Болезнь тренера', 4: 'идёт', 5: 'идёт' });
  });

  it('0.8.2: dayoff.archive / dayoff.update offline keep past holiday lessons cancelled, like the server', () => {
    vi.setSystemTime(new Date(2027, 0, 3, 12)); // 03.01.2027: lessons 1 and 3 (31.12) and 2 (02.01) have passed
    const c = base();
    c.daysOff = [wide];
    c.lessons = c.lessons!.map(lesson => [1, 2, 3].includes(Number(lesson.id)) ? { ...lesson, cancelledAt: '2026-10-20T10:00:00Z', cancelReason: 'Новогодние каникулы' } : lesson);
    for (const cmd of [command('dayoff.archive', { dayOffId: 40 }), command('dayoff.update', { dayOffId: 40, dateFrom: '2026-12-31', dateTo: '2027-01-08', title: 'Новогодние каникулы' })]) {
      const projected = projectPending(c, [cmd], () => null, coach);
      expect(projected.lessons!.filter(isCancelled).map(lesson => lesson.id)).toEqual([1, 2, 3]);
    }
  });

  it('dayoff.update offline moves the cancellations to the new range and title', () => {
    const c = base();
    c.daysOff = [north];
    c.lessons = c.lessons!.map(lesson => [1, 2].includes(Number(lesson.id)) ? { ...lesson, cancelledAt: '2026-10-20T10:00:00Z', cancelReason: 'Каникулы Север' } : lesson);
    const projected = projectPending(c, [command('dayoff.update', { dayOffId: 41, dateFrom: '2027-01-01', dateTo: '2027-01-08', title: 'Зимние каникулы' })], () => null, coach);
    expect(projected.daysOff![0]).toMatchObject({ dateFrom: '2027-01-01', title: 'Зимние каникулы', pendingSync: true });
    expect(projected.lessons!.filter(isCancelled).map(lesson => [lesson.id, lesson.cancelReason])).toEqual([[2, 'Зимние каникулы']]);
  });
});

describe('statistics leave cancelled lessons out', () => {
  const now = new Date(2026, 9, 20, 12);
  const collections: Collections = {
    points: [{ id: 1, name: 'Зал Север' }],
    groups: [{ id: 10, name: 'Младшие', pointId: 1 }],
    athletes: [{ id: 100, fullName: 'Анна' }],
    memberships: [{ id: '10:100', groupId: 10, athleteId: 100, active: true }],
    staffGrants: [{ id: '4:10', staffId: 4, staffName: 'Иван', groupId: 10 }],
    lessons: [
      { id: 1, groupId: 10, startsAt: at(10, 5), conductedBy: 4, conductedByName: 'Иван' },
      { id: 2, groupId: 10, startsAt: at(10, 7), cancelledAt: '2026-10-06T10:00:00Z', cancelReason: 'Праздник' },
      { id: 3, groupId: 10, startsAt: at(10, 9), cancelled: true, cancelReason: 'Зал закрыт' },
      { id: 4, groupId: 10, startsAt: at(10, 12) },
      { id: 5, groupId: 10, startsAt: at(10, 14), athleteId: 100, cancelledAt: '2026-10-13T10:00:00Z' },
    ],
    attendance: [{ id: '1:100', lessonId: 1, athleteId: 100, present: true }],
  };

  it('the month report counts cancelled group lessons apart and never as planned or unmarked', () => {
    const report = buildMonthReport(collections, '2026-10', { now });
    const group = report.groups[0];
    expect(group).toMatchObject({ planned: 2, held: 1, unmarked: 1, cancelled: 2, individual: 0, expected: 1, present: 1, percent: 100 });
    expect(group.lessons.map(line => line.lessonId)).toEqual(['1', '2', '3', '4']);
    expect(report.totals).toMatchObject({ planned: 2, cancelled: 2, unmarked: 1 });
    expect(report.coaches[0]).toMatchObject({ planned: 2, unmarked: 1 });
    expect(reportText(report)).toContain('отменено: 2');
    expect(reportText(report)).toContain('отменено 2');
  });

  it('a month without cancellations says nothing about them', () => {
    const plain = buildMonthReport({ ...collections, lessons: collections.lessons!.filter(lesson => lesson.id === 1) }, '2026-10', { now });
    expect(plain.totals.cancelled).toBe(0);
    expect(reportText(plain)).not.toContain('отменено');
  });

  it('a cancelled lesson with a mark (e.g. a pending tap) does not count as held for the athlete card', () => {
    const tallies = lessonTallies({ ...collections, attendance: [...collections.attendance!, { id: '2:100', lessonId: 2, athleteId: 100, present: true }] }, now);
    expect(tallies.map(tally => tally.lesson.id)).toEqual([1]);
  });
});


it('labels a past cancelled lesson as not held and retains its reason and actor', () => {
  const past = { id: 1, startsAt: '2026-11-01T10:00:00Z', endsAt: '2026-11-01T11:00:00Z', cancelReason: 'Болезнь тренера', cancelledByName: 'Тренер' };
  const now = new Date('2026-11-01T12:00:00Z');
  expect(cancelledLessonLabel(past, now)).toBe('Не проведено');
  expect(cancelledText(past, now)).toBe('Не проведено: Болезнь тренера (Тренер)');
  expect(cancelledLessonLabel({ ...past, endsAt: '2026-11-01T13:00:00Z' }, now)).toBe('Отменено');
});
