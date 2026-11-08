import { describe, expect, it } from 'vitest';
import { buildDuplicateDismiss, canDismissPair, duplicateCounts, duplicatePairs, otherSide, pairsOfAthlete } from './duplicates';
import { projectPending } from '../offlineQueue';
import { commandLabel } from '../screens/model';
import { c } from './mergeFixtures';

const asPair = (id: string) => duplicatePairs(c).find(p => p.id === id)!;

describe('duplicate pairs (0.9.0)', () => {
  it('pairs: under review first, then by name; per athlete; counts', () => {
    expect(duplicatePairs(c).map(p => p.id)).toEqual(['15:44', '12:40']);
    expect(pairsOfAthlete(c, 40).map(p => p.id)).toEqual(['12:40']);
    expect(duplicateCounts(c)).toEqual({ total: 2, review: 1 });
    expect(otherSide(asPair('12:40'), '12')).toEqual({ id: '40', name: 'Семёнов Пётр Ильич', website: true, club: null });
    expect(otherSide(asPair('12:40'), 40)).toEqual({ id: '12', name: 'Семенов Петр', website: false, club: 'Сокол' });
  });
  it('a pair reads the server row', () => {
    expect(asPair('15:44')).toMatchObject({ ids: ['15', '44'], names: ['Иванов Иван', 'Иванов Иван Сергеевич'], birthDate: '2014-09-01',
      website: [false, false], clubs: ['Сокол', 'Сокол'], canMerge: true, review: { id: '78', by: 'Тренер Иванова', at: '2026-11-07T09:00:00.000Z' } });
    expect(asPair('12:40').review).toBeNull();
  });
  it('dismiss: a queued command; offline the pair disappears at once', () => {
    expect(buildDuplicateDismiss(asPair('12:40'), 'coach')).toEqual({ ok: true, type: 'athleteDuplicate.dismiss', payload: { athleteIds: [12, 40] } });
    expect(buildDuplicateDismiss(asPair('15:44'), 'coach')).toEqual({ ok: false, error: 'Объединение ждёт проверки администратора.' });
    expect(buildDuplicateDismiss(asPair('15:44'), 'federation_admin')).toMatchObject({ ok: true });
    // A pair the viewer may not merge (a leader who sees another club's record) is not his to hide for everyone.
    const foreign = { ...asPair('12:40'), canMerge: false };
    expect(buildDuplicateDismiss(foreign, 'club_leader')).toEqual({ ok: false, error: '«Это разные люди» отмечает тот, кто может объединить эти записи, или администратор федерации.' });
    expect(canDismissPair(foreign, 'club_leader')).toBe(false);
    expect(canDismissPair(foreign, 'federation_admin')).toBe(true);
    expect(canDismissPair(asPair('12:40'), 'coach')).toBe(true);
    expect(canDismissPair(asPair('15:44'), 'coach')).toBe(false);
    const projected = projectPending(c, [{ id: 'u1', type: 'athleteDuplicate.dismiss', payload: { athleteIds: [12, 40] } }]);
    expect(duplicatePairs(projected).map(p => p.id)).toEqual(['15:44']);
    expect(duplicatePairs(c).map(p => p.id)).toEqual(['15:44', '12:40']);
  });
  it('a dismissal given in the other order hides the same pair', () => {
    const projected = projectPending(c, [{ id: 'u2', type: 'athleteDuplicate.dismiss', payload: { athleteIds: [40, 12] } }]);
    expect(duplicatePairs(projected).map(p => p.id)).toEqual(['15:44']);
  });
  it('label of the queued command', () => expect(commandLabel('athleteDuplicate.dismiss')).toBe('Отметка «Это разные люди»'));
});
