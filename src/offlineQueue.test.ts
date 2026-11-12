import { describe, expect, it } from 'vitest';
import { attendanceKey, canonicalLessonId, localIdFor, pendingAttendanceFor, projectPending, resolveReferences, supersededAttendanceIds } from './offlineQueue';
import type { Command } from './types';

const event: Command = {
  id: '8cf2534f-53ce-430a-a81a-1667bde3283e', type: 'event.create',
  payload: { type: 'competition', clubId: 3, title: 'Кубок', startsOn: '2027-03-01', endsOn: '2027-03-02' },
};
const entry: Command = {
  id: 'e8f6e0d3-23b5-44ed-a319-20973f2e80a5', type: 'event.entry.create',
  payload: { eventId: localIdFor(event.id), athleteId: 17 },
};

describe('offline competition queue', () => {
  it('shows a new tournament and its athlete before they reach the server', () => {
    const original = { events: [{ id: 2, title: 'Старый кубок' }] };
    const projected = projectPending(original, [event, entry]);
    expect(projected.events).toHaveLength(2);
    expect(projected.events?.[1]).toMatchObject({ id: localIdFor(event.id), title: 'Кубок', pendingSync: true });
    expect(projected.eventEntries?.[0]).toMatchObject({ eventId: localIdFor(event.id), athleteId: 17, status: 'queued' });
    expect(original.events).toHaveLength(1);
  });

  it('sends the child only after the parent has a persistent server ID', () => {
    expect(resolveReferences(entry, () => null)).toBeNull();
    expect(resolveReferences(entry, local => local === localIdFor(event.id) ? 91 : null)?.payload.eventId).toBe(91);
    expect(entry.payload.eventId).toBe(localIdFor(event.id));
  });

  it('does not duplicate a parent already saved locally after a partial sync', () => {
    const projected = projectPending({ events: [{ id: 91, title: 'Кубок' }] }, [event, entry],
      local => local === localIdFor(event.id) ? '91' : null);
    expect(projected.events).toHaveLength(1);
    expect(projected.eventEntries?.[0].eventId).toBe('91');
  });
});

describe('offline lesson queue', () => {
  const lesson: Command = { id: 'lesson-parent', type: 'lesson.create', payload: { groupId: 3, athleteId: 17, startsAt: '2027-03-01T10:00:00Z', endsAt: '2027-03-01T11:00:00Z' } };
  const mark: Command = { id: 'lesson-child', type: 'attendance.upsert', baseVersion: 0, payload: { lessonId: localIdFor(lesson.id), athleteId: 17, present: true } };

  it('projects a pending individual lesson and resolves its attendance reference', () => {
    const projected = projectPending({ lessons: [] }, [lesson, mark]);
    expect(projected.lessons?.[0]).toMatchObject({ id: localIdFor(lesson.id), kind: 'individual', athleteId: 17, pendingSync: true });
    expect(resolveReferences(mark, () => null)).toBeNull();
    expect(resolveReferences(mark, local => local === localIdFor(lesson.id) ? 81 : null)?.payload.lessonId).toBe(81);
    expect(mark.payload.lessonId).toBe(localIdFor(lesson.id));
  });

  it('projects a pending group lesson and avoids a duplicate after ID mapping', () => {
    const groupLesson = { ...lesson, payload: { groupId: 3, startsAt: '2027-03-01T10:00:00Z', endsAt: '2027-03-01T11:00:00Z' } };
    expect(projectPending({}, [groupLesson]).lessons?.[0].kind).toBe('group');
    expect(projectPending({ lessons: [{ id: 81, groupId: 3 }] }, [groupLesson], () => '81').lessons).toHaveLength(1);
  });

  it('keeps the original local lesson ID visible while retrying a rejected create', () => {
    const retry = { ...lesson, id: 'retry-id', entityId: localIdFor(lesson.id) };
    expect(projectPending({}, [retry]).lessons?.[0].id).toBe(localIdFor(lesson.id));
  });

  it('treats mapped local and server lesson IDs as one attendance identity', () => {
    const serverMark: Command = { ...mark, id: 'server-mark', payload: { ...mark.payload, lessonId: 81, present: false } };
    const lookup = (local: string) => local === localIdFor(lesson.id) ? '81' : null;
    expect(canonicalLessonId(mark.payload.lessonId, lookup)).toBe(canonicalLessonId(81, lookup));
    expect(attendanceKey(mark, lookup)).toBe(attendanceKey(serverMark, lookup));
    expect(pendingAttendanceFor([mark], 81, 17, lookup)).toBe(true);
    expect(pendingAttendanceFor([mark, serverMark], 81, 17, lookup)).toBe(false);
    expect(supersededAttendanceIds([mark, serverMark], new Set(), lookup)).toEqual([mark.id]);
  });
});

describe('pending trainer mark (lesson.conducted)', () => {
  const actor = { id: 9, fullName: 'Руководитель Анна', role: 'club_leader' as const, groupIds: [] };
  const lessons = [{ id: 81, groupId: 3, version: 2 }];
  const staffGrants = [{ id: '12:3', staffId: 12, staffName: 'Петров Сергей', staffRole: 'coach', groupId: 3 }];
  const conducted = (payload: Record<string, unknown>): Command => ({ id: 'c', type: 'lesson.conducted', baseVersion: 2, payload: { lessonId: 81, conducted: true, ...payload } });

  it('marks the actor when no substitute is chosen', () => {
    const lesson = projectPending({ lessons, staffGrants }, [conducted({})], undefined, actor).lessons?.[0];
    expect(lesson).toMatchObject({ conducted: true, conductedBy: 9, conductedByName: 'Руководитель Анна', conductedSubstitute: false, conductedPending: true });
  });
  it('shows the chosen coach with the name from staff grants; the group\'s own coach is not a substitute (server rule)', () => {
    const lesson = projectPending({ lessons, staffGrants }, [conducted({ conductedBy: 12 })], undefined, actor).lessons?.[0];
    expect(lesson).toMatchObject({ conducted: true, conductedBy: 12, conductedByName: 'Петров Сергей', conductedSubstitute: false });
  });
  it('marks a coach of another group of the club as a substitute', () => {
    const groups = [{ id: 3, pointId: 1 }, { id: 4, pointId: 1 }];
    const points = [{ id: 1, clubId: 5 }];
    const otherGroup = [{ id: '13:4', staffId: 13, staffName: 'Сидоров Иван', staffRole: 'coach', groupId: 4 }];
    const lesson = projectPending({ lessons, groups, points, staffGrants: otherGroup }, [conducted({ conductedBy: 13 })], undefined, actor).lessons?.[0];
    expect(lesson).toMatchObject({ conductedBy: 13, conductedByName: 'Сидоров Иван', conductedSubstitute: true });
    // …but a club leader of the same club (known through a leader grant in that club) is not.
    const leaderGrant = [{ id: '14:4', staffId: 14, staffName: 'Лидер Олег', staffRole: 'club_leader', groupId: 4 }];
    expect(projectPending({ lessons, groups, points, staffGrants: leaderGrant }, [conducted({ conductedBy: 14 })], undefined, actor).lessons?.[0]).toMatchObject({ conductedSubstitute: false });
  });
  it('projects an admin marking themselves without a grant on the group as a substitute, like the server', () => {
    const admin = { id: 1, fullName: 'Админ Мария', role: 'federation_admin' as const, groupIds: [3] };
    const lesson = projectPending({ lessons, staffGrants }, [conducted({})], undefined, admin).lessons?.[0];
    expect(lesson).toMatchObject({ conductedBy: 1, conductedByName: 'Админ Мария', conductedSubstitute: true });
    const grantedAdmin = [...staffGrants, { id: '1:3', staffId: 1, staffName: 'Админ Мария', staffRole: 'federation_admin', groupId: 3 }];
    expect(projectPending({ lessons, staffGrants: grantedAdmin }, [conducted({})], undefined, admin).lessons?.[0]).toMatchObject({ conductedSubstitute: false });
  });
  it('projects a club leader or a granted coach marking themselves as a regular mark', () => {
    expect(projectPending({ lessons }, [conducted({})], undefined, actor).lessons?.[0]).toMatchObject({ conductedSubstitute: false });
    const coach = { id: 12, fullName: 'Петров Сергей', role: 'coach' as const, groupIds: [3] };
    // A coach's conductedBy is ignored by the server: the coach is always the conductor.
    expect(projectPending({ lessons, staffGrants }, [conducted({ conductedBy: 44 })], undefined, coach).lessons?.[0]).toMatchObject({ conductedBy: 12, conductedSubstitute: false, conductedByName: 'Петров Сергей' });
  });
  it('never shows the actor name for an unknown substitute', () => {
    const lesson = projectPending({ lessons }, [conducted({ conductedBy: 44 })], undefined, actor).lessons?.[0];
    expect(lesson).toMatchObject({ conductedBy: 44, conductedByName: null, conductedSubstitute: true });
  });
  it('treats conductedBy equal to the actor as a normal mark and clears everything on unmark', () => {
    expect(projectPending({ lessons }, [conducted({ conductedBy: '9' })], undefined, actor).lessons?.[0]).toMatchObject({ conductedSubstitute: false, conductedByName: 'Руководитель Анна' });
    expect(projectPending({ lessons }, [conducted({ conducted: false })], undefined, actor).lessons?.[0]).toMatchObject({ conducted: false, conductedBy: null, conductedByName: null, conductedSubstitute: false, conductedPending: true });
  });
});

describe('pending attendance taps', () => {
  const tap = (id: string, lessonId: unknown, present: boolean): Command => ({ id, type: 'attendance.upsert', baseVersion: 0, payload: { lessonId, athleteId: 7, present } });

  it('shows the latest pending tap in the attendance collection, keeping the server row version', () => {
    const attendance = [{ id: '81:7', lessonId: 81, athleteId: 7, present: true, version: 3 }];
    const projected = projectPending({ attendance }, [tap('a', 81, false)]);
    expect(projected.attendance).toEqual([{ id: '81:7', lessonId: 81, athleteId: 7, present: false, version: 3, pendingSync: true }]);
    expect(attendance[0].present).toBe(true);
    expect(projectPending({ attendance: [] }, [tap('a', 81, true), tap('b', 81, false), tap('c', 81, true)]).attendance).toEqual([
      { id: '81:7', lessonId: '81', athleteId: 7, present: true, version: 0, pendingSync: true },
    ]);
  });
  it('maps a tap on a local lesson onto the server lesson once its id is known', () => {
    const lookup = (local: string) => local === 'local:l1' ? '90' : null;
    const projected = projectPending({ attendance: [{ id: '90:7', lessonId: 90, athleteId: 7, present: true, version: 1 }] }, [tap('a', 'local:l1', false)], lookup);
    expect(projected.attendance).toHaveLength(1);
    expect(projected.attendance?.[0]).toMatchObject({ lessonId: 90, present: false, pendingSync: true });
  });
});

describe('pending athlete edits', () => {
  const athletes = [{ id: 7, fullName: 'Иванов Пётр', birthDate: '2015-03-05', status: 'active', homePointId: 10, version: 3 }, { id: 8, fullName: 'Другой' }];

  it('shows the queued name, birth date and status at once', () => {
    const update: Command = { id: 'u', type: 'athlete.update', entityId: 7, baseVersion: 3, payload: { athleteId: 7, fullName: 'Иванов Павел', birthDate: '2015-04-05', status: 'inactive', inactiveFrom: '2026-10-01', reason: 'Переехал' } };
    const projected = projectPending({ athletes }, [update]);
    expect(projected.athletes?.[0]).toMatchObject({ fullName: 'Иванов Павел', birthDate: '2015-04-05', status: 'inactive', inactiveFrom: '2026-10-01', homePointId: 10, version: 3, pendingSync: true });
    expect(projected.athletes?.[0]).not.toHaveProperty('reason');
    expect(projected.athletes?.[1]).toEqual(athletes[1]);
    expect(athletes[0].fullName).toBe('Иванов Пётр');
  });
  it('shows a queued hall assignment', () => {
    const assign: Command = { id: 'p', type: 'athlete.assignPoint', entityId: 7, baseVersion: 3, payload: { athleteId: 7, pointId: '11' } };
    expect(projectPending({ athletes }, [assign]).athletes?.[0]).toMatchObject({ homePointId: '11', pendingSync: true, fullName: 'Иванов Пётр' });
    const clear: Command = { ...assign, payload: { athleteId: 7, pointId: null } };
    expect(projectPending({ athletes }, [clear]).athletes?.[0]).toMatchObject({ homePointId: null, pendingSync: true });
  });
  it('0.8.3: «не занимается» ends the active memberships and gives a hall-less athlete the lowest group\'s hall, like the server', () => {
    const groups = [{ id: 5, pointId: 50 }, { id: 2, pointId: 20 }];
    const memberships = [{ id: '5:8', groupId: 5, athleteId: 8, active: true }, { id: '2:8', groupId: 2, athleteId: 8, active: true }, { id: '2:7', groupId: 2, athleteId: 7, active: true }];
    const leave: Command = { id: 'l', type: 'athlete.update', entityId: 8, baseVersion: 1, payload: { athleteId: 8, fullName: 'Другой', birthDate: '2015-01-01', status: 'inactive', reason: 'Ушёл' } };
    const projected = projectPending({ athletes, groups, memberships }, [leave]);
    expect(projected.memberships!.filter(m => m.athleteId === 8).map(m => m.active)).toEqual([false, false]);
    expect(projected.memberships!.find(m => m.athleteId === 7)!.active).toBe(true);
    expect(projected.athletes?.[1]).toMatchObject({ status: 'inactive', homePointId: 20 });
    // An athlete with a home hall keeps it.
    const own = projectPending({ athletes, groups, memberships: [{ id: '5:7', groupId: 5, athleteId: 7, active: true }] }, [{ ...leave, entityId: 7, payload: { ...leave.payload, athleteId: 7 } }]);
    expect(own.athletes?.[0]).toMatchObject({ status: 'inactive', homePointId: 10 });
  });
});

describe('offline athlete register (0.3.0)', () => {
  const athletes = [{ id: 7, fullName: 'Иванов Пётр', sportRank: 'II разряд', sportRankDate: '2025-05-10', weightKg: 38, weightMeasuredOn: '2026-01-10', version: 3 }];
  const staff = { id: 12, fullName: 'Тренер Тестов', role: 'coach' as const };

  it('applies a profile patch with the server rules for weight date and rank НЕТ', () => {
    const weight: Command = { id: 'p1', type: 'athlete.profile.update', payload: { athleteId: 7, weightKg: 40 }, baseVersion: 3 };
    const row = projectPending({ athletes }, [weight]).athletes?.[0];
    expect(row).toMatchObject({ weightKg: 40, fullName: 'Иванов Пётр', pendingSync: true });
    expect(row?.weightMeasuredOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(row?.weightMeasuredOn).not.toBe('2026-01-10');
    const cleared: Command = { id: 'p2', type: 'athlete.profile.update', payload: { athleteId: 7, weightKg: null, sportRank: 'НЕТ' }, baseVersion: 3 };
    expect(projectPending({ athletes }, [cleared]).athletes?.[0]).toMatchObject({ weightKg: null, weightMeasuredOn: null, sportRank: 'НЕТ', sportRankDate: null });
  });

  it('shows a recorded grade at once and voids a synced one', () => {
    const record: Command = { id: 'g1', type: 'athlete.grade.record', payload: { athleteId: 7, grade: '8 гуп', examDate: '2026-05-20' } };
    const recorded = projectPending({ athletes, athleteGrades: [] }, [record], () => null, staff as never).athleteGrades;
    expect(recorded).toEqual([expect.objectContaining({ id: localIdFor('g1'), athleteId: 7, grade: '8 гуп', recordedByName: 'Тренер Тестов', voided: false, pendingSync: true })]);
    // Already on the server (the snapshot has it): not duplicated.
    expect(projectPending({ athleteGrades: [] }, [record], () => 55).athleteGrades).toEqual([]);
    const voiding: Command = { id: 'g2', type: 'athlete.grade.void', payload: { gradeId: 15, reason: 'Ошибка ввода' } };
    expect(projectPending({ athleteGrades: [{ id: 15, grade: '7 гуп', voided: false }] }, [voiding]).athleteGrades?.[0])
      .toMatchObject({ voided: true, voidReason: 'Ошибка ввода', pendingSync: true });
  });

  it('0.9.1: a dateless grade shows at once with examDate null', () => {
    const record: Command = { id: 'g3', type: 'athlete.grade.record', payload: { athleteId: 7, grade: '7 гуп', examDate: null } };
    expect(projectPending({ athleteGrades: [] }, [record], () => null, staff as never).athleteGrades)
      .toEqual([expect.objectContaining({ id: localIdFor('g3'), grade: '7 гуп', examDate: null, pendingSync: true })]);
  });

  it('0.9.1: family.parents.set replaces the parents of the family and marks it pending', () => {
    const families = [{ id: 7, version: 3, representativeName: 'Иванова Мария', phone: '+7 900 111-22-33', email: 'm@example.test',
      otherParents: [{ fullName: 'Иванов Олег', phone: '+7 900 444-55-66', email: null }] }, { id: 8, representativeName: 'Другая Семья' }];
    const command: Command = { id: 'fp1', type: 'family.parents.set', entityId: 7, baseVersion: 3, payload: { familyId: 7, parents: [
      { fullName: 'Иванов Олег', phone: '+7 900 444-55-66', email: '' }, { fullName: '', phone: '+7 900 777-88-99', email: 'x@example.test' }, { fullName: 'Бабушка Тестова', phone: '', email: '' }] } };
    const [changed, other] = projectPending({ families }, [command]).families || [];
    expect(changed).toMatchObject({ id: 7, representativeName: 'Иванов Олег', phone: '+7 900 444-55-66', email: null, pendingSync: true });
    expect(changed.otherParents).toEqual([{ fullName: '', phone: '+7 900 777-88-99', email: 'x@example.test' }, { fullName: 'Бабушка Тестова', phone: '', email: null }]);
    expect(other).toEqual(families[1]);
  });
});
