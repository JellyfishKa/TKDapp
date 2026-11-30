import { describe, expect, it } from 'vitest';
import { expectedLessonAthleteIds, isConducted, lessonTookPlace, markedLessonIds, nextFullHour, usualLessonMinutes } from './lessonRules';

describe('lesson "took place" rule', () => {
  const now = Date.parse('2026-10-19T12:00:00Z');
  const marked = markedLessonIds([{ id: 'a', lessonId: 2, athleteId: 7, present: false }, { id: 'b', lessonId: null, athleteId: 7 }]);

  it('collects lessons with any mark, present or absent', () => {
    expect([...marked]).toEqual(['2']);
  });
  it('treats a conducted flag or a conductedBy as conducted', () => {
    expect(isConducted({ id: 1, conducted: true })).toBe(true);
    expect(isConducted({ id: 1, conductedBy: 5 })).toBe(true);
    expect(isConducted({ id: 1, conductedBy: '' })).toBe(false);
    expect(isConducted({ id: 1, conductedBy: null, conducted: false })).toBe(false);
  });
  it('counts only started lessons that were conducted or have marks', () => {
    expect(lessonTookPlace({ id: 1, startsAt: '2026-10-18T12:00:00Z', conducted: true }, marked, now)).toBe(true);
    expect(lessonTookPlace({ id: 2, startsAt: '2026-10-18T12:00:00Z' }, marked, now)).toBe(true);
    expect(lessonTookPlace({ id: 3, startsAt: '2026-10-18T12:00:00Z' }, marked, now)).toBe(false);
    expect(lessonTookPlace({ id: 2, startsAt: '2026-10-20T12:00:00Z' }, marked, now)).toBe(false);
    expect(lessonTookPlace({ id: 1, startsAt: 'garbage', conducted: true }, marked, now)).toBe(false);
    expect(lessonTookPlace({ id: 1, startsAt: '2026-10-19T12:00:00Z', conducted: true }, marked, new Date(now))).toBe(true);
  });
});

describe('0.8.5: manual lesson form defaults', () => {
  it('uses the most common length of the group\'s live schedule slots, 60 without any', () => {
    const collections = { schedules: [
      { id: 1, groupId: 7, durationMinutes: 90 }, { id: 2, groupId: 7, durationMinutes: 90 }, { id: 3, groupId: 7, durationMinutes: 60 },
      { id: 4, groupId: 7, durationMinutes: 45, archivedAt: '2026-09-01' }, { id: 5, groupId: 7, durationMinutes: 45, active: false },
      { id: 6, groupId: 7, durationMinutes: 45 }, { id: 7, groupId: 8, durationMinutes: 120 }, { id: 8, groupId: 9, durationMinutes: 'abc' },
    ] };
    expect(usualLessonMinutes(collections, 7)).toBe(90);
    expect(usualLessonMinutes(collections, '8')).toBe(120);
    expect(usualLessonMinutes(collections, 9)).toBe(60);
    expect(usualLessonMinutes({}, undefined)).toBe(60);
  });
  it('starts at the next full hour, today', () => {
    expect(nextFullHour(new Date(2026, 9, 24, 17, 5))).toEqual(new Date(2026, 9, 24, 18, 0));
    expect(nextFullHour(new Date(2026, 9, 24, 17, 0))).toEqual(new Date(2026, 9, 24, 18, 0));
  });
});


it('calculates expected members for an unmarked lesson without treating guests as group members', () => {
  const c = {
    memberships: [{ id: 1, groupId: 2, athleteId: 3, active: true }, { id: 2, groupId: 2, athleteId: 4, active: true }],
    membershipPeriods: [{ id: 'new', groupId: 2, athleteId: 3, startsAt: '2026-12-01', endsAt: null }],
    attendance: [{ id: 1, lessonId: 7, athleteId: 8, present: false }, { id: 2, lessonId: 7, athleteId: 9, present: true, guest: true }],
  };
  expect([...expectedLessonAthleteIds(c, { id: 7, groupId: 2, startsAt: new Date(2026, 10, 30, 18).toISOString() })]).toEqual(['4', '8']);
});
