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

describe('normalizeLicense (all free since 1.0)', () => {
  it('opens every feature and removes limits even if the server sends a legacy base plan', () => {
    expect(normalizeLicense(undefined)).toBeNull();
    expect(normalizeLicense({ plan: 'gold' })).toBeNull();
    expect(base()).toMatchObject({
      plan: 'individual',
      limits: { clubs: null, athletes: null, coaches: null, application: null },
      features: { onlinePayments: true, excelReports: true, parents: true },
      usage: { clubs: 1, athletes: 54, coaches: 2, applications: { 7: 34 } },
    });
    expect(normalizeLicense({ plan: 'individual' })).toMatchObject({ limits: { clubs: null }, usage: { athletes: 0, applications: {} } });
  });
  it('features are always enabled', () => {
    expect(featureOn(null, 'excelReports')).toBe(true);
    expect(featureOn(base(), 'excelReports')).toBe(true);
    expect(featureOn(base(), 'parents')).toBe(true);
    expect(featureOn(pilot, 'onlinePayments')).toBe(true);
  });
});

describe('usage rows', () => {
  it('reports counts without artificial plan limits', () => {
    expect(usageRows(base()).map(row => [row.text, row.full])).toEqual([
      ['Клубы: 1, без ограничений', false],
      ['Спортсмены: 54, без ограничений', false],
      ['Тренеры: 2, без ограничений', false],
    ]);
    expect(usageRows(pilot)[0].text).toBe('Клубы: 40, без ограничений');
  });
  it('application size counts the server number and entries still waiting on the phone', () => {
    const outbox = [command('event.entry.create', { eventId: 7, athleteId: 1 }), command('event.entry.create', { eventId: 7, athleteId: 1 }),
      command('event.entry.create', { eventId: 8, athleteId: 2 })];
    expect(applicationSize(base(), 7, outbox)).toEqual({ used: 35, max: null });
    expect(applicationSizeText({ used: 34, max: 80 })).toBe('В заявке 34 из 80');
    expect(applicationSizeText({ used: 400, max: null })).toBe('В заявке 400, без ограничений по тарифу');
    expect(applicationSize(null, 7)).toBeNull();
    expect(pendingEntries(outbox, '8')).toBe(1);
  });
});

describe('offline pre-check', () => {
  const collections = { athletes: [{ id: 30, status: 'inactive' }, { id: 31, status: 'active' }], eventEntries: [{ id: 1, eventId: 7, athleteId: 31 }] };
  it('never refuses commands locally since all limits are removed', () => {
    const outbox = [command('athlete.create', {}), command('family.create', { athletes: [{}, {}] })];
    expect(pendingAthletes(outbox)).toBe(3);
    expect(licenseRefusal(base({ athletes: 80 }), 'athlete.create', {}, collections, [])).toBeNull();
    expect(licenseRefusal(base({ athletes: 80 }), 'family.create', { athletes: [{}, {}, {}] }, collections, [])).toBeNull();
    expect(licenseRefusal(base({ athletes: 80 }), 'athlete.update', { athleteId: 30, status: 'active' }, collections, [])).toBeNull();
    expect(licenseRefusal(base({ applications: { 7: 80 } }), 'event.entry.create', { eventId: 7, athleteId: 30 }, collections, [])).toBeNull();
    expect(limitMessage('clubs', 2, 2)).toBe('Достигнут лимит тарифа: 2 клуба. Отправьте клуб в архив или обновите тарифный план.');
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
