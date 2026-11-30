import { describe, expect, it } from 'vitest';
import type { Collections } from '../types';
import { categoryLine, groupProtocolProblems, normalizeProtocolCheck, problemTitle, protocolFileProblem, protocolPlacement, protocolSummary, venueLine } from './protocolRules';

// Demo data only.
const placement = { id: 1, eventId: 7, entryId: 15, discipline: 'sparring', categoryId: 3, categoryNumber: 12, categoryTitle: 'Юноши 12–13 лет 4–3 гуп, от 36 до 42 кг', mat: null, day: null, flags: [] };

describe('protocol categories', () => {
  it('finds the placement of an entry and discipline and reads it as one line', () => {
    const collections: Collections = { protocolPlacements: [placement] };
    expect(protocolPlacement(collections, '15', 'sparring')).toBe(placement);
    expect(protocolPlacement(collections, 15, 'tul')).toBeUndefined();
    expect(protocolPlacement({}, 15, 'sparring')).toBeUndefined();
    expect(categoryLine(placement)).toBe('№12 · Юноши 12–13 лет 4–3 гуп, от 36 до 42 кг');
    expect(categoryLine({ id: 2, categoryTitle: 'Девушки' })).toBe('Девушки');
    expect(categoryLine(undefined)).toBe('');
  });
  it('mat and day only when the protocol has them', () => {
    expect(venueLine(placement)).toBe('');
    expect(venueLine({ ...placement, mat: 2, day: '2026-10-25' })).toBe('Доянг 2 · 25.10.2026');
    expect(venueLine({ ...placement, mat: null, day: 1 })).toBe('День 1');
  });
});

describe('protocol file', () => {
  it('only .htm / .html up to 5 MB', () => {
    expect(protocolFileProblem({ name: 'Протокол.htm', size: 120_000 })).toBeNull();
    expect(protocolFileProblem({ name: 'protocol.HTML', size: null })).toBeNull();
    expect(protocolFileProblem({ name: 'protocol.xlsx', size: 1000 })).toBeNull();
    expect(protocolFileProblem({ name: 'protocol.xls', size: 1000 })).toMatch(/HTML/);
    expect(protocolFileProblem({ name: 'protocol.htm', size: 0 })).toBe('Файл пустой.');
    expect(protocolFileProblem({ name: 'protocol.htm', size: 6 * 1024 * 1024 })).toMatch(/больше 5 МБ/);
  });
});

describe('«Проверка протокола»', () => {
  const answer = {
    protocol: { filename: 'prot.htm', uploadedAt: '2026-10-24', categories: 48, rows: 312 },
    placements: [{ id: 1 }, { id: 2 }],
    problems: [
      { kind: 'extra', fullName: 'Чужой Олег', categoryTitle: 'Юниоры', detail: 'Клуб Альфа в протоколе' },
      { kind: 'missing', entryId: 15, athleteId: 5, fullName: 'Тестов Пётр', discipline: 'sparring', detail: '' },
      { kind: 'grade', fullName: 'Пробная Анна', discipline: 'tul', detail: 'У нас 4 гуп, в протоколе 5 гуп' },
      { kind: 'missing', fullName: 'Альфов Иван', discipline: 'tul', detail: '' },
      { kind: 'weight', fullName: 'Весов Игорь', detail: 'Другой вес' },
      'garbage',
    ],
  };
  it('reads the answer defensively', () => {
    const check = normalizeProtocolCheck(answer);
    expect(check.protocol).toEqual({ filename: 'prot.htm', uploadedAt: '2026-10-24', categories: 48, rows: 312 });
    expect(check.placements).toBe(2);
    expect(check.problems).toHaveLength(5);
    expect(check.problems[1]).toEqual({ kind: 'missing', entryId: 15, athleteId: 5, fullName: 'Тестов Пётр', discipline: 'sparring', detail: '' });
    expect(normalizeProtocolCheck({ protocol: null, placements: [], problems: [] })).toEqual({ protocol: null, placements: 0, problems: [] });
    expect(normalizeProtocolCheck(null)).toEqual({ protocol: null, placements: 0, problems: [] });
  });
  it('groups problems by kind in hall order with plain-Russian titles; unknown kinds last', () => {
    const groups = groupProtocolProblems(normalizeProtocolCheck(answer).problems);
    expect(groups.map(group => [group.kind, group.title, group.items.map(item => item.fullName)])).toEqual([
      ['missing', 'Нет в протоколе', ['Альфов Иван', 'Тестов Пётр']],
      ['grade', 'Другой гуп', ['Пробная Анна']],
      ['extra', 'Есть в протоколе, но нет в нашей заявке', ['Чужой Олег']],
      ['other', 'Другие замечания', ['Весов Игорь']],
    ]);
    expect(groupProtocolProblems([{ kind: 'birth', fullName: 'А', detail: '' }, { kind: 'discipline', fullName: 'Б', detail: '' }]).map(group => group.title))
      .toEqual(['В протоколе другая дата рождения', 'Не та дисциплина']);
    expect(groups.every(group => group.explanation.length > 20)).toBe(true);
    // 0.8.5: a differently spelled name comes between the birth date and the grade.
    expect(groupProtocolProblems([{ kind: 'grade', fullName: 'В', detail: '' }, { kind: 'name', fullName: 'Б', detail: 'В протоколе: Иванов Иван' }, { kind: 'birth', fullName: 'А', detail: '' }])
      .map(group => [group.kind, group.title])).toEqual([
      ['birth', 'В протоколе другая дата рождения'], ['name', 'В протоколе другое ФИО — проверьте написание'], ['grade', 'Другой гуп']]);
    expect(groupProtocolProblems([])).toEqual([]);
  });
  it('problem titles and the protocol summary', () => {
    const problems = normalizeProtocolCheck(answer).problems;
    expect(problemTitle(problems[1])).toBe('Тестов Пётр · Масоги');
    expect(problemTitle(problems[0])).toBe('Чужой Олег · Юниоры');
    expect(protocolSummary({ filename: 'prot.htm', uploadedAt: '2026-10-24', categories: 48, rows: 312 })).toBe('Протокол: prot.htm, загружен 24.10.2026 (категорий: 48, строк: 312)');
    expect(protocolSummary({ filename: 'prot.htm', uploadedAt: '', categories: null, rows: null })).toBe('Протокол: prot.htm');
  });
});
