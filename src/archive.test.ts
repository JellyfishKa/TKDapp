import { describe, expect, it } from 'vitest';
import { isArchived, live, nameWithArchive } from './archive';
import { groupName, groupsOfPoint, membershipHistory, pointsByClub, pointsOfClub } from './athletes/athleteStats';
import { buildMonthReport } from './schedule/reports';
import { homeLessons, myGroups, selectAttendance } from './screens/model';
import { trainingPlaces } from './training';
import type { Collections, Staff } from './types';

const at = (h: number, day = 19) => new Date(2026, 9, day, h).toISOString();
const now = new Date(2026, 9, 19, 12);
const collections = (): Collections => ({
  clubs: [{ id: 1, name: 'Север' }, { id: 2, name: 'Старый клуб', archivedAt: '2026-10-01T00:00:00Z' }],
  points: [{ id: 10, clubId: 1, name: 'Зал Ленина' }, { id: 11, clubId: 1, name: 'Закрытый зал', archived_at: '2026-10-01' }, { id: 12, clubId: 2, name: 'Зал старого клуба', archivedAt: '2026-10-01' }],
  groups: [
    { id: 100, pointId: 10, name: 'Младшие', archivedAt: null },
    { id: 101, pointId: 10, name: 'Бывшая', archivedAt: '2026-10-02T10:00:00Z' },
    { id: 102, pointId: 11, name: 'Из закрытого зала', archivedAt: '2026-10-01' },
  ],
  schedules: [{ id: 1, groupId: 100, weekday: 0, startsTime: '18:00', active: true }, { id: 2, groupId: 100, weekday: 2, startsTime: '18:00', active: false }],
  athletes: [{ id: 7, fullName: 'Иван' }],
  memberships: [{ id: '100:7', groupId: 100, athleteId: 7 }, { id: '101:7', groupId: 101, athleteId: 7 }],
  membershipPeriods: [{ id: 'p1', groupId: 101, athleteId: 7, startsAt: '2026-09-01', endsAt: '2026-10-02' }],
  lessons: [{ id: 1, groupId: 100, startsAt: at(18) }, { id: 2, groupId: 101, startsAt: at(19) }],
});

describe('isArchived', () => {
  it('reads archivedAt / archived_at and inactive schedule slots', () => {
    expect(isArchived({ id: 1, archivedAt: '2026-10-01' })).toBe(true);
    expect(isArchived({ id: 1, archived_at: '2026-10-01' })).toBe(true);
    expect(isArchived({ id: 1, active: false })).toBe(true);
    expect(isArchived({ id: 1, archivedAt: null, active: true })).toBe(false);
    expect(isArchived({ id: 1, archivedAt: '' })).toBe(false);
    expect(isArchived({ id: 1, archivedAt: '  ' })).toBe(false);
    expect(isArchived({ id: 1 })).toBe(false);
    expect(isArchived(undefined)).toBe(false);
  });
  it('live() keeps working rows; history names are marked', () => {
    expect(live(collections().groups).map(g => g.id)).toEqual([100]);
    expect(live(collections().schedules).map(s => s.id)).toEqual([1]);
    expect(live(undefined)).toEqual([]);
    expect(nameWithArchive({ id: 1, name: 'Бывшая', archivedAt: '2026-10-02' })).toBe('Бывшая (архив)');
    expect(nameWithArchive({ id: 1, name: 'Младшие' })).toBe('Младшие');
  });
});

describe('archived rows are hidden from working lists', () => {
  it('home screen and attendance', () => {
    const admin: Staff = { id: 1, fullName: 'Админ', role: 'federation_admin', groupIds: [] };
    expect(myGroups(collections(), admin).map(g => g.id)).toEqual([100]);
    const coach: Staff = { id: 5, fullName: 'Тренер', role: 'coach', groupIds: [100, 101] };
    expect(myGroups(collections(), coach).map(g => g.id)).toEqual([100]);
    expect(homeLessons(collections(), coach, [], {}, now).today.map(c => c.lesson.id)).toEqual([1]);
    expect(selectAttendance(collections(), [], {}, '', '', now).selectedGroupEntity?.id).toBe(100);
    expect(selectAttendance(collections(), [], {}, '101', '', now).selectedGroupEntity?.id).toBe(100);
  });
  it('training chips', () => {
    const all = trainingPlaces(collections(), '', '');
    expect(all.clubs.map(c => c.id)).toEqual([1]);
    expect(all.points.map(p => p.id)).toEqual([10]);
    expect(all.groups.map(g => g.id)).toEqual([100]);
    expect(trainingPlaces(collections(), '1', '10').groups.map(g => g.id)).toEqual([100]);
  });
  it('wizard / assign picker / athlete card pickers', () => {
    expect(pointsByClub(collections()).flatMap(c => c.points.map(p => p.id))).toEqual([10]);
    expect(pointsOfClub(collections(), 1).map(p => p.id)).toEqual([10]);
    expect(groupsOfPoint(collections(), 10).map(g => g.id)).toEqual([100]);
    expect(groupsOfPoint(collections(), 11)).toEqual([]);
  });
});

describe('history keeps archived groups', () => {
  it('athlete card group history and names show «(архив)»', () => {
    expect(groupName(collections(), 101)).toBe('Бывшая (архив)');
    expect(groupName(collections(), 100)).toBe('Младшие');
    expect(membershipHistory(collections(), 7)[0].groupName).toBe('Бывшая (архив)');
  });
  it('monthly report still counts lessons of an archived group', () => {
    const report = buildMonthReport(collections(), '2026-10', { substitutionsKnown: true, now });
    expect(report.groups.map(g => g.groupName).sort()).toEqual(['Бывшая (архив)', 'Младшие']);
  });
});
