import { describe, expect, it } from 'vitest';
import { DRAW_COLUMNS, DRAW_COLUMN_LETTERS, buildDrawRows, drawCells } from './registerExport';

const collections = {
  clubs: [{ id: 1, name: 'Клуб Тест' }],
  points: [{ id: 2, clubId: 1, name: 'Зал 1' }],
  groups: [{ id: 3, pointId: 2, name: 'Младшая' }],
  memberships: [{ id: '3:5', groupId: 3, athleteId: 5, active: true }],
  staffGrants: [{ id: '8:3', staffId: 8, staffName: 'Тренеров Олег Петрович', groupId: 3 }],
  athletes: [
    { id: 5, fullName: 'Тестов Пётр Иванович', sex: 'm', birthDate: '2014-03-05', sportsPassportNo: '12345', sportRank: 'НЕТ', department: 'СамФСО', weightKg: 41.2 },
    { id: 6, fullName: 'Тестова Анна', homePointId: 2, birthDate: '2015-01-02', sportsPassportNo: 'А-17' },
  ],
  athleteGrades: [{ id: 1, athleteId: 5, grade: '7 гуп', examDate: '2025-12-20' }],
};

describe('draw-sheet rows', () => {
  it('columns follow the template B…P', () => {
    expect(DRAW_COLUMNS).toEqual(['№', '№ паспорта', 'ФИО', 'пол', 'дата рождения', 'спорт квал', 'техн квал', 'весовая категория',
      'масоги', 'туль', 'сила', 'спец техн', 'ведомство', 'клуб', 'тренер']);
    expect(DRAW_COLUMN_LETTERS).toHaveLength(DRAW_COLUMNS.length);
  });
  it('fills a row from the register', () => {
    const [first, second] = buildDrawRows(collections, collections.athletes, { weightLimits: [38, 42, 45], disciplines: { '5': { tul: true, power: true } } });
    expect(first).toEqual({ no: 1, passport: 12345, fio: 'Тестов Пётр Иванович', sex: 'м', birthDate: '2014-03-05', sportRank: 'НЕТ', grade: '7 гуп',
      weightCategory: '42', sparring: '-', tul: '+', power: '+', special: '-', department: 'СамФСО', club: 'Клуб Тест', coach: 'Тренеров Олег Петрович' });
    expect(second).toMatchObject({ no: 2, passport: 'А-17', sex: '', grade: '', weightCategory: '', club: 'Клуб Тест', coach: '' });
  });
  it('blank cells stay blank for the template formulas; overrides win', () => {
    const [row] = buildDrawRows(collections, [collections.athletes[1]], { club: 'ФСО', coach: 'Старший тренер' });
    expect(drawCells(row)).toEqual([1, 'А-17', 'Тестова Анна', null, '2015-01-02', null, null, null, '-', '-', '-', '-', null, 'ФСО', 'Старший тренер']);
  });
});
