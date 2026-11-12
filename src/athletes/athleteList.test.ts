import { describe, expect, it } from 'vitest';
import type { Collections } from '../types';
import { ListFilters, emptyListHint, listAthletes, listTitle, waitingInList } from './athleteList';
import { PendingAthlete, inPlace } from './placement';
import { trainingAthletes } from '../training';

// 0.9.1 «Спортсмены»: the filters really filter, the header names what is shown (synthetic names only).
const data: Collections = {
  clubs: [{ id: 1, name: 'Клуб А' }, { id: 2, name: 'Клуб Б' }],
  points: [{ id: 10, clubId: 1, name: 'Северный' }, { id: 11, clubId: 1, name: 'Южный' }, { id: 20, clubId: 2, name: 'Зал Б' }],
  groups: [{ id: 100, pointId: 10, name: 'Старшие' }, { id: 101, pointId: 10, name: 'Младшие' }, { id: 200, pointId: 20, name: 'Группа Б' }],
  memberships: [
    { id: '100:1', groupId: 100, athleteId: 1, active: true },
    { id: '100:2', groupId: 100, athleteId: 2, active: true },
    { id: '101:3', groupId: 101, athleteId: 3, active: true },
    { id: '200:4', groupId: 200, athleteId: 4, active: true },
    { id: '100:6', groupId: 100, athleteId: 6, active: true },
  ],
  athletes: [
    { id: 1, fullName: 'Альфа Иван' },
    { id: 2, fullName: 'Бета Олег' },
    { id: 3, fullName: 'Гамма Илья' },
    { id: 4, fullName: 'Дельта Ян' },
    { id: 5, fullName: 'Эпсилон Лев' }, // no hall, no group
    { id: 6, fullName: 'Зета Марк', status: 'inactive' },
    { id: 7, fullName: 'Эта Глеб', homePointId: 10 }, // hall, no group
  ],
};
const none: ListFilters = { search: '', clubId: '', pointId: '', groupId: '', unassigned: false, inactive: false };
const ids = (rows: Array<{ id: unknown }>) => rows.map(row => String(row.id)).sort();

describe('0.9.1 «Спортсмены» list filters', () => {
  it('a chosen group lists only its members, for the administrator and the coach', () => {
    expect(ids(listAthletes(data, { ...none, groupId: '100' }, 'federation_admin'))).toEqual(['1', '2']);
    expect(ids(listAthletes(data, { ...none, groupId: '100' }, 'coach'))).toEqual(['1', '2']);
    expect(ids(listAthletes(data, { ...none, groupId: '100', search: 'бета' }, 'club_leader'))).toEqual(['2']);
  });
  it('an athlete without a hall is not under a hall or a club filter, only under «Без группы»', () => {
    expect(ids(listAthletes(data, { ...none, pointId: '10' }, 'federation_admin'))).toEqual(['1', '2', '3', '7']);
    expect(ids(listAthletes(data, { ...none, clubId: '2' }, 'federation_admin'))).toEqual(['4']);
    expect(ids(listAthletes(data, { ...none, unassigned: true }, 'federation_admin'))).toEqual(['5', '7']);
    expect(ids(listAthletes(data, { ...none, unassigned: true, pointId: '10' }, 'federation_admin'))).toEqual(['7']);
    expect(inPlace(data, data.athletes![4], { pointId: '10' })).toBe(false);
    expect(inPlace(data, data.athletes![4], { clubId: '1' })).toBe(false);
    expect(inPlace(data, data.athletes![4], {})).toBe(true);
  });
  it('halls add up to no more than everyone', () => {
    const all = listAthletes(data, none, 'federation_admin').length;
    const byHall = ['10', '11', '20'].map(pointId => listAthletes(data, { ...none, pointId }, 'federation_admin').length);
    expect(all).toBe(6);
    expect(byHall.reduce((sum, n) => sum + n, 0)).toBeLessThanOrEqual(all);
  });
  it('the distribution list keeps athletes without a hall as candidates under every hall (unchanged)', () => {
    expect(inPlace(data, data.athletes![4], { pointId: '10', candidates: true })).toBe(true);
    expect(ids(trainingAthletes(data, '', '', false, false, 'federation_admin', { pointId: '11', candidates: true }))).toEqual(['5']);
  });
  it('«Не занимаются» lists only those who do not train; «Без группы» is for editors only', () => {
    expect(ids(listAthletes(data, { ...none, inactive: true }, 'federation_admin'))).toEqual(['6']);
    expect(ids(listAthletes(data, { ...none, inactive: true, groupId: '101' }, 'federation_admin'))).toEqual([]);
    expect(ids(listAthletes(data, none, 'federation_admin'))).not.toContain('6');
    // A coach has no «Без группы»: the flag is ignored rather than emptying the list.
    expect(ids(listAthletes(data, { ...none, unassigned: true }, 'coach'))).toEqual(['1', '2', '3', '4']);
    // «Без группы» wins over a group left chosen.
    expect(ids(listAthletes(data, { ...none, unassigned: true, groupId: '100' }, 'federation_admin'))).toEqual(['5', '7']);
  });
});

describe('0.9.1 «Спортсмены» athletes waiting to be sent', () => {
  const pending: PendingAthlete[] = [
    { commandId: 'a:0', name: 'Новый Без Зала', pointId: '', groupId: '' },
    { commandId: 'b:0', name: 'Новый Северный', pointId: '10', groupId: '' },
    { commandId: 'c:0', name: 'Новый В Группе', pointId: '10', groupId: '100' },
    { commandId: 'd:0', name: 'Новый Клуб Б', pointId: '20', groupId: '' },
  ];
  const names = (rows: PendingAthlete[]) => rows.map(row => row.name);
  it('follow the hall and club filters like the list: no hall → not under a hall or club', () => {
    expect(names(waitingInList(data, pending, none, 'club_leader'))).toEqual(['Новый Без Зала', 'Новый Северный', 'Новый В Группе', 'Новый Клуб Б']);
    expect(names(waitingInList(data, pending, { ...none, pointId: '10' }, 'club_leader'))).toEqual(['Новый Северный', 'Новый В Группе']);
    expect(names(waitingInList(data, pending, { ...none, clubId: '2' }, 'federation_admin'))).toEqual(['Новый Клуб Б']);
    expect(names(waitingInList(data, pending, { ...none, clubId: '1' }, 'federation_admin'))).toEqual(['Новый Северный', 'Новый В Группе']);
  });
  it('«Без группы» keeps those without a group; a group, «Не занимаются» or a coach show none; search by name', () => {
    expect(names(waitingInList(data, pending, { ...none, unassigned: true }, 'club_leader'))).toEqual(['Новый Без Зала', 'Новый Северный', 'Новый Клуб Б']);
    expect(waitingInList(data, pending, { ...none, groupId: '100' }, 'club_leader')).toEqual([]);
    expect(waitingInList(data, pending, { ...none, inactive: true }, 'club_leader')).toEqual([]);
    expect(waitingInList(data, pending, none, 'coach')).toEqual([]);
    expect(names(waitingInList(data, pending, { ...none, search: 'северный' }, 'club_leader'))).toEqual(['Новый Северный']);
  });
});

describe('0.9.1 «Спортсмены» list title', () => {
  it('names what is shown', () => {
    expect(listTitle({ groupName: 'Старшие', hallName: 'Северный' }, 3)).toBe('Старшие: 3');
    expect(listTitle({ hallName: 'Северный' }, 4)).toBe('Зал Северный: 4');
    expect(listTitle({ hallName: 'Зал Северный' }, 4)).toBe('Зал Северный: 4');
    expect(listTitle({ search: 'ив', groupName: 'Старшие' }, 2)).toBe('Найдено: 2');
    expect(listTitle({ unassigned: true, hallName: 'Северный' }, 3)).toBe('Без группы: 3');
    expect(listTitle({ inactive: true }, 1)).toBe('Не занимаются: 1');
    expect(listTitle({ clubName: 'Клуб А' }, 5)).toBe('Клуб А: 5');
    expect(listTitle({}, 38)).toBe('Все: 38');
    expect(listTitle({ search: '   ' }, 38)).toBe('Все: 38');
  });
  it('never says «Все» when a filter narrows the list', () => {
    for (const filters of [{ search: 'а' }, { unassigned: true }, { inactive: true }, { groupName: 'Г' }, { hallName: 'З' }, { clubName: 'К' }]) {
      expect(listTitle(filters, 1).startsWith('Все')).toBe(false);
    }
  });
});

describe('0.9.1 «Спортсмены» empty list hint', () => {
  it('no athletes on the phone at all', () => {
    expect(emptyListHint({}, false, 0).title).toBe('Спортсменов пока нет');
  });
  it('says which filter to loosen, in plain words', () => {
    const hint = emptyListHint({ search: 'щ', groupName: 'Старшие', unassigned: false }, true, 2);
    expect(hint.title).toBe('Никого не найдено');
    expect(hint.detail).toContain('поиск');
    expect(hint.detail).toContain('«Все»');
    expect(hint.detail).toContain('«Не занимаются»');
    expect(emptyListHint({ unassigned: true }, true, 0).detail).toContain('«Без группы»');
    expect(emptyListHint({ inactive: true }, true, 0).detail).toContain('«Не занимаются»');
  });
});
