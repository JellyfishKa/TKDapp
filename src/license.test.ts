import { describe, expect, it } from 'vitest';
import {
  License, applicationSize, applicationSizeText, featureOn, isLicenseConflict, licenseRefusal, limitMessage, newLicenseConflicts,
  normalizeLicense, pendingAthletes, pendingEntries, usageRows,
} from './license';
import type { Command, Conflict } from './types';

const base = (usage: Partial<License['usage']> = {}): License => normalizeLicense({
  plan: 'base', planLabel: 'Базовый',
  limits: { clubs: 2, athletes: 80, coaches: 2, application: 80 },
  features: { onlinePayments: false, excelReports: false, parents: false },
  usage: { clubs: 1, athletes: 54, coaches: 2, applications: { 7: 34 }, ...usage },
})!;
const pilot = normalizeLicense({ plan: 'individual', limits: { clubs: null, athletes: null, coaches: null, application: null },
  features: { onlinePayments: true, excelReports: true, parents: true }, usage: { clubs: 40, athletes: 900, coaches: 30, applications: { 7: 400 } } })!;
const command = (type: string, payload: Record<string, unknown>, id = `${type}-${Math.random()}`): Command => ({ id, type, payload });

describe('normalizeLicense', () => {
  it('reads the snapshot license and ignores what an older server does not send', () => {
    expect(normalizeLicense(undefined)).toBeNull();
    expect(normalizeLicense({ plan: 'gold' })).toBeNull();
    expect(base()).toEqual({ plan: 'base', planLabel: 'Базовый', limits: { clubs: 2, athletes: 80, coaches: 2, application: 80 },
      features: { onlinePayments: false, excelReports: false, parents: false }, usage: { clubs: 1, athletes: 54, coaches: 2, applications: { 7: 34 } } });
    expect(normalizeLicense({ plan: 'individual' })).toMatchObject({ planLabel: 'Индивидуальный', limits: { clubs: null }, usage: { athletes: 0, applications: {} } });
  });
  it('features: off only when the license says so; no license = everything as before', () => {
    expect(featureOn(null, 'excelReports')).toBe(true);
    expect(featureOn(base(), 'excelReports')).toBe(false);
    expect(featureOn(pilot, 'onlinePayments')).toBe(true);
  });
});

describe('usage rows («Тариф»)', () => {
  it('«Клубы 1 из 2», «Спортсмены 54 из 80», «Тренеры 2 из 2» and the full flag', () => {
    expect(usageRows(base()).map(row => [row.text, row.full])).toEqual([['Клубы 1 из 2', false], ['Спортсмены 54 из 80', false], ['Тренеры 2 из 2', true]]);
    expect(usageRows(pilot)[0].text).toBe('Клубы: 40, без ограничений');
  });
  it('application size counts the server number and entries still waiting on the phone', () => {
    const outbox = [command('event.entry.create', { eventId: 7, athleteId: 1 }), command('event.entry.create', { eventId: 7, athleteId: 1 }),
      command('event.entry.create', { eventId: 8, athleteId: 2 })];
    expect(applicationSize(base(), 7, outbox)).toEqual({ used: 35, max: 80 });
    expect(applicationSizeText({ used: 34, max: 80 })).toBe('В заявке 34 из 80');
    expect(applicationSizeText({ used: 400, max: null })).toBe('В заявке 400, без ограничений по тарифу');
    expect(applicationSize(null, 7)).toBeNull();
    expect(pendingEntries(outbox, '8')).toBe(1);
  });
});

describe('offline pre-check', () => {
  const collections = { athletes: [{ id: 30, status: 'inactive' }, { id: 31, status: 'active' }], eventEntries: [{ id: 1, eventId: 7, athleteId: 31 }] };
  it.each([[78, null], [79, null], [80, 'refused'], [81, 'refused']])('athlete.create with %i of 80 used → %s', (athletes, expected) => {
    const refusal = licenseRefusal(base({ athletes }), 'athlete.create', {}, collections, []);
    expect(refusal === null ? null : 'refused').toBe(expected);
  });
  it('the same text as the server', () => {
    expect(licenseRefusal(base({ athletes: 80 }), 'athlete.create', {}, collections, []))
      .toBe('Достигнут лимит тарифа: 80 спортсменов. Отметьте ушедших спортсменов «не занимается» или обновите тарифный план.');
    expect(limitMessage('clubs', 2, 2)).toBe('Достигнут лимит тарифа: 2 клуба. Отправьте клуб в архив или обновите тарифный план.');
  });
  it('athletes waiting on the phone count, family.create counts every child', () => {
    const outbox = [command('athlete.create', {}), command('family.create', { athletes: [{}, {}] })];
    expect(pendingAthletes(outbox)).toBe(3);
    expect(licenseRefusal(base({ athletes: 76 }), 'athlete.create', {}, collections, outbox)).toBeNull();
    expect(licenseRefusal(base({ athletes: 77 }), 'athlete.create', {}, collections, outbox)).toMatch(/^Достигнут лимит тарифа/);
    expect(licenseRefusal(base({ athletes: 77 }), 'family.create', { athletes: [{}, {}, {}] }, collections, [])).toBeNull();
    expect(licenseRefusal(base({ athletes: 78 }), 'family.create', { athletes: [{}, {}, {}] }, collections, [])).toContain('Свободно мест: 2.');
  });
  it('reactivation takes a place; an edit of an active athlete or a deactivation never is refused', () => {
    const full = base({ athletes: 80 });
    expect(licenseRefusal(full, 'athlete.update', { athleteId: 30, status: 'active' }, collections, [])).toMatch(/^Достигнут/);
    expect(licenseRefusal(full, 'athlete.update', { athleteId: 31, status: 'active', fullName: 'Новое имя' }, collections, [])).toBeNull();
    expect(licenseRefusal(full, 'athlete.update', { athleteId: 31, status: 'inactive' }, collections, [])).toBeNull();
  });
  it('tournament application: per event, waiting entries count, an athlete already entered is never refused', () => {
    expect(licenseRefusal(base({ applications: { 7: 79 } }), 'event.entry.create', { eventId: 7, athleteId: 30 }, collections, [])).toBeNull();
    expect(licenseRefusal(base({ applications: { 7: 80 } }), 'event.entry.create', { eventId: 7, athleteId: 30 }, collections, []))
      .toBe('Достигнут лимит тарифа: 80 спортсменов в заявке на турнир. Уберите спортсмена из заявки или обновите тарифный план.');
    expect(licenseRefusal(base({ applications: { 7: 79 } }), 'event.entry.create', { eventId: 7, athleteId: 30 }, collections,
      [command('event.entry.create', { eventId: 7, athleteId: 99 })])).toMatch(/^Достигнут/);
    expect(licenseRefusal(base({ applications: { 7: 95 } }), 'event.entry.create', { eventId: 7, athleteId: 31 }, collections, [])).toBeNull();
    expect(licenseRefusal(base({ applications: { 7: 95 } }), 'event.entry.create', { eventId: 8, athleteId: 30 }, collections, [])).toBeNull();
  });
  it('the pilot (individual, no limits), an older server and other commands are never refused offline', () => {
    expect(licenseRefusal(pilot, 'athlete.create', {}, collections, [])).toBeNull();
    expect(licenseRefusal(null, 'athlete.create', {}, collections, [])).toBeNull();
    expect(licenseRefusal(base({ athletes: 500 }), 'attendance.upsert', { lessonId: 1, athleteId: 30, present: true }, collections, [])).toBeNull();
    // 0.8.0 guest visits: a guest of another club takes no place in any limit.
    expect(licenseRefusal(base({ athletes: 80 }), 'attendance.upsert', { lessonId: 1, athleteId: 99, present: true, guest: true, guestName: 'Гостев Пётр' }, collections, [])).toBeNull();
  });
});

describe('tariff conflicts', () => {
  const conflict = (id: string, code?: string): Conflict => ({ id, command: command('athlete.create', {}, id),
    result: { id, status: 'rejected', error: 'Достигнут лимит тарифа: 80 спортсменов.', ...(code ? { code } : {}) } });
  it('only new LICENSE_* refusals are announced after a sync', () => {
    const before = [conflict('old', 'LICENSE_LIMIT')];
    const after = [...before, conflict('new', 'LICENSE_LIMIT'), conflict('other'), conflict('feature', 'LICENSE_FEATURE')];
    expect(newLicenseConflicts(before, after).map(item => item.id)).toEqual(['new', 'feature']);
    expect(isLicenseConflict(conflict('x'))).toBe(false);
  });
});
