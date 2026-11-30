// 0.7.0 schedule exceptions: cancelled lessons and days off (holidays, vacations, hall closed). Pure rules over the
// synced (camelCase) collections, shared by the screens and the offline projection (offlineQueue.projectPending).
// The server (routes/mobile.js: lesson.cancel / lesson.restore / dayoff.*) applies the same rules and decides.
import { isCancelled, isConducted, markedLessonIds } from '../lessonRules';
import { Collections, Command, Entity, Role, Staff, asText, entityName, sameId } from '../types';
import { localDateKey } from './scheduleSync';

export { isCancelled } from '../lessonRules';

export type CancelPreset = 'holiday' | 'coach-ill' | 'hall-closed' | 'other';
/** Reason presets of «Отменить занятие»; the value is used in testIDs (lesson-cancel-reason-<value>). */
export const CANCEL_PRESETS: Array<{ value: CancelPreset; label: string }> = [
  { value: 'holiday', label: 'Праздник' },
  { value: 'coach-ill', label: 'Болезнь тренера' },
  { value: 'hall-closed', label: 'Зал закрыт' },
  { value: 'other', label: 'Другое' },
];

/** Reason sent with lesson.cancel: the preset's label, or the typed text for «Другое»; '' while it is not ready. */
export function cancelReason(preset: CancelPreset | '', other: string): string {
  if (!preset) return '';
  if (preset === 'other') { const text = other.trim(); return text.length >= 2 ? text.slice(0, 500) : ''; }
  return CANCEL_PRESETS.find(item => item.value === preset)?.label || '';
}

/** Why the lesson cannot be cancelled (the server refuses the same cases), or null when it can. */
export function cancelBlocker(lesson: Entity, attendance: Entity[] = []): string | null {
  if (isCancelled(lesson)) return 'Занятие уже отменено';
  if (isConducted(lesson)) return 'Занятие уже проведено: отменить его нельзя';
  if (markedLessonIds(attendance).has(asText(lesson.id))) return 'На занятии уже отмечено посещение: отменить его нельзя';
  return null;
}

/** A past cancellation records that the lesson was not held. */
export function cancelledLessonLabel(lesson: Entity, now = new Date()): string {
  const end = Date.parse(asText(lesson.endsAt || lesson.startsAt));
  return Number.isFinite(end) && end <= now.getTime() ? 'Не проведено' : 'Отменено';
}

/** Cancellation outcome, reason and the person who recorded it. */
export function cancelledText(lesson: Entity, now = new Date()): string {
  const reason = asText(lesson.cancelReason).trim();
  const by = asText(lesson.cancelledByName).trim();
  return `${cancelledLessonLabel(lesson, now)}${reason ? `: ${reason}` : ''}${by ? ` (${by})` : ''}`;
}

/** Club of a lesson's group ('' when unknown). */
export function lessonClubId(collections: Collections, lesson: Entity): string {
  const group = (collections.groups || []).find(item => sameId(item.id, lesson.groupId));
  const clubId = group?.clubId ?? (collections.points || []).find(point => sameId(point.id, group?.pointId))?.clubId;
  return clubId === null || clubId === undefined ? '' : asText(clubId);
}

const lessonDay = (lesson: Entity): string => {
  const start = Date.parse(asText(lesson.startsAt));
  return Number.isFinite(start) ? localDateKey(new Date(start)) : '';
};
export const isArchivedDayOff = (dayOff: Entity): boolean => dayOff.archivedAt !== null && dayOff.archivedAt !== undefined && dayOff.archivedAt !== '';
const isFederationWide = (dayOff: Entity): boolean => dayOff.clubId === null || dayOff.clubId === undefined || dayOff.clubId === '';

/** The day off covers the lesson: its local date is in the range and it belongs to the day off's club (or any club). */
export function dayOffCovers(collections: Collections, dayOff: Entity, lesson: Entity): boolean {
  const date = lessonDay(lesson);
  if (!date || date < asText(dayOff.dateFrom).slice(0, 10) || date > asText(dayOff.dateTo).slice(0, 10)) return false;
  return isFederationWide(dayOff) || lessonClubId(collections, lesson) === asText(dayOff.clubId);
}

/** Days off that are not archived, earliest first. */
export function activeDaysOff(collections: Collections): Entity[] {
  return (collections.daysOff || []).filter(row => !isArchivedDayOff(row))
    .sort((a, b) => asText(a.dateFrom).localeCompare(asText(b.dateFrom)) || asText(a.id).localeCompare(asText(b.id)));
}

/** Federation administrators change any day off; club leaders those of their clubs (not federation-wide ones); not while it waits to be sent. */
export function canEditDayOff(role: Role, dayOff: Entity): boolean {
  if (asText(dayOff.id).startsWith('local:') || dayOff.pendingSync === true) return false;
  return role === 'federation_admin' || (role === 'club_leader' && !isFederationWide(dayOff));
}

/** «Вся федерация» or the club's name. */
export function dayOffClubLabel(collections: Collections, dayOff: Entity): string {
  if (isFederationWide(dayOff)) return 'Вся федерация';
  const club = (collections.clubs || []).find(item => sameId(item.id, dayOff.clubId));
  return club ? entityName(club) : `Клуб № ${asText(dayOff.clubId)}`;
}

const shortDate = (value: unknown) => { const [y, m, d] = asText(value).slice(0, 10).split('-'); return d && m && y ? `${d}.${m}.${y}` : asText(value); };
/** «31.12.2026 – 08.01.2027», or one date for a single day. */
export function dayOffRange(dayOff: Entity): string {
  const from = asText(dayOff.dateFrom).slice(0, 10); const to = asText(dayOff.dateTo).slice(0, 10);
  return from === to ? shortDate(from) : `${shortDate(from)} – ${shortDate(to)}`;
}

const realDay = (value: string) => /^\d{4}-\d\d-\d\d$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
/** Validation message for a day off form (same limits as the server), '' when it is fine. Dates are 'YYYY-MM-DD'. */
export function dayOffError(input: { dateFrom: string; dateTo: string; title: string }): string {
  if (input.title.trim().length < 2) return 'Укажите название, например «Новогодние каникулы»';
  if (!realDay(input.dateFrom) || !realDay(input.dateTo) || input.dateTo < input.dateFrom) return 'Укажите первый и последний день: последний не раньше первого';
  if ((Date.parse(input.dateTo) - Date.parse(input.dateFrom)) / 86400000 > 366) return 'Выходные не могут быть длиннее года';
  return '';
}

/** Lessons with the cancellation set (reason) or cleared (null), as the offline view shows them until the sync. */
export function setCancelled(lessons: Entity[], matches: (lesson: Entity) => boolean, reason: string | null, actor?: Staff): Entity[] {
  return lessons.map(lesson => !matches(lesson) ? lesson : reason === null
    ? { ...lesson, cancelled: false, cancelledAt: null, cancelledBy: null, cancelledByName: null, cancelReason: null, cancelPending: true }
    : { ...lesson, cancelled: true, cancelledBy: actor?.id ?? null, cancelledByName: actor?.fullName ?? null, cancelReason: reason, cancelPending: true });
}

/**
 * A day off cancels this lesson: inside it, not started yet (a lesson a coach already held offline is never cancelled),
 * not cancelled yet, not conducted, no attendance marks (server: cancelDayOffLessons).
 */
function cancelledByDayOff(collections: Collections, dayOff: Entity, lesson: Entity, marked: ReadonlySet<string>, now: number): boolean {
  const start = Date.parse(asText(lesson.startsAt));
  return Number.isFinite(start) && start > now && !isCancelled(lesson) && !isConducted(lesson) && !marked.has(asText(lesson.id))
    && dayOffCovers(collections, dayOff, lesson);
}
/** Lessons a new (or changed) day off would cancel, for «Будут отменены занятия: N». */
export function lessonsToCancel(collections: Collections, dayOff: Entity, now = Date.now()): Entity[] {
  const marked = markedLessonIds(collections.attendance);
  return (collections.lessons || []).filter(lesson => cancelledByDayOff(collections, dayOff, lesson, marked, now));
}
function cancelInside(collections: Collections, lessons: Entity[], dayOff: Entity, actor?: Staff, only?: Set<Entity>): Entity[] {
  const marked = markedLessonIds(collections.attendance);
  const now = Date.now();
  return setCancelled(lessons, lesson => (!only || only.has(lesson)) && cancelledByDayOff(collections, dayOff, lesson, marked, now), asText(dayOff.title), actor);
}
/**
 * Lessons the day off cancelled come back; those inside another active day off are cancelled by that one (server: restoreDayOffLessons).
 * 0.8.2: only lessons that have not started — past holiday lessons stay cancelled when a day off is edited or archived.
 */
function restoreInside(collections: Collections, lessons: Entity[], dayOff: Entity, actor?: Staff, now = Date.now()): Entity[] {
  const restored = new Set<string>();
  let next = setCancelled(lessons, lesson => {
    const start = Date.parse(asText(lesson.startsAt));
    const hit = Number.isFinite(start) && start > now
      && isCancelled(lesson) && !isConducted(lesson) && asText(lesson.cancelReason) === asText(dayOff.title) && dayOffCovers(collections, dayOff, lesson);
    if (hit) restored.add(asText(lesson.id));
    return hit;
  }, null);
  for (const other of activeDaysOff(collections).filter(row => !sameId(row.id, dayOff.id))) {
    next = cancelInside(collections, next, other, actor, new Set(next.filter(lesson => restored.has(asText(lesson.id)) && !isCancelled(lesson))));
  }
  return next;
}

/** Offline view of dayoff.create / dayoff.update / dayoff.archive; `localId` names a day off created on this phone. */
export function projectDayOff(collections: Collections, command: Command, localId: string, actor?: Staff): Pick<Collections, 'daysOff' | 'lessons'> {
  const p = command.payload;
  const rows = collections.daysOff || [];
  let lessons = collections.lessons || [];
  if (command.type === 'dayoff.create') {
    const row: Entity = { id: localId, clubId: p.clubId ?? null, dateFrom: p.dateFrom, dateTo: p.dateTo, title: asText(p.title).trim(),
      archivedAt: null, createdBy: actor?.id ?? null, version: 0, pendingSync: true };
    return { daysOff: [...rows, row], lessons: cancelInside(collections, lessons, row, actor) };
  }
  const existing = rows.find(row => sameId(row.id, p.dayOffId ?? command.entityId));
  if (!existing || isArchivedDayOff(existing)) return { daysOff: rows, lessons };
  lessons = restoreInside(collections, lessons, existing, actor);
  const next: Entity = command.type === 'dayoff.archive'
    ? { ...existing, archivedAt: 'pending', pendingSync: true }
    : { ...existing, dateFrom: p.dateFrom, dateTo: p.dateTo, title: asText(p.title).trim(), pendingSync: true };
  if (command.type === 'dayoff.update') lessons = cancelInside({ ...collections, lessons }, lessons, next, actor);
  return { daysOff: rows.map(row => row === existing ? next : row), lessons };
}
