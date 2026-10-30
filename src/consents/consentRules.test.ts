import { describe, expect, it } from 'vitest';
import { projectPending } from '../offlineQueue';
import type { Command, Staff } from '../types';
import {
  ANONYMIZED_NAME, applicationConsentWarning, buildAnonymize, buildConsentRecord, buildConsentRevoke, canAnonymize, consentState, hasConsent,
  privacyPolicyUrl, withoutConsent,
} from './consentRules';

const TODAY = '2026-10-20';
const site = { id: 'site:1', athleteId: 1, form: 'website_offer', signedOn: '2025-09-03', derived: true, contractNumber: 'TKD-1' };
const paper = { id: 10, athleteId: 2, form: 'paper', signedOn: '2026-09-01', validUntil: null, givenBy: 'Иванова М.' };
const revoked = { id: 11, athleteId: 3, form: 'electronic', signedOn: '2026-01-01', revokedOn: '2026-10-15', revokeReason: 'Заявление' };
const expired = { id: 12, athleteId: 4, form: 'paper', signedOn: '2024-01-01', validUntil: '2025-01-01' };
const collections = { pdConsents: [site, paper, revoked, expired], athletes: [
  { id: 1, fullName: 'Борисов Иван', status: 'active', version: 2 }, { id: 2, fullName: 'Андреева Анна', status: 'active', version: 3 },
  { id: 3, fullName: 'Васильев Олег', status: 'inactive', version: 5 }, { id: 4, fullName: 'Григорьев Пётр', status: 'active', version: 1 },
  { id: 5, fullName: 'Дмитриев Ян', status: 'active', version: 1 },
] };
const admin: Staff = { id: 9, fullName: 'Админ', role: 'federation_admin', groupIds: [] };

describe('consent status', () => {
  it('есть / с оферты сайта / отозвано / нет (also expired)', () => {
    expect([1, 2, 3, 4, 5].map(id => consentState(collections, id, TODAY).status)).toEqual(['website', 'given', 'revoked', 'none', 'none']);
    expect(consentState(collections, 4, TODAY).expired).toBe(true);
    expect(consentState(collections, 2, TODAY).current?.id).toBe(10);
  });
  it('a recorded consent wins over the website one; revoke of all leaves «отозвано»', () => {
    const both = { pdConsents: [site, { ...paper, athleteId: 1 }] };
    expect(consentState(both, 1, TODAY)).toMatchObject({ status: 'given', current: { id: 10 } });
    const allRevoked = { pdConsents: [{ ...site, id: 20, derived: false, revokedOn: '2026-10-15' }] };
    expect(consentState(allRevoked, 1, TODAY).status).toBe('revoked');
  });
  it('lists athletes without consent and builds the application warning', () => {
    expect(withoutConsent(collections, [1, 2, 3, 4, 5, '5'], TODAY)).toEqual(['3', '4', '5']);
    expect(hasConsent(collections, 1, TODAY)).toBe(true);
    const warning = applicationConsentWarning(collections, [1, 2, 3, 5], id => collections.athletes.find(a => String(a.id) === id)!.fullName, TODAY);
    expect(warning?.title).toBe('Нет согласия на обработку данных: 2');
    expect(warning?.detail).toContain('Васильев Олег, Дмитриев Ян');
    expect(applicationConsentWarning(collections, [1, 2], () => '', TODAY)).toBeNull();
  });
});

describe('commands', () => {
  const athlete = collections.athletes[1];
  it('consent.record validates dates and trims who signed', () => {
    expect(buildConsentRecord(athlete, { form: 'paper', signedOn: '01.09.2026', validUntil: '', givenBy: '  Иванова   Мария ' }, TODAY))
      .toEqual({ ok: true, type: 'consent.record', payload: { athleteId: 2, form: 'paper', signedOn: '2026-09-01', givenBy: 'Иванова Мария' } });
    expect(buildConsentRecord(athlete, { form: 'electronic', signedOn: '01.09.2026', validUntil: '31.08.2027', givenBy: '' }, TODAY))
      .toMatchObject({ ok: true, payload: { form: 'electronic', validUntil: '2027-08-31' } });
    expect(buildConsentRecord(athlete, { form: 'paper', signedOn: '', validUntil: '', givenBy: '' }, TODAY)).toEqual({ ok: false, error: 'Укажите дату подписания' });
    expect(buildConsentRecord(athlete, { form: 'paper', signedOn: '21.10.2026', validUntil: '', givenBy: '' }, TODAY)).toEqual({ ok: false, error: 'Дата подписания в будущем' });
    expect(buildConsentRecord(athlete, { form: 'paper', signedOn: '01.09.2026', validUntil: '01.08.2026', givenBy: '' }, TODAY))
      .toEqual({ ok: false, error: 'Согласие не может закончиться раньше даты подписания' });
    expect(buildConsentRecord({ ...athlete, anonymizedAt: '2026-10-01' }, { form: 'paper', signedOn: '01.09.2026', validUntil: '', givenBy: '' }, TODAY).ok).toBe(false);
  });
  it('consent.revoke needs a reason', () => {
    expect(buildConsentRevoke(athlete, 'x', TODAY)).toEqual({ ok: false, error: 'Укажите причину отзыва' });
    expect(buildConsentRevoke(athlete, ' Заявление родителя ', TODAY)).toEqual({ ok: true, type: 'consent.revoke', payload: { athleteId: 2, reason: 'Заявление родителя', revokedOn: TODAY } });
  });
  it('athlete.anonymize: administrator, archived athlete, the word УДАЛИТЬ; baseVersion from the athlete', () => {
    const leaver = collections.athletes[2];
    expect(canAnonymize('federation_admin', leaver)).toBe(true);
    expect(canAnonymize('club_leader', leaver)).toBe(false);
    expect(canAnonymize('federation_admin', athlete)).toBe(false);
    expect(canAnonymize('federation_admin', { ...leaver, anonymizedAt: '2026-10-01' })).toBe(false);
    expect(buildAnonymize(athlete, 'УДАЛИТЬ', 'federation_admin')).toMatchObject({ ok: false, error: expect.stringContaining('ушедшего') });
    expect(buildAnonymize(leaver, 'удалить', 'federation_admin')).toEqual({ ok: false, error: 'Для подтверждения введите слово УДАЛИТЬ' });
    expect(buildAnonymize(leaver, 'УДАЛИТЬ', 'coach').ok).toBe(false);
    expect(buildAnonymize(leaver, ' УДАЛИТЬ ', 'federation_admin')).toEqual({ ok: true, type: 'athlete.anonymize', payload: { athleteId: 3, confirm: 'УДАЛИТЬ' }, entity: leaver });
  });
});

describe('offline projection', () => {
  it('a recorded, revoked consent and an anonymized card show at once', () => {
    const commands: Command[] = [
      { id: 'r1', type: 'consent.record', payload: { athleteId: 5, form: 'paper', signedOn: '2026-10-19', givenBy: 'Мама' } },
      { id: 'v1', type: 'consent.revoke', payload: { athleteId: 2, reason: 'Заявление', revokedOn: TODAY } },
      { id: 'a1', type: 'athlete.anonymize', baseVersion: 5, payload: { athleteId: 3, confirm: 'УДАЛИТЬ' } },
    ];
    const projected = projectPending(collections, commands, () => null, admin);
    expect(consentState(projected, 5, TODAY)).toMatchObject({ status: 'given', current: { id: 'local:r1', recordedByName: 'Админ', pendingSync: true } });
    expect(consentState(projected, 2, TODAY).status).toBe('revoked');
    expect(projected.athletes?.find(a => a.id === 3)).toMatchObject({ fullName: ANONYMIZED_NAME, anonymizedPending: true, pendingSync: true });
    // The stored collections are not changed.
    expect(consentState(collections, 5, TODAY).status).toBe('none');
  });
});

describe('privacy policy link', () => {
  it('federation link, otherwise <server>/privacy', () => {
    expect(privacyPolicyUrl('https://tkdrm.ru/privacy-policy', 'https://api.example.org')).toBe('https://tkdrm.ru/privacy-policy');
    expect(privacyPolicyUrl(null, 'https://tkdrm.ru/')).toBe('https://tkdrm.ru/privacy');
    expect(privacyPolicyUrl('javascript:alert(1)', 'https://tkdrm.ru')).toBe('https://tkdrm.ru/privacy');
    expect(privacyPolicyUrl(undefined, '')).toBe('');
  });
});
