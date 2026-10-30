import { describe, expect, it } from 'vitest';
import { projectPending } from '../offlineQueue';
import type { Collections, Command } from '../types';
import {
  athleteResults, buildResultCommand, countMedals, markingProgress, myAthleteIds, outcomeOf, outcomePayload, resultOf, resultRows, scopeRows, sortForMarking,
} from './resultRules';

// 0.8.4 results: rounds of elimination, «не выступал», the coach's view. Demo data only.
const event = { id: 7, type: 'competition', title: 'Кубок Тестовой области', startsOn: '2026-10-18', endsOn: '2026-10-19' };
const during = new Date(2026, 9, 18, 9, 0);
const base: Collections = {
  events: [event],
  clubs: [{ id: 1, name: 'Клуб Альфа' }, { id: 2, name: 'Клуб Бета' }],
  points: [{ id: 11, clubId: 1, name: 'Зал 1' }, { id: 21, clubId: 2, name: 'Зал 2' }],
  groups: [{ id: 101, pointId: 11, name: 'Дети' }, { id: 201, pointId: 21, name: 'Юниоры' }],
  memberships: [{ id: '101:5', groupId: 101, athleteId: 5, active: true }, { id: '201:6', groupId: 201, athleteId: 6, active: true }, { id: '101:9', groupId: 101, athleteId: 9, active: false }],
  staffGrants: [{ id: 1, staffId: 77, groupId: 201 }],
  athletes: [
    { id: 5, fullName: 'Тестов Пётр Иванович', lastName: 'Тестов', firstName: 'Пётр', patronymic: 'Иванович' },
    { id: 6, fullName: 'Пробная Анна Сергеевна', lastName: 'Пробная', firstName: 'Анна', patronymic: 'Сергеевна' },
    { id: 9, fullName: 'Безклубный Иван Иванович' },
  ],
  eventEntries: [
    { id: 15, eventId: 7, athleteId: 5, status: 'verified' },
    { id: 16, eventId: 7, athleteId: 6, status: 'verified' },
    { id: 19, eventId: 7, athleteId: 9, status: 'verified' },
  ],
  entryDisciplines: [
    { id: '15:sparring', entryId: 15, discipline: 'sparring' },
    { id: '15:tul', entryId: 15, discipline: 'tul' },
    { id: '16:tul', entryId: 16, discipline: 'tul' },
    { id: '19:tul', entryId: 19, discipline: 'tul' },
  ],
  performances: [
    { id: 40, entryId: 15, discipline: 'sparring', placing: 1, version: 1 },
    { id: 41, entryId: 16, discipline: 'tul', placing: 2, version: 1 },
  ],
};
const entry15 = base.eventEntries![0];
const ctx = { role: 'coach', event, now: during };
const command = (type: string, payload: Record<string, unknown>, id = 'c1'): Command => ({ id, type, payload });

describe('outcomes: rounds and «не выступал»', () => {
  it('picker → payload: a place clears the stage, a round and «не выступал» carry no place', () => {
    expect(outcomePayload('1')).toEqual({ placing: 1, stage: null });
    expect(outcomePayload('1/16')).toEqual({ placing: null, stage: '1/16' });
    expect(outcomePayload('participation')).toEqual({ placing: null, stage: null });
    expect(outcomePayload('dns')).toEqual({ placing: null, stage: 'dns' });
    expect(buildResultCommand(base, entry15, 'tul', '1/8', ctx)).toEqual({ ok: true, type: 'event.result.set', payload: { entryId: 15, discipline: 'tul', placing: null, stage: '1/8' } });
    expect(buildResultCommand(base, entry15, 'tul', 'dns', ctx)).toEqual({ ok: true, type: 'event.result.set', payload: { entryId: 15, discipline: 'tul', placing: null, stage: 'dns' } });
  });
  it('tapping the chosen round again clears it; another outcome replaces it', () => {
    const withStage: Collections = { ...base, performances: [...base.performances!, { id: 50, entryId: 15, discipline: 'tul', placing: null, stage: '1/8' }] };
    expect(buildResultCommand(withStage, entry15, 'tul', '1/8', ctx)).toEqual({ ok: true, type: 'event.result.clear', payload: { entryId: 15, discipline: 'tul' } });
    expect(buildResultCommand(withStage, entry15, 'tul', '1/4', ctx)).toMatchObject({ type: 'event.result.set', payload: { stage: '1/4' } });
    expect(buildResultCommand(withStage, entry15, 'tul', 'participation', ctx)).toMatchObject({ type: 'event.result.set', payload: { placing: null, stage: null } });
  });
  it('projection keeps the stage; a place or an unknown stage drops it', () => {
    const staged = projectPending(base, [command('event.result.set', { entryId: 15, discipline: 'tul', placing: null, stage: '1/32' })]);
    expect(resultOf(staged, 15, 'tul')).toMatchObject({ placing: null, stage: '1/32', pendingSync: true });
    expect(outcomeOf(resultOf(staged, 15, 'tul'))).toBe('1/32');
    const placed = projectPending(staged, [command('event.result.set', { entryId: 15, discipline: 'tul', placing: 3, stage: '1/8' }, 'c2')]);
    expect(resultOf(placed, 15, 'tul')).toMatchObject({ placing: 3, stage: null });
    const odd = projectPending(base, [command('event.result.set', { entryId: 15, discipline: 'tul', placing: null, stage: 'final' })]);
    expect(outcomeOf(resultOf(odd, 15, 'tul'))).toBe('participation');
    const dns = projectPending(base, [command('event.result.set', { entryId: 16, discipline: 'tul', placing: null, stage: 'dns' })]);
    expect(outcomeOf(resultOf(dns, 16, 'tul'))).toBe('dns');
  });
  it('medal counters leave «не выступал» out; a round counts as participation', () => {
    expect(countMedals([{ id: 1, placing: 1 }, { id: 2, placing: null, stage: 'dns' }, { id: 3, placing: null, stage: '1/8' }, { id: 4, placing: null }]))
      .toEqual({ gold: 1, silver: 0, bronze: 0, participation: 2 });
  });
  it('athlete card reads rounds and «не выступал» as sentences in the athlete\'s gender', () => {
    const projected = projectPending(base, [command('event.result.set', { entryId: 16, discipline: 'tul', placing: null, stage: 'dns' }),
      command('event.result.set', { entryId: 15, discipline: 'tul', placing: null, stage: '1/4' }, 'c2')]);
    expect(athleteResults(projected, 6).map(r => r.place)).toEqual(['Не выступала']);
    expect(athleteResults(projected, 5).map(r => r.place)).toEqual(['1 место', 'Выбыл в 1/4']);
  });
});

describe('coach view: my athletes, order, progress', () => {
  it('«my athletes» = active members of the profile groups and of the coach\'s grants', () => {
    expect([...myAthleteIds(base, { groupIds: [101] })]).toEqual(['5']);
    expect([...myAthleteIds(base, { id: 77, groupIds: [] })]).toEqual(['6']);
    expect([...myAthleteIds(base, { id: 77, groupIds: [101] })].sort()).toEqual(['5', '6']);
    expect(myAthleteIds(base, { groupIds: [] }).size).toBe(0);
  });
  it('«Мои / Все» filter', () => {
    const rows = resultRows(base, 7);
    expect(scopeRows(rows, 'mine', new Set(['5'])).map(row => row.athleteId)).toEqual(['5']);
    expect(scopeRows(rows, 'all', new Set(['5']))).toHaveLength(3);
  });
  it('athletes still to mark first, then by name; progress counts athletes with every discipline marked', () => {
    const rows = resultRows(base, 7);
    expect(rows.map(row => [row.name, row.marked, row.done])).toEqual([
      ['Безклубный Иван Иванович', 0, false], ['Пробная Анна Сергеевна', 1, true], ['Тестов Пётр Иванович', 1, false]]);
    expect(sortForMarking(rows).map(row => row.athleteId)).toEqual(['9', '5', '6']);
    // The screen keeps the order it opened with: a just-marked athlete stays where the finger is.
    expect(sortForMarking(rows, () => false).map(row => row.athleteId)).toEqual(['9', '6', '5']);
    expect(markingProgress(rows)).toEqual({ marked: 1, total: 3, text: 'Отмечено 1 из 3' });
  });
  it('rows without disciplines are neither «to mark» nor counted', () => {
    const noLines: Collections = { ...base, entryDisciplines: base.entryDisciplines!.filter(row => row.entryId !== 19) };
    const rows = resultRows(noLines, 7);
    expect(markingProgress(rows)).toEqual({ marked: 1, total: 2, text: 'Отмечено 1 из 2' });
    expect(sortForMarking(rows).map(row => row.athleteId)).toEqual(['5', '9', '6']);
  });
  it('the protocol category comes with each line', () => {
    const withProtocol: Collections = { ...base, protocolPlacements: [{ id: 1, eventId: 7, entryId: 15, discipline: 'sparring', categoryId: 3, categoryNumber: 12, categoryTitle: 'Юноши 12–13 лет 4–3 гуп, от 36 до 42 кг', mat: null, day: null, flags: [] }] };
    const row = resultRows(withProtocol, 7).find(item => item.athleteId === '5')!;
    expect(row.lines.map(line => line.placement?.categoryNumber ?? null)).toEqual([12, null]);
  });
});
