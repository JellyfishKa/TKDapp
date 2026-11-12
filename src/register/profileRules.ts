import { Collections, Entity, asText, sameId } from '../types';

// Rules of the athlete register («ведомость», 0.3.0). The checks mirror the official draw sheet
// («лист для жеребьёвки», sheet «список спортсменов»): its «Проверка заполнения» and «Проверка пола» formulas
// and the dropdown lists of the hidden sheet «настройки». Collections arrive camelCase (snake_case kept as fallback).

/** Collections plus the 0.3.0 grade history (not yet part of CollectionName). */
export type RegisterCollections = Collections & { athleteGrades?: Entity[] };
export type Sex = 'm' | 'f';

/** Exact strings and order of the template («настройки», column D). «НЕТ» is a filled value: no rank. */
export const SPORT_RANKS = ['III разряд', 'II разряд', 'I разряд', 'КМС', 'МС', 'МСМК', 'ЗМС', 'НЕТ'] as const;
const GUPS = ['10 гуп', '9 гуп', '8 гуп', '7 гуп', '6 гуп', '5 гуп', '4 гуп', '3 гуп', '2 гуп', '1 гуп'];
const DANS = ['1 дан', '2 дан', '3 дан', '4 дан', '5 дан', '6 дан', '7 дан', '8 дан', '9 дан'];
/** Grades the server accepts (full ITF ladder); same list as backend services/athleteProfile.js GRADES. */
export const GRADES: readonly string[] = [...GUPS, ...DANS];
/** Template dropdown («настройки», column C): 10 гуп … 6 дан. */
export const DRAW_SHEET_GRADES: readonly string[] = GRADES.slice(0, 16);
export const SEX_LABELS: Record<Sex, string> = { m: 'м', f: 'ж' };
/** The template validates birth dates from this day on. */
export const MIN_BIRTH_DATE = '1955-01-01';

/** Profile fields of the editor, payload key → label. Coaches may change only COACH_FIELDS (server rule). */
export const PROFILE_FIELDS = {
  lastName: 'Фамилия', firstName: 'Имя', patronymic: 'Отчество', sex: 'Пол', sportsPassportNo: '№ спортивного паспорта',
  sportRank: 'Спортивная квалификация', sportRankDate: 'Дата присвоения', department: 'Ведомство',
  weightKg: 'Вес, кг', weightMeasuredOn: 'Дата взвешивания', medicalValidUntil: 'Медсправка до', insuranceValidUntil: 'Страховка до',
} as const;
export type ProfileKey = keyof typeof PROFILE_FIELDS;
export const COACH_FIELDS: readonly ProfileKey[] = ['weightKg', 'weightMeasuredOn'];

/** Required data, same order and wording as the draw-sheet columns. */
export const REQUIRED = ['passport', 'fio', 'sex', 'birthDate', 'sportRank', 'grade'] as const;
export type RequiredKey = typeof REQUIRED[number];
export const REQUIRED_LABELS: Record<RequiredKey, string> = {
  passport: 'паспорт', fio: 'ФИО', sex: 'пол', birthDate: 'дата рождения', sportRank: 'спорт. квалификация', grade: 'техн. квалификация',
};

const snake = (key: string) => key.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`);
/** Field of a synced row: camelCase first, snake_case as fallback; trimmed text, '' when empty. */
export function field(entity: Entity | undefined | null, key: string): string {
  if (!entity) return '';
  const value = entity[key] ?? entity[snake(key)];
  return asText(value).trim();
}

// ---- names and sex ----
/** «Фамилия Имя Отчество» from the split fields, otherwise the name of record (full_name). */
export function fioOf(athlete: Entity): string {
  const parts = [field(athlete, 'lastName'), field(athlete, 'firstName'), field(athlete, 'patronymic')].filter(Boolean);
  return parts.length >= 2 ? parts.join(' ') : field(athlete, 'fullName');
}
const PATRONYMIC = /(ович|евич|ьич|ич|оглы|улы|овна|евна|ична|инична|кызы|гызы)$/i;
/** Prefill of the split name: «Фамилия Имя Отчество». `confident` only when the third word looks like a patronymic. */
export function splitFullName(fullName: string): { lastName: string; firstName: string; patronymic: string; confident: boolean } {
  const words = fullName.trim().split(/\s+/).filter(Boolean);
  // «Эльдар оглы» / «Эльдар кызы»: a two-word patronymic.
  if (words.length >= 4 && /^(оглы|улы|кызы|гызы)$/i.test(words[words.length - 1])) {
    return { lastName: words[0], firstName: words.slice(1, -2).join(' '), patronymic: words.slice(-2).join(' '), confident: true };
  }
  if (words.length >= 3 && PATRONYMIC.test(words[words.length - 1])) {
    return { lastName: words[0], firstName: words.slice(1, -1).join(' '), patronymic: words[words.length - 1], confident: true };
  }
  return { lastName: words[0] || '', firstName: words.slice(1).join(' '), patronymic: '', confident: false };
}
/** Sex suggested by the patronymic (…ич / …оглы → м, …вна / …ична / …кызы → ж); null when it says nothing. */
export function sexFromPatronymic(patronymic: string): Sex | null {
  const text = patronymic.trim().toLowerCase();
  if (!text) return null;
  if (/(ич|оглы|улы)$/.test(text)) return 'm';
  if (/(на|кызы|гызы)$/.test(text)) return 'f';
  return null;
}
/** Exactly the template's «Проверка пола»: the last letter of ФИО «ч» → м, anything else → ж. */
export function drawSheetSex(fio: string): Sex | null {
  const text = fio.trim();
  if (!text) return null;
  return text.slice(-1).toLowerCase() === 'ч' ? 'm' : 'f';
}
export function sexOf(athlete: Entity): Sex | null {
  const value = field(athlete, 'sex');
  return value === 'm' || value === 'f' ? value : null;
}
/** «Пол совпадает» → 'ok', «НО проверьте пол» → 'check'; null when ФИО or пол is empty (the template shows nothing). */
export function sexCheck(athlete: Entity): 'ok' | 'check' | null {
  const sex = sexOf(athlete); const fio = fioOf(athlete);
  if (!sex || !fio) return null;
  return drawSheetSex(fio) === sex ? 'ok' : 'check';
}

// ---- grades ----
/** Server ids are numbers; a local 'local:…' record (not yet synced) is newer than any of them. */
const idOrder = (row: Entity) => typeof row.id === 'number' || /^\d+$/.test(String(row.id)) ? Number(row.id) : Number.POSITIVE_INFINITY;
/**
 * Grade records of one athlete, newest first (voided ones included, flagged). Same order as the server (0.9.1):
 * a dated record beats a dateless one, dates descending, then the higher id.
 */
export function gradeHistory(collections: RegisterCollections, athleteId: unknown): Entity[] {
  return (collections.athleteGrades || []).filter(row => sameId(row.athleteId ?? row.athlete_id, athleteId))
    .sort((a, b) => {
      const dateA = field(a, 'examDate'); const dateB = field(b, 'examDate');
      if (!dateA !== !dateB) return dateA ? -1 : 1;
      const byDate = dateB.localeCompare(dateA);
      if (byDate) return byDate;
      const idA = idOrder(a); const idB = idOrder(b);
      return idA === idB ? 0 : idB > idA ? 1 : -1;
    });
}
const isVoided = (row: Entity) => row.voided === true || !!field(row, 'voidedAt');
/** Current technical grade: the latest non-voided exam (same rule as the server). '' when none. */
export function currentGrade(collections: RegisterCollections, athleteId: unknown): string {
  const row = gradeHistory(collections, athleteId).find(item => !isVoided(item));
  return row ? field(row, 'grade') : '';
}
/** Grade index for sorting/filtering: 0 = 10 гуп … 18 = 9 дан; -1 unknown. */
export const gradeRank = (grade: string) => GRADES.indexOf(grade);
export const isDan = (grade: string) => grade.endsWith('дан');

// ---- ages and categories ----
function isoDay(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return match ? match[0] : '';
}
/** Full years on a day (today by default); null without a valid birth date. */
export function ageOn(birthDate: string, on: Date = new Date()): number | null {
  const iso = isoDay(birthDate);
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  let age = on.getFullYear() - y;
  if (on.getMonth() + 1 < m || (on.getMonth() + 1 === m && on.getDate() < d)) age -= 1;
  return age >= 0 && age < 130 ? age : null;
}
/** Sport age used by tournament regulations: the age reached in the competition year (year − birth year). */
export function sportAge(birthDate: string, year: number): number | null {
  const iso = isoDay(birthDate);
  if (!iso) return null;
  const age = year - Number(iso.slice(0, 4));
  return age >= 0 && age < 130 ? age : null;
}
/**
 * Weight category of a tournament: the smallest limit not below the weight («42» = до 42 кг); heavier than the
 * last limit → «+last» (e.g. «+65»). Limits come from the regulations; '' without weight or limits.
 */
export function weightCategory(weightKg: number | null, limits: readonly number[]): string {
  if (weightKg === null || !Number.isFinite(weightKg) || weightKg <= 0 || !limits.length) return '';
  const sorted = [...limits].sort((a, b) => a - b);
  const limit = sorted.find(item => weightKg <= item);
  return limit !== undefined ? String(limit) : `+${sorted[sorted.length - 1]}`;
}
export function weightOf(athlete: Entity): number | null {
  const text = field(athlete, 'weightKg').replace(',', '.');
  const value = text ? Number(text) : NaN;
  return Number.isFinite(value) && value > 0 ? value : null;
}

// ---- completeness («Проверка заполнения») ----
/**
 * What is missing for the draw sheet. The template's formula requires ФИО, пол, дата рождения, спорт квал,
 * техн квал (plus per-tournament disciplines, which are not profile data); the register also requires the
 * sports passport number, which the judges' committee checks.
 */
export function missingFields(athlete: Entity, grade: string): RequiredKey[] {
  const filled: Record<RequiredKey, boolean> = {
    passport: !!field(athlete, 'sportsPassportNo'),
    fio: !!fioOf(athlete),
    sex: !!sexOf(athlete),
    birthDate: !!isoDay(field(athlete, 'birthDate')),
    sportRank: (SPORT_RANKS as readonly string[]).includes(field(athlete, 'sportRank')),
    grade: GRADES.includes(grade),
  };
  return REQUIRED.filter(key => !filled[key]);
}
/** «не заполнено: пол, паспорт» or '' when everything is filled. */
export function missingText(missing: readonly RequiredKey[]): string {
  return missing.length ? `не заполнено: ${missing.map(key => REQUIRED_LABELS[key]).join(', ')}` : '';
}
/** Problems that do not block but the judges would reject or question. */
export function warnings(athlete: Entity, grade: string): string[] {
  const result: string[] = [];
  if (sexCheck(athlete) === 'check') result.push('проверьте пол: не совпадает с отчеством');
  if (!field(athlete, 'patronymic') && fioOf(athlete).split(/\s+/).length < 3) result.push('нет отчества');
  const birth = isoDay(field(athlete, 'birthDate'));
  if (birth && birth < MIN_BIRTH_DATE) result.push('дата рождения раньше 01.01.1955');
  if (grade && !DRAW_SHEET_GRADES.includes(grade)) result.push(`«${grade}» нет в списке листа жеребьёвки`);
  return result;
}
export type Completeness = { missing: RequiredKey[]; warnings: string[]; complete: boolean; status: 'Всё хорошо' | 'НЕ ВСЁ ЗАПОЛНЕНО!!' };
export function completeness(athlete: Entity, grade: string): Completeness {
  const missing = missingFields(athlete, grade);
  return { missing, warnings: warnings(athlete, grade), complete: !missing.length, status: missing.length ? 'НЕ ВСЁ ЗАПОЛНЕНО!!' : 'Всё хорошо' };
}

/** Medical certificate / insurance state on a day: 'missing' | 'expired' | 'soon' (≤ 30 days) | 'ok'. */
export function validityState(until: string, today: Date = new Date()): 'missing' | 'expired' | 'soon' | 'ok' {
  const iso = isoDay(until);
  if (!iso) return 'missing';
  const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  if (iso < day) return 'expired';
  const soon = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 30);
  const soonDay = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, '0')}-${String(soon.getDate()).padStart(2, '0')}`;
  return iso <= soonDay ? 'soon' : 'ok';
}
