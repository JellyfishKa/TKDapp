import { describe, expect, it } from 'vitest';
import { projectPending } from '../offlineQueue';
import type { Collections, Command } from '../types';
import { eventLevelLabel, eventLevelOf, festivalDisciplinesOf, hasFestival } from './eventLevel';
import {
  athleteResults, buildFestivalCommand, buildResultCommand, clubMedalTable, countFestivalMedals, countMedals, festivalMedalLine, festivalPlaceOf, hasMainOutcome,
  markingProgress, outcomeOf, placeLabel, projectResult, resultRows,
} from './resultRules';

// Festival stage and tournament level (TKDsite migration 040). Demo data only.
const event = { id: 7, type: 'competition', title: 'Первенство Тестовой области', startsOn: '2026-10-18', endsOn: '2026-10-19', level: 'first', festivalDisciplines: ['tul'] };
const during = new Date(2026, 9, 18, 9, 0);
const ctx = { role: 'coach', event, now: during };
const base: Collections = {
  events: [event],
  clubs: [{ id: 1, name: 'Клуб Альфа' }, { id: 2, name: 'Клуб Бета' }],
  points: [{ id: 11, clubId: 1, name: 'Зал 1' }, { id: 21, clubId: 2, name: 'Зал 2' }],
  groups: [{ id: 101, pointId: 11, name: 'Дети' }, { id: 201, pointId: 21, name: 'Юниоры' }],
  memberships: [{ id: '101:5', groupId: 101, athleteId: 5, active: true }, { id: '201:6', groupId: 201, athleteId: 6, active: true }],
  athletes: [{ id: 5, fullName: 'Тестов Пётр Иванович', sex: 'm' }, { id: 6, fullName: 'Пробная Анна Сергеевна', sex: 'f' }],
  eventEntries: [{ id: 15, eventId: 7, athleteId: 5, status: 'verified' }, { id: 16, eventId: 7, athleteId: 6, status: 'verified' }],
  entryDisciplines: [{ id: '15:tul', entryId: 15, discipline: 'tul' }, { id: '15:sparring', entryId: 15, discipline: 'sparring' }, { id: '16:tul', entryId: 16, discipline: 'tul' }],
  performances: [
    { id: 40, entryId: 15, discipline: 'tul', festivalPlace: 1, mainRecorded: true, placing: 2, version: 1 },
    { id: 41, entryId: 16, discipline: 'tul', festival_place: 3, main_recorded: false, placing: null, version: 1 },
  ],
};
const entry15 = base.eventEntries![0];
const entry16 = base.eventEntries![1];

describe('tournament level and festival disciplines', () => {
  it('reads the level and its label; an unknown level counts as not set', () => {
    expect(eventLevelOf(event)).toBe('first');
    expect(eventLevelLabel(event)).toBe('Первенство');
    expect(eventLevelLabel({ id: 1, level: 'world' })).toBe('');
    expect(eventLevelLabel(undefined)).toBe('');
  });
  it('reads festival disciplines from an array or a Postgres array text, in the sheet order', () => {
    expect(festivalDisciplinesOf({ id: 1, festival_disciplines: ['tul', 'sparring', 'kata'] })).toEqual(['sparring', 'tul']);
    expect(festivalDisciplinesOf({ id: 1, festivalDisciplines: '{tul}' })).toEqual(['tul']);
    expect(festivalDisciplinesOf({ id: 1 })).toEqual([]);
    expect(hasFestival(event, 'tul')).toBe(true);
    expect(hasFestival(event, 'sparring')).toBe(false);
  });
});

describe('festival results', () => {
  it('a festival 2/3 has no main outcome; festival 1 keeps the main outcome', () => {
    expect(festivalPlaceOf(base.performances![1])).toBe(3);
    expect(hasMainOutcome(base.performances![1])).toBe(false);
    expect(outcomeOf(base.performances![1])).toBeNull();
    expect(outcomeOf(base.performances![0])).toBe('2');
    expect(outcomeOf({ id: 1, festivalPlace: 1, mainRecorded: false })).toBeNull();
  });
  it('the lines know the festival; a festival 2/3 line is done, festival 1 waits for the main part', () => {
    const rows = resultRows(base, 7);
    const petr = rows.find(row => row.athleteId === '5')!;
    const anna = rows.find(row => row.athleteId === '6')!;
    expect(petr.lines.map(line => [line.discipline, line.festival, line.festivalPlace, line.done])).toEqual([['sparring', false, null, false], ['tul', true, 1, true]]);
    expect(anna.lines.map(line => [line.festival, line.festivalPlace, line.outcome, line.done])).toEqual([[true, 3, null, true]]);
    expect(markingProgress(rows).text).toBe('Отмечено 1 из 2');
    const waiting = resultRows({ ...base, performances: [{ id: 40, entryId: 15, discipline: 'tul', festivalPlace: 1, mainRecorded: false }] }, 7);
    expect(waiting.find(row => row.athleteId === '5')!.lines[1].done).toBe(false);
  });
  it('festival medals are counted apart; festival 2/3 is «участие» of the championship, festival 1 waiting counts nowhere', () => {
    expect(countFestivalMedals(base.performances!)).toEqual({ gold: 1, silver: 0, bronze: 1 });
    expect(countMedals(base.performances!)).toEqual({ gold: 0, silver: 1, bronze: 0, participation: 1 });
    expect(countMedals([{ id: 1, festivalPlace: 1, mainRecorded: false }])).toEqual({ gold: 0, silver: 0, bronze: 0, participation: 0 });
    // A discipline taken off the festival list later: a row with main-part data still counts as a main result.
    expect(countMedals([{ id: 1, festivalPlace: 1, mainRecorded: false, placing: 3 }])).toEqual({ gold: 0, silver: 0, bronze: 1, participation: 0 });
    expect(hasMainOutcome({ id: 1, festivalPlace: 1, mainRecorded: false, stage: '1/8' })).toBe(true);
    expect(festivalMedalLine({ gold: 1, silver: 0, bronze: 1 })).toBe('Фестиваль: золото 1 · серебро 0 · бронза 1');
    const table = clubMedalTable(base, resultRows(base, 7));
    expect(table.map(club => [club.name, club.silver, club.festival])).toEqual([
      ['Клуб Альфа', 1, { gold: 1, silver: 0, bronze: 0 }], ['Клуб Бета', 0, { gold: 0, silver: 0, bronze: 1 }],
    ]);
  });
  it('labels for the athlete card', () => {
    expect(placeLabel(base.performances![0], 'm')).toBe('Фестиваль: 1 место · Основная часть: 2 место');
    expect(placeLabel(base.performances![1], 'f')).toBe('Фестиваль: 3 место');
    expect(athleteResults(base, 6)).toEqual([expect.objectContaining({ place: 'Фестиваль: 3 место', level: 'Первенство', festivalPlace: 3 })]);
  });
});

describe('festival commands', () => {
  it('a festival place: 2/3 end the discipline, 1 waits for the main part (main: false); the same place again clears', () => {
    const empty = { ...base, performances: [] };
    expect(buildFestivalCommand(empty, entry16, 'tul', 2, ctx)).toEqual({ ok: true, type: 'event.result.set',
      payload: { entryId: 16, discipline: 'tul', festivalPlace: 2, main: false, placing: null, stage: null } });
    expect(buildFestivalCommand(base, entry16, 'tul', 3, ctx)).toEqual({ ok: true, type: 'event.result.clear', payload: { entryId: 16, discipline: 'tul' } });
  });
  it('refuses a discipline without a festival, before the first day and for an archived tournament', () => {
    expect(buildFestivalCommand(base, entry15, 'sparring', 1, ctx)).toEqual({ ok: false, error: 'В этой дисциплине турнира нет фестиваля.' });
    expect(buildFestivalCommand(base, entry15, 'tul', 1, { ...ctx, now: new Date(2026, 9, 17) }).ok).toBe(false);
    expect(buildFestivalCommand(base, entry15, 'tul', 1, { ...ctx, event: { ...event, archivedAt: '2026-10-20T10:00:00Z' } }).ok).toBe(false);
  });
  it('the main part of the festival winner keeps festivalPlace 1; un-picking it keeps the festival place', () => {
    expect(buildResultCommand(base, entry15, 'tul', '1', ctx)).toEqual({ ok: true, type: 'event.result.set',
      payload: { entryId: 15, discipline: 'tul', festivalPlace: 1, placing: 1, stage: null } });
    expect(buildResultCommand(base, entry15, 'tul', '2', ctx)).toEqual({ ok: true, type: 'event.result.set',
      payload: { entryId: 15, discipline: 'tul', festivalPlace: 1, main: false, placing: null, stage: null } });
    expect(buildResultCommand(base, entry16, 'tul', '1', ctx)).toEqual({ ok: false, error: 'В фестивале 2–3 место: в основную часть спортсмен не выходил.' });
  });
  it('the offline projection mirrors the server: festival 2/3 drop the main outcome, an absent festivalPlace keeps the stored one', () => {
    const set = (payload: Record<string, unknown>): Command => ({ id: 'c1', type: 'event.result.set', payload });
    const third = projectResult(base, set({ entryId: 15, discipline: 'tul', festivalPlace: 3, placing: 1 })).performances!.find(row => row.id === 40)!;
    expect(third).toMatchObject({ festivalPlace: 3, mainRecorded: false, placing: null, stage: null, pendingSync: true });
    const old = projectResult(base, set({ entryId: 15, discipline: 'tul', placing: 3 })).performances!.find(row => row.id === 40)!;
    expect(old).toMatchObject({ festivalPlace: 1, mainRecorded: true, placing: 3 });
    const waiting = projectResult({ ...base, performances: [] }, set({ entryId: 16, discipline: 'tul', festivalPlace: 1, main: false, placing: null, stage: null })).performances![0];
    expect(waiting).toMatchObject({ festivalPlace: 1, mainRecorded: false, placing: null });
  });
  it('event.update shows the new level and festival disciplines at once', () => {
    const projected = projectPending(base, [{ id: 'u1', type: 'event.update', entityId: 7, payload: { eventId: 7, title: 'x', level: 'cup', festivalDisciplines: ['tul', 'sparring'] } }]);
    expect(projected.events![0]).toMatchObject({ level: 'cup', festivalDisciplines: ['tul', 'sparring'] });
    expect(projectPending(base, [{ id: 'u2', type: 'event.update', payload: { eventId: 7, title: 'x' } }]).events![0]).toEqual(event);
  });
});
