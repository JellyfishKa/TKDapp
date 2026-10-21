import { describe, expect, it } from 'vitest';
import type { Collections } from '../types';
import { clubCoachState, clubGroups, coachClubCommand, coachGroupCommand, isGroupCoach, projectCoachCommand } from './coachAssignment';
import { memberGroupIds } from './staffLogic';
import { projectPending, isSubstitute } from '../offlineQueue';
import { substituteCandidates } from '../training';
import { athleteCoaches, groupCoaches } from '../athletes/athleteStats';
import { commandLabel } from '../screens/model';

// 0.8.1 coach assignment: any active staff member (administrators and the signed-in person too) as a coach.
const collections: Collections = {
  clubs: [{ id: 1, name: 'Клуб А' }, { id: 2, name: 'Клуб Б' }],
  points: [{ id: 10, clubId: 1, name: 'Север' }, { id: 11, clubId: 1, name: 'Старый', archivedAt: '2026-01-01' }, { id: 20, clubId: 2, name: 'Б' }],
  groups: [{ id: 100, pointId: 10, name: 'Младшие' }, { id: 101, pointId: 10, name: 'Старшие' }, { id: 102, pointId: 11, name: 'Бывшая' }, { id: 200, pointId: 20, name: 'Чужая' }],
  memberships: [{ id: '100:7', groupId: 100, athleteId: 7, active: true }],
  athletes: [{ id: 7, fullName: 'Иванов Пётр' }],
  staffGrants: [{ id: '3:100', staffId: 3, groupId: 100, staffName: 'Тренер Олег', staffRole: 'coach' }],
  lessons: [{ id: 50, groupId: 100, startsAt: '2026-10-20T15:00:00Z' }],
};
const admin = { id: 1, fullName: 'Админ Анна', role: 'federation_admin' };

describe('0.8.1 coach assignment', () => {
  it('builds offline commands with display fields for the phone', () => {
    expect(coachGroupCommand(admin, '100', true)).toEqual({ type: 'coach.group.set', payload: { staffId: 1, groupId: 100, coach: true, staffName: 'Админ Анна', staffRole: 'federation_admin' } });
    expect(coachClubCommand(admin, 1, false).payload).toMatchObject({ staffId: 1, clubId: 1, coach: false });
    expect(commandLabel('coach.group.set')).toBe('Назначение тренера группы');
  });
  it('a queued assignment shows at once: the administrator becomes a coach of the group everywhere coaches are shown', () => {
    const command = { id: 'c1', type: 'coach.group.set', payload: coachGroupCommand(admin, 100, true).payload };
    const projected = projectPending(collections, [command]);
    expect(isGroupCoach(projected, 1, 100)).toBe(true);
    expect(groupCoaches(projected, 100)).toEqual(['Админ Анна', 'Тренер Олег']);
    expect(athleteCoaches(projected, 7).map(coach => [coach.name, coach.role])).toEqual([['Админ Анна', 'federation_admin'], ['Тренер Олег', 'coach']]);
    // Twice is still one grant; removing takes it away again.
    expect(projectPending(collections, [command, { ...command, id: 'c2' }]).staffGrants!.filter(grant => grant.staffId === 1)).toHaveLength(1);
    expect(isGroupCoach(projectPending(collections, [command, { id: 'c3', type: 'coach.group.set', payload: { ...command.payload, coach: false } }]), 1, 100)).toBe(false);
  });
  it('a whole club: every live group (not archived, not in an archived hall); removal takes every group of the club', () => {
    expect(clubGroups(collections, 1, true).map(group => group.id)).toEqual([100, 101]);
    const added = projectCoachCommand(collections, { id: 'c', type: 'coach.club.set', payload: { staffId: 3, clubId: 1, coach: true, staffName: 'Тренер Олег' } });
    expect(added.filter(grant => grant.staffId === 3).map(grant => String(grant.groupId)).sort()).toEqual(['100', '101']);
    expect(clubCoachState({ ...collections, staffGrants: added }, 3, 1)).toEqual({ coached: 2, total: 2 });
    const removed = projectCoachCommand({ ...collections, staffGrants: [...added, { id: '3:102', staffId: 3, groupId: 102 }] }, { id: 'd', type: 'coach.club.set', payload: { staffId: 3, clubId: 1, coach: false } });
    expect(removed).toEqual([]);
  });
  it('«Я провёл занятие» / «Провёл другой тренер» work for an administrator assigned as a coach', () => {
    const projected = projectPending(collections, [{ id: 'c1', type: 'coach.group.set', payload: coachGroupCommand(admin, 100, true).payload }]);
    // Their own mark is not a substitution any more; without the assignment it is.
    expect(isSubstitute(projected, 100, 1, { id: 1, fullName: 'Админ Анна', role: 'federation_admin', groupIds: [] })).toBe(false);
    expect(isSubstitute(collections, 100, 1, { id: 1, fullName: 'Админ Анна', role: 'federation_admin', groupIds: [] })).toBe(true);
    // A club leader may name the administrator as the conducting coach.
    expect(substituteCandidates(projected, collections.lessons![0], 9).map(candidate => candidate.name)).toEqual(['Админ Анна', 'Тренер Олег']);
    // An administrator from the online staff list counts only with a link to the club.
    const loaded = [{ id: 4, fullName: 'Другой админ', role: 'federation_admin', active: true, clubIds: [], groupIds: [] },
      { id: 5, fullName: 'Админ-тренер', role: 'federation_admin', active: true, clubIds: [], groupIds: [101] }];
    expect(substituteCandidates(collections, collections.lessons![0], 9, loaded).map(candidate => candidate.name)).toEqual(['Админ-тренер', 'Тренер Олег']);
  });
  it('the staff list shows queued assignments; groups unknown to the phone stay as the server listed them', () => {
    const projected = projectPending(collections, [{ id: 'c1', type: 'coach.group.set', payload: { staffId: 3, groupId: 101, coach: true } },
      { id: 'c2', type: 'coach.group.set', payload: { staffId: 3, groupId: 100, coach: false } }]);
    expect(memberGroupIds({ id: 3, active: true, groupIds: [100, 999] }, projected).sort()).toEqual([101, 999]);
    expect(memberGroupIds({ id: 3, active: false, groupIds: [100] }, projected)).toEqual([100]);
  });
});
