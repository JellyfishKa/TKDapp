import { describe, expect, it } from 'vitest';
import { attendanceByMonth } from './athletes/athleteStats';
import { projectPending } from './offlineQueue';
import { buildMonthReport } from './schedule/reports';
import type { Collections, Command } from './types';

// One fixture for the athlete card and the month report: the same lessons and athletes must give the same numbers.
const now = new Date('2026-10-19T12:00:00');
const fixture: Collections = {
  clubs: [{ id: 1, name: 'Клуб' }],
  points: [{ id: 10, clubId: 1, name: 'Зал' }],
  groups: [{ id: 3, pointId: 10, name: 'Младшие' }],
  athletes: [{ id: 'a', fullName: 'Аверин' }, { id: 'b', fullName: 'Борисов' }, { id: 'c', fullName: 'Волков' }, { id: 'd', fullName: 'Глебов' }, { id: 'e', fullName: 'Дмитриев' }],
  memberships: [
    { id: '3:a', groupId: 3, athleteId: 'a', active: true }, { id: '3:b', groupId: 3, athleteId: 'b', active: true },
    // Added on the phone, not synced yet: no membership period exists for it.
    { id: '3:c', groupId: 3, athleteId: 'c', active: true, pendingSync: true },
    { id: '3:d', groupId: 3, athleteId: 'd', active: false },
  ],
  membershipPeriods: [
    { id: '3:a:1900', groupId: 3, athleteId: 'a', startsAt: '1900-01-01T00:00:00.000Z', endsAt: null },
    { id: '3:b:1900', groupId: 3, athleteId: 'b', startsAt: '1900-01-01T00:00:00.000Z', endsAt: null },
    // Left the group before the 14.10 lesson.
    { id: '3:d:1900', groupId: 3, athleteId: 'd', startsAt: '1900-01-01T00:00:00.000Z', endsAt: '2026-10-10T09:00:00.000Z' },
  ],
  lessons: [
    // 14.10: not marked as conducted, but has marks → took place. 2 of 3 members came.
    { id: 141, groupId: 3, startsAt: '2026-10-14T15:00:00.000Z', endsAt: '2026-10-14T16:30:00.000Z', kind: 'group' },
    // 16.10: conducted, nobody marked.
    { id: 161, groupId: 3, startsAt: '2026-10-16T15:00:00.000Z', endsAt: '2026-10-16T16:30:00.000Z', kind: 'group', conductedBy: 9 },
    // 12.10: never marked as conducted and no marks at all → not held, counted nowhere.
    { id: 121, groupId: 3, startsAt: '2026-10-12T15:00:00.000Z', endsAt: '2026-10-12T16:30:00.000Z', kind: 'group' },
    // 21.10: in the future (an early mark would not count either).
    { id: 211, groupId: 3, startsAt: '2026-10-21T15:00:00.000Z', endsAt: '2026-10-21T16:30:00.000Z', kind: 'group' },
  ],
  attendance: [
    { id: '141:a', lessonId: 141, athleteId: 'a', present: true, version: 1 },
    { id: '141:b', lessonId: 141, athleteId: 'b', present: true, version: 1 },
    // Not a member, but marked absent on the lesson: expected in both views.
    { id: '141:e', lessonId: 141, athleteId: 'e', present: false, version: 1 },
    { id: '211:a', lessonId: 211, athleteId: 'a', present: true, version: 1 },
  ],
};

function cardMonth(collections: Collections, athleteId: string) {
  return attendanceByMonth(collections, athleteId, now).find(row => row.month === '2026-10') || { held: 0, attended: 0, percent: null };
}
function reportRow(collections: Collections, athleteId: string) {
  const group = buildMonthReport(collections, '2026-10', { now }).groups.find(item => item.groupId === '3');
  return group?.athletes.find(row => row.athleteId === athleteId) || { expected: 0, attended: 0, percent: null };
}

describe('athlete card and month report agree', () => {
  it('count the same held lessons and expected athletes for every athlete', () => {
    for (const athleteId of ['a', 'b', 'c', 'd', 'e']) {
      const card = cardMonth(fixture, athleteId); const report = reportRow(fixture, athleteId);
      expect({ athleteId, held: card.held, attended: card.attended, percent: card.percent })
        .toEqual({ athleteId, held: report.expected, attended: report.attended, percent: report.percent });
    }
    expect(cardMonth(fixture, 'a')).toMatchObject({ held: 2, attended: 1, percent: 50 });
    // The athlete added offline (no period yet) is expected, not silently dropped from the report.
    expect(cardMonth(fixture, 'c')).toMatchObject({ held: 2, attended: 0, percent: 0 });
    expect(cardMonth(fixture, 'd')).toMatchObject({ held: 0, attended: 0 });
    expect(cardMonth(fixture, 'e')).toMatchObject({ held: 1, attended: 0, percent: 0 });
  });

  it('report the 14.10 lesson with 2 of 3 members present (plus one absent mark), not 100%', () => {
    const group = buildMonthReport(fixture, '2026-10', { now }).groups[0];
    expect(group.lessons.find(line => line.lessonId === '141')).toMatchObject({ counted: true, expected: 4, present: 2 });
    expect(group.lessons.find(line => line.lessonId === '121')).toMatchObject({ counted: false, expected: 0, present: 0 });
    // 141: a, b, c (+ e marked absent) → 2 of 4; 161: a, b, c → 0 of 3.
    expect(group).toMatchObject({ expected: 7, present: 2, percent: 29, held: 2, unmarked: 2 });
  });

  it('apply pending taps to both at once (an unmark that is not sent yet is not «1 из 1 · 100%»)', () => {
    const unmark: Command = { id: 'u', type: 'attendance.upsert', baseVersion: 1, payload: { lessonId: 141, athleteId: 'a', present: false } };
    const markC: Command = { id: 'c1', type: 'attendance.upsert', baseVersion: 0, payload: { lessonId: 141, athleteId: 'c', present: true } };
    const projected = projectPending(fixture, [unmark, markC]);
    expect(cardMonth(projected, 'a')).toMatchObject({ held: 2, attended: 0, percent: 0 });
    expect(cardMonth(projected, 'c')).toMatchObject({ held: 2, attended: 1, percent: 50 });
    for (const athleteId of ['a', 'b', 'c', 'e']) {
      const card = cardMonth(projected, athleteId); const report = reportRow(projected, athleteId);
      expect([card.held, card.attended]).toEqual([report.expected, report.attended]);
    }
  });
});

describe('dated attendance detail', () => {
  it('distinguishes absence, missing marks and missing trainer confirmation', () => {
    const group = buildMonthReport(fixture, '2026-10', { now }).groups[0];
    expect(group.lessons.find(row => row.lessonId === '141')).toMatchObject({ held: true, confirmed: false, absent: 1, unmarked: 1 });
    expect(group.athletes.find(row => row.athleteId === 'e')).toMatchObject({ absent: 1, unmarked: 0, visits: [{ lessonId: '141', status: 'absent' }] });
    expect(group.athletes.find(row => row.athleteId === 'c')).toMatchObject({ absent: 0, unmarked: 2 });
    expect(group.lessons.find(row => row.lessonId === '121')).toMatchObject({ counted: false, expected: 0, unmarked: 3,
      unmarkedNames: ['Аверин', 'Борисов', 'Волков'] });
  });
});
