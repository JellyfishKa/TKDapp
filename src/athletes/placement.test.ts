import { describe, expect, it } from 'vitest';
import type { Collections, Command } from '../types';
import { unassignedAthletes } from './athleteStats';
import { athleteHall, homeHall, inPlace, isWithoutGroup, isWithoutHall, liveGroups, nameMatches, offeredOrAll, pendingNewAthletes, placeState } from './placement';
import { formerAthletes, trainingAthletes } from '../training';
import { unassignedCount, unsentCount } from '../screens/model';
import { filterRegister, registerEntries } from '../register/registerFilters';
import { projectPending } from '../offlineQueue';

// 0.8.1 distribution rules: one definition of «без группы» / «без зала» for every screen (bug scenarios of the owner).
const base: Collections = {
  clubs: [{ id: 1, name: 'Клуб А' }, { id: 2, name: 'Клуб Б' }],
  points: [
    { id: 10, clubId: 1, name: 'Зал Север' }, { id: 11, clubId: 1, name: 'Зал Юг' },
    { id: 12, clubId: 1, name: 'Старый зал', archivedAt: '2026-09-01T00:00:00Z' }, { id: 20, clubId: 2, name: 'Зал Б' },
  ],
  groups: [
    { id: 100, pointId: 10, name: 'Младшие' }, { id: 101, pointId: 11, name: 'Старшие' },
    { id: 102, pointId: 10, name: 'Закрытая', archivedAt: '2026-09-01T00:00:00Z' }, { id: 200, pointId: 20, name: 'Группа Б' },
  ],
  memberships: [
    { id: "100:1", groupId: 100, athleteId: 1, active: true }, { id: "101:1", groupId: 101, athleteId: 1, active: true }, // two groups, two halls
    { id: "102:2", groupId: 102, athleteId: 2, active: true }, // only in an archived group
    { id: "100:3", groupId: 100, athleteId: 3, active: false }, // membership ended
    { id: "100:6", groupId: 100, athleteId: 6, active: true },
  ],
  athletes: [
    { id: 1, fullName: 'Иванов Пётр' },
    { id: 2, fullName: 'Семёнова Анна', homePointId: 10 },
    { id: 3, fullName: 'Борисов Олег', homePointId: 12 }, // archived home hall
    { id: 4, fullName: 'Васильев Илья' }, // nothing at all
    { id: 5, fullName: 'Кузнецов Ян', placedElsewhere: true }, // leader: now in a group of another club
    { id: 6, fullName: 'Ушедший Тимур', status: 'inactive' },
    { id: 7, fullName: 'Петров Глеб', homePointId: 20 },
  ],
};
const ids = (rows: Array<{ id: unknown }>) => rows.map(row => String(row.id)).sort();

describe('0.8.1 placement rules', () => {
  it('an active membership of an archived group is history: the athlete is «без группы» everywhere', () => {
    const anna = base.athletes![1];
    expect(liveGroups(base, 2)).toEqual([]);
    expect(placeState(base, anna, 'club_leader')).toBe('unassigned');
    expect(ids(unassignedAthletes(base, '', false, 'club_leader').map(item => item.athlete))).toContain('2');
    expect(ids(trainingAthletes(base, '', '', true, false, 'club_leader'))).toContain('2');
  });
  it('an ended membership is no place; an athlete of two groups is in both halls', () => {
    expect(isWithoutGroup(base, base.athletes![2], 'federation_admin')).toBe(true);
    expect(liveGroups(base, 1).map(group => group.name)).toEqual(['Младшие', 'Старшие']);
    expect(inPlace(base, base.athletes![0], { pointId: '10' })).toBe(true);
    expect(inPlace(base, base.athletes![0], { pointId: '11' })).toBe(true);
    expect(inPlace(base, base.athletes![0], { clubId: '2' })).toBe(false);
  });
  it('an archived home hall is no hall: «без зала» and the hall is not preselected', () => {
    const oleg = base.athletes![2];
    expect(homeHall(base, oleg)).toBeUndefined();
    expect(isWithoutHall(base, oleg)).toBe(true);
    const item = unassignedAthletes(base, '', false, 'federation_admin').find(row => row.athlete.id === 3)!;
    expect(item.hasPoint).toBe(false);
    expect(athleteHall(base, base.athletes![0])?.name).toBe('Зал Север');
  });
  it('a leader\'s athlete who now trains in another club is neither «без группы» nor in the lists, but in the history block', () => {
    const yan = base.athletes![4];
    expect(placeState(base, yan, 'club_leader')).toBe('elsewhere');
    expect(ids(unassignedAthletes(base, '', true, 'club_leader').map(item => item.athlete))).not.toContain('5');
    expect(ids(trainingAthletes(base, '', '', false, true, 'club_leader'))).not.toContain('5');
    expect(ids(formerAthletes(base, 'club_leader'))).toEqual(['5']);
    expect(registerEntries(base, new Date(2026, 9, 21), 'club_leader').map(entry => entry.id)).not.toContain('5');
    // Back in one of the leader's groups (offline, pending): grouped again.
    const back = projectPending(base, [{ id: 'c1', type: 'groupMembership.upsert', payload: { groupId: 100, athleteId: 5, active: true } }]);
    expect(placeState(back, yan, 'club_leader')).toBe('grouped');
  });
  it('0.8.2: a leader\'s former member (name only, ended membership, no hall of the leader) is former, not «без группы»', () => {
    const left: Collections = { ...base, athletes: [...base.athletes!, { id: 8, fullName: 'Ушёл Денис', familyId: 55, adminNote: null }],
      memberships: [...base.memberships!, { id: '101:8', groupId: 101, athleteId: 8, active: false }] };
    const denis = left.athletes![7];
    expect(placeState(left, denis, 'club_leader')).toBe('former');
    expect(ids(unassignedAthletes(left, '', true, 'club_leader').map(item => item.athlete))).not.toContain('8');
    expect(ids(trainingAthletes(left, '', '', false, true, 'club_leader'))).not.toContain('8');
    expect(ids(formerAthletes(left, 'club_leader'))).toEqual(['5', '8']);
    expect(registerEntries(left, new Date(2026, 9, 21), 'club_leader').map(entry => entry.id)).not.toContain('8');
    // An ended membership with a home hall of the leader's club (archived too) is still the leader's «без группы».
    expect(placeState(left, base.athletes![2], 'club_leader')).toBe('unassigned');
    // Only inactive rows in an archived group of the leader: the membership is still active on the server → not former.
    expect(placeState(left, base.athletes![1], 'club_leader')).toBe('unassigned');
    // The administrator keeps every athlete editable.
    expect(placeState(left, denis, 'federation_admin')).toBe('unassigned');
  });
  it('0.8.3: a leader removes an athlete without a home hall from the only group → still «без группы» and can be put back', () => {
    const remove: Command = { id: 'r', type: 'groupMembership.upsert', payload: { groupId: 101, athleteId: 9, active: false } };
    const start: Collections = { ...base, athletes: [...base.athletes!, { id: 9, fullName: 'Захаров Марк' }],
      memberships: [...base.memberships!, { id: '101:9', groupId: 101, athleteId: 9, active: true }] };
    const removed = projectPending(start, [remove]);
    const mark = removed.athletes!.find(athlete => athlete.id === 9)!;
    expect(mark.homePointId).toBe(11); // the hall of the group, like the 0.8.3 server
    expect(placeState(removed, mark, 'club_leader')).toBe('unassigned');
    expect(ids(trainingAthletes(removed, '', '', true, false, 'club_leader'))).toContain('9');
    expect(ids(formerAthletes(removed, 'club_leader'))).not.toContain('9');
    const back = projectPending(start, [remove, { id: 'b', type: 'groupMembership.upsert', payload: { groupId: 100, athleteId: 9, active: true } }]);
    expect(placeState(back, back.athletes!.find(athlete => athlete.id === 9)!, 'club_leader')).toBe('grouped');
    // Another active group left, or an existing home hall: the hall is not touched.
    const two = projectPending({ ...start, memberships: [...start.memberships!, { id: '100:9', groupId: 100, athleteId: 9, active: true }] }, [remove]);
    expect(two.athletes!.find(athlete => athlete.id === 9)!.homePointId).toBeUndefined();
    const own = projectPending({ ...start, athletes: [...base.athletes!, { id: 9, fullName: 'Захаров Марк', homePointId: 20 }] }, [remove]);
    expect(own.athletes!.find(athlete => athlete.id === 9)!.homePointId).toBe(20);
    // Added to a group without a home hall: the group's hall becomes the home hall.
    const added = projectPending({ ...base, athletes: [{ id: 4, fullName: 'Васильев Илья' }] }, [{ id: 'a', type: 'groupMembership.upsert', payload: { groupId: 100, athleteId: 4, active: true } }]);
    expect(added.athletes![0].homePointId).toBe(10);
  });
  it('a coach: athletes without a membership in the coach\'s groups are former, never «без группы»', () => {
    expect(unassignedAthletes(base, '', true, 'coach')).toEqual([]);
    expect(ids(formerAthletes(base, 'coach'))).toEqual(['2', '3', '4', '5', '7']);
  });
  it('the «Без группы» count equals the «Без группы» list of the distribution screen (inactive hidden in both)', () => {
    const list = trainingAthletes(base, '', '', true, false, 'club_leader');
    expect(unassignedCount(base, 'club_leader')).toBe(list.length);
    expect(ids(list)).toEqual(['2', '3', '4', '7']);
    expect(ids(trainingAthletes(base, '', '', true, true, 'club_leader'))).toEqual(['2', '3', '4', '7']); // 6 is in a group
  });
  it('distribution: club / hall filters narrow the list and keep athletes without a hall as candidates; search + filter combine', () => {
    const candidates = true;
    expect(ids(trainingAthletes(base, '', '', false, false, 'federation_admin', { clubId: '2', candidates }))).toEqual(['3', '4', '7']);
    expect(ids(trainingAthletes(base, '', '', false, false, 'federation_admin', { pointId: '11', candidates }))).toEqual(['1', '3', '4']);
    expect(ids(trainingAthletes(base, 'петр', '', false, false, 'federation_admin', { clubId: '1', candidates }))).toEqual(['1']);
    expect(ids(trainingAthletes(base, '', '100', false, true, 'federation_admin', { clubId: '2', candidates }))).toEqual(['1', '6']); // roster ignores the place
  });
  it('0.9.1 «Спортсмены»: athletes without a hall are not under a club or hall filter', () => {
    expect(ids(trainingAthletes(base, '', '', false, false, 'federation_admin', { clubId: '2' }))).toEqual(['7']);
    expect(ids(trainingAthletes(base, '', '', false, false, 'federation_admin', { pointId: '11' }))).toEqual(['1']);
    expect(inPlace(base, base.athletes![3], { pointId: '10' })).toBe(false);
  });
  it('search: «ё» as «е», any word order, surname + passport in the register', () => {
    expect(nameMatches(base.athletes![1], 'семенова')).toBe(true);
    expect(nameMatches(base.athletes![0], 'Петр Иванов')).toBe(true);
    expect(nameMatches(base.athletes![0], 'Петр Сидоров')).toBe(false);
    const entries = registerEntries({ ...base, athletes: [{ id: 9, fullName: 'Алексеев Фёдор', sportsPassportNo: '77 123' }] }, new Date(2026, 9, 21));
    expect(filterRegister(entries, { search: 'федор алексеев' }).map(entry => entry.id)).toEqual(['9']);
    expect(filterRegister(entries, { search: '77 123' }).map(entry => entry.id)).toEqual(['9']);
  });
  it('register places: archived groups and halls no longer match the place filters', () => {
    const entries = registerEntries(base, new Date(2026, 9, 21), 'federation_admin');
    const anna = entries.find(entry => entry.id === '2')!;
    expect(anna.groupIds).toEqual([]);
    expect(anna.place).toBe('Зал Север');
    expect(entries.find(entry => entry.id === '3')!.place).toBe('без зала');
    expect(filterRegister(entries, { groupId: '102' })).toEqual([]);
  });
  it('a choice that is no longer offered counts as «Все»', () => {
    expect(offeredOrAll(base.groups!.slice(0, 2), '100')).toBe('100');
    expect(offeredOrAll(base.groups!.slice(0, 2), '102')).toBe('');
  });
  it('new athletes added offline are listed as waiting until the sync', () => {
    const outbox: Command[] = [
      { id: 'a', type: 'athlete.create', payload: { familyId: 3, pointId: '10', fullName: 'Новиков Лев', birthDate: '2016-01-01' } },
      { id: 'b', type: 'family.create', payload: { pointId: '11', groupId: '101', representativeName: 'Мама', phone: '+7900', athletes: [{ fullName: 'Орлова Ия' }, { fullName: 'Орлов Ян' }] } },
      { id: 'c', type: 'attendance.upsert', payload: {} },
    ];
    expect(pendingNewAthletes(outbox).map(item => [item.name, item.pointId, item.groupId])).toEqual([
      ['Новиков Лев', '10', ''], ['Орлов Ян', '11', '101'], ['Орлова Ия', '11', '101'],
    ]);
    // 0.8.3: a command the server already applied (waiting only for the snapshot) is not «ждут отправки».
    expect(pendingNewAthletes(outbox, ['b']).map(item => item.name)).toEqual(['Новиков Лев']);
  });
  it('«О приложении» counts only the changes still to send (0.8.3)', () => {
    expect(unsentCount({ outbox: [{ id: 'a', type: 'athlete.create', payload: {} }, { id: 'b', type: 'attendance.upsert', payload: {} }], applied: ['b'] })).toBe(1);
  });
});
