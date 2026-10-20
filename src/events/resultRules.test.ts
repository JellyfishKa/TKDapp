import { describe, expect, it } from 'vitest';
import { projectPending } from '../offlineQueue';
import { commandLabel } from '../screens/model';
import type { Collections, Command } from '../types';
import {
  PLACES, PLACE_LABELS, athleteResults, buildResultCommand, clubMedalTable, countMedals, medalLine, medalOf, placeOf, projectResult, resultOf,
  resultRows, resultsOpen, resultsPath, totalMedals,
} from './resultRules';

// Demo data only.
const event = { id: 7, type: 'competition', title: 'Кубок Тестовой области', startsOn: '2026-10-18', endsOn: '2026-10-19' };
const during = new Date(2026, 9, 18, 9, 0);
const before = new Date(2026, 9, 17, 23, 0);
const base: Collections = {
  events: [event, { id: 8, type: 'competition', title: 'Первенство клуба', startsOn: '2026-05-10' }],
  clubs: [{ id: 1, name: 'Клуб Альфа' }, { id: 2, name: 'Клуб Бета' }],
  points: [{ id: 11, clubId: 1, name: 'Зал 1' }, { id: 21, clubId: 2, name: 'Зал 2' }],
  groups: [{ id: 101, pointId: 11, name: 'Дети' }, { id: 201, pointId: 21, name: 'Юниоры' }],
  memberships: [{ id: '101:5', groupId: 101, athleteId: 5, active: true }, { id: '201:6', groupId: 201, athleteId: 6, active: true }],
  athletes: [
    { id: 5, fullName: 'Тестов Пётр Иванович', lastName: 'Тестов', firstName: 'Пётр', patronymic: 'Иванович' },
    { id: 6, fullName: 'Пробная Анна Сергеевна', lastName: 'Пробная', firstName: 'Анна', patronymic: 'Сергеевна' },
    { id: 9, fullName: 'Безклубный Иван Иванович' },
  ],
  eventEntries: [
    { id: 15, eventId: 7, athleteId: 5, status: 'verified' },
    { id: 16, eventId: 7, athleteId: 6, status: 'verified' },
    { id: 17, eventId: 7, athleteId: 9, status: 'withdrawn' },
    { id: 18, eventId: 8, athleteId: 5, status: 'verified' },
  ],
  entryDisciplines: [
    { id: '15:sparring', entryId: 15, discipline: 'sparring', weightCategory: '-42 кг' },
    { id: '15:tul', entryId: 15, discipline: 'tul' },
    { id: '16:tul', entryId: 16, discipline: 'tul' },
  ],
  performances: [
    { id: 40, entryId: 15, discipline: 'sparring', placing: 1, resultNote: 'досрочно', version: 1 },
    { id: 41, entryId: 16, discipline: 'tul', placing: 2, version: 1 },
    { id: 42, entryId: 18, discipline: 'tul', placing: null, version: 1 },
  ],
};
const entry15 = base.eventEntries![0];
const command = (type: string, payload: Record<string, unknown>, id = 'c1'): Command => ({ id, type, payload });

describe('rules', () => {
  it('picker: 1/2/3 and «участие» with Russian labels and command names', () => {
    expect(PLACES).toEqual([1, 2, 3, 0]);
    expect(PLACES.map(place => PLACE_LABELS[place])).toEqual(['1 место', '2 место', '3 место', 'Участие']);
    expect(commandLabel('event.result.set')).toBe('Результат турнира');
    expect(commandLabel('event.result.clear')).toBe('Отмена результата турнира');
    expect(resultsPath(7)).toBe('/api/mobile/events/7/results.xlsx');
  });
  it('results open from the first day of a competition', () => {
    expect(resultsOpen(event, during)).toBe(true);
    expect(resultsOpen(event, before)).toBe(false);
    expect(resultsOpen({ ...event, type: 'camp' }, during)).toBe(false);
    expect(resultsOpen(undefined, during)).toBe(false);
  });
  it('place of a stored result: 1/2/3, «участие» for no or a lower place, null when not recorded', () => {
    expect([{ id: 1, placing: 1 }, { id: 2, placing: 3 }, { id: 3, placing: null }, { id: 4, placing: 5 }].map(placeOf)).toEqual([1, 3, 0, 0]);
    expect(placeOf(undefined)).toBeNull();
  });
  it('builds set for a new place, null placing for «участие», clear for the same place again', () => {
    const ctx = { role: 'coach', event, now: during };
    expect(buildResultCommand(base, entry15, 'tul', 3, ctx)).toEqual({ ok: true, type: 'event.result.set', payload: { entryId: 15, discipline: 'tul', placing: 3 } });
    expect(buildResultCommand(base, entry15, 'tul', 0, ctx)).toEqual({ ok: true, type: 'event.result.set', payload: { entryId: 15, discipline: 'tul', placing: null } });
    expect(buildResultCommand(base, entry15, 'sparring', 1, ctx)).toEqual({ ok: true, type: 'event.result.clear', payload: { entryId: 15, discipline: 'sparring' } });
    expect(buildResultCommand(base, entry15, 'sparring', 2, ctx)).toMatchObject({ ok: true, type: 'event.result.set', payload: { placing: 2 } });
  });
  it('refuses before the first day, for an unsent entry and for a discipline not in the application', () => {
    expect(buildResultCommand(base, entry15, 'tul', 1, { role: 'federation_admin', event, now: before })).toEqual({ ok: false, error: 'Результаты можно записать с первого дня турнира.' });
    expect(buildResultCommand(base, { ...entry15, id: 'local:x' }, 'tul', 1, { role: 'coach', event, now: during }).ok).toBe(false);
    expect(buildResultCommand(base, entry15, 'power', 1, { role: 'coach', event, now: during })).toEqual({ ok: false, error: 'Спортсмен не заявлен в этой дисциплине.' });
    expect(buildResultCommand(base, entry15, 'boxing', 1, { role: 'coach', event, now: during }).ok).toBe(false);
  });
});

describe('medal math', () => {
  it('counts 1/2/3 as medals and everything else as participation', () => {
    expect([1, 2, 3, null, 4].map(medalOf)).toEqual(['gold', 'silver', 'bronze', 'participation', 'participation']);
    expect(countMedals([{ id: 1, placing: 1 }, { id: 2, placing: 1 }, { id: 3, placing: 3 }, { id: 4, placing: null }])).toEqual({ gold: 2, silver: 0, bronze: 1, participation: 1 });
    expect(medalLine({ gold: 1, silver: 2, bronze: 0, participation: 4 })).toBe('Золото 1 · Серебро 2 · Бронза 0 · Участие 4');
  });
  it('rows of the tournament: active entries by name with registered disciplines in sheet order and their results', () => {
    const rows = resultRows(base, 7);
    expect(rows.map(row => [row.name, row.clubId, row.lines.map(line => `${line.label}:${line.place}`)])).toEqual([
      ['Пробная Анна Сергеевна', '2', ['Туль:2']],
      ['Тестов Пётр Иванович', '1', ['Масоги:1', 'Туль:null']],
    ]);
    expect(totalMedals(rows)).toEqual({ gold: 1, silver: 1, bronze: 0, participation: 0 });
  });
  it('per-club table: by gold, silver, bronze; clubs without results left out; no club last', () => {
    const collections: Collections = { ...base,
      eventEntries: [...base.eventEntries!, { id: 19, eventId: 7, athleteId: 9, status: 'verified' }],
      entryDisciplines: [...base.entryDisciplines!, { id: '19:tul', entryId: 19, discipline: 'tul' }],
      performances: [...base.performances!, { id: 43, entryId: 19, discipline: 'tul', placing: 1 }, { id: 44, entryId: 15, discipline: 'tul', placing: null }] };
    const table = clubMedalTable(collections, resultRows(collections, 7));
    expect(table.map(club => [club.clubId, club.name, club.gold, club.silver, club.bronze, club.participation])).toEqual([
      ['1', 'Клуб Альфа', 1, 0, 0, 1], ['2', 'Клуб Бета', 0, 1, 0, 0], ['none', 'Без клуба', 1, 0, 0, 0]]);
  });
});

describe('offline projection', () => {
  it('set adds a pending result with the entry\'s event and athlete; a second set updates the same row', () => {
    const projected = projectPending(base, [command('event.result.set', { entryId: 15, discipline: 'tul', placing: 3 })]);
    const row = resultOf(projected, 15, 'tul');
    expect(row).toMatchObject({ id: 'local:c1', entryId: 15, discipline: 'tul', placing: 3, eventId: 7, athleteId: 5, pendingSync: true });
    const again = projectPending(base, [command('event.result.set', { entryId: 15, discipline: 'tul', placing: 3 }), command('event.result.set', { entryId: 15, discipline: 'tul', placing: null, note: 'травма' }, 'c2')]);
    expect((again.performances || []).filter(p => p.entryId === 15 && p.discipline === 'tul')).toEqual([expect.objectContaining({ id: 'local:c1', placing: null, resultNote: 'травма' })]);
  });
  it('set over a synced result keeps its id and version; clear removes it', () => {
    const updated = projectPending(base, [command('event.result.set', { entryId: 15, discipline: 'sparring', placing: 2 })]);
    expect(resultOf(updated, 15, 'sparring')).toMatchObject({ id: 40, placing: 2, resultNote: 'досрочно', version: 1, pendingSync: true });
    const cleared = projectPending(base, [command('event.result.clear', { entryId: 15, discipline: 'sparring' })]);
    expect(resultOf(cleared, 15, 'sparring')).toBeUndefined();
    expect(cleared.performances).toHaveLength(2);
  });
  it('ignores malformed commands and leaves other collections untouched', () => {
    expect(projectResult(base, command('event.result.set', { discipline: 'tul', placing: 1 }))).toBe(base);
    expect(projectResult(base, command('event.result.set', { entryId: 15, discipline: 'boxing', placing: 1 }))).toBe(base);
    const projected = projectPending(base, [command('event.result.set', { entryId: 16, discipline: 'tul', placing: 1 })]);
    expect(projected.eventEntries).toBe(base.eventEntries);
  });
});

describe('athlete card «Результаты турниров»', () => {
  it('lists every result, latest tournament first, with labels and the pending mark', () => {
    const projected = projectPending(base, [command('event.result.set', { entryId: 15, discipline: 'tul', placing: null })]);
    expect(athleteResults(projected, 5).map(r => [r.eventTitle, r.startsOn, r.discipline, r.place, r.medal, r.note, r.pending])).toEqual([
      ['Кубок Тестовой области', '2026-10-18', 'Масоги', '1 место', 'gold', 'досрочно', false],
      ['Кубок Тестовой области', '2026-10-18', 'Туль', 'Участие', 'participation', '', true],
      ['Первенство клуба', '2026-05-10', 'Туль', 'Участие', 'participation', '', false],
    ]);
    expect(athleteResults(base, 6).map(r => r.place)).toEqual(['2 место']);
    expect(athleteResults(base, 9)).toEqual([]);
  });
});
