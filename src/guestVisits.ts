import { asText, Collections, Entity, entityName, sameId } from './types';
import { monthPayment } from './monthlyPayments';
import { isCancelled, isGuestMark } from './lessonRules';
import { localPaymentMonth } from './websitePayments';

// 0.8.0 guest visits: an athlete of any club of the federation comes to another group's lesson (extra training or
// making up a missed lesson). The server stores the mark with `guest: true` (attendance.upsert); guests never count in
// the group's attendance, but they do count in the athlete's own visits. Pure functions over the synced (camelCase)
// collections, including pending taps projected by offlineQueue.projectPending.

/** Same minimum as the server's guest search (GET /api/mobile/athletes/guest-search). */
export const GUEST_MIN_LETTERS = 3;
export const GUEST_LIMIT = 20;
export function guestQueryReady(query: string): boolean {
  return (query.match(/\p{L}/gu) || []).length >= GUEST_MIN_LETTERS;
}

/**
 * 0.8.1: what a failed online search means. Only a network failure (no HTTP status) falls back to the athletes on the
 * phone; a server answer (400, 404, 429, 500…) is shown as is, otherwise «нет связи» would hide the real reason.
 * 0.8.3: a 2xx page that is not JSON (fetchGuests throws it with the 2xx status) comes from a Wi-Fi login page, not
 * from the server: no connection, so the athletes on the phone are offered.
 */
export function guestSearchFailure(error: unknown): { offline: true } | { offline: false; message: string } {
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status !== 'number' || (status >= 200 && status < 300)) return { offline: true };
  const message = String((error as Error).message || '').trim();
  return { offline: false, message: message || `Ошибка сервера (${status})` };
}

/** One row of the guest search (online: from the server; offline: from athletes already on the phone). */
export type GuestCandidate = { id: string; fullName: string; clubName: string | null; birthYear: number | null; monthPaid: boolean | null };

/**
 * Month status as the guest search reports it (server: monthPaidByAthlete, the same rule as monthPayment):
 * true = paid; false = unpaid or partly paid; null = no charge, no price and nothing paid (nothing to judge by).
 */
export function monthPaidOf(collections: Collections, athleteId: unknown, period: string): boolean | null {
  const payment = monthPayment(collections, athleteId, period);
  if (payment.status === 'paid') return true;
  return payment.paid > 0 || payment.amount !== null || payment.expected !== null ? false : null;
}
/** 'YYYY-MM-01' of the lesson's local month (the month the guest mark is checked against); falls back to today. */
export function lessonPeriod(lesson: Entity | undefined, now = new Date()): string {
  const start = Date.parse(asText(lesson?.startsAt));
  return `${localPaymentMonth(Number.isFinite(start) ? new Date(start) : now)}-01`;
}

function clubNameOf(collections: Collections, athlete: Entity): string | null {
  const points = collections.points || []; const groups = collections.groups || [];
  const home = points.find(p => sameId(p.id, athlete.homePointId));
  const membership = (collections.memberships || []).find(m => sameId(m.athleteId, athlete.id) && m.active !== false);
  const point = home || points.find(p => sameId(p.id, groups.find(g => sameId(g.id, membership?.groupId))?.pointId));
  const club = point ? (collections.clubs || []).find(c => sameId(c.id, point.clubId)) : undefined;
  return club ? entityName(club) : null;
}
function birthYearOf(athlete: Entity): number | null {
  const match = /^(\d{4})-/.exec(asText(athlete.birthDate));
  return match ? Number(match[1]) : null;
}
const words = (query: string) => query.trim().toLocaleLowerCase('ru').split(/\s+/).filter(Boolean);
function membersOf(collections: Collections, lesson: Entity): Set<string> {
  return new Set((collections.memberships || []).filter(m => sameId(m.groupId, lesson.groupId) && m.active !== false).map(m => asText(m.athleteId)));
}
function markedOn(collections: Collections, lesson: Entity): Set<string> {
  return new Set((collections.attendance || []).filter(row => sameId(row.lessonId, lesson.id)).map(row => asText(row.athleteId)));
}
/** Guests are added only to group lessons that are not cancelled (the server refuses the rest). */
export function canAddGuests(lesson: Entity | undefined): boolean {
  return !!lesson && (lesson.athleteId == null || lesson.athleteId === '') && lesson.kind !== 'individual' && !isCancelled(lesson);
}

/**
 * Offline «Добавить гостя»: athletes already on this phone who could be a guest of the lesson — active, not members of
 * its group, not marked on it yet, every word of the query in the name; at most 20, by name.
 */
export function localGuestCandidates(collections: Collections, lesson: Entity, query: string, period = lessonPeriod(lesson)): GuestCandidate[] {
  if (!guestQueryReady(query)) return [];
  const parts = words(query);
  const members = membersOf(collections, lesson); const marked = markedOn(collections, lesson);
  return (collections.athletes || [])
    .filter(a => a.status !== 'inactive' && !members.has(asText(a.id)) && !marked.has(asText(a.id)))
    .filter(a => { const name = entityName(a).toLocaleLowerCase('ru'); return parts.every(part => name.includes(part)); })
    .sort((a, b) => entityName(a).localeCompare(entityName(b), 'ru'))
    .slice(0, GUEST_LIMIT)
    .map(a => ({ id: asText(a.id), fullName: entityName(a), clubName: clubNameOf(collections, a), birthYear: birthYearOf(a), monthPaid: monthPaidOf(collections, a.id, period) }));
}
/** Online results without athletes who cannot be added to this lesson (members of its group, already marked). */
export function filterGuestResults(collections: Collections, lesson: Entity, results: GuestCandidate[]): GuestCandidate[] {
  const members = membersOf(collections, lesson); const marked = markedOn(collections, lesson);
  return results.filter(row => !members.has(asText(row.id)) && !marked.has(asText(row.id)));
}

/**
 * Payload of attendance.upsert for a guest. The server reads lessonId, athleteId, present and guest; the name, club
 * and month status only show the pending tap on this phone (the guest may be outside its athletes).
 */
export function guestPayload(lessonId: unknown, guest: Pick<GuestCandidate, 'id' | 'fullName' | 'clubName' | 'monthPaid'>, present: boolean): Record<string, unknown> {
  return { lessonId, athleteId: guest.id, present, guest: true, guestName: guest.fullName, guestClubName: guest.clubName, guestMonthPaid: guest.monthPaid };
}

export type GuestRow = { id: string; fullName: string; clubName: string | null; monthPaid: boolean | null; present: boolean; mark: Entity };
/** Guests of a lesson (guest marks in the projected attendance, pending taps included), by name. */
export function lessonGuests(collections: Collections, lessonId: unknown): GuestRow[] {
  const athletes = collections.athletes || [];
  return (collections.attendance || []).filter(row => isGuestMark(row) && sameId(row.lessonId, lessonId)).map(mark => {
    const athlete = athletes.find(a => sameId(a.id, mark.athleteId));
    return {
      id: asText(mark.athleteId),
      fullName: asText(mark.athleteName) || (athlete ? entityName(athlete) : `Спортсмен № ${asText(mark.athleteId)}`),
      clubName: asText(mark.athleteClubName) || (athlete ? clubNameOf(collections, athlete) : null),
      monthPaid: typeof mark.guestMonthPaid === 'boolean' ? mark.guestMonthPaid : null,
      present: mark.present === true, mark,
    };
  }).sort((a, b) => a.fullName.localeCompare(b.fullName, 'ru'));
}

export type GuestVisit = { lessonId: string; startsAt: string; month: string; hallName: string; groupName: string };
/**
 * The athlete's guest visits (marked present) that took place, newest first. The lesson may be outside this phone's
 * lessons (another club): then its time and hall come with the mark (server lesson_starts_at / lesson_point_name).
 */
export function athleteGuestVisits(collections: Collections, athleteId: unknown, now: number | Date = Date.now()): GuestVisit[] {
  const at = typeof now === 'number' ? now : now.getTime();
  const lessons = collections.lessons || []; const groups = collections.groups || []; const points = collections.points || [];
  const visits: Array<GuestVisit & { start: number }> = [];
  for (const mark of collections.attendance || []) {
    if (!isGuestMark(mark) || mark.present !== true || !sameId(mark.athleteId, athleteId)) continue;
    const lesson = lessons.find(l => sameId(l.id, mark.lessonId));
    if (lesson && isCancelled(lesson)) continue;
    const startsAt = asText(lesson?.startsAt || mark.lessonStartsAt);
    const start = Date.parse(startsAt);
    if (!Number.isFinite(start) || start > at) continue;
    const group = groups.find(g => sameId(g.id, lesson?.groupId));
    const point = points.find(p => sameId(p.id, group?.pointId));
    visits.push({
      lessonId: asText(mark.lessonId), startsAt, start, month: localPaymentMonth(new Date(start)),
      hallName: asText(mark.lessonPointName) || (point ? entityName(point) : ''),
      groupName: asText(mark.lessonGroupName) || (group ? entityName(group) : ''),
    });
  }
  return visits.sort((a, b) => b.start - a.start).map(({ start: _start, ...visit }) => visit);
}
/** «в другом зале: Зал на Мира» (or the group when the hall is unknown). */
export function guestVisitTitle(visit: Pick<GuestVisit, 'hallName' | 'groupName'>): string {
  return visit.hallName ? `в другом зале: ${visit.hallName}` : visit.groupName ? `гостем в группе «${visit.groupName}»` : 'гостем в другой группе';
}
