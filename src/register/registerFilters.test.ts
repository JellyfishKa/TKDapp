import { describe, expect, it } from 'vitest';
import { filterRegister, registerCounts, registerEntries } from './registerFilters';

const today = new Date(2026, 9, 19);
const collections = {
  clubs: [{ id: 1, name: 'Клуб А' }, { id: 2, name: 'Клуб Б' }],
  points: [{ id: 10, clubId: 1, name: 'Зал А' }, { id: 20, clubId: 2, name: 'Зал Б' }],
  groups: [{ id: 100, pointId: 10, name: 'Младшая' }, { id: 200, pointId: 20, name: 'Старшая' }],
  memberships: [{ id: '100:1', groupId: 100, athleteId: 1, active: true }, { id: '200:2', groupId: 200, athleteId: 2, active: true }],
  athletes: [
    { id: 1, fullName: 'Борисов Иван Петрович', sex: 'm', birthDate: '2014-03-05', sportsPassportNo: '1', sportRank: 'НЕТ' },
    { id: 2, fullName: 'Андреева Анна', sex: 'f', birthDate: '2010-01-01', sportRank: 'КМС' },
    { id: 3, fullName: 'Васильев Олег', homePointId: 10, birthDate: '2018-06-01', status: 'inactive' },
  ],
  athleteGrades: [{ id: 1, athleteId: 1, grade: '7 гуп', examDate: '2025-12-20' }, { id: 2, athleteId: 2, grade: '1 дан', examDate: '2026-01-10' }],
  pdConsents: [{ id: 'site:1', athleteId: 1, form: 'website_offer', signedOn: '2025-09-03', derived: true },
    { id: 5, athleteId: 3, form: 'paper', signedOn: '2026-01-01', revokedOn: '2026-05-01' }],
};

describe('register list', () => {
  const entries = registerEntries(collections, today);
  it('sorted by ФИО with place, age, grade and gaps', () => {
    expect(entries.map(e => [e.id, e.place, e.age, e.grade])).toEqual([['2', 'Старшая', 16, '1 дан'], ['1', 'Младшая', 12, '7 гуп'], ['3', 'Зал А', 8, '']]);
    expect(entries[0].check.missing).toEqual(['passport']);
    expect(entries[1].check.complete).toBe(true);
  });
  it('filters by place, gaps, grade, rank, sex and age; inactive hidden by default', () => {
    const ids = (f: Parameters<typeof filterRegister>[1]) => filterRegister(entries, f).map(e => e.id);
    expect(ids({})).toEqual(['2', '1']);
    expect(ids({ includeInactive: true, clubId: '1' })).toEqual(['1', '3']);
    expect(ids({ groupId: '200' })).toEqual(['2']);
    expect(ids({ missing: 'incomplete', includeInactive: true })).toEqual(['2', '3']);
    expect(ids({ missing: 'passport' })).toEqual(['2']);
    expect(ids({ grade: 'dan' })).toEqual(['2']);
    expect(ids({ grade: 'gup' })).toEqual(['1']);
    expect(ids({ grade: 'none', includeInactive: true })).toEqual(['3']);
    expect(ids({ rank: 'КМС' })).toEqual(['2']);
    expect(ids({ sex: 'none', includeInactive: true })).toEqual(['3']);
    expect(ids({ ageFrom: 10, ageTo: 14 })).toEqual(['1']);
    expect(ids({ search: 'анна' })).toEqual(['2']);
  });
  it('counts gaps per field', () => {
    expect(registerCounts(entries)).toEqual({ total: 3, complete: 1, incomplete: 2, byField: { passport: 2, sex: 1, sportRank: 1, grade: 1 }, noConsent: 2 });
  });
  it('0.8.0: consent status per athlete and the «нет согласия» filter (none or revoked)', () => {
    expect(entries.map(e => [e.id, e.consent])).toEqual([['2', 'none'], ['1', 'website'], ['3', 'revoked']]);
    expect(filterRegister(entries, { noConsent: true }).map(e => e.id)).toEqual(['2']);
    expect(filterRegister(entries, { noConsent: true, includeInactive: true }).map(e => e.id)).toEqual(['2', '3']);
  });
});
