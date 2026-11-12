import { describe, expect, it } from 'vitest';
import { activeRoster, formerAthletes, trainingAthletes, lessonRoster, eligibleIndividualAthlete, substituteCandidates } from './training';
import { unassignedAthletes } from './athletes/athleteStats';
import { projectPending, resolveReferences } from './offlineQueue';

it('keeps other memberships when removing one group and reflects pending changes', () => {
  const source = { memberships: [{ id: '2:7', groupId: 2, athleteId: 7, active: true, version: 4 }, { id: '3:7', groupId: 3, athleteId: 7, active: true }] };
  const projected = projectPending(source, [{ id: 'm', type: 'groupMembership.upsert', baseVersion: 4, payload: { groupId: 2, athleteId: 7, active: false } }]);
  expect(projected.memberships).toEqual([expect.objectContaining({ groupId: 2, active: false, pendingSync: true, version: 4 }), source.memberships[1]]);
  expect(source.memberships[0].active).toBe(true);
});
it('adds a new membership without replacing existing groups', () => {
  const projected = projectPending({ memberships: [{ id: '3:7', groupId: 3, athleteId: 7 }] }, [{ id: 'm', type: 'groupMembership.upsert', payload: { groupId: 2, athleteId: 7, active: true } }]);
  expect(projected.memberships).toHaveLength(2);
  expect(projected.memberships?.[1]).toMatchObject({ id: '2:7', version: 0 });
});
it('filters only snapshot athletes and identifies unassigned athletes across all visible groups', () => {
  const c = { athletes: [{ id: 7, fullName: 'Иван' }, { id: 8, fullName: 'Анна' }], memberships: [{ id: 1, groupId: 3, athleteId: 7, active: true }] };
  expect(trainingAthletes(c, '', '', true).map(a => a.id)).toEqual([8]);
  expect(trainingAthletes(c, 'ив', '3', false).map(a => a.id)).toEqual([7]);
});
it('0.9.1: a chosen group lists only its members for the coach and the administrator', () => {
  const c = { athletes: [{ id: 7, fullName: 'Иван' }, { id: 8, fullName: 'Анна' }], memberships: [{ id: '3:7', groupId: 3, athleteId: 7, active: true }, { id: '4:8', groupId: 4, athleteId: 8, active: true }] };
  expect(trainingAthletes(c, '', '3', false, false, 'coach').map(a => a.id)).toEqual([7]);
  expect(trainingAthletes(c, '', '4', false, false, 'federation_admin').map(a => a.id)).toEqual([8]);
});
it('retains an individual lesson athlete after group reassignment', () => {
  expect(lessonRoster({ id: 1, athleteId: 7 }, [{ id: 7 }, { id: 8 }], [{ id: 8 }])).toEqual([{ id: 7 }]);
});
it('rejects a stale individual selection after switching groups or removing membership', () => {
  expect(eligibleIndividualAthlete('7', [{ id: 7 }])).toBe(true);
  expect(eligibleIndividualAthlete('7', [{ id: 8 }])).toBe(false);
  expect(eligibleIndividualAthlete('7', [])).toBe(false);
  expect(eligibleIndividualAthlete('', [{ id: 7 }])).toBe(false);
});
it('projects trainer identity locally and resolves a new lesson mark at server version one', () => {
  const mark = { id: 'c', type: 'lesson.conducted', baseVersion: 0, payload: { lessonId: 'local:l', conducted: true } };
  const projected = projectPending({ lessons: [{ id: 'local:l', version: 0 }] }, [mark], () => null, { id: 9, fullName: 'Сергей', role: 'coach', groupIds: [] });
  expect(projected.lessons?.[0]).toMatchObject({ conductedBy: 9, conductedByName: 'Сергей', conductedPending: true });
  expect(resolveReferences(mark, () => 12)).toMatchObject({ baseVersion: 1, payload: { lessonId: 12 } });
  expect(mark.baseVersion).toBe(0);
});
it('leaves inactive athletes out of «Без группы», like unassignedAthletes', () => {
  const c = { athletes: [{ id: 7, fullName: 'Иван' }, { id: 8, fullName: 'Анна', status: 'inactive' }, { id: 9, fullName: 'Олег', status: 'active' }], memberships: [] };
  expect(trainingAthletes(c, '', '', true).map(a => a.id)).toEqual([7, 9]);
  expect(unassignedAthletes(c).map(item => item.athlete.id).sort()).toEqual([7, 9]);
  expect(trainingAthletes(c, '', '', false).map(a => a.id)).toEqual([7, 9]);
});
it('hides athletes who no longer train unless «Показать тех, кто не занимается» is on', () => {
  const c = { athletes: [{ id: 7, fullName: 'Иван' }, { id: 8, fullName: 'Анна', status: 'inactive' }], memberships: [{ id: '3:8', groupId: 3, athleteId: 8 }] };
  expect(trainingAthletes(c, '', '', false).map(a => a.id)).toEqual([7]);
  expect(trainingAthletes(c, 'анн', '', false, true).map(a => a.id)).toEqual([8]);
  expect(trainingAthletes(c, '', '3', false).map(a => a.id)).toEqual([]);
  expect(trainingAthletes(c, '', '3', false, true).map(a => a.id)).toEqual([8]);
  expect(trainingAthletes(c, '', '', true, true).map(a => a.id)).toEqual([7]);
});
it('keeps only active athletes in a roster, plus those marked on the lesson', () => {
  const roster = [{ id: 7 }, { id: 8, status: 'inactive' }, { id: 9, status: 'inactive' }];
  expect(activeRoster(roster).map(a => a.id)).toEqual([7]);
  expect(activeRoster(roster, a => a.id === 9).map(a => a.id)).toEqual([7, 9]);
});
describe('substitute coaches for a lesson', () => {
  const collections = {
    clubs: [{ id: 1 }, { id: 2 }], points: [{ id: 10, clubId: 1 }, { id: 20, clubId: 2 }],
    groups: [{ id: 100, pointId: 10 }, { id: 101, clubId: 1 }, { id: 200, pointId: 20 }],
    staffGrants: [
      { id: '5:100', staffId: 5, staffName: 'Петров', staffRole: 'coach', groupId: 100 },
      { id: '5:101', staffId: 5, staffName: 'Петров', staffRole: 'coach', groupId: 101 },
      { id: '6:101', staffId: 6, staffName: 'Алексеев', staffRole: 'club_leader', groupId: 101 },
      { id: '7:200', staffId: 7, staffName: 'Чужой', staffRole: 'coach', groupId: 200 },
      { id: '9:100', staffId: 9, staffName: 'Я сам', staffRole: 'club_leader', groupId: 100 },
      { id: '3:100', staffId: 3, staffName: 'Админ', staffRole: 'federation_admin', groupId: 100 },
    ],
  };
  const lesson = { id: 50, groupId: 100, version: 2 };
  it('lists coaches of every group in the lesson club once, without the current user', () => {
    // 0.8.1: an administrator assigned as a coach of a group of the club (a grant) is a candidate too.
    expect(substituteCandidates(collections, lesson, 9)).toEqual([{ id: '3', name: 'Админ' }, { id: '6', name: 'Алексеев' }, { id: '5', name: 'Петров' }]);
  });
  it('adds staff loaded online that is linked to the club or has no link data', () => {
    const loaded = [
      { id: 5, fullName: 'Петров', role: 'coach' as const, active: true, clubIds: [], groupIds: [100] },
      { id: 11, fullName: 'Борисов', role: 'coach' as const, active: true, clubIds: [1], groupIds: [] },
      { id: 12, fullName: 'Уволен', role: 'coach' as const, active: false, clubIds: [1], groupIds: [] },
      { id: 13, fullName: 'Другой клуб', role: 'coach' as const, active: true, clubIds: [2], groupIds: [200] },
      { id: 14, fullName: 'Старый сервер' },
      { id: 15, fullName: 'Админ 2', role: 'federation_admin' as const, active: true, clubIds: [], groupIds: [] },
    ];
    // An administrator without a link to the club (Админ 2) is not offered.
    expect(substituteCandidates(collections, lesson, 9, loaded).map(c => c.name)).toEqual(['Админ', 'Алексеев', 'Борисов', 'Петров', 'Старый сервер']);
  });
  it('falls back to the lesson group when its club is unknown', () => {
    expect(substituteCandidates({ staffGrants: collections.staffGrants }, lesson, 9).map(c => c.id)).toEqual(['3', '5']);
  });
});

describe('former members in a coach\'s list', () => {
  // Coach snapshot: the coach's groups only; athlete 3 left group 7 (inactive membership, name kept for history).
  const collections = {
    athletes: [{ id: 1, fullName: 'Аверин' }, { id: 3, fullName: 'Бывший Пётр' }],
    memberships: [{ id: '7:1', groupId: 7, athleteId: 1, active: true }, { id: '7:3', groupId: 7, athleteId: 3, active: false }],
  };
  it('hides athletes without an active membership from the coach\'s main list and «Не распределены»', () => {
    expect(trainingAthletes(collections, '', '', false, false, 'coach').map(a => a.id)).toEqual([1]);
    expect(trainingAthletes(collections, '', '', true, false, 'coach')).toEqual([]);
    expect(unassignedAthletes(collections, '', false, 'coach')).toEqual([]);
  });
  it('lists them separately as «Ушли из ваших групп» for coaches only', () => {
    expect(formerAthletes(collections, 'coach').map(a => a.id)).toEqual([3]);
    expect(formerAthletes(collections, 'coach', 'аверин')).toEqual([]);
    expect(formerAthletes(collections, 'federation_admin')).toEqual([]);
  });
  it('keeps them as «без группы» for club leaders only while their home hall is the leader\'s (0.8.2 server rule)', () => {
    const own = { ...collections, points: [{ id: 10, clubId: 1 }], athletes: [collections.athletes[0], { ...collections.athletes[1], homePointId: 10 }] };
    expect(trainingAthletes(own, '', '', true, false, 'club_leader').map(a => a.id)).toEqual([3]);
    expect(unassignedAthletes(own, '', false, 'club_leader').map(item => item.athlete.id)).toEqual([3]);
    // No hall of the leader: the server sends the name only and refuses changes → «Ушли из ваших групп».
    expect(trainingAthletes(collections, '', '', true, false, 'club_leader')).toEqual([]);
    expect(formerAthletes(collections, 'club_leader').map(a => a.id)).toEqual([3]);
  });
});
