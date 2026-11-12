import { describe, expect, it } from 'vitest';
import type { Collections } from '../types';
import { normalizeDrawSheetCheck } from './entryRules';
import { resultRows } from './resultRules';
import { ageRangeError } from './categoryRules';

// Demo data only.
describe('server check envelope', () => {
  it('reads the real {success, data} answer: 2 entries and the event problem', () => {
    const raw = { success: true, data: { rows: [{ entryId: 1, problems: [] }, { entryId: 2, problems: ['x'] }], ok: 0, total: 2, eventProblems: ['Не указано место проведения'] } };
    const check = normalizeDrawSheetCheck(raw);
    expect(check.total).toBe(2);
    expect(check.rows).toHaveLength(2);
    expect(check.eventProblems).toEqual(['Не указано место проведения']);
  });
});

describe('results list', () => {
  const event = { id: 7, type: 'competition', startsOn: '2026-10-18' };
  const base: Collections = {
    events: [event],
    athletes: [{ id: 1, fullName: 'Альфов А А' }, { id: 2, fullName: 'Бетов Б Б' }, { id: 3, fullName: 'Гаммов Г Г' }, { id: 4, fullName: 'Дельтов Д Д' }],
    eventEntries: [
      { id: 11, eventId: 7, athleteId: 1, status: 'verified' },
      { id: 12, eventId: 7, athleteId: 2, status: 'invited' },
      { id: 13, eventId: 7, athleteId: 3, status: 'invited' },
      { id: 14, eventId: 7, athleteId: 4, status: 'withdrawn' },
    ],
    entryDisciplines: [11, 12, 13].map(id => ({ id: `${id}:tul`, entryId: id, discipline: 'tul' })),
    performances: [{ id: 50, entryId: 13, discipline: 'tul', placing: 2, version: 1 }],
  };
  it('lists verified entries and any entry with a recorded place; not the rest', () => {
    expect(resultRows(base, 7).map(row => row.athleteId).sort()).toEqual(['1', '3']);
  });
  it('an entry paid for is required when the tournament takes payment', () => {
    const paying = { ...base, events: [{ ...event, paymentRequired: true }], charges: [{ id: 1, eventEntryId: 11, status: 'open', amountKopecks: 100, paidKopecks: 0 }] };
    expect(resultRows(paying, 7).map(row => row.athleteId)).toEqual(['3']);
    const paid = { ...paying, charges: [{ id: 1, eventEntryId: 11, status: 'open', amountKopecks: 100, paidKopecks: 100 }] };
    expect(resultRows(paid, 7).map(row => row.athleteId).sort()).toEqual(['1', '3']);
  });
});

describe('weight category age range', () => {
  it('says why «от» > «до» does not work', () => {
    expect(ageRangeError('12', '10')).toBe('Возраст «от» больше, чем «до»');
    expect(ageRangeError('10', '12')).toBeNull();
    expect(ageRangeError('10', '10')).toBeNull();
    expect(ageRangeError('', '10')).toBeNull();
  });
});
