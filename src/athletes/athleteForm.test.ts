import { describe, expect, it } from 'vitest';
import { buildAssignPoint, buildAthleteUpdate, buildIntakeCommand, buildMembershipToggle, buildParentsSet, familyParents, emailError, parseBirthDate, parseDateInput, phoneError, toDateInput } from './athleteForm';
import { maskDateInput } from '../ui/format';

const today = new Date(2026, 9, 19);

describe('date input', () => {
  it('accepts DD.MM.YYYY variants and ISO', () => {
    for (const input of ['05.03.2015', '5.3.2015', '05/03/2015', '05-03-2015', '05032015', '2015-03-05', ' 05.03.2015 ']) expect(parseDateInput(input)).toEqual({ iso: '2015-03-05' });
  });
  it('rejects impossible or malformed dates', () => {
    expect(parseDateInput('30.02.2015').error).toBe('Такой даты нет в календаре');
    expect(parseDateInput('2015-13-01').error).toBeDefined();
    expect(parseDateInput('').error).toBe('Укажите дату');
    expect(parseDateInput('март 2015').error).toMatch('ДД.ММ.ГГГГ');
  });
  it('rejects birth dates in the future or before 1900', () => {
    expect(parseBirthDate('20.10.2026', today).error).toMatch('будущем');
    expect(parseBirthDate('19.10.2026', today)).toEqual({ iso: '2026-10-19' });
    expect(parseBirthDate('01.01.1899', today).error).toBeDefined();
  });
  it('masks digits while typing and formats for prefill', () => {
    expect(['0', '05', '050', '0503', '05032', '05032015', '050320159'].map(maskDateInput)).toEqual(['0', '05', '05.0', '05.03', '05.03.2', '05.03.2015', '05.03.2015']);
    expect(maskDateInput('05/03')).toBe('05/03');
    expect(toDateInput('2015-03-05')).toBe('05.03.2015');
    expect(toDateInput('bad')).toBe('');
  });
  it('validates phones', () => {
    expect(phoneError('+7 900 123-45-67')).toBeNull();
    expect(phoneError('12345')).not.toBeNull();
  });
});

describe('intake commands', () => {
  const athlete = { fullName: '  Иванов Пётр ', birthDate: '05.03.2015' };
  it('builds athlete.create for an existing family with numeric family id', () => {
    expect(buildIntakeCommand({ pointId: '10', groupId: '100', ...athlete, family: { mode: 'existing', familyId: '7' } }, today))
      .toEqual({ ok: true, type: 'athlete.create', payload: { familyId: 7, pointId: '10', groupId: '100', fullName: 'Иванов Пётр', birthDate: '2015-03-05' } });
  });
  it('omits the group when not chosen and builds family.create', () => {
    expect(buildIntakeCommand({ pointId: '10', ...athlete, family: { mode: 'new', representativeName: ' Иванова Мария ', phone: '+7 900 123-45-67' } }, today))
      .toEqual({ ok: true, type: 'family.create', payload: { pointId: '10', representativeName: 'Иванова Мария', phone: '+7 900 123-45-67', athletes: [{ fullName: 'Иванов Пётр', birthDate: '2015-03-05' }] } });
  });
  it('0.8.5: sends the optional e-mail of a new family and checks it', () => {
    const family = { mode: 'new' as const, representativeName: 'Иванова Мария', phone: '+7 900 123-45-67' };
    expect(buildIntakeCommand({ pointId: '10', ...athlete, family: { ...family, email: ' ivanova@mail.ru ' } }, today))
      .toMatchObject({ ok: true, type: 'family.create', payload: { email: 'ivanova@mail.ru' } });
    const blank = buildIntakeCommand({ pointId: '10', ...athlete, family: { ...family, email: '  ' } }, today);
    expect(blank.ok && 'email' in blank.payload).toBe(false);
    expect(buildIntakeCommand({ pointId: '10', ...athlete, family: { ...family, email: 'ivanova@' } }, today)).toMatchObject({ ok: false });
    expect(emailError('')).toBeNull();
    expect(emailError('a@b.ru')).toBeNull();
    expect(emailError('нет почты')).toMatch(/e-mail/);
  });
  it('returns readable errors', () => {
    const family = { mode: 'existing' as const, familyId: '7' };
    expect(buildIntakeCommand({ pointId: '', ...athlete, family }, today)).toEqual({ ok: false, error: 'Выберите зал' });
    expect(buildIntakeCommand({ pointId: '10', fullName: 'И', birthDate: '05.03.2015', family }, today).ok).toBe(false);
    expect(buildIntakeCommand({ pointId: '10', fullName: 'Иван', birthDate: '31.02.2015', family }, today)).toMatchObject({ ok: false, error: 'Дата рождения: Такой даты нет в календаре' });
    expect(buildIntakeCommand({ pointId: '10', ...athlete, family: { mode: 'existing', familyId: 'local:1' } }, today).ok).toBe(false);
    expect(buildIntakeCommand({ pointId: '10', ...athlete, family: { mode: 'new', representativeName: 'Мама', phone: '123' } }, today).ok).toBe(false);
  });
});

describe('edit commands', () => {
  const athlete = { id: 1, fullName: 'Иванов', birthDate: '2015-03-05', adminNote: 'заметка', version: 3 };
  it('keeps the admin note and sets inactiveFrom only for inactive athletes', () => {
    expect(buildAthleteUpdate(athlete, { fullName: 'Иванов Пётр', birthDate: '05.03.2015', status: 'active', inactiveFrom: '01.10.2026' }, today))
      .toEqual({ ok: true, type: 'athlete.update', entity: athlete, payload: { athleteId: 1, fullName: 'Иванов Пётр', birthDate: '2015-03-05', adminNote: 'заметка', status: 'active', inactiveFrom: null } });
    const inactive = buildAthleteUpdate({ id: 2, fullName: 'X Y' }, { fullName: 'X Y', birthDate: '2015-03-05', status: 'inactive', inactiveFrom: '', reason: 'Переехал' }, today);
    expect(inactive).toMatchObject({ ok: true, payload: { status: 'inactive', inactiveFrom: '2026-10-19' } });
    expect(inactive.ok && 'adminNote' in inactive.payload).toBe(false);
    expect(buildAthleteUpdate(athlete, { fullName: 'X Y', birthDate: '2015-03-05', status: 'inactive', inactiveFrom: '99.99.2026', reason: 'Переехал' }, today).ok).toBe(false);
  });
  it('requires a reason when an active athlete is marked inactive and sends it trimmed', () => {
    const draft = { fullName: 'Иванов Пётр', birthDate: '05.03.2015', status: 'inactive' as const, inactiveFrom: '' };
    expect(buildAthleteUpdate(athlete, draft, today)).toEqual({ ok: false, error: 'Напишите, почему спортсмен больше не занимается' });
    expect(buildAthleteUpdate(athlete, { ...draft, reason: '   ' }, today).ok).toBe(false);
    expect(buildAthleteUpdate(athlete, { ...draft, reason: '  Переехал в другой город ' }, today)).toMatchObject({ ok: true, payload: { status: 'inactive', reason: 'Переехал в другой город' } });
  });
  it('keeps the reason optional for other edits and omits an empty one', () => {
    const already = { ...athlete, status: 'inactive', inactiveFrom: '2026-09-01' };
    const renamed = buildAthleteUpdate(already, { fullName: 'Иванов Пётр', birthDate: '05.03.2015', status: 'inactive', inactiveFrom: '01.09.2026' }, today);
    expect(renamed).toMatchObject({ ok: true, payload: { status: 'inactive', inactiveFrom: '2026-09-01' } });
    expect(renamed.ok && 'reason' in renamed.payload).toBe(false);
    const back = buildAthleteUpdate(already, { fullName: 'Иванов Пётр', birthDate: '05.03.2015', status: 'active', inactiveFrom: '', reason: 'Вернулся' }, today);
    expect(back).toMatchObject({ ok: true, payload: { status: 'active', inactiveFrom: null, reason: 'Вернулся' } });
  });
  it('builds assignPoint with the athlete version entity', () => {
    expect(buildAssignPoint(athlete, '')).toEqual({ ok: true, type: 'athlete.assignPoint', payload: { athleteId: 1, pointId: null }, entity: athlete });
  });
  it('builds membership toggles like TrainingManagement', () => {
    const existing = { id: '100:1', groupId: 100, athleteId: 1, active: false, version: 4 };
    const collections = { memberships: [existing, { id: '101:1', groupId: 101, athleteId: 1, active: true, pendingSync: true }] };
    expect(buildMembershipToggle(collections, 100, 1, true)).toEqual({ ok: true, type: 'groupMembership.upsert', payload: { groupId: 100, athleteId: 1, active: true }, entity: existing });
    expect(buildMembershipToggle(collections, 102, 1, true)).toMatchObject({ ok: true, entity: { id: '102:1', version: 0 } });
    expect(buildMembershipToggle(collections, 101, 1, false).ok).toBe(false);
    expect(buildMembershipToggle(collections, 100, 1, false).ok).toBe(false);
    expect(buildMembershipToggle(collections, 102, 1, false).ok).toBe(false);
  });
});

describe('0.9.1 parents of a family', () => {
  const family = { id: 7, version: 3, representativeName: 'Иванова Мария', phone: '+7 900 111-22-33', email: 'm@example.test',
    otherParents: [{ fullName: 'Иванов Олег', phone: '+7 900 444-55-66', email: null }] };
  const p = (fullName: string, phone = '', email = '') => ({ fullName, phone, email });

  it('familyParents: the representative first, then the others by position; all of them even above 6', () => {
    expect(familyParents(family)).toEqual([p('Иванова Мария', '+7 900 111-22-33', 'm@example.test'), p('Иванов Олег', '+7 900 444-55-66', '')]);
    expect(familyParents({ id: 1, representativeName: 'Тестова Анна', phone: '' })).toEqual([p('Тестова Анна')]);
    const many = Array.from({ length: 8 }, (_, i) => ({ fullName: `Родитель Номер${i}`, phone: '', email: '' }));
    expect(familyParents({ id: 1, representativeName: 'Тестова Анна', phone: '', otherParents: many })).toHaveLength(9);
  });
  it('builds family.parents.set with the cleaned list and the family as entity', () => {
    const list = [p('  Иванова   Мария ', '+7 900 111-22-33'), p('', '8 900 555-66-77', ' o@example.test ')];
    expect(buildParentsSet(family, list)).toEqual({ ok: true, type: 'family.parents.set', entity: family, payload: { familyId: 7, parents: [
      { fullName: 'Иванова Мария', phone: '+7 900 111-22-33', email: '' }, { fullName: '', phone: '8 900 555-66-77', email: 'o@example.test' }] } });
  });
  it('mirrors the server rules and messages', () => {
    const error = (list: ReturnType<typeof p>[]) => { const draft = buildParentsSet(family, list); return draft.ok ? null : draft.error; };
    expect(error([])).toBe('Нужен хотя бы один родитель');
    expect(error(Array.from({ length: 7 }, (_, i) => p(`Родитель Номер${i}`)))).toBe('Не больше 6 родителей — удалите лишних');
    expect(error([p('', '', 'a@example.test')])).toBe('У каждого родителя укажите ФИО или телефон');
    expect(error([p('Я')])).toBe('Укажите ФИО родителя: не короче 2 букв');
    expect(error([p('Иванова Мария', '12')])).toBe('Укажите телефон: не короче 5 символов');
    expect(error([p('Иванова Мария', '+7 900 111-22-33', 'bad')])).toBe('Некорректный e-mail');
    expect(error([p('Иванова Мария', '+7 900 111-22-33'), p('Иванов Олег', '8 (900) 111-22-33')])).toBe('Этот телефон уже указан у другого родителя');
  });
  it('after a merge a family above 6 parents must be trimmed first (ruling R4)', () => {
    const merged = { ...family, otherParents: Array.from({ length: 6 }, (_, i) => ({ fullName: `Родитель Номер${i}`, phone: '', email: null })) };
    expect(buildParentsSet(merged, familyParents(merged))).toEqual({ ok: false, error: 'Не больше 6 родителей — удалите лишних' });
  });
  it('refuses a family not yet on the server or with a change still waiting', () => {
    expect(buildParentsSet({ ...family, id: 'local:abc' }, [p('Иванова Мария')])).toMatchObject({ ok: false });
    expect(buildParentsSet({ ...family, pendingSync: true }, [p('Иванова Мария')])).toMatchObject({ ok: false });
  });
});
