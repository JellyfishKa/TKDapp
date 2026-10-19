import { describe, expect, it } from 'vitest';
import { commandLabel, entryStatusLabel, greeting, homeLessons, myGroups, roleLabel, selectAttendance, unassignedCount } from './model';
import type { Collections, Staff } from '../types';

const coach: Staff = { id: 5, fullName: 'Петров Пётр', role: 'coach', groupIds: [1] };
const at = (h: number, m = 0, day = 19) => new Date(2026, 9, day, h, m).toISOString();
const base: Collections = {
  groups: [{ id: 1, name: 'Младшие', pointId: 10 }, { id: 2, name: 'Старшие', pointId: 10 }],
  points: [{ id: 10, name: 'Зал на Ленина' }],
  athletes: [{ id: 7, fullName: 'Иван' }, { id: 8, fullName: 'Анна' }, { id: 9, fullName: 'Без группы' }],
  memberships: [{ id: '1:7', groupId: 1, athleteId: 7 }, { id: '1:8', groupId: 1, athleteId: 8 }, { id: '2:8', groupId: 2, athleteId: 8, active: false }],
  lessons: [
    { id: 100, groupId: 1, startsAt: at(18), endsAt: at(19, 30) },
    { id: 101, groupId: 1, startsAt: at(9), endsAt: at(10) },
    { id: 102, groupId: 2, startsAt: at(18) },
    { id: 103, groupId: 1, startsAt: at(18, 0, 21), endsAt: at(19, 0, 21) },
  ],
  attendance: [{ id: 'a', lessonId: 100, athleteId: 7, present: true }],
};

describe('home screen model', () => {
  it('shows only my groups and orders today lessons by time with states', () => {
    const { today, upcoming } = homeLessons(base, coach, [], undefined, new Date(2026, 9, 19, 18, 30));
    expect(today.map(c => c.lesson.id)).toEqual([101, 100]);
    expect(today.map(c => c.state)).toEqual(['past', 'now']);
    expect(today[1]).toMatchObject({ marked: 1, total: 2, place: { name: 'Зал на Ленина' } });
    expect(upcoming).toEqual([]);
  });
  it('counts pending (offline) attendance marks', () => {
    const outbox = [{ id: 'c', type: 'attendance.upsert', payload: { lessonId: 100, athleteId: 8, present: true } }];
    const { today } = homeLessons(base, coach, outbox, undefined, new Date(2026, 9, 19, 17, 0));
    expect(today.find(c => c.lesson.id === 100)).toMatchObject({ marked: 2, state: 'soon' });
  });
  it('offers upcoming lessons once today is over', () => {
    const { today, upcoming } = homeLessons(base, coach, [], undefined, new Date(2026, 9, 19, 21, 0));
    expect(today.every(c => c.state === 'past')).toBe(true);
    expect(upcoming.map(c => c.lesson.id)).toEqual([103]);
  });
  it('falls back to every visible group when the staff member has no granted groups', () => {
    expect(myGroups(base, { ...coach, role: 'federation_admin', groupIds: [] }).map(g => g.id)).toEqual([1, 2]);
  });
  it('counts athletes without an active group', () => {
    expect(unassignedCount(base)).toBe(1);
  });
  it('does not count inactive athletes as unassigned', () => {
    expect(unassignedCount({ ...base, athletes: [...base.athletes!, { id: 10, fullName: 'Ушёл', status: 'inactive' }] })).toBe(1);
  });
});

describe('attendance selection', () => {
  it('defaults to the first group and the lesson in progress', () => {
    const view = selectAttendance(base, [], undefined, '', '', new Date(2026, 9, 19, 18, 30));
    expect(view.selectedGroupEntity?.id).toBe(1);
    expect(view.activeLesson?.id).toBe(100);
    expect(view.roster.map(a => a.id)).toEqual([7, 8]);
  });
  it('otherwise picks the most recent started lesson, never a far future one', () => {
    expect(selectAttendance(base, [], undefined, '1', '', new Date(2026, 9, 19, 20, 0)).activeLesson?.id).toBe(100);
    expect(selectAttendance(base, [], undefined, '1', '', new Date(2026, 9, 19, 12, 0)).activeLesson?.id).toBe(101);
    expect(selectAttendance(base, [], undefined, '1', '', new Date(2026, 9, 22, 12, 0)).activeLesson?.id).toBe(103);
  });
  it('falls back to the nearest upcoming lesson when none has started', () => {
    expect(selectAttendance(base, [], undefined, '1', '', new Date(2026, 9, 19, 8, 0)).activeLesson?.id).toBe(101);
  });
  it('shows the default lesson first and the rest nearest to now', () => {
    const view = selectAttendance(base, [], undefined, '1', '', new Date(2026, 9, 19, 18, 30));
    expect(view.visibleLessons.map(l => l.id)).toEqual([100, 101, 103]);
    const evening = selectAttendance({ ...base, lessons: [...base.lessons!, { id: 104, groupId: 1, startsAt: at(18, 0, 5) }, { id: 105, groupId: 1, startsAt: 'bad' }] }, [], undefined, '1', '', new Date(2026, 9, 20, 10, 0));
    expect(evening.visibleLessons.map(l => l.id)).toEqual([100, 101, 103, 104, 105]);
  });
  it('ignores a stale lesson selection from another group', () => {
    expect(selectAttendance(base, [], undefined, '1', '102', new Date(2026, 9, 19, 18, 30)).activeLesson?.id).toBe(100);
  });
  it('hides athletes who no longer train, unless already marked present on the lesson', () => {
    const c: Collections = { ...base, athletes: [{ id: 7, fullName: 'Иван' }, { id: 8, fullName: 'Анна', status: 'inactive' }] };
    const view = selectAttendance(c, [], undefined, '1', '101', new Date(2026, 9, 19, 18, 30));
    expect(view.roster.map(a => a.id)).toEqual([7]);
    expect(view.groupRoster.map(a => a.id)).toEqual([7]);
    const marked = selectAttendance({ ...c, attendance: [{ id: 'b', lessonId: 101, athleteId: 8, present: true }] }, [], undefined, '1', '101', new Date(2026, 9, 19, 18, 30));
    expect(marked.roster.map(a => a.id)).toEqual([7, 8]);
    expect(homeLessons(c, coach, [], undefined, new Date(2026, 9, 19, 18, 30)).today.find(card => card.lesson.id === 100)).toMatchObject({ marked: 1, total: 1 });
  });
  it('uses the chosen lesson and pending marks', () => {
    const outbox = [{ id: 'c', type: 'attendance.upsert', payload: { lessonId: 100, athleteId: 7, present: false } }];
    const view = selectAttendance(base, outbox, undefined, '1', '100');
    expect(view.activeLesson?.id).toBe(100);
    expect(view.presentFor({ id: 7 })).toBe(false);
    expect(view.attendanceVersionFor({ id: 7 })?.id).toBe('a');
  });
});

describe('plain-language labels', () => {
  it('names roles, commands and entry statuses in Russian', () => {
    expect(roleLabel('club_leader')).toBe('Руководитель клуба');
    expect(commandLabel('attendance.upsert')).toBe('Отметка посещения');
    expect(commandLabel('unknown.cmd')).toBe('unknown.cmd');
    expect(entryStatusLabel('guardian_confirmed')).toBe('Родитель согласен, проверьте заявку');
    expect(greeting(new Date(2026, 9, 19, 8))).toBe('Доброе утро');
    expect(greeting(new Date(2026, 9, 19, 23, 30))).toBe('Доброй ночи');
  });
});
