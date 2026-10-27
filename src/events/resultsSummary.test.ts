import { describe, expect, it } from 'vitest';
import type { Collections } from '../types';
import { resultRows } from './resultRules';
import { asCorrection, canStartCorrection, eventFinished, participantsCount, resultRank, resultsMode, summaryLines, summaryText } from './resultsSummary';

// «Результаты» after the tournament: read-only summary and «Режим исправления». Demo data only.
const event = { id: 7, type: 'competition', title: 'Кубок', startsOn: '2026-10-18', endsOn: '2026-10-19', festivalDisciplines: ['tul'] };
// Instants in UTC: the rules use the federation's day (Moscow, UTC+3) whatever the phone's time zone is.
const before = new Date('2026-10-17T09:00:00Z'), during = new Date('2026-10-19T17:00:00Z'), after = new Date('2026-10-20T06:00:00Z');

describe('mode of the results screen', () => {
  it('waiting before the first day, marking during the tournament, summary after its last day', () => {
    expect(resultsMode(event, false, before)).toBe('waiting');
    expect(resultsMode(event, false, during)).toBe('marking');
    expect(resultsMode(event, false, after)).toBe('summary');
    expect(resultsMode(event, true, after)).toBe('correcting');
    expect(resultsMode(event, true, during)).toBe('marking');
  });
  it('a one-day tournament ends with its start day; an archived one is finished and never corrected', () => {
    expect(eventFinished({ id: 1, startsOn: '2026-10-18' }, new Date('2026-10-18T20:59:00Z'))).toBe(false); // 23:59 in Moscow
    expect(eventFinished({ id: 1, startsOn: '2026-10-18' }, new Date('2026-10-18T21:05:00Z'))).toBe(true); // 00:05 in Moscow, still 18th in UTC
    const archived = { ...event, archivedAt: '2026-10-19T10:00:00Z' };
    expect(eventFinished(archived, during)).toBe(true);
    expect(resultsMode(archived, true, after)).toBe('summary');
    expect(canStartCorrection(archived, after)).toBe(false);
    expect(canStartCorrection(event, after)).toBe(true);
    expect(canStartCorrection(event, during)).toBe(false);
    expect(eventFinished(undefined)).toBe(false);
  });
  it('a correction is the same command with correction: true', () => {
    expect(asCorrection({ ok: true, type: 'event.result.set', payload: { entryId: 1, discipline: 'tul', placing: 1 } }))
      .toEqual({ ok: true, type: 'event.result.set', payload: { entryId: 1, discipline: 'tul', placing: 1, correction: true } });
    expect(asCorrection({ ok: false, error: 'Нет' })).toEqual({ ok: false, error: 'Нет' });
  });
});

describe('summary table', () => {
  it('rank: places, then the deepest round, участие, festival-only places, не выступал, nothing', () => {
    const ranks = [resultRank('1'), resultRank('3'), resultRank('1/4'), resultRank('1/8'), resultRank('participation'), resultRank(null, 2), resultRank('dns'), resultRank(null)];
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
  });
  it('texts', () => {
    expect(summaryText('2', null)).toBe('2 место');
    expect(summaryText('1/8', null, 'm')).toBe('дошёл до 1/8');
    expect(summaryText('1/8', null, 'f')).toBe('дошла до 1/8');
    expect(summaryText('participation', null)).toBe('участие');
    expect(summaryText('dns', null, 'f')).toBe('не выступала');
    expect(summaryText(null, null)).toBe('итог не отмечен');
    expect(summaryText(null, 3)).toBe('фестиваль: 3 место');
    expect(summaryText('1', 1)).toBe('фестиваль: 1 место → 1 место');
    expect(summaryText(null, 1)).toBe('фестиваль: 1 место → основная часть не отмечена');
  });
  it('one line per athlete and discipline, best result first, festival kept apart', () => {
    const collections: Collections = {
      events: [event],
      athletes: [{ id: 5, fullName: 'Альфа Пётр', sex: 'm' }, { id: 6, fullName: 'Бета Анна', sex: 'f' }, { id: 9, fullName: 'Гамма Иван', sex: 'm' }],
      eventEntries: [{ id: 15, eventId: 7, athleteId: 5, status: 'verified' }, { id: 16, eventId: 7, athleteId: 6, status: 'verified' }, { id: 19, eventId: 7, athleteId: 9, status: 'verified' }],
      entryDisciplines: [{ id: 'a', entryId: 15, discipline: 'sparring' }, { id: 'b', entryId: 15, discipline: 'tul' }, { id: 'c', entryId: 16, discipline: 'tul' }],
      performances: [
        { id: 1, entryId: 15, discipline: 'sparring', placing: null, stage: '1/8' },
        { id: 2, entryId: 15, discipline: 'tul', festivalPlace: 2, mainRecorded: false },
        { id: 3, entryId: 16, discipline: 'tul', festivalPlace: 1, mainRecorded: true, placing: 3 },
      ],
      protocolPlacements: [{ id: 1, entryId: 16, discipline: 'tul', categoryNumber: 12, categoryTitle: 'Девушки 12–13 лет', mat: 2 }],
    };
    const rows = resultRows(collections, 7);
    expect(participantsCount(rows)).toBe(2);
    expect(summaryLines(rows).map(line => [line.name, line.label, line.text, line.category, line.venue])).toEqual([
      ['Бета Анна', 'Туль', 'фестиваль: 1 место → 3 место', '№12 · Девушки 12–13 лет', 'Доянг 2'],
      ['Альфа Пётр', 'Масоги', 'дошёл до 1/8', '', ''],
      ['Альфа Пётр', 'Туль', 'фестиваль: 2 место', '', ''],
    ]);
  });
});
