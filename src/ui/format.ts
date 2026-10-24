import { asText, Entity } from '../types';

// Shared formats: every screen must show money, dates, periods and service names the same way.
// Everything here is deterministic (no Intl), so Hermes on Android and Node in tests give the same text.

const NBSP = ' ';
const pad = (n: number) => String(n).padStart(2, '0');

/** Kopecks → «3 500 ₽». Kopecks are shown only when non-zero: «3 150,50 ₽». Negative and non-finite values become 0. */
export function moneyKopecks(kopecks: unknown): string {
  const total = Math.max(0, Math.round(Number(kopecks) || 0));
  const rubles = Math.floor(total / 100);
  const rest = total % 100;
  const grouped = String(rubles).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  return `${grouped}${rest ? `,${pad(rest)}` : ''}${NBSP}₽`;
}
/** Rubles → «3 500 ₽» (see moneyKopecks). */
export const money = (rubles: unknown) => moneyKopecks(Math.round((Number(rubles) || 0) * 100));
/** Kopecks → text for an amount input: «3500» or «3150,50». */
export function kopecksToInput(kopecks: number): string {
  const total = Math.max(0, Math.round(kopecks));
  const rest = total % 100;
  return `${Math.floor(total / 100)}${rest ? `,${pad(rest)}` : ''}`;
}

/** Local calendar day of a date, ISO date or timestamp, as `{ y, m, d }`; null when it is not a date. */
function dayParts(v: unknown): { y: number; m: number; d: number } | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : { y: v.getFullYear(), m: v.getMonth() + 1, d: v.getDate() };
  const text = asText(v).trim();
  if (!text) return null;
  const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (plain) return { y: Number(plain[1]), m: Number(plain[2]), d: Number(plain[3]) };
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : { y: parsed.getFullYear(), m: parsed.getMonth() + 1, d: parsed.getDate() };
}

/** Any date value → «ДД.ММ.ГГГГ». Empty → ''. A value that is not a date is returned as is. */
export const date = (v: unknown): string => {
  const parts = dayParts(v);
  return parts ? `${pad(parts.d)}.${pad(parts.m)}.${parts.y}` : asText(v);
};
export const time = (v: unknown) => { const d = new Date(asText(v)); return Number.isNaN(d.getTime()) ? '' : `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
/** Any date value with a time → «ДД.ММ.ГГГГ ЧЧ:ММ». Without a time part only the date is shown; not a date → ''. */
export function dateTime(v: unknown): string {
  const text = asText(v).trim();
  const parsed = v instanceof Date ? v : new Date(text);
  if (Number.isNaN(parsed.getTime())) return '';
  return v instanceof Date || !/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${date(parsed)} ${time(parsed.toISOString())}` : date(text);
}
const weekdays = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
const monthsGenitive = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
/** «понедельник, 19 октября» for the home screen heading. */
export const longDay = (d: Date) => `${weekdays[d.getDay()]}, ${d.getDate()} ${monthsGenitive[d.getMonth()]}`;
const weekdaysShort = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
/** «пн 14.10» (short weekday and day.month) for compact lesson lists; not a date → ''. */
export function dayShort(v: unknown): string {
  const parts = dayParts(v);
  return parts ? `${weekdaysShort[new Date(parts.y, parts.m - 1, parts.d).getDay()]} ${pad(parts.d)}.${pad(parts.m)}` : '';
}
export const id = (e: Entity) => asText(e.id);

// ---- Periods ----
const monthsNominative = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
/** «2026-10» or «2026-10-01» → «октябрь 2026» (`capitalize` → «Октябрь 2026»). Anything else is returned as is. */
export function periodLabel(value: unknown, capitalize = false): string {
  const text = asText(value).trim();
  const match = /^(\d{4})-(\d{2})(?:-\d{2})?(?:$|[T\s])/.exec(text);
  const month = match ? Number(match[2]) : 0;
  if (!match || month < 1 || month > 12) return text;
  const label = `${monthsNominative[month - 1]} ${match[1]}`;
  return capitalize ? label.charAt(0).toUpperCase() + label.slice(1) : label;
}

// ---- Service / charge kinds ----
export const serviceLabels: Record<string, string> = {
  monthly_subscription: 'Абонемент',
  annual_membership: 'Членский взнос',
  single_group_lesson: 'Разовое занятие',
  individual_lesson: 'Индивидуальное занятие',
  event: 'Турнир',
  camp: 'Сборы',
  travel: 'Дорога',
  lodging: 'Проживание',
  unknown: 'Другое',
};
/** Service / charge kind code → Russian name. Unknown codes become «Другое»; the raw code is never shown. */
export function serviceLabel(code: unknown): string {
  const key = asText(code).trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(serviceLabels, key) ? serviceLabels[key] : serviceLabels.unknown;
}
/** True for machine tokens like `monthly_subscription` (lowercase latin, digits, underscores). */
const isTechnicalCode = (text: string) => /^[a-z][a-z0-9_.-]*$/.test(text);

/** Human title of a charge: its own text when it is human-readable, otherwise the Russian name of its kind. */
export function chargeTitle(charge: Entity | undefined | null, fallbackCode?: unknown): string {
  if (!charge) return fallbackCode ? serviceLabel(fallbackCode) : serviceLabels.unknown;
  const own = asText(charge.title || charge.description).trim();
  if (own && !isTechnicalCode(own)) return own;
  return serviceLabel(own || charge.kind || charge.serviceCode || fallbackCode);
}
/**
 * Discount of a charge: base price, discount and the charged amount (`amountKopecks` is already discounted).
 * Null when the charge has no discount (`discountKopecks` / `baseKopecks` are NULL or not positive).
 */
export function chargeDiscount(charge: Entity | undefined | null): { base: number; discount: number; amount: number } | null {
  if (!charge || charge.discountKopecks == null || charge.baseKopecks == null) return null;
  const base = Math.round(Number(charge.baseKopecks)); const discount = Math.round(Number(charge.discountKopecks));
  if (!Number.isFinite(base) || !Number.isFinite(discount) || base <= 0 || discount <= 0) return null;
  const charged = charge.amountKopecks == null || charge.amountKopecks === '' ? NaN : Number(charge.amountKopecks);
  return { base, discount, amount: Number.isFinite(charged) ? Math.round(charged) : Math.max(0, base - discount) };
}
/** Charge amount: «3 500 ₽ · скидка 750 ₽ → 2 750 ₽» with a discount, otherwise just «2 750 ₽». */
export function chargeAmountText(charge: Entity | undefined | null): string {
  const discount = chargeDiscount(charge);
  return discount ? `${moneyKopecks(discount.base)} · скидка ${moneyKopecks(discount.discount)} → ${moneyKopecks(discount.amount)}` : moneyKopecks(charge?.amountKopecks);
}
/** «Абонемент, октябрь 2026» when the charge has a period, otherwise just the title. */
export function chargeLabel(charge: Entity | undefined | null, fallbackCode?: unknown, fallbackPeriod?: unknown): string {
  const title = chargeTitle(charge, fallbackCode);
  const raw = asText(charge?.periodStart || charge?.period || fallbackPeriod).trim();
  return /^\d{4}-(0[1-9]|1[0-2])/.test(raw) ? `${title}, ${periodLabel(raw)}` : title;
}

const disciplineLabels: Record<string, string> = { tul: 'Туль', sparring: 'Спарринг', power: 'Сила удара', special_technique: 'Спецтехника', traditional_sparring: 'Традиционный спарринг', power_breaking: 'Силовое разбивание' };
/** Competition discipline code → Russian name (an already human text is kept). */
export function disciplineLabel(code: unknown): string {
  const text = asText(code).trim();
  return disciplineLabels[text] || (isTechnicalCode(text) ? 'Другая дисциплина' : text);
}

// ---- «ДД.ММ.ГГГГ» inputs ----
/** Inserts dots while typing digits: «1511» → «15.11», «15112026» → «15.11.2026». Text with other characters is left unchanged. */
export function maskDateInput(text: string): string {
  if (!/^[\d.]*$/.test(text)) return text;
  const digits = text.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}.${digits.slice(2)}`;
  return `${digits.slice(0, 2)}.${digits.slice(2, 4)}.${digits.slice(4)}`;
}
/** Date and time while typing: «191020261830» → «19.10.2026 18:30». */
export function maskDateTimeInput(text: string): string {
  if (!/^[\d.: ]*$/.test(text)) return text;
  const digits = text.replace(/\D/g, '').slice(0, 12);
  const day = maskDateInput(digits.slice(0, 8));
  if (digits.length <= 8) return day;
  const clock = digits.slice(8);
  return `${day} ${clock.length <= 2 ? clock : `${clock.slice(0, 2)}:${clock.slice(2)}`}`;
}
function realDay(y: number, m: number, d: number): string | null {
  const check = new Date(Date.UTC(y, m - 1, d));
  if (y < 1900 || y > 2200 || check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}
/** «ДД.ММ.ГГГГ» (also «/», «-», space as separators, one-digit day/month) → «ГГГГ-ММ-ДД». Empty → ''. Not a real date → null. */
export function dateInputToIso(input: string): string | '' | null {
  const text = input.trim();
  if (!text) return '';
  const match = /^(\d{1,2})[.\/\-\s](\d{1,2})[.\/\-\s](\d{4})$/.exec(text);
  return match ? realDay(Number(match[3]), Number(match[2]), Number(match[1])) : null;
}
/** ISO date or timestamp → «ДД.ММ.ГГГГ» for filling an input; '' when it is not a date. */
export function isoToDateInput(value: unknown): string {
  const parts = dayParts(value);
  return parts ? `${pad(parts.d)}.${pad(parts.m)}.${parts.y}` : '';
}
/** «ДД.ММ.ГГГГ ЧЧ:ММ» → local Date; null when it is not a real date and time. */
export function dateTimeInputToDate(input: string): Date | null {
  const match = /^(\d{1,2})[.\/\-](\d{1,2})[.\/\-](\d{4})[\sT]+(\d{1,2}):(\d{2})$/.exec(input.trim());
  if (!match) return null;
  const day = realDay(Number(match[3]), Number(match[2]), Number(match[1]));
  const hours = Number(match[4]); const minutes = Number(match[5]);
  if (!day || hours > 23 || minutes > 59) return null;
  return new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]), hours, minutes);
}
export const dateInputError = 'Введите дату в виде ДД.ММ.ГГГГ, например 15.11.2026';
export const dateTimeInputError = 'Введите дату и время в виде ДД.ММ.ГГГГ ЧЧ:ММ, например 19.10.2026 18:00';
/** 0.8.5: local Date → «ДД.ММ.ГГГГ ЧЧ:ММ» for prefilling a date-time input (inverse of dateTimeInputToDate). */
export function dateTimeInputOf(d: Date): string {
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
