import { describe, expect, it } from 'vitest';
import { Collections } from '../types';
import { findTournamentAthletes, tournamentSchedule } from './tournamentSchedule';

const data: Collections = {
  athletes: [{ id: 1, fullName: 'Алёхин Илья' }, { id: 2, fullName: 'Алёхин Илья' }],
  eventEntries: [
    { id: 10, athleteId: 1, eventId: 7, status: 'verified' }, { id: 11, athleteId: 1, eventId: 7 },
    { id: 12, athleteId: 2, eventId: 7 }, { id: 13, athleteId: 3, eventId: 7, status: 'withdrawn' },
    { id: 14, athleteId: 4, eventId: 8 },
  ],
  entryDisciplines: [{ id: 100, entryId: 10, discipline: 'tul' }, { id: 101, entryId: 11, discipline: 'sparring', weightCategory: 'до 45 кг' }],
  protocolPlacements: [
    { id: 20, eventId: 7, entryId: 10, discipline: 'tul', mat: 2, day: 1, categoryTitle: 'Группа А' },
    { id: 21, eventId: 7, entryId: 10, discipline: 'tul', mat: 3, day: 2, startTime: '10:30', categoryTitle: 'Финал' },
    { id: 22, eventId: 8, entryId: 10, discipline: 'power', mat: 8, day: 2 },
  ],
  performances: [{ id: 40, entryId: 11, discipline: 'power' }],
};
describe('турнир на телефоне', () => {
  const athletes = tournamentSchedule(data, 7);
  it('counts distinct athletes across active entries without merging namesakes or importing another event', () => {
    expect(athletes.map(a => a.id)).toEqual(['1', '2']);
    expect(athletes.map(a => a.qualifier)).toEqual(['№ 1', '№ 2']);
    expect(athletes[1].slots).toEqual([]);
    expect(athletes[0].slots.map(s => s.label)).toEqual(['Туль', 'Туль', 'Сила', 'Масоги']);
    expect(athletes[0].slots[3]).toMatchObject({ category: 'до 45 кг', mat: '', day: '', time: '' });
  });
  it('finds both namesakes, preserves heats and finals, and combines day and dojang within the same performance', () => {
    expect(findTournamentAthletes(athletes, ' иль АлеХ ', '', '')).toHaveLength(2);
    expect(findTournamentAthletes(athletes, 'Алех', '1', '3')).toEqual([]);
    const result = findTournamentAthletes(athletes, '', '2', '3');
    expect(result).toHaveLength(1);
    expect(result[0].slots).toHaveLength(1);
    expect(result[0].slots[0]).toMatchObject({ category: 'Финал', time: '10:30' });
  });
  it('preserves distinct manual performances, combines matching protocol results, and distinguishes identical names', () => {
    const roster = tournamentSchedule({ ...data,
      athletes: [{id: 1, fullName: 'Алёхин Илья', birthDate: '2014-07-01'}, {id: 2, fullName: 'Алёхин Илья', birthDate: '2015-09-01'}],
      performances: [
        { id: 30, entryId: 10, discipline: 'tul', category: 'Группа А', dojang: 'Доянг 2' },
        { id: 31, entryId: 10, discipline: 'tul', category: 'Дополнительный выход', dojang: '4' },
        { id: 32, entryId: 11, discipline: 'sparring', category: 'Категория B', dojang: '№5' },
        { id: 33, entryId: 11, discipline: 'sparring', category: 'Финал', dojang: 'Доянг 6' },
      ]}, 7);
    expect(roster.map(a => a.qualifier)).toEqual(['2014 г. р.', '2015 г. р.']);
    expect(roster[0].slots.map(s => [s.category, s.mat])).toEqual([
      ['Группа А', '2'], ['Финал', '3'], ['Дополнительный выход', '4'], ['Категория B','5'], ['Финал','6'],
    ]);
  });
});
