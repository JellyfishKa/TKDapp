import { describe, expect, it } from 'vitest';
import { addAthleteRoute, navItems, selectedClubId, syncStatus } from './derived';
import type { Collections } from '../types';

const colors = { info: 'blue', danger: 'red', success: 'green' };
const collections: Collections = {
  clubs: [{ id: 1, name: 'Клуб 1' }, { id: 2, name: 'Клуб 2' }],
  points: [{ id: 5, clubId: 2, name: 'Зал' }, { id: 6, name: 'Зал без клуба' }],
  groups: [{ id: 7, pointId: 5, name: 'Группа' }, { id: 8, pointId: null, name: 'Без зала' }],
};

describe('top bar and tabs', () => {
  it('the status chip: sending, then changes that need a decision, then unsent ones, else all sent', () => {
    expect(syncStatus(true, 2, 3, colors)).toEqual({ text: 'Отправляем…', dot: 'blue' });
    expect(syncStatus(false, 2, 3, colors)).toEqual({ text: 'Требуют решения: 2', dot: 'red' });
    expect(syncStatus(false, 0, 3, colors)).toEqual({ text: 'Не отправлено: 3', dot: '#C98A12' });
    expect(syncStatus(false, 0, 0, colors)).toEqual({ text: 'Всё отправлено', dot: 'green' });
  });

  it('«Ещё» carries the number of changes that need a decision', () => {
    expect(navItems(0).map(item => [item.key, item.badge])).toEqual([['today', undefined], ['athletes', undefined], ['payments', undefined], ['events', undefined], ['more', undefined]]);
    expect(navItems(4).at(-1)).toEqual({ key: 'more', label: 'Ещё', icon: 'more', badge: 4 });
  });
});

describe('attendance selection', () => {
  it('«Новый спортсмен» starts from the selected group and its hall', () => {
    expect(addAthleteRoute(collections, '')).toEqual({ name: 'addAthlete' });
    expect(addAthleteRoute(collections, '99')).toEqual({ name: 'addAthlete' });
    expect(addAthleteRoute(collections, '7')).toEqual({ name: 'addAthlete', groupId: '7', pointId: '5' });
    expect(addAthleteRoute(collections, '8')).toEqual({ name: 'addAthlete', groupId: '8' });
  });

  it('new records go to the club of the selected hall, else the first club', () => {
    expect(selectedClubId(collections, { id: 7, pointId: 5 })).toBe(2);
    expect(selectedClubId(collections, { id: 9, pointId: 6 })).toBe(1);
    expect(selectedClubId(collections, undefined)).toBe(1);
    expect(selectedClubId({}, undefined)).toBeUndefined();
  });
});
