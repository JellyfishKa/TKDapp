import { describe, expect, it } from 'vitest';
import { projectPending } from '../offlineQueue';
import { commandLabel } from '../screens/model';
import {
  DISCIPLINES, DISCIPLINE_LABELS, applicationEntries, buildDisciplinesSet, canEditApplication, deadlinePassed, entryDisciplines, entryFormOf,
  entryProblems, normalizeDrawSheetCheck, parseWeightCategory, suggestWeightCategory, weightOptions,
} from './entryRules';

const athlete = {
  id: 5, fullName: 'Тестов Пётр Иванович', lastName: 'Тестов', firstName: 'Пётр', patronymic: 'Иванович', sex: 'm',
  birthDate: '2014-03-05', sportsPassportNo: '12345', sportRank: 'НЕТ', weightKg: 41.5,
};
const event = { id: 7, type: 'competition', title: 'Кубок', registrationDeadline: '2026-10-23T20:59:59.999Z', version: 2 };
const entry = { id: 15, eventId: 7, athleteId: 5, status: 'verified', version: 3 };
const now = new Date('2026-10-20T10:00:00Z');
const late = new Date('2026-10-24T10:00:00Z');

describe('disciplines', () => {
  it('lists the draw-sheet disciplines with Russian labels', () => {
    expect(DISCIPLINES).toHaveLength(9);
    expect(DISCIPLINE_LABELS.sparring).toBe('Масоги');
    expect(DISCIPLINE_LABELS.team_tul).toBe('Командный туль');
    expect(DISCIPLINE_LABELS.traditional).toBe('Традиционное');
  });
  it('reads the snapshot rows of one entry in sheet order (snake_case too)', () => {
    const rows = entryDisciplines({ entryDisciplines: [
      { id: '15:tul', entry_id: 15, discipline: 'tul' },
      { id: '15:sparring', entryId: 15, discipline: 'sparring', weightCategory: '-42 кг', categoryId: 3 },
      { id: '16:tul', entryId: 16, discipline: 'tul' },
      { id: '15:x', entryId: 15, discipline: 'unknown' },
    ] }, 15);
    expect(rows).toEqual([
      { discipline: 'sparring', weightCategory: '-42 кг', categoryId: 3 },
      { discipline: 'tul', weightCategory: '', categoryId: null },
    ]);
  });
  it('leaves withdrawn and declined entries out of the application', () => {
    const entries = applicationEntries({ eventEntries: [entry, { id: 16, eventId: 7, status: 'withdrawn' }, { id: 17, eventId: 7, status: 'guardian_declined' }, { id: 18, eventId: 8, status: 'verified' }] }, 7);
    expect(entries.map(e => e.id)).toEqual([15]);
  });
});

describe('entry problems (draw-sheet rules)', () => {
  const tul = [{ discipline: 'tul' as const, weightCategory: '', categoryId: null }];
  it('is empty for a complete athlete with a discipline (no sport rank means «НЕТ»)', () => {
    expect(entryProblems(athlete, '8 гуп', tul, now)).toEqual([]);
    expect(entryProblems({ ...athlete, sportRank: null }, '8 гуп', tul, now)).toEqual([]);
  });
  it('uses the server wording for every rule', () => {
    expect(entryProblems({ id: 6, fullName: 'Иванова Анна Петровна', sex: 'm', birthDate: '1950-01-01', sportRank: 'кмс' }, '', [], now)).toEqual([
      'Нет номера спортивного паспорта', 'Проверьте пол: по ФИО лист определит «ж»', 'Дата рождения раньше 01.01.1955',
      'Спортивная квалификация не из списка', 'Нет технической квалификации (гуп/дан)', 'Не выбрана ни одна дисциплина',
    ]);
    expect(entryProblems({ id: 7, fullName: 'Петров Иван', birthDate: '2024-01-01', sportsPassportNo: '1' }, '7 дан', tul, now)).toEqual([
      'ФИО неполное: нужны фамилия, имя и отчество', 'Не указан пол', 'Дата рождения: спортсмену меньше 4 лет', 'Техническая квалификация «7 дан» не входит в список листа',
    ]);
    expect(entryProblems({ id: 8 }, '8 гуп', tul, now)).toEqual(expect.arrayContaining(['Не указаны фамилия и имя', 'Нет даты рождения']));
    expect(entryProblems(athlete, '8 гуп', [{ discipline: 'sparring', weightCategory: ' ', categoryId: null }], now)).toEqual(['Масоги: не указана весовая категория']);
    expect(entryProblems(undefined, '', [])).toHaveLength(1);
  });
});

describe('weight categories', () => {
  const collections = { eventCategories: [
    { id: 1, eventId: 7, discipline: 'sparring', weightCategory: '-45 кг' },
    { id: 2, eventId: 7, discipline: 'sparring', weightCategory: '-42 кг' },
    { id: 3, event_id: 7, discipline: 'sparring', weight_category: '+45 кг' },
    { id: 4, eventId: 7, discipline: 'sparring', weightCategory: '-42 кг' },
    { id: 5, eventId: 7, discipline: 'tul', weightCategory: '-30 кг' },
    { id: 6, eventId: 8, discipline: 'sparring', weightCategory: '-60 кг' },
  ] };
  it('parses limits', () => {
    expect(parseWeightCategory('-42 кг')).toEqual({ limit: 42, over: false });
    expect(parseWeightCategory('до 38,5')).toEqual({ limit: 38.5, over: false });
    expect(parseWeightCategory('+65')).toEqual({ limit: 65, over: true });
    expect(parseWeightCategory('свыше 65 кг')).toEqual({ limit: 65, over: true });
  });
  it('collects distinct sparring categories of the event, lightest first', () => {
    expect(weightOptions(collections, 7).map(o => o.value)).toEqual(['-42 кг', '-45 кг', '+45 кг']);
    expect(weightOptions(collections, 7)[0].categoryId).toBe(2);
  });
  it('suggests the category for the last weight', () => {
    const options = weightOptions(collections, 7);
    expect(suggestWeightCategory(41.5, options)).toBe('-42 кг');
    expect(suggestWeightCategory(42, options)).toBe('-42 кг');
    expect(suggestWeightCategory(43, options)).toBe('-45 кг');
    expect(suggestWeightCategory(50, options)).toBe('+45 кг');
    expect(suggestWeightCategory(null, options)).toBe('');
    expect(suggestWeightCategory(40, [])).toBe('');
  });
});

describe('deadline', () => {
  it('closes the application for everyone but the federation admin', () => {
    expect(deadlinePassed(event, now)).toBe(false);
    expect(deadlinePassed(event, late)).toBe(true);
    expect(deadlinePassed({ id: 1 }, late)).toBe(false);
    expect(canEditApplication('coach', event, late)).toBe(false);
    expect(canEditApplication('club_leader', event, now)).toBe(true);
    expect(canEditApplication('federation_admin', event, late)).toBe(true);
  });
});

describe('event.entry.disciplines.set', () => {
  const options = weightOptions({ eventCategories: [{ id: 2, eventId: 7, discipline: 'sparring', weightCategory: '-42 кг' }] }, 7);
  it('builds the command with the entry as entity (its version is the base version)', () => {
    const draft = buildDisciplinesSet(entry, { disciplines: ['tul', 'sparring'], weightCategory: ' -42 кг ', judge: true }, { role: 'coach', event, options, now });
    expect(draft).toEqual({ ok: true, type: 'event.entry.disciplines.set', entity: entry, payload: {
      entryId: 15, judge: true, disciplines: [{ discipline: 'sparring', weightCategory: '-42 кг', categoryId: 2 }, { discipline: 'tul' }],
    } });
    const free = buildDisciplinesSet(entry, { disciplines: ['sparring'], weightCategory: '-44', judge: false }, { role: 'coach', event, options, now });
    expect(free.ok && free.payload.disciplines).toEqual([{ discipline: 'sparring', weightCategory: '-44' }]);
  });
  it('rejects sparring without a category, late coaches and entries not yet on the server', () => {
    expect(buildDisciplinesSet(entry, { disciplines: ['sparring'], weightCategory: '', judge: false }, { role: 'coach', event, now }).ok).toBe(false);
    expect(buildDisciplinesSet(entry, { disciplines: ['tul'], weightCategory: '', judge: false }, { role: 'coach', event, now: late }).ok).toBe(false);
    expect(buildDisciplinesSet(entry, { disciplines: ['tul'], weightCategory: '', judge: false }, { role: 'federation_admin', event, now: late }).ok).toBe(true);
    expect(buildDisciplinesSet({ ...entry, id: 'local:abc' }, { disciplines: ['tul'], weightCategory: '', judge: false }, { role: 'coach', event, now }).ok).toBe(false);
  });
  it('keeps the weight category within the server limit of 32 characters', () => {
    expect(buildDisciplinesSet(entry, { disciplines: ['sparring'], weightCategory: ` ${'в'.repeat(32)} `, judge: false }, { role: 'coach', event, now }).ok).toBe(true);
    expect(buildDisciplinesSet(entry, { disciplines: ['sparring'], weightCategory: 'в'.repeat(33), judge: false }, { role: 'coach', event, now }))
      .toEqual({ ok: false, error: 'Весовая категория слишком длинная.' });
  });
  it('reads the form back from the snapshot', () => {
    const form = entryFormOf({ entryDisciplines: [{ id: '15:sparring', entryId: 15, discipline: 'sparring', weightCategory: '-42 кг' }] }, { ...entry, judge: true });
    expect(form).toEqual({ disciplines: ['sparring'], weightCategory: '-42 кг', judge: true });
  });
  it('is projected offline: the entry\'s disciplines are replaced and marked pending', () => {
    const collections = {
      eventEntries: [entry, { id: 16, eventId: 7, athleteId: 6 }],
      entryDisciplines: [{ id: '15:power', entryId: 15, discipline: 'power' }, { id: '16:tul', entryId: 16, discipline: 'tul' }],
    };
    const command = { id: 'c1', type: 'event.entry.disciplines.set', entityId: 15, baseVersion: 3, payload: { entryId: 15, judge: true, disciplines: [{ discipline: 'sparring', weightCategory: '-42 кг', categoryId: 2 }] } };
    const projected = projectPending(collections, [command]);
    expect(projected.entryDisciplines).toEqual([
      { id: '16:tul', entryId: 16, discipline: 'tul' },
      { id: '15:sparring', entryId: 15, discipline: 'sparring', weightCategory: '-42 кг', categoryId: 2, pendingSync: true },
    ]);
    expect(projected.eventEntries?.[0]).toMatchObject({ id: 15, judge: true, pendingSync: true });
    expect(projected.eventEntries?.[1]).not.toHaveProperty('pendingSync');
    expect(commandLabel('event.entry.disciplines.set')).toBe('Дисциплины и весовая категория в заявке');
  });
});

describe('server check', () => {
  it('normalizes the response', () => {
    expect(normalizeDrawSheetCheck({ rows: [{ entryId: 15, athleteId: 5, fullName: 'Тестов', problems: ['нет паспорта'] }], ok: 0, total: 1 }))
      .toEqual({ rows: [{ entryId: '15', athleteId: '5', fullName: 'Тестов', problems: ['нет паспорта'] }], ok: 0, total: 1, eventProblems: [] });
    expect(normalizeDrawSheetCheck({ rows: [{ entry_id: 1, problems: [] }, { entry_id: 2, problems: ['x'] }], eventProblems: ['Не указано место проведения'] }))
      .toMatchObject({ ok: 1, total: 2, eventProblems: ['Не указано место проведения'] });
    expect(normalizeDrawSheetCheck(null)).toEqual({ rows: [], ok: 0, total: 0, eventProblems: [] });
  });
});
