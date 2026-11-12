import { lessonTallies } from '../lessonRules';
import { athleteGuestVisits, guestVisitTitle } from '../guestVisits';
import { Collections, Entity, Role, asText, entityName, sameId } from '../types';
import { live, nameWithArchive } from '../archive';
import { chargeAmountText, chargeDiscount } from '../ui/format';
import { localPaymentMonth, monthlyReceipts, receiptPeriod, reviewReceipts, sumReceiptAmounts } from '../websitePayments';
import { homeHall, isWithoutGroup, nameMatches, placeState } from './placement';
import { familyParents } from './athleteForm';

// Pure read-only helpers for the athlete card, intake wizard and the "Не распределены" list.
// Collections arrive camelCase after sync; every field is treated as untrusted (missing, string ids, malformed dates).

export type AthleteStatus = 'active' | 'inactive';
export type GroupPlace = { group: Entity; membership: Entity; point?: Entity; club?: Entity; pointName: string; clubName: string };
export type MembershipPeriod = { groupId: string; groupName: string; startsAt: string; endsAt: string | null; startUnknown: boolean; open: boolean };
export type Coach = { staffId: string; name: string; role: string; groupNames: string[] };
/**
 * held / attended: the athlete's own lessons (as in the month report); guest: visits as a guest in other groups
 * (0.8.0); visits = attended + guest; percent = visits of held, at most 100.
 */
export type AttendanceMonth = { month: string; held: number; attended: number; guest: number; visits: number; percent: number | null };
export type Visit = { lessonId: string; startsAt: string; title: string; individual: boolean; guest?: boolean };
/** `amountText`: «3 500 ₽ · скидка 750 ₽ → 2 750 ₽» for a discounted charge, otherwise «2 750 ₽»; `discount` is null without a discount. */
export type ChargeLine = { charge: Entity; title: string; amountText: string; discount: ReturnType<typeof chargeDiscount>; amount: number; paid: number; due: number; invalid: boolean; reconciliationRequired: boolean };
export type PaymentMonth = { month: string; charges: ChargeLine[]; amount: number; paid: number; due: number; receipts: Entity[]; receiptTotal: number | null };
export type Balance = { amount: number; paid: number; due: number; reconciliationRequired: boolean; invalidCharges: number };
export type EventLine = { entry: Entity; event?: Entity; title: string; startsOn: string; statusLabel: string; performances: Entity[] };
export type UnassignedItem = { athlete: Entity; point?: Entity; hasPoint: boolean };
export type FamilyMatch = { family: Entity; athletes: Entity[] };

export const LEGACY_PERIOD_YEAR = 1900;

export const chargeKindLabels: Record<string, string> = {
  monthly_subscription: 'Абонемент на месяц', monthly: 'Абонемент на месяц', annual_membership: 'Годовой членский взнос', annual: 'Годовой членский взнос',
  single_group_lesson: 'Разовое групповое занятие', individual_lesson: 'Индивидуальное занятие',
  event: 'Участие в соревновании', camp: 'Сборы', travel: 'Проезд', lodging: 'Проживание',
};
export const entryStatusLabels: Record<string, string> = {
  invited: 'Приглашён', guardian_confirmed: 'Родитель согласился', guardian_declined: 'Родитель отказался', verified: 'Заявка проверена',
  confirmed: 'Участие подтверждено', waitlisted: 'В очереди', withdrawn: 'Снят с заявки',
  declined: 'Родитель отказался', cancelled: 'Заявка отменена', rejected: 'Заявка отклонена', queued: 'Ждёт отправки на сервер',
};
export const disciplineLabels: Record<string, string> = {
  tul: 'Туль', sparring: 'Спарринг', power: 'Сила удара', special_technique: 'Спецтехника', traditional_sparring: 'Традиционный спарринг', power_breaking: 'Силовое разбивание',
};

const pad = (value: number) => String(value).padStart(2, '0');
function localDate(date: Date): string { return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`; }

/** Normalises a DATE / timestamp value to 'YYYY-MM-DD' (local calendar day for timestamps) or '' when invalid. */
export function dateOnly(value: unknown): string {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? localDate(value) : '';
  const text = asText(value).trim();
  if (!text) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const [y, m, d] = text.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? text : '';
  }
  if (!/^\d{4}-\d{2}-\d{2}[T ]/.test(text)) return '';
  const parsed = new Date(text);
  return Number.isFinite(parsed.getTime()) ? localDate(parsed) : '';
}
/** Timestamp in ms or null for anything unparsable. */
export function timeOf(value: unknown): number | null {
  const text = asText(value).trim();
  if (!text) return null;
  const parsed = new Date(text).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}
export function formatRuDate(value: unknown): string {
  const iso = dateOnly(value);
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}
const monthNames = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
/** 'YYYY-MM' → 'март 2026'; unknown input is returned as is. */
export function monthLabel(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return month || 'Период не указан';
  const index = Number(match[2]) - 1;
  return index >= 0 && index < 12 ? `${monthNames[index]} ${match[1]}` : month;
}
export function formatKopecks(amount: number): string {
  const safe = Number.isSafeInteger(amount) ? amount : 0;
  const sign = safe < 0 ? '−' : '';
  const abs = Math.abs(safe);
  const rubles = Math.floor(abs / 100).toLocaleString('ru-RU');
  const rest = abs % 100;
  return `${sign}${rubles}${rest ? `,${pad(rest)}` : ''} ₽`;
}
/** Non-negative safe integer kopecks or null (strings from pg SUM/NUMERIC are accepted). */
export function kopecks(value: unknown): number | null {
  if (value == null || value === '' || typeof value === 'boolean') return null;
  const amount = Number(value);
  return Number.isSafeInteger(amount) && amount >= 0 ? amount : null;
}
function safeAdd(a: number, b: number): number { const sum = a + b; return Number.isSafeInteger(sum) ? sum : a; }

export function ageOn(birthDate: unknown, today = new Date()): number | null {
  const iso = dateOnly(birthDate);
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  let age = today.getFullYear() - y;
  if (today.getMonth() + 1 < m || (today.getMonth() + 1 === m && today.getDate() < d)) age -= 1;
  return age >= 0 && age < 130 ? age : null;
}
export function ageLabel(age: number | null): string {
  if (age === null) return '';
  const last = age % 10; const lastTwo = age % 100;
  const word = lastTwo >= 11 && lastTwo <= 14 ? 'лет' : last === 1 ? 'год' : last >= 2 && last <= 4 ? 'года' : 'лет';
  return `${age} ${word}`;
}
export function athleteStatus(athlete: Entity | undefined): AthleteStatus {
  return athlete?.status === 'inactive' ? 'inactive' : 'active';
}
export function canEditAthletes(role: Role | string | undefined): boolean { return role === 'federation_admin' || role === 'club_leader'; }

export function findAthlete(collections: Collections, athleteId: unknown): Entity | undefined {
  return (collections.athletes || []).find(a => sameId(a.id, athleteId));
}
export function familyOf(collections: Collections, athlete: Entity | undefined): Entity | undefined {
  return athlete?.familyId == null ? undefined : (collections.families || []).find(f => sameId(f.id, athlete.familyId));
}
function pointOf(collections: Collections, pointId: unknown): Entity | undefined {
  return pointId == null || pointId === '' ? undefined : (collections.points || []).find(p => sameId(p.id, pointId));
}
function clubOf(collections: Collections, clubId: unknown): Entity | undefined {
  return clubId == null || clubId === '' ? undefined : (collections.clubs || []).find(c => sameId(c.id, clubId));
}
export function groupName(collections: Collections, groupId: unknown): string {
  const group = (collections.groups || []).find(g => sameId(g.id, groupId));
  return group ? nameWithArchive(group) : `Группа № ${asText(groupId)}`;
}
export function activeMemberships(collections: Collections, athleteId: unknown): Entity[] {
  return (collections.memberships || []).filter(m => sameId(m.athleteId, athleteId) && m.active !== false);
}

/** Active groups of the athlete with hall (point) and club names. */
export function athleteGroups(collections: Collections, athleteId: unknown): GroupPlace[] {
  return activeMemberships(collections, athleteId).map(membership => {
    const group = (collections.groups || []).find(g => sameId(g.id, membership.groupId)) || { id: asText(membership.groupId), name: groupName(collections, membership.groupId) };
    const point = pointOf(collections, group.pointId);
    const club = clubOf(collections, point?.clubId ?? group.clubId);
    return { group, membership, point, club, pointName: point ? entityName(point) : '', clubName: club ? entityName(club) : '' };
  }).sort((a, b) => entityName(a.group).localeCompare(entityName(b.group), 'ru'));
}

/** Home hall: explicit athletes.homePointId, otherwise the hall of the first active group. */
export function athletePoint(collections: Collections, athlete: Entity | undefined): { point?: Entity; club?: Entity; explicit: boolean } {
  if (!athlete) return { explicit: false };
  const explicit = pointOf(collections, athlete.homePointId);
  const point = explicit || athleteGroups(collections, athlete.id).find(place => place.point)?.point;
  return { point, club: clubOf(collections, point?.clubId), explicit: !!explicit };
}

/** Membership periods newest first; legacy rows imported with start 1900-01-01 are flagged as start unknown. */
export function membershipHistory(collections: Collections, athleteId: unknown): MembershipPeriod[] {
  return (collections.membershipPeriods || []).filter(p => sameId(p.athleteId, athleteId)).map(period => {
    const startsAt = asText(period.startsAt); const endsAt = period.endsAt == null || period.endsAt === '' ? null : asText(period.endsAt);
    const start = timeOf(startsAt);
    return {
      groupId: asText(period.groupId), groupName: groupName(collections, period.groupId), startsAt, endsAt,
      startUnknown: start === null || new Date(start).getUTCFullYear() <= LEGACY_PERIOD_YEAR, open: endsAt === null,
    };
  }).sort((a, b) => (Number(b.open) - Number(a.open)) || ((timeOf(b.startsAt) ?? 0) - (timeOf(a.startsAt) ?? 0)));
}

/** Coach names granted to a group (from staffGrants). */
export function groupCoaches(collections: Collections, groupId: unknown): string[] {
  const names = (collections.staffGrants || []).filter(g => sameId(g.groupId, groupId)).map(g => asText(g.staffName).trim()).filter(Boolean);
  return [...new Set(names)].sort((a, b) => a.localeCompare(b, 'ru'));
}
/** Coaches of the athlete's active groups, one row per staff member. */
export function athleteCoaches(collections: Collections, athleteId: unknown): Coach[] {
  const groupIds = activeMemberships(collections, athleteId).map(m => asText(m.groupId));
  const byStaff = new Map<string, Coach>();
  for (const grant of collections.staffGrants || []) {
    if (!groupIds.includes(asText(grant.groupId)) || grant.staffId == null) continue;
    const key = asText(grant.staffId);
    const coach = byStaff.get(key) || { staffId: key, name: asText(grant.staffName).trim() || `Тренер № ${key}`, role: asText(grant.staffRole), groupNames: [] };
    const name = groupName(collections, grant.groupId);
    if (!coach.groupNames.includes(name)) coach.groupNames.push(name);
    byStaff.set(key, coach);
  }
  return [...byStaff.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

function memberAt(collections: Collections, athleteId: unknown, groupId: unknown, at: number): boolean {
  const periods = (collections.membershipPeriods || []).filter(p => sameId(p.athleteId, athleteId) && sameId(p.groupId, groupId));
  if (!periods.length) return activeMemberships(collections, athleteId).some(m => sameId(m.groupId, groupId));
  return periods.some(p => {
    const start = timeOf(p.startsAt); const end = p.endsAt == null || p.endsAt === '' ? null : timeOf(p.endsAt);
    return start !== null && start <= at && (p.endsAt == null || p.endsAt === '' || (end !== null && at < end));
  });
}
type RelevantLesson = { lesson: Entity; at: number; attended: boolean };
/** Lessons that concern the athlete: own individual lessons, group lessons while a member, or any lesson with an attendance mark. */
function relevantLessons(collections: Collections, athleteId: unknown): RelevantLesson[] {
  const marks = new Map<string, boolean>();
  for (const row of collections.attendance || []) if (sameId(row.athleteId, athleteId)) marks.set(asText(row.lessonId), row.present === true);
  const result: RelevantLesson[] = [];
  for (const lesson of collections.lessons || []) {
    const at = timeOf(lesson.startsAt);
    if (at === null) continue;
    const id = asText(lesson.id);
    const relevant = marks.has(id) || (lesson.athleteId != null && lesson.athleteId !== ''
      ? sameId(lesson.athleteId, athleteId)
      : lesson.groupId != null && memberAt(collections, athleteId, lesson.groupId, at));
    if (relevant) result.push({ lesson, at, attended: marks.get(id) === true });
  }
  return result;
}
/**
 * Attendance per local month, newest first: lessons attended / lessons held. Same lessons and same expected
 * athletes as the month report (`lessonTallies`); individual lessons of the athlete count here too.
 */
export function attendanceByMonth(collections: Collections, athleteId: unknown, now = new Date()): AttendanceMonth[] {
  const months = new Map<string, AttendanceMonth>();
  const key = asText(athleteId);
  const row = (month: string) => months.get(month) || { month, held: 0, attended: 0, guest: 0, visits: 0, percent: null };
  for (const tally of lessonTallies(collections, now)) {
    if (!tally.expected.has(key)) continue;
    const month = localPaymentMonth(new Date(tally.start));
    const target = row(month);
    target.held += 1; if (tally.present.has(key)) target.attended += 1;
    months.set(month, target);
  }
  // 0.8.0: visits as a guest in other groups count in the athlete's own visits (that is how a missed lesson is made up).
  for (const visit of athleteGuestVisits(collections, athleteId, now)) {
    const target = row(visit.month);
    target.guest += 1;
    months.set(visit.month, target);
  }
  return [...months.values()].map(item => {
    const visits = item.attended + item.guest;
    return { ...item, visits, percent: item.held ? Math.min(100, Math.round(visits * 100 / item.held)) : null };
  }).sort((a, b) => b.month.localeCompare(a.month));
}
export function lastVisits(collections: Collections, athleteId: unknown, limit = 5): Visit[] {
  const asGuest = guestLessonIds(collections, athleteId);
  const own = relevantLessons(collections, athleteId).filter(item => item.attended && !asGuest.has(asText(item.lesson.id))).map(({ lesson, at }) => {
    const individual = lesson.kind === 'individual' || (lesson.athleteId != null && lesson.athleteId !== '');
    return { at, visit: { lessonId: asText(lesson.id), startsAt: asText(lesson.startsAt), individual,
      title: individual ? 'Индивидуальное занятие' : lesson.groupId != null ? groupName(collections, lesson.groupId) : 'Занятие' } };
  });
  const guest = athleteGuestVisits(collections, athleteId).map(visit => ({ at: Date.parse(visit.startsAt),
    visit: { lessonId: visit.lessonId, startsAt: visit.startsAt, individual: false, guest: true, title: guestVisitTitle(visit) } }));
  return [...own, ...guest].sort((a, b) => b.at - a.at).slice(0, Math.max(0, limit)).map(item => item.visit);
}
function guestLessonIds(collections: Collections, athleteId: unknown): Set<string> {
  return new Set((collections.attendance || []).filter(row => row.guest === true && sameId(row.athleteId, athleteId)).map(row => asText(row.lessonId)));
}

function chargeMonth(charge: Entity): string {
  for (const field of ['periodStart', 'dueAt', 'createdAt']) {
    const iso = dateOnly(charge[field]);
    if (iso) return iso.slice(0, 7);
  }
  return '';
}
export function chargeLine(charge: Entity): ChargeLine {
  const amount = kopecks(charge.amountKopecks); const paid = kopecks(charge.paidKopecks ?? 0);
  const safeAmount = amount ?? 0; const safePaid = paid ?? 0;
  return {
    charge, amountText: chargeAmountText(charge), discount: chargeDiscount(charge), amount: safeAmount, paid: safePaid, due: Math.max(0, safeAmount - safePaid), invalid: amount === null || paid === null,
    reconciliationRequired: charge.reconciliationRequired === true,
    title: asText(charge.title || charge.description) || chargeKindLabels[asText(charge.kind)] || asText(charge.kind) || 'Начисление',
  };
}
function athleteCharges(collections: Collections, athleteId: unknown): Entity[] {
  return (collections.charges || []).filter(c => sameId(c.athleteId, athleteId) && c.status !== 'cancelled');
}
/** Charges and confirmed website receipts grouped by month (newest first; unknown period last). */
export function paymentsByMonth(collections: Collections, athleteId: unknown): PaymentMonth[] {
  const months = new Map<string, PaymentMonth>();
  const row = (month: string) => {
    const existing = months.get(month);
    if (existing) return existing;
    const created: PaymentMonth = { month, charges: [], amount: 0, paid: 0, due: 0, receipts: [], receiptTotal: 0 };
    months.set(month, created); return created;
  };
  for (const charge of athleteCharges(collections, athleteId)) {
    const line = chargeLine(charge); const target = row(chargeMonth(charge));
    target.charges.push(line); target.amount = safeAdd(target.amount, line.amount); target.paid = safeAdd(target.paid, line.paid); target.due = safeAdd(target.due, line.due);
  }
  const receipts = collections.paymentReceipts || [];
  const receiptMonths = new Set(receipts.filter(r => r.athleteId != null && sameId(r.athleteId, athleteId)).map(receiptPeriod).filter(Boolean));
  for (const month of receiptMonths) {
    const items = monthlyReceipts(receipts, month, athleteId);
    if (!items.length) continue;
    const target = row(month); target.receipts = items; target.receiptTotal = sumReceiptAmounts(items);
  }
  const unknown = reviewReceipts(receipts).filter(r => r.athleteId != null && sameId(r.athleteId, athleteId) && !receiptPeriod(r));
  if (unknown.length) { const target = row(''); target.receipts = unknown; target.receiptTotal = sumReceiptAmounts(unknown); }
  return [...months.values()].sort((a, b) => (a.month === '' ? 1 : 0) - (b.month === '' ? 1 : 0) || b.month.localeCompare(a.month));
}
/** Overall balance over open charges (same rule as the payments tab: due = max(0, amount − paid)). */
export function athleteBalance(collections: Collections, athleteId: unknown): Balance {
  const result: Balance = { amount: 0, paid: 0, due: 0, reconciliationRequired: false, invalidCharges: 0 };
  for (const charge of athleteCharges(collections, athleteId)) {
    const line = chargeLine(charge);
    if (line.invalid) result.invalidCharges += 1;
    if (line.reconciliationRequired) { result.reconciliationRequired = true; continue; }
    result.amount = safeAdd(result.amount, line.amount); result.paid = safeAdd(result.paid, line.paid); result.due = safeAdd(result.due, line.due);
  }
  return result;
}

/** Event entries with event and performances, newest event first. */
export function athleteEvents(collections: Collections, athleteId: unknown): EventLine[] {
  return (collections.eventEntries || []).filter(e => sameId(e.athleteId, athleteId)).map(entry => {
    const event = (collections.events || []).find(e => sameId(e.id, entry.eventId));
    return {
      entry, event, title: event ? entityName(event) : `Мероприятие № ${asText(entry.eventId)}`, startsOn: dateOnly(event?.startsOn),
      statusLabel: entryStatusLabels[asText(entry.status)] || asText(entry.status),
      performances: (collections.performances || []).filter(p => sameId(p.entryId, entry.id)),
    };
  }).sort((a, b) => b.startsOn.localeCompare(a.startsOn));
}
export function performanceLabel(performance: Entity): string {
  const placing = Number(performance.placing);
  return [disciplineLabels[asText(performance.discipline)] || asText(performance.discipline), asText(performance.category),
    Number.isSafeInteger(placing) && placing > 0 ? `${placing} место` : '', asText(performance.award)].filter(Boolean).join(' · ');
}

function matches(athlete: Entity, query: string): boolean {
  return nameMatches(athlete, query);
}
/** Search + inactive filter (inactive athletes hidden unless includeInactive). */
export function filterAthletes(athletes: Entity[], search: string, includeInactive = false): Entity[] {
  const query = search.trim().toLocaleLowerCase('ru');
  return athletes.filter(a => (includeInactive || athleteStatus(a) === 'active') && matches(a, query));
}
/**
 * Coach view only: the server also sends the names of athletes who LEFT the coach's groups (for the attendance
 * history of the coach's lessons). They have no active membership in the snapshot, which for a coach holds only
 * the coach's own groups. Such athletes are not «без группы» and are not current members.
 */
export function isFormerForCoach(collections: Collections, athlete: Entity | undefined, role: Role | string | undefined): boolean {
  return role === 'coach' && !!athlete && placeState(collections, athlete, role) === 'former';
}
/**
 * «Без группы» by the shared rule (./placement): no active membership in a live group, not trained in another club;
 * athletes without a (live) hall come first. For coaches always empty (see isFormerForCoach).
 */
export function unassignedAthletes(collections: Collections, search = '', includeInactive = false, role?: Role | string): UnassignedItem[] {
  if (role === 'coach') return [];
  return filterAthletes(collections.athletes || [], search, includeInactive).filter(a => isWithoutGroup(collections, a, role)).map(athlete => {
    const point = homeHall(collections, athlete);
    return { athlete, point, hasPoint: !!point };
  }).sort((a, b) => Number(a.hasPoint) - Number(b.hasPoint) || entityName(a.athlete).localeCompare(entityName(b.athlete), 'ru'));
}

/** Phone digits with a Russian 11-digit number brought to the «7…» form (8 900… and +7 900… match). */
export function phoneDigits(value: unknown): string {
  const digits = asText(value).replace(/\D/g, '');
  return digits.length === 11 && digits.startsWith('8') ? `7${digits.slice(1)}` : digits;
}
function phoneMatches(phone: unknown, search: string): boolean {
  const query = search.replace(/\D/g, '');
  if (query.length < 3) return false;
  const digits = phoneDigits(phone);
  if (!digits) return false;
  // A number typed from the start with 8 («8900…») is the same as «7900…».
  return digits.includes(query) || (query.startsWith('8') && digits.startsWith(`7${query.slice(1)}`));
}
/** 0.9.1 every parent of a family as one line: «Тестова Анна, +7 900…; Тестов Борис, 8 900…». */
export function familyParentsText(family: Entity): string {
  return familyParents(family).map(parent => [parent.fullName.trim(), parent.phone.trim()].filter(Boolean).join(', ')).filter(Boolean).join('; ');
}
/** Families where the name or phone (digits, 8/+7 alike) of any parent, or any athlete name, matches the query. */
export function searchFamilies(collections: Collections, search: string, limit = 20): FamilyMatch[] {
  const query = search.trim().toLocaleLowerCase('ru');
  if (query.length < 2) return [];
  const athletes = collections.athletes || [];
  const result: FamilyMatch[] = [];
  for (const family of collections.families || []) {
    const children = athletes.filter(a => sameId(a.familyId, family.id));
    // 0.9.1: parents #2.. (otherParents) count too; parent #1 keeps the old `name` fallback.
    const [first, ...others] = familyParents(family);
    const parents = [{ ...first, fullName: first.fullName || asText(family.name) }, ...others];
    const parentMatches = parents.some(parent => parent.fullName.toLocaleLowerCase('ru').includes(query) || phoneMatches(parent.phone, search));
    if (parentMatches || children.some(child => matches(child, query))) result.push({ family, athletes: children });
    if (result.length >= limit) break;
  }
  return result;
}
export function familyTitle(family: Entity): string {
  return asText(family.representativeName).trim() || entityName(family);
}

/** 'tel:' URI from a free-form phone, or null when it has fewer than 5 digits. */
export function phoneHref(phone: unknown): string | null {
  const text = asText(phone).trim();
  const digits = text.replace(/\D/g, '');
  if (digits.length < 5 || digits.length > 15) return null;
  return `tel:${text.startsWith('+') ? '+' : ''}${digits}`;
}

/** Halls grouped for pickers (club name, halls sorted by name). */
export function pointsByClub(collections: Collections): Array<{ club?: Entity; clubName: string; points: Entity[] }> {
  const groups = new Map<string, { club?: Entity; clubName: string; points: Entity[] }>();
  for (const point of live(collections.points)) {
    const club = clubOf(collections, point.clubId); const key = asText(point.clubId);
    const row = groups.get(key) || { club, clubName: club ? entityName(club) : 'Клуб не указан', points: [] };
    row.points.push(point); groups.set(key, row);
  }
  return [...groups.values()].map(row => ({ ...row, points: row.points.sort((a, b) => entityName(a).localeCompare(entityName(b), 'ru')) }))
    .sort((a, b) => a.clubName.localeCompare(b.clubName, 'ru'));
}
export function groupsOfPoint(collections: Collections, pointId: unknown): Entity[] {
  return live(collections.groups).filter(g => sameId(g.pointId, pointId)).sort((a, b) => entityName(a).localeCompare(entityName(b), 'ru'));
}
export function pointsOfClub(collections: Collections, clubId: unknown): Entity[] {
  return live(collections.points).filter(p => sameId(p.clubId, clubId)).sort((a, b) => entityName(a).localeCompare(entityName(b), 'ru'));
}
