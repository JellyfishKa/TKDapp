import { describe, expect, it } from 'vitest';
import { projectPending } from '../offlineQueue';
import type { Collections } from '../types';
import { localDateTime } from '../ui/timePick';
import { buildLessonUpdate, isManualLesson, lessonCoachOptions, lessonEditBlocker, lessonEditFormOf, lessonMinutes, lessonTimeLocked } from './lessonEdit';

// «Изменить занятие» for a lesson added by hand (lesson.update, TKDsite migration 040). Demo data only.
const start = new Date(2026, 9, 28, 18, 0);
const lesson = { id: 5, groupId: 101, kind: 'group', scheduleId: null, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 60 * 60000).toISOString(), version: 1 };
const collections: Collections = {
  points: [{ id: 11, clubId: 1, name: 'Зал 1' }, { id: 21, clubId: 2, name: 'Зал 2' }],
  groups: [{ id: 101, pointId: 11, name: 'Дети' }, { id: 102, pointId: 11, name: 'Юниоры' }, { id: 201, pointId: 21, name: 'Чужая' }],
  staffGrants: [{ id: '20:102', staffId: 20, staffName: 'Тренер Демо', groupId: 102 }, { id: '30:201', staffId: 30, staffName: 'Чужой Тренер', groupId: 201 }],
  lessons: [lesson],
};

describe('which lessons can be edited', () => {
  it('only a lesson added by hand that is neither cancelled nor conducted', () => {
    expect(isManualLesson(lesson)).toBe(true);
    expect(isManualLesson({ ...lesson, schedule_id: 8 })).toBe(false);
    expect(lessonEditBlocker(lesson)).toBeNull();
    expect(lessonEditBlocker({ ...lesson, scheduleId: 8 })).toMatch(/из расписания/);
    expect(lessonEditBlocker({ ...lesson, cancelledAt: '2026-10-27T10:00:00Z' })).toMatch(/отменено/);
    expect(lessonEditBlocker({ ...lesson, conductedBy: 12 })).toMatch(/проведено/);
  });
  it('marks fix the time', () => {
    expect(lessonTimeLocked(lesson, [])).toBe(false);
    expect(lessonTimeLocked(lesson, [{ id: 1, lessonId: 5, athleteId: 3, present: true }])).toBe(true);
  });
});

describe('lesson.update', () => {
  it('the form starts from the lesson', () => {
    expect(lessonEditFormOf(lesson)).toEqual({ day: '28.10.2026', clock: '18:00', minutes: 60, coachId: '', note: '' });
    expect(lessonMinutes({ id: 1, startsAt: 'x' })).toBe(60);
  });
  it('sends only what changed: a new time moves start and end together', () => {
    const draft = buildLessonUpdate(lesson, { ...lessonEditFormOf(lesson), clock: '19:30', minutes: 90 });
    const startsAt = localDateTime('2026-10-28', '19:30')!;
    expect(draft).toEqual({ ok: true, type: 'lesson.update', entity: lesson,
      payload: { lessonId: 5, startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + 90 * 60000).toISOString() } });
    expect(buildLessonUpdate(lesson, { ...lessonEditFormOf(lesson), coachId: '20', note: '  Спарринги ' })).toMatchObject({ payload: { lessonId: 5, coachId: 20, note: 'Спарринги' } });
    expect(buildLessonUpdate({ ...lesson, coachId: 20 }, { ...lessonEditFormOf(lesson), coachId: '' })).toMatchObject({ payload: { lessonId: 5, coachId: null } });
  });
  it('refusals', () => {
    expect(buildLessonUpdate(lesson, lessonEditFormOf(lesson))).toEqual({ ok: false, error: 'Ничего не изменилось.' });
    expect(buildLessonUpdate(lesson, { ...lessonEditFormOf(lesson), day: '31.02.2026' }).ok).toBe(false);
    expect(buildLessonUpdate(lesson, { ...lessonEditFormOf(lesson), minutes: 3 }).ok).toBe(false);
    expect(buildLessonUpdate(lesson, { ...lessonEditFormOf(lesson), note: 'x'.repeat(501) }).ok).toBe(false);
    expect(buildLessonUpdate(lesson, { ...lessonEditFormOf(lesson), clock: '19:00' }, [{ id: 1, lessonId: 5 }]))
      .toEqual({ ok: false, error: 'На занятии уже отмечено посещение: время изменить нельзя.' });
    expect(buildLessonUpdate(lesson, { ...lessonEditFormOf(lesson), note: 'Можно' }, [{ id: 1, lessonId: 5 }]).ok).toBe(true);
    expect(buildLessonUpdate({ ...lesson, scheduleId: 3 }, { ...lessonEditFormOf(lesson), note: 'x' }).ok).toBe(false);
    // Another group lesson at the new start (the server refuses it too); another group or an individual lesson is fine.
    const other = { id: 9, groupId: 101, kind: 'group', startsAt: localDateTime('2026-10-28', '19:30')!.toISOString() };
    expect(buildLessonUpdate(lesson, { ...lessonEditFormOf(lesson), clock: '19:30' }, [], [lesson, other])).toEqual({ ok: false, error: 'В это время у группы уже есть занятие.' });
    expect(buildLessonUpdate(lesson, { ...lessonEditFormOf(lesson), clock: '19:30' }, [], [lesson, { ...other, groupId: 102 }]).ok).toBe(true);
    expect(buildLessonUpdate(lesson, { ...lessonEditFormOf(lesson), clock: '19:30' }, [], [lesson, { ...other, kind: 'individual', athleteId: 5 }]).ok).toBe(true);
  });
  it('coaches of the lesson\'s club; the signed-in person only when he works in that club (server rule)', () => {
    const withClubs = { ...collections, clubs: [{ id: 1, name: 'Клуб' }] };
    expect(lessonCoachOptions(withClubs, lesson, { id: 12, fullName: 'Я Руководитель', role: 'club_leader', groupIds: [] })).toEqual([
      { id: '20', name: 'Тренер Демо' }, { id: '12', name: 'Я Руководитель' },
    ]);
    // An administrator without a grant or assignment in the club cannot be the planned coach (the server refuses it).
    expect(lessonCoachOptions(collections, lesson, { id: 1, fullName: 'Админ', role: 'federation_admin', groupIds: [] }).map(option => option.id)).toEqual(['20']);
    expect(lessonCoachOptions(collections, lesson, { id: 13, fullName: 'Тренер Сам', role: 'coach', groupIds: [101] }).map(option => option.id)).toEqual(['20', '13']);
    expect(lessonCoachOptions(collections, lesson, { id: 14, fullName: 'Чужой', role: 'coach', groupIds: [201] }).map(option => option.id)).toEqual(['20']);
    expect(lessonCoachOptions(collections, { ...lesson, coachId: 99, coachName: 'Бывший Тренер' }).map(option => option.id)).toEqual(['99', '20']);
  });
  it('offline projection: new time, coach name and note at once', () => {
    const startsAt = localDateTime('2026-10-28', '19:00')!.toISOString();
    const projected = projectPending(collections, [{ id: 'u1', type: 'lesson.update', entityId: 5, baseVersion: 1, payload: { lessonId: 5, startsAt, coachId: 20, note: 'Лапы' } }]);
    expect(projected.lessons![0]).toMatchObject({ startsAt, endsAt: lesson.endsAt, coachId: 20, coachName: 'Тренер Демо', note: 'Лапы', pendingSync: true });
    const cleared = projectPending({ ...collections, lessons: [{ ...lesson, coachId: 20, coachName: 'Тренер Демо', note: 'Было' }] },
      [{ id: 'u2', type: 'lesson.update', payload: { lessonId: 5, coachId: null, note: '' } }]);
    expect(cleared.lessons![0]).toMatchObject({ coachId: null, coachName: null, note: null });
  });
});
