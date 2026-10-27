import { describe, expect, it } from 'vitest';
import type { Collections } from '../types';
import { ageByBirthYear, categoryFits } from './categoryRules';
import { buildDisciplinesSet, entryProblems, entryRowProblems } from './entryRules';
import { SPARRING_RULES, fullYearsOn, gupNumber, sparringRefusal } from './sparringRules';

// 0.8.x ITF admission to масоги (full years on the first day + grade) vs. categories by birth year. Demo data only.
const FIRST_DAY = '2026-11-01';

describe('admission to масоги', () => {
  it('full years and grades', () => {
    expect(fullYearsOn('2016-11-02', FIRST_DAY)).toBe(9);
    expect(fullYearsOn('2016-11-01', FIRST_DAY)).toBe(10);
    expect(gupNumber('8 гуп')).toBe(8);
    expect(gupNumber('3 дан')).toBe(0);
    expect(gupNumber('')).toBeNull();
  });
  it.each([
    ['9 years 364 days', '2016-11-02', '1 дан', 'Масоги: допуск с 10 лет'],
    ['exactly 10, 6 гуп', '2016-11-01', '6 гуп', null],
    ['exactly 10, 7 гуп', '2016-11-01', '7 гуп', 'Масоги: с 10 лет нужен минимум 6 гуп (зелёный пояс), сейчас 7 гуп'],
    ['13 years 364 days, 7 гуп', '2012-11-02', '7 гуп', 'Масоги: с 10 лет нужен минимум 6 гуп (зелёный пояс), сейчас 7 гуп'],
    ['exactly 14, 8 гуп', '2012-11-01', '8 гуп', null],
    ['exactly 14, 9 гуп', '2012-11-01', '9 гуп', 'Масоги: с 14 лет нужен минимум 8 гуп (жёлтый пояс), сейчас 9 гуп'],
    ['a dan holder', '2014-01-01', '1 дан', null],
    ['no grade', '2010-01-01', '', 'Масоги: нет аттестации (гуп/дан) — запишите аттестацию спортсмена'],
  ])('%s', (_name, birth, grade, expected) => {
    expect(sparringRefusal(birth, grade, FIRST_DAY)).toBe(expected);
  });
  it('one constant for the thresholds (same as the server)', () => {
    expect(SPARRING_RULES).toEqual({ minAge: 10, grades: [{ fromAge: 14, maxGup: 8, belt: 'жёлтый пояс' }, { fromAge: 10, maxGup: 6, belt: 'зелёный пояс' }] });
  });
  it('category age by birth year and admission by full years can differ', () => {
    // Born 2016-12-20: 10 by birth year (fits a «10–11 лет» category), but only 9 full years on the first day — no масоги.
    expect(ageByBirthYear('2016-12-20', FIRST_DAY)).toBe(10);
    expect(categoryFits({ id: 1, discipline: 'sparring', weightCategory: '-30 кг', ageFrom: 10, ageTo: 11 }, { id: 5, birthDate: '2016-12-20' }, { id: 7, startsOn: FIRST_DAY })).toBe(true);
    expect(sparringRefusal('2016-12-20', '6 гуп', FIRST_DAY)).toBe('Масоги: допуск с 10 лет');
  });
});

describe('the application check and the entry command', () => {
  const athlete = { id: 5, fullName: 'Тестов Пётр Иванович', sex: 'm', birthDate: '2012-11-01', sportsPassportNo: '123', sportRank: 'НЕТ' };
  const sparring = [{ discipline: 'sparring' as const, weightCategory: '-55 кг', categoryId: null }];
  it('«С ошибками»: the refusal is a problem of the row, only with масоги and a known first day', () => {
    expect(entryProblems(athlete, '9 гуп', sparring, new Date('2026-10-20T09:00:00Z'), true, FIRST_DAY)).toEqual(['Масоги: с 14 лет нужен минимум 8 гуп (жёлтый пояс), сейчас 9 гуп']);
    expect(entryProblems(athlete, '8 гуп', sparring, new Date('2026-10-20T09:00:00Z'), true, FIRST_DAY)).toEqual([]);
    expect(entryProblems(athlete, '9 гуп', [{ discipline: 'tul', weightCategory: '', categoryId: null }], new Date('2026-10-20T09:00:00Z'), true, FIRST_DAY)).toEqual([]);
    const collections: Collections = {
      events: [{ id: 7, type: 'competition', startsOn: FIRST_DAY }], athletes: [athlete], eventEntries: [{ id: 15, eventId: 7, athleteId: 5, status: 'verified' }],
      entryDisciplines: [{ id: '15:sparring', entryId: 15, discipline: 'sparring', weightCategory: '-55 кг' }],
      athleteGrades: [{ id: 1, athleteId: 5, grade: '9 гуп', examDate: '2026-05-01' }],
    };
    expect(entryRowProblems(collections, collections.eventEntries![0], new Date('2026-10-20T09:00:00Z'))).toContain('Масоги: с 14 лет нужен минимум 8 гуп (жёлтый пояс), сейчас 9 гуп');
  });
  it('event.entry.disciplines.set refuses to add масоги; an entry that has it keeps it', () => {
    const event = { id: 7, type: 'competition', startsOn: FIRST_DAY };
    const entry = { id: 15, eventId: 7, athleteId: 5, version: 2 };
    const form = { disciplines: ['sparring' as const], weightCategory: '-55 кг', judge: false };
    const now = new Date('2026-10-20T09:00:00Z');
    expect(buildDisciplinesSet(entry, form, { role: 'coach', event, athlete, grade: '9 гуп', current: [], now }))
      .toEqual({ ok: false, error: 'Масоги: с 14 лет нужен минимум 8 гуп (жёлтый пояс), сейчас 9 гуп.' });
    expect(buildDisciplinesSet(entry, form, { role: 'coach', event, athlete, grade: '9 гуп', current: ['sparring'], now }).ok).toBe(true);
    expect(buildDisciplinesSet(entry, form, { role: 'coach', event, athlete, grade: '8 гуп', current: [], now }).ok).toBe(true);
  });
});
