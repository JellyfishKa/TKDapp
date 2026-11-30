import { describe, expect, it } from 'vitest';
import type { Collections } from '../types';
import { canMergeManually, mergePairId, mergeCandidates, MERGE_PICK_LIMIT } from './mergePick';

const c: Collections = {
  athletes: [
    { id: 5, fullName: 'Петров Пётр', birthDate: '2014-03-05' },
    { id: 12, fullName: 'Петрова Анна', birthDate: '2013-01-02' },
    { id: 8, fullName: 'Сидоров Иван', birthDate: '2012-07-07' },
    { id: 9, fullName: 'Стёртый', birthDate: null, anonymizedAt: '2026-10-01' },
    { id: 'local:a1', fullName: 'Новый Ребёнок', birthDate: '2015-01-01' },
    { id: 20, fullName: 'Ждёт Отправки', birthDate: '2015-01-01', pendingSync: true },
    { id: 3, fullName: 'Архивов Олег', birthDate: '2010-01-01', status: 'inactive' },
  ],
  groups: [{ id: 1, name: 'Дети' }, { id: 2, name: 'Взрослые' }],
  memberships: [{ id: 1, athleteId: 8, groupId: 1, startsAt: '2026-01-01', endsAt: null }, { id: 2, athleteId: 8, groupId: 2, startsAt: '2026-01-01', endsAt: null }],
};

describe('manual merge entry (0.9.1)', () => {
  it('only the federation administrator gets the button', () => {
    expect(canMergeManually('federation_admin')).toBe(true);
    expect(canMergeManually('club_leader')).toBe(false);
    expect(canMergeManually('coach')).toBe(false);
  });
  it('pairId is «smaller:larger» by number, whatever the order', () => {
    expect(mergePairId(12, 5)).toBe('5:12');
    expect(mergePairId('5', '12')).toBe('5:12');
    expect(mergePairId(5, 12)).toBe('5:12');
    expect(mergePairId(100, 9)).toBe('9:100');
    expect(mergePairId('local:a1', 5)).toBeNull();
    expect(mergePairId(5, '')).toBeNull();
    expect(mergePairId(5, 5.5)).toBeNull();
    expect(mergePairId(5, 5)).toBeNull();
  });
  it('list: without the athlete itself, anonymized and not yet synced records; sorted by name', () => {
    expect(mergeCandidates(c, 5, '').rows).toEqual([]);
    const withPairs = { ...c, athleteDuplicates: ['12','8','20','9'].map(id => ({ id: '5:' + id, athleteA: '5', athleteB: id })) };
    expect(mergeCandidates(withPairs, 5, '').rows.map(r => r.id)).toEqual(['12','8']);
    expect(mergeCandidates(c, 5, '№ 12').rows.map(r => r.id)).toEqual(['12']);
    expect(mergeCandidates(c, 5, '07.07.2012').rows.map(r => r.id)).toEqual(['8']);
  });
  it('a row has name, birth date and groups', () => {
    const row = mergeCandidates(c, 5, 'иван').rows.find(r => r.id === '8')!;
    expect(row).toMatchObject({ name: 'Сидоров Иван', birth: '07.07.2012', groups: 'Дети, Взрослые' });
    expect(mergeCandidates(c, 5, 'петрова').rows.find(r => r.id === '12')!.groups).toBe('');
  });
  it('search by name words, any order, ё = е', () => {
    expect(mergeCandidates(c, 5, 'петрова').rows.map(r => r.id)).toEqual(['12']);
    expect(mergeCandidates(c, 5, 'иван сидоров').rows.map(r => r.id)).toEqual(['8']);
    expect(mergeCandidates(c, 5, 'zzz')).toEqual({ rows: [], more: 0 });
  });
  it('a long list is cut and says how many are hidden', () => {
    const many: Collections = { athletes: Array.from({ length: MERGE_PICK_LIMIT + 7 }, (_, i) => ({ id: i + 100, fullName: `Имя ${String(i).padStart(3, '0')}` })) };
    const result = mergeCandidates(many, 1, 'имя');
    expect(result.rows).toHaveLength(MERGE_PICK_LIMIT);
    expect(result.more).toBe(7);
  });
});
