import { describe, expect, it } from 'vitest';
import {
  DRAW_SHEET_GRADES, GRADES, SPORT_RANKS, ageOn, completeness, currentGrade, drawSheetSex, fioOf, gradeHistory, missingFields, missingText,
  sexCheck, sexFromPatronymic, splitFullName, sportAge, validityState, warnings, weightCategory, weightOf,
} from './profileRules';
import { buildGradeRecord, buildGradeVoid, buildProfileUpdate, canVoidGrade, editableFields, profileFormOf } from './profileCommands';

const today = new Date(2026, 9, 19);
const full = {
  id: 5, version: 3, fullName: 'Тестов Пётр Иванович', lastName: 'Тестов', firstName: 'Пётр', patronymic: 'Иванович', sex: 'm',
  birthDate: '2014-03-05', sportsPassportNo: '12345', sportRank: 'НЕТ', department: 'СамФСО',
};
const grades = { athleteGrades: [
  { id: 1, athleteId: 5, grade: '8 гуп', examDate: '2025-05-01' },
  { id: 2, athleteId: 5, grade: '7 гуп', examDate: '2025-12-20' },
  { id: 3, athleteId: 5, grade: '6 гуп', examDate: '2026-06-01', voided: true },
  { id: 4, athleteId: 6, grade: '1 дан', examDate: '2026-06-01' },
] };

describe('value lists are the template strings', () => {
  it('ranks, grades and the draw-sheet grade list', () => {
    expect(SPORT_RANKS).toEqual(['III разряд', 'II разряд', 'I разряд', 'КМС', 'МС', 'МСМК', 'ЗМС', 'НЕТ']);
    expect(DRAW_SHEET_GRADES).toEqual([...Array.from({ length: 10 }, (_, i) => `${10 - i} гуп`), ...Array.from({ length: 6 }, (_, i) => `${i + 1} дан`)]);
    expect(GRADES[GRADES.length - 1]).toBe('9 дан');
  });
});

describe('names and sex', () => {
  it('ФИО from split fields, otherwise the name of record; snake_case rows work too', () => {
    expect(fioOf(full)).toBe('Тестов Пётр Иванович');
    expect(fioOf({ id: 1, full_name: 'Тестова Анна' })).toBe('Тестова Анна');
    expect(fioOf({ id: 1, last_name: 'Тестова', first_name: 'Анна', patronymic: 'Олеговна' })).toBe('Тестова Анна Олеговна');
  });
  it('splits «Фамилия Имя Отчество» and is honest when unsure', () => {
    expect(splitFullName(' Тестова  Анна Олеговна ')).toEqual({ lastName: 'Тестова', firstName: 'Анна', patronymic: 'Олеговна', confident: true });
    expect(splitFullName('Анна Тестова')).toEqual({ lastName: 'Анна', firstName: 'Тестова', patronymic: '', confident: false });
    expect(splitFullName('Тестов Руслан Эльдар оглы')).toEqual({ lastName: 'Тестов', firstName: 'Руслан', patronymic: 'Эльдар оглы', confident: true });
  });
  it('sex by patronymic', () => {
    expect(sexFromPatronymic('Иванович')).toBe('m');
    expect(sexFromPatronymic('Ильич')).toBe('m');
    expect(sexFromPatronymic('Олеговна')).toBe('f');
    expect(sexFromPatronymic('Ильинична')).toBe('f');
    expect(sexFromPatronymic('')).toBeNull();
    expect(sexFromPatronymic('Смит')).toBeNull();
  });
  it('«Проверка пола» exactly as the template: last letter «ч» → м, else ж', () => {
    expect(drawSheetSex('Тестов Пётр Иванович')).toBe('m');
    expect(drawSheetSex('Тестова Анна Олеговна')).toBe('f');
    expect(drawSheetSex('Тестов Пётр')).toBe('f');
    expect(sexCheck(full)).toBe('ok');
    expect(sexCheck({ ...full, sex: 'f' })).toBe('check');
    expect(sexCheck({ ...full, sex: null })).toBeNull();
  });
});

describe('grades', () => {
  it('current grade is the latest non-voided exam', () => {
    expect(currentGrade(grades, 5)).toBe('7 гуп');
    expect(currentGrade(grades, '6')).toBe('1 дан');
    expect(currentGrade(grades, 7)).toBe('');
    expect(gradeHistory(grades, 5).map(row => row.id)).toEqual([3, 2, 1]);
  });
});

describe('completeness («Проверка заполнения» + passport)', () => {
  it('a complete athlete', () => {
    expect(completeness(full, '7 гуп')).toEqual({ missing: [], warnings: [], complete: true, status: 'Всё хорошо' });
  });
  it('lists gaps in draw-sheet order with plain labels', () => {
    const missing = missingFields({ id: 1, fullName: 'Тестова Анна', birthDate: '2015-01-02' }, '');
    expect(missing).toEqual(['passport', 'sex', 'sportRank', 'grade']);
    expect(missingText(missing)).toBe('не заполнено: паспорт, пол, спорт. квалификация, техн. квалификация');
    expect(completeness({ id: 1 }, '').status).toBe('НЕ ВСЁ ЗАПОЛНЕНО!!');
    expect(missingFields({ ...full, sportRank: '2 разряд' }, '7 гуп')).toEqual(['sportRank']);
  });
  it('warnings: sex mismatch, no patronymic, birth before 1955, grade outside the template list', () => {
    expect(warnings({ ...full, sex: 'f' }, '7 гуп')).toEqual(['проверьте пол: не совпадает с отчеством']);
    expect(warnings({ id: 1, fullName: 'Тестова Анна', sex: 'f' }, '')).toEqual(['нет отчества']);
    expect(warnings({ ...full, birthDate: '1950-01-01' }, '7 дан')).toEqual(['дата рождения раньше 01.01.1955', '«7 дан» нет в списке листа жеребьёвки']);
  });
});

describe('ages, weight and validity', () => {
  it('full years and sport age', () => {
    expect(ageOn('2014-10-20', today)).toBe(11);
    expect(ageOn('2014-10-19', today)).toBe(12);
    expect(ageOn('', today)).toBeNull();
    expect(sportAge('2014-12-31', 2026)).toBe(12);
  });
  it('weight category by limits', () => {
    expect(weightCategory(41.9, [45, 42, 48])).toBe('42');
    expect(weightCategory(42, [42, 45])).toBe('42');
    expect(weightCategory(50, [42, 45])).toBe('+45');
    expect(weightCategory(null, [42])).toBe('');
    expect(weightOf({ id: 1, weightKg: '38,5' })).toBe(38.5);
    expect(weightOf({ id: 1, weight_kg: 40 })).toBe(40);
  });
  it('medical / insurance validity', () => {
    expect(validityState('', today)).toBe('missing');
    expect(validityState('2026-10-18', today)).toBe('expired');
    expect(validityState('2026-11-10', today)).toBe('soon');
    expect(validityState('2027-01-01', today)).toBe('ok');
  });
});

describe('commands', () => {
  it('editors send only changed fields; empty clears', () => {
    const form = { ...profileFormOf(full), sportsPassportNo: '777', department: '', sportRankDate: '01.03.2025' };
    const draft = buildProfileUpdate(full, form, 'club_leader', today);
    expect(draft).toEqual({ ok: true, type: 'athlete.profile.update', entity: full,
      payload: { athleteId: 5, sportsPassportNo: '777', sportRankDate: '2025-03-01', department: null } });
  });
  it('a coach can only send the weight', () => {
    expect(editableFields('coach')).toEqual(['weightKg', 'weightMeasuredOn']);
    const form = { ...profileFormOf(full), sportsPassportNo: '777', weightKg: '42,5' };
    expect(buildProfileUpdate(full, form, 'coach', today)).toMatchObject({ ok: true, payload: { athleteId: 5, weightKg: 42.5 } });
    expect(buildProfileUpdate(full, { ...profileFormOf(full), sportsPassportNo: '777' }, 'coach', today)).toEqual({ ok: false, error: 'Нет изменений' });
  });
  it('rejects bad input with a plain message', () => {
    const base = profileFormOf(full);
    expect(buildProfileUpdate(full, { ...base, weightKg: '5' }, 'federation_admin', today)).toMatchObject({ ok: false, error: /Вес/ });
    expect(buildProfileUpdate(full, { ...base, medicalValidUntil: '31.02.2027' }, 'federation_admin', today)).toMatchObject({ ok: false, error: /ДД\.ММ\.ГГГГ/ });
    expect(buildProfileUpdate(full, { ...base, sportRankDate: '20.10.2026' }, 'federation_admin', today)).toMatchObject({ ok: false, error: /будущем/ });
    expect(buildProfileUpdate(full, { ...base, lastName: 'Тест0в' }, 'federation_admin', today)).toMatchObject({ ok: false, error: /Фамилия/ });
  });
  it('grade record and void', () => {
    expect(buildGradeRecord(5, { grade: '6 гуп', examDate: '01.06.2026', dateUnknown: false, examiner: ' Мастер ', note: '' }, today))
      .toEqual({ ok: true, type: 'athlete.grade.record', payload: { athleteId: 5, grade: '6 гуп', examDate: '2026-06-01', examiner: 'Мастер' } });
    expect(buildGradeRecord(5, { grade: '', examDate: '01.06.2026', dateUnknown: false, examiner: '', note: '' }, today)).toMatchObject({ ok: false });
    expect(buildGradeRecord(5, { grade: '6 гуп', examDate: '', dateUnknown: false, examiner: '', note: '' }, today)).toEqual({ ok: false, error: 'Укажите дату аттестации' });
    expect(buildGradeRecord(5, { grade: '6 гуп', examDate: '01.01.2027', dateUnknown: false, examiner: '', note: '' }, today)).toMatchObject({ ok: false, error: /будущем/ });
    expect(buildGradeVoid({ id: 9 }, ' Ошибка ')).toEqual({ ok: true, type: 'athlete.grade.void', payload: { gradeId: 9, reason: 'Ошибка' } });
    expect(buildGradeVoid({ id: 9 }, 'x')).toMatchObject({ ok: false });
    // A grade recorded offline (local id, still pending) cannot be voided before the sync.
    expect(buildGradeVoid({ id: 'local:abc', pendingSync: true }, 'Ошибка')).toMatchObject({ ok: false, error: /не отправлена/ });
    expect(canVoidGrade('coach', { id: 9, recordedBy: 3 }, 3)).toBe(true);
    expect(canVoidGrade('coach', { id: 9, recordedBy: 4 }, 3)).toBe(false);
    expect(canVoidGrade('club_leader', { id: 9, recordedBy: 4 })).toBe(true);
  });
});

describe('0.9.1 grade without a date', () => {
  it('dateUnknown sends examDate null and ignores the typed date', () => {
    expect(buildGradeRecord(5, { grade: '6 гуп', examDate: '', dateUnknown: true, examiner: '', note: '' }, today))
      .toEqual({ ok: true, type: 'athlete.grade.record', payload: { athleteId: 5, grade: '6 гуп', examDate: null } });
    expect(buildGradeRecord(5, { grade: '6 гуп', examDate: '99.99.9999', dateUnknown: true, examiner: '', note: '' }, today))
      .toMatchObject({ ok: true, payload: { examDate: null } });
    expect(buildGradeRecord(5, { grade: '', examDate: '', dateUnknown: true, examiner: '', note: '' }, today)).toMatchObject({ ok: false });
  });
  it('currentGrade: a dated record beats a dateless one, then date, then higher id', () => {
    const of = (rows: Array<Record<string, unknown>>) => currentGrade({ athleteGrades: rows.map(row => ({ athleteId: 5, ...row })) } as never, 5);
    expect(of([{ id: 9, grade: '5 гуп', examDate: null }, { id: 1, grade: '8 гуп', examDate: '2025-05-01' }])).toBe('8 гуп');
    expect(of([{ id: 1, grade: '8 гуп', examDate: '2025-05-01' }, { id: 2, grade: '7 гуп', examDate: '2025-12-20' }, { id: 3, grade: '5 гуп', examDate: null }])).toBe('7 гуп');
    expect(of([{ id: 2, grade: '8 гуп', examDate: null }, { id: 3, grade: '7 гуп', examDate: null }])).toBe('7 гуп');
    expect(of([{ id: 2, grade: '8 гуп', examDate: '2026-01-01' }, { id: 10, grade: '7 гуп', examDate: '2026-01-01' }])).toBe('7 гуп');
    // Ids compare as numbers (10 after 9), not as text.
    expect(of([{ id: 9, grade: '8 гуп', examDate: null }, { id: 10, grade: '7 гуп', examDate: null }])).toBe('7 гуп');
    // A voided record never counts; a local (not yet synced) record is the newest of its date.
    expect(of([{ id: 4, grade: '5 гуп', examDate: null, voided: true }, { id: 3, grade: '6 гуп', examDate: null }])).toBe('6 гуп');
    expect(of([{ id: 3, grade: '8 гуп', examDate: '2026-01-01' }, { id: 'local:x', grade: '7 гуп', examDate: '2026-01-01' }])).toBe('7 гуп');
  });
});
