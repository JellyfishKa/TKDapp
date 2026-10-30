import { Collections, Command, Entity, Role, Staff, asText, sameId } from '../types';
import { dateInputError, dateInputToIso } from '../ui/format';
import type { CommandDraft } from '../athletes/athleteForm';

// 0.8.0 152-ФЗ: consents to the processing of an athlete's personal data (server: backend services/pdConsents.js).
// Pure rules over the synced (camelCase) collections, including pending commands projected by offlineQueue.ts.

export type ConsentStatus = 'given' | 'website' | 'revoked' | 'none';
export type ConsentForm = 'paper' | 'electronic';
export const CONSENT_STATUS_LABELS: Record<ConsentStatus, string> = { given: 'есть', website: 'с оферты сайта', revoked: 'отозвано', none: 'нет' };
export const CONSENT_FORM_LABELS: Record<string, string> = { paper: 'на бумаге', electronic: 'электронное', website_offer: 'оферта сайта' };
/** Same placeholder and confirmation word as the server (athlete.anonymize). */
export const ANONYMIZED_NAME = 'Удалено по запросу';
export const ANONYMIZE_CONFIRMATION = 'УДАЛИТЬ';
/** Website page of the policy when the federation settings name none. */
export const DEFAULT_PRIVACY_PATH = '/privacy';

const MIN_DATE = '2000-01-01';
const text = (row: Entity, camel: string, snake: string) => asText(row[camel] ?? row[snake]);
const day = (value: string) => value.slice(0, 10);

/** The phone's local calendar day, 'YYYY-MM-DD'. */
export function localDay(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export const canRecordConsent = (role: Role | string | undefined) => role === 'federation_admin' || role === 'club_leader' || role === 'coach';
export const isAnonymized = (athlete: Entity | undefined) => !!athlete && !!(athlete.anonymizedAt ?? athlete.anonymized_at);
/** Only the administrator, only an athlete who no longer trains, only once. */
export const canAnonymize = (role: Role | string | undefined, athlete: Entity | undefined) =>
  role === 'federation_admin' && !!athlete && athlete.status === 'inactive' && !isAnonymized(athlete) && athlete.pendingSync !== true;

/** Every consent row of the athlete (stored, derived from the website offer, pending), oldest first. */
export function consentsOf(collections: Collections, athleteId: unknown): Entity[] {
  return (collections.pdConsents || []).filter(row => sameId(row.athleteId ?? row.athlete_id, athleteId))
    .sort((a, b) => day(text(a, 'signedOn', 'signed_on')).localeCompare(day(text(b, 'signedOn', 'signed_on'))) || asText(a.id).localeCompare(asText(b.id)));
}
export const isRevoked = (row: Entity) => !!text(row, 'revokedOn', 'revoked_on');
const isExpired = (row: Entity, today: string) => { const until = day(text(row, 'validUntil', 'valid_until')); return !!until && until < today; };
const isWebsite = (row: Entity) => text(row, 'form', 'form') === 'website_offer';

export type ConsentState = { status: ConsentStatus; current: Entity | null; expired: boolean; rows: Entity[] };
/**
 * Current status of the athlete: «есть» while a recorded consent is valid (not revoked, not expired), «с оферты сайта»
 * when only the website offer covers him, «отозвано» when every consent was revoked, «нет» otherwise (also expired).
 */
export function consentState(collections: Collections, athleteId: unknown, today = localDay()): ConsentState {
  const rows = consentsOf(collections, athleteId);
  const active = rows.filter(row => !isRevoked(row) && !isExpired(row, today));
  const recorded = active.filter(row => !isWebsite(row));
  const current = (recorded.length ? recorded : active).slice(-1)[0] ?? null;
  if (current) return { status: isWebsite(current) ? 'website' : 'given', current, expired: false, rows };
  if (rows.some(isRevoked)) return { status: 'revoked', current: rows.filter(isRevoked).slice(-1)[0], expired: false, rows };
  return { status: 'none', current: null, expired: rows.some(row => isExpired(row, today)), rows };
}
export const hasConsent = (collections: Collections, athleteId: unknown, today = localDay()) => {
  const { status } = consentState(collections, athleteId, today);
  return status === 'given' || status === 'website';
};

/** Athletes (ids) of a list without a valid consent, e.g. of a tournament application. */
export function withoutConsent(collections: Collections, athleteIds: unknown[], today = localDay()): string[] {
  return [...new Set(athleteIds.map(asText))].filter(id => id && !hasConsent(collections, id, today));
}

/**
 * Warning (not a block) for a tournament application: the draw sheet goes to the organizer, a third party, so every
 * athlete in it should have a valid consent. null when everybody has one.
 */
export function applicationConsentWarning(collections: Collections, athleteIds: unknown[], nameOf: (athleteId: string) => string, today = localDay()): { title: string; detail: string; ids: string[] } | null {
  const ids = withoutConsent(collections, athleteIds, today);
  if (!ids.length) return null;
  const names = ids.map(nameOf).sort((a, b) => a.localeCompare(b, 'ru'));
  return {
    ids,
    title: `Нет согласия на обработку данных: ${ids.length}`,
    detail: `Лист жеребьёвки уходит организатору турнира. Возьмите у родителей согласие и запишите его в карточке спортсмена: ${names.slice(0, 10).join(', ')}${names.length > 10 ? ` и ещё ${names.length - 10}` : ''}. Заявку можно отправить и без него.`,
  };
}

export type ConsentFormState ={ form: ConsentForm; signedOn: string; validUntil: string; givenBy: string };

/** consent.record from the form (dates «ДД.ММ.ГГГГ»); the same checks as the server. */
export function buildConsentRecord(athlete: Entity, state: ConsentFormState, today = localDay()): CommandDraft {
  if (isAnonymized(athlete)) return { ok: false, error: 'Данные спортсмена удалены по запросу' };
  if (state.form !== 'paper' && state.form !== 'electronic') return { ok: false, error: 'Выберите форму согласия: на бумаге или электронное' };
  const signedOn = dateInputToIso(state.signedOn);
  if (!signedOn) return { ok: false, error: signedOn === '' ? 'Укажите дату подписания' : `Дата подписания: ${dateInputError}` };
  if (signedOn < MIN_DATE) return { ok: false, error: 'Слишком ранняя дата подписания' };
  if (signedOn > today) return { ok: false, error: 'Дата подписания в будущем' };
  const validUntil = dateInputToIso(state.validUntil);
  if (validUntil === null) return { ok: false, error: `Действует до: ${dateInputError}` };
  if (validUntil && validUntil < signedOn) return { ok: false, error: 'Согласие не может закончиться раньше даты подписания' };
  const givenBy = state.givenBy.trim().replace(/\s+/g, ' ').slice(0, 255);
  return { ok: true, type: 'consent.record', payload: { athleteId: athlete.id, form: state.form, signedOn, ...(validUntil ? { validUntil } : {}), ...(givenBy ? { givenBy } : {}) } };
}

export function buildConsentRevoke(athlete: Entity, reason: string, today = localDay()): CommandDraft {
  const why = reason.trim();
  if (why.length < 3) return { ok: false, error: 'Укажите причину отзыва' };
  return { ok: true, type: 'consent.revoke', payload: { athleteId: athlete.id, reason: why.slice(0, 1000), revokedOn: today } };
}

/** athlete.anonymize; baseVersion = the athlete's version (entity), so a card changed meanwhile is a conflict. */
export function buildAnonymize(athlete: Entity, typed: string, role?: Role | string): CommandDraft {
  if (role !== undefined && role !== 'federation_admin') return { ok: false, error: 'Удалить персональные данные может только администратор федерации' };
  if (athlete.status !== 'inactive') return { ok: false, error: 'Сначала отметьте, что спортсмен не занимается: удалить данные можно только у ушедшего спортсмена' };
  if (typed.trim() !== ANONYMIZE_CONFIRMATION) return { ok: false, error: `Для подтверждения введите слово ${ANONYMIZE_CONFIRMATION}` };
  return { ok: true, type: 'athlete.anonymize', payload: { athleteId: athlete.id, confirm: ANONYMIZE_CONFIRMATION }, entity: athlete };
}

/** Offline view of consent.record / consent.revoke / athlete.anonymize; the server's rows replace it after sync. */
export function projectConsentCommand(collections: Collections, command: Command, localId: string, actor?: Staff): Collections {
  const p = command.payload;
  if (command.type === 'consent.record') {
    if ((collections.pdConsents || []).some(row => sameId(row.id, localId))) return collections;
    return { ...collections, pdConsents: [...(collections.pdConsents || []), {
      id: localId, athleteId: p.athleteId, form: p.form, signedOn: p.signedOn, validUntil: p.validUntil ?? null, givenBy: p.givenBy ?? null,
      recordedBy: actor?.id ?? null, recordedByName: actor?.fullName ?? null, revokedOn: null, derived: false, pendingSync: true,
    }] };
  }
  if (command.type === 'consent.revoke') {
    return { ...collections, pdConsents: (collections.pdConsents || []).map(row => sameId(row.athleteId ?? row.athlete_id, p.athleteId) && !isRevoked(row)
      ? { ...row, revokedOn: p.revokedOn ?? localDay(), revokeReason: p.reason ?? null, revokedByName: actor?.fullName ?? null, pendingSync: true } : row) };
  }
  if (command.type === 'athlete.anonymize') {
    return { ...collections, athletes: (collections.athletes || []).map(athlete => sameId(athlete.id, p.athleteId) ? {
      ...athlete, fullName: ANONYMIZED_NAME, full_name: ANONYMIZED_NAME, lastName: null, firstName: null, patronymic: null, sportsPassportNo: null,
      adminNote: null, anonymizedPending: true, pendingSync: true,
    } : athlete) };
  }
  return collections;
}

/** «Политика обработки ПДн»: the federation's own link, otherwise the website page of the connected server. */
export function privacyPolicyUrl(federationUrl: unknown, server: string): string {
  const own = asText(federationUrl).trim();
  if (/^https?:\/\//i.test(own)) return own;
  const base = server.trim().replace(/\/+$/, '');
  return base ? `${base}${DEFAULT_PRIVACY_PATH}` : '';
}
