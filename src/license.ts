import type { Collections, Command, Conflict } from './types';
import { asText, sameId } from './types';

// 0.8.0 tariff & limits. The server is authoritative (409 LICENSE_LIMIT / 403 LICENSE_FEATURE); the app keeps the
// `license` of the last snapshot to show usage, to disable features that are off and to refuse offline an action
// that would certainly exceed a limit (usage of the last sync + changes still waiting on the phone).

export type LicenseLimit = 'clubs' | 'athletes' | 'coaches' | 'application';
export type LicenseFeature = 'onlinePayments' | 'excelReports' | 'parents';
export type License = {
  plan: 'base' | 'individual';
  planLabel: string;
  limits: Record<LicenseLimit, number | null>;
  features: Record<LicenseFeature, boolean>;
  usage: { clubs: number; athletes: number; coaches: number; applications: Record<string, number> };
};

export const LIMITS: LicenseLimit[] = ['clubs', 'athletes', 'coaches', 'application'];
export const FEATURES: LicenseFeature[] = ['onlinePayments', 'excelReports', 'parents'];
export const PLAN_LABELS: Record<License['plan'], string> = { base: 'Базовый', individual: 'Индивидуальный' };
export const FEATURE_LABELS: Record<LicenseFeature, string> = {
  onlinePayments: 'Онлайн-оплаты с сайта и сверка',
  excelReports: 'Отчёты в Excel',
  parents: 'Работа с родителями',
};
/** Under a disabled «Скачать в Excel» (and other features that are off). */
export const FEATURE_OFF_TEXT = 'Доступно в индивидуальном тарифе';

const count = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
};
const limit = (value: unknown): number | null => value === null || value === undefined || value === '' ? null : count(value);

/** The snapshot's `license` (null for an older server without tariffs: nothing is limited then). */
export function normalizeLicense(raw: unknown): License | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, any>;
  if (value.plan !== 'base' && value.plan !== 'individual') return null;
  const limits = value.limits && typeof value.limits === 'object' ? value.limits : {};
  const features = value.features && typeof value.features === 'object' ? value.features : {};
  const usage = value.usage && typeof value.usage === 'object' ? value.usage : {};
  const applications: Record<string, number> = {};
  if (usage.applications && typeof usage.applications === 'object')
    for (const [eventId, n] of Object.entries(usage.applications)) applications[eventId] = count(n);
  return {
    plan: value.plan,
    planLabel: typeof value.planLabel === 'string' && value.planLabel ? value.planLabel : PLAN_LABELS[value.plan as License['plan']],
    limits: Object.fromEntries(LIMITS.map(kind => [kind, limit(limits[kind])])) as License['limits'],
    features: Object.fromEntries(FEATURES.map(name => [name, features[name] === true])) as License['features'],
    usage: { clubs: count(usage.clubs), athletes: count(usage.athletes), coaches: count(usage.coaches), applications },
  };
}

/** A feature is on unless the license says otherwise (no license = an older server = everything as before). */
export function featureOn(license: License | null | undefined, feature: LicenseFeature): boolean {
  return !license || license.features[feature] !== false;
}

function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10, mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}
const WORDS: Record<LicenseLimit, [string, string, string]> = {
  clubs: ['клуб', 'клуба', 'клубов'],
  athletes: ['спортсмен', 'спортсмена', 'спортсменов'],
  coaches: ['тренер', 'тренера', 'тренеров'],
  application: ['спортсмен в заявке на турнир', 'спортсмена в заявке на турнир', 'спортсменов в заявке на турнир'],
};
const WAY_OUT: Record<LicenseLimit, string> = {
  clubs: 'Отправьте клуб в архив или обновите тарифный план.',
  athletes: 'Отметьте ушедших спортсменов «не занимается» или обновите тарифный план.',
  coaches: 'Отключите доступ тренеру, который больше не работает, или обновите тарифный план.',
  application: 'Уберите спортсмена из заявки или обновите тарифный план.',
};
/** Same text as the server (services/license.js limitMessage). */
export function limitMessage(kind: LicenseLimit, max: number, used: number): string {
  const free = max - used;
  return `Достигнут лимит тарифа: ${max} ${plural(max, ...WORDS[kind])}. ${free > 0 ? `Свободно мест: ${free}. ` : ''}${WAY_OUT[kind]}`;
}

/** Athletes added by commands still waiting on the phone (athlete.create, every child of family.create). */
export function pendingAthletes(outbox: Command[]): number {
  return outbox.reduce((n, command) => n + (command.type === 'athlete.create' ? 1
    : command.type === 'family.create' && Array.isArray(command.payload.athletes) ? command.payload.athletes.length : 0), 0);
}
/** New entries of one tournament still waiting on the phone (each athlete once). */
export function pendingEntries(outbox: Command[], eventId: unknown): number {
  return new Set(outbox.filter(command => command.type === 'event.entry.create' && sameId(command.payload.eventId, eventId))
    .map(command => asText(command.payload.athleteId))).size;
}

/** Size of the federation's combined application of a tournament against the limit («В заявке 34 из 80»). */
export function applicationSize(license: License | null | undefined, eventId: unknown, outbox: Command[] = []): { used: number; max: number | null } | null {
  if (!license) return null;
  return { used: (license.usage.applications[asText(eventId)] || 0) + pendingEntries(outbox, eventId), max: license.limits.application };
}
export function applicationSizeText(size: { used: number; max: number | null }): string {
  return size.max === null ? `В заявке ${size.used}, без ограничений по тарифу` : `В заявке ${size.used} из ${size.max}`;
}

/**
 * Offline pre-check of a command about to be queued: the refusal text when it would certainly exceed a limit of the
 * cached license, otherwise null. Clubs and coaches are created online, so the server answers those directly.
 */
export function licenseRefusal(license: License | null | undefined, type: string, payload: Record<string, unknown>,
  collections: Collections, outbox: Command[]): string | null {
  if (!license) return null;
  let kind: LicenseLimit | null = null;
  let adding = 0;
  let used = 0;
  if (type === 'athlete.create' || type === 'family.create') {
    adding = type === 'athlete.create' ? 1 : Array.isArray(payload.athletes) ? payload.athletes.length : 0;
    kind = 'athletes'; used = license.usage.athletes + pendingAthletes(outbox);
  } else if (type === 'athlete.update' && payload.status === 'active') {
    const athlete = (collections.athletes || []).find(row => sameId(row.id, payload.athleteId));
    if (athlete?.status !== 'inactive') return null; // an edit, not a reactivation
    adding = 1; kind = 'athletes'; used = license.usage.athletes + pendingAthletes(outbox);
  } else if (type === 'event.entry.create') {
    // An athlete already in the application (sent or waiting) is never refused.
    if ((collections.eventEntries || []).some(row => sameId(row.eventId, payload.eventId) && sameId(row.athleteId, payload.athleteId))) return null;
    adding = 1; kind = 'application'; used = (license.usage.applications[asText(payload.eventId)] || 0) + pendingEntries(outbox, payload.eventId);
  }
  if (!kind || adding < 1) return null;
  const max = license.limits[kind];
  return max !== null && used + adding > max ? limitMessage(kind, max, used) : null;
}

/** Rows of More → «Тариф». */
export function usageRows(license: License): Array<{ kind: Exclude<LicenseLimit, 'application'>; label: string; used: number; max: number | null; text: string; full: boolean }> {
  const rows: Array<[Exclude<LicenseLimit, 'application'>, string]> = [['clubs', 'Клубы'], ['athletes', 'Спортсмены'], ['coaches', 'Тренеры']];
  return rows.map(([kind, label]) => {
    const used = license.usage[kind];
    const max = license.limits[kind];
    return { kind, label, used, max, text: max === null ? `${label}: ${used}, без ограничений` : `${label} ${used} из ${max}`, full: max !== null && used >= max };
  });
}

export const isLicenseConflict = (conflict: Conflict): boolean =>
  conflict.result.code === 'LICENSE_LIMIT' || conflict.result.code === 'LICENSE_FEATURE';
/** Tariff refusals that appeared in this sync (for one clear message after it). */
export function newLicenseConflicts(before: Conflict[], after: Conflict[]): Conflict[] {
  const known = new Set(before.map(conflict => conflict.id));
  return after.filter(conflict => !known.has(conflict.id) && isLicenseConflict(conflict));
}
