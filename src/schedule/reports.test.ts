import { describe, expect, it } from 'vitest';
import { Collections } from '../types';
import { buildMonthReport, monthLabel, reportMonths, reportText, shiftMonth } from './reports';

const at = (month: number, day: number, hour = 18) => new Date(2026, month - 1, day, hour).toISOString();
const now = new Date(2026, 9, 20, 12);
const collections: Collections = {
  points: [{ id: 1, name: 'Зал Север' }],
  groups: [{ id: 10, name: 'Младшие', pointId: 1 }, { id: 20, name: 'Старшие', pointId: 1 }],
  athletes: [{ id: 100, fullName: 'Анна' }, { id: 101, fullName: 'Борис' }, { id: 102, fullName: 'Вера' }],
  staffGrants: [{ id: '4:10', staffId: 4, staffName: 'Иван', groupId: 10 }, { id: '5:20', staffId: 5, staffName: 'Пётр', groupId: 20 }],
  membershipPeriods: [
    { id: '10:100:a', groupId: 10, athleteId: 100, startsAt: '2026-09-01', endsAt: null },
    { id: '10:101:a', groupId: 10, athleteId: 101, startsAt: '2026-09-01', endsAt: '2026-10-10' },
    { id: '10:102:a', groupId: 10, athleteId: 102, startsAt: '2026-10-12', endsAt: null },
  ],
  memberships: [{ id: '20:100', groupId: 20, athleteId: 100, active: true }],
  lessons: [
    { id: 1, groupId: 10, startsAt: at(10, 5), conductedBy: 4, conductedByName: 'Иван' },
    { id: 2, groupId: 10, startsAt: at(10, 12), conductedBy: 5, conductedByName: 'Пётр' },
    { id: 3, groupId: 10, startsAt: at(10, 14) },
    { id: 4, groupId: 10, startsAt: at(10, 26) },
    { id: 5, groupId: 10, startsAt: at(10, 7), athleteId: 100 },
    { id: 6, groupId: 20, startsAt: at(10, 6), conducted: true },
    { id: 7, groupId: 10, startsAt: at(9, 28), conductedBy: 4 },
  ],
  attendance: [
    { id: '1:100', lessonId: 1, athleteId: 100, present: true },
    { id: '1:101', lessonId: 1, athleteId: 101, present: false },
    { id: '2:100', lessonId: 2, athleteId: 100, present: true },
    { id: '2:102', lessonId: 2, athleteId: 102, present: true },
    { id: '6:100', lessonId: 6, athleteId: 100, present: false },
  ],
};

describe('month report', () => {
  const report = buildMonthReport(collections, '2026-10', { now });
  const young = report.groups.find(g => g.groupId === '10')!;

  it('exports only the chosen group and its own totals, without disclosing names in the summary', () => {
    const text = reportText(report, { groupId: '20', includeNames: false });
    expect(text).toContain('Занятий по плану: 1, проведено: 1');
    expect(text).toContain('Старшие');
    expect(text).not.toMatch(/Младшие|Анна|Борис|Вера|Пётр|Иван|Нет отметки:/);
    expect(reportText(report, { groupId: '20', includeNames: true })).toContain('Анна');
    expect(reportText(report, { groupId: '20', includeNames: true })).not.toMatch(/Младшие|Борис|в своих группах/);
    expect(reportText(report, { groupId: 'gone', includeNames: true })).toBe('');
    expect(reportText(report, { includeNames: false })).not.toMatch(/Анна|Пётр/);
  });

  it('counts planned, held, unmarked and upcoming group lessons', () => {
    expect(young).toMatchObject({ planned: 4, held: 2, unmarked: 1, upcoming: 1, individual: 1, hallName: 'Зал Север', coachNames: ['Иван'] });
    expect(report.totals).toMatchObject({ planned: 5, held: 3, unmarked: 1, substitutions: 1 });
  });

  it('marks a lesson conducted by a coach without access to the group as a substitution', () => {
    expect(young.lessons.find(l => l.lessonId === '2')).toMatchObject({ conductedBy: '5', conductedByName: 'Пётр', substitution: true });
    expect(young.lessons.find(l => l.lessonId === '1')!.substitution).toBe(false);
  });

  it('computes attendance from membership periods at the lesson date', () => {
    // Lesson 1 (Oct 5): Анна, Борис expected; lesson 2 (Oct 12): Анна, Вера (Борис left Oct 10). Lesson 3 has no marks.
    expect(young).toMatchObject({ expected: 4, present: 3, percent: 75 });
    expect(young.athletes.map(a => [a.name, a.attended, a.expected, a.percent])).toEqual([['Анна', 2, 2, 100], ['Борис', 0, 1, 0], ['Вера', 1, 1, 100]]);
  });

  it('falls back to current memberships when the server sends no periods for a group', () => {
    const old = report.groups.find(g => g.groupId === '20')!;
    expect(old).toMatchObject({ held: 1, expected: 1, present: 0, percent: 0 });
  });

  it('summarises coaches', () => {
    expect(report.coaches).toEqual([
      { staffId: '4', name: 'Иван', groupIds: ['10'], planned: 4, conducted: 1, substitutions: 0, unmarked: 1 },
      { staffId: '5', name: 'Пётр', groupIds: ['20'], planned: 1, conducted: 1, substitutions: 1, unmarked: 0 },
    ]);
  });

  it('does not claim substitutions for a coach snapshot and can show only the coach', () => {
    const own = buildMonthReport(collections, '2026-10', { now, substitutionsKnown: false, onlyStaffId: 4 });
    expect(own.groups[0].lessons.find(l => l.lessonId === '2')!.substitution).toBeNull();
    expect(own.totals.substitutions).toBe(0);
    expect(own.coaches.map(c => c.staffId)).toEqual(['4']);
  });

  it('uses the server substitution flag when present, even in a coach snapshot', () => {
    const flagged: Collections = { ...collections, lessons: collections.lessons!.map(lesson =>
      lesson.id === 2 ? { ...lesson, conductedSubstitute: false } : lesson.id === 1 ? { ...lesson, conductedSubstitute: true } : lesson) };
    const admin = buildMonthReport(flagged, '2026-10', { now }).groups.find(g => g.groupId === '10')!;
    expect(admin.lessons.find(l => l.lessonId === '1')!.substitution).toBe(true);
    expect(admin.lessons.find(l => l.lessonId === '2')!.substitution).toBe(false);
    const coach = buildMonthReport(flagged, '2026-10', { now, substitutionsKnown: false }).groups.find(g => g.groupId === '10')!;
    expect(coach.lessons.find(l => l.lessonId === '1')!.substitution).toBe(true);
    expect(coach.lessons.find(l => l.lessonId === '3')!.substitution).toBe(false);
  });

  it('falls back to grants and does not count a club leader of the same club as a substitute', () => {
    const clubs: Collections = {
      ...collections,
      points: [{ id: 1, name: 'Зал Север', clubId: 7 }, { id: 2, name: 'Зал Юг', clubId: 8 }],
      groups: [...collections.groups!, { id: 30, name: 'Чужая', pointId: 2 }],
      staffGrants: [...collections.staffGrants!,
        { id: '6:20', staffId: 6, staffName: 'Ольга', staffRole: 'club_leader', groupId: 20 },
        { id: '8:30', staffId: 8, staffName: 'Нина', staffRole: 'club_leader', groupId: 30 }],
      lessons: [
        { id: 1, groupId: 10, startsAt: at(10, 5), conductedBy: 6, conductedByName: 'Ольга' },
        { id: 2, groupId: 10, startsAt: at(10, 12), conductedBy: 8, conductedByName: 'Нина' },
        { id: 3, groupId: 10, startsAt: at(10, 14), conductedBy: 5, conductedByName: 'Пётр' },
      ],
    };
    const lessons = buildMonthReport(clubs, '2026-10', { now }).groups.find(g => g.groupId === '10')!.lessons;
    expect(lessons.map(l => [l.lessonId, l.substitution])).toEqual([['1', false], ['2', true], ['3', true]]);
  });

  it('produces shareable text', () => {
    const text = reportText(report);
    expect(text).toContain('октябрь 2026');
    expect(text).toContain('Зал Север · Младшие');
    expect(text).toContain('Анна: 2 из 2 (100%)');
    expect(text).toContain('Пётр: провёл 1, из них замен 1');
  });
});

describe('months', () => {
  it('lists months with lessons and the current month, newest first', () => {
    expect(reportMonths(collections, new Date(2026, 10, 2))).toEqual(['2026-11', '2026-10', '2026-09']);
  });
  it('shifts across years and labels in Russian', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(monthLabel('2026-10')).toBe('октябрь 2026');
  });
});
