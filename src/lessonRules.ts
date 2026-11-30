import { Collections, Entity, asText } from './types';

// Shared attendance rules for statistics: the athlete card and the month report must count the same lessons and
// the same athletes, so both use `lessonTallies` below.

/** The coach marked the lesson as conducted (flag or a non-empty `conductedBy`). */
export function isConducted(lesson: Entity): boolean {
  return lesson.conducted === true || (lesson.conductedBy !== null && lesson.conductedBy !== undefined && lesson.conductedBy !== '');
}

/**
 * 0.7.0: the lesson was cancelled (server `cancelledAt`, or a pending offline cancel: `cancelled: true`).
 * A pending restore sets `cancelled: false`, which wins over the stale `cancelledAt`.
 */
export function isCancelled(lesson: Entity): boolean {
  if (lesson.cancelled === true) return true;
  if (lesson.cancelled === false) return false;
  return lesson.cancelledAt !== null && lesson.cancelledAt !== undefined && lesson.cancelledAt !== '';
}

/** Ids of lessons with at least one attendance mark (present or absent, any athlete). */
export function markedLessonIds(attendance: Entity[] = []): Set<string> {
  return new Set(attendance.filter(row => row.lessonId != null && row.lessonId !== '').map(row => asText(row.lessonId)));
}

/**
 * A lesson counts for attendance only when it has started (start <= now) AND it was marked as conducted
 * or has any attendance marks. Scheduled lessons nobody touched are not counted as held; cancelled lessons never are.
 */
export function lessonTookPlace(lesson: Entity, marked: ReadonlySet<string>, now: number | Date = Date.now()): boolean {
  const start = Date.parse(asText(lesson.startsAt));
  const at = typeof now === 'number' ? now : now.getTime();
  return !isCancelled(lesson) && Number.isFinite(start) && start <= at && (isConducted(lesson) || marked.has(asText(lesson.id)));
}

/** Membership period boundary: a bare date covers that whole local day; a timestamp is exact. */
export function periodBoundary(value: unknown, endOfDay: boolean): number | null {
  const text = asText(value).trim();
  if (!text) return null;
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (date) return new Date(Number(date[1]), Number(date[2]) - 1, Number(date[3]) + (endOfDay ? 1 : 0)).getTime();
  const time = Date.parse(text);
  return Number.isFinite(time) ? time : null;
}

/** 0.8.0: a guest mark — an athlete of another group or club at this lesson (server `guest`, or a pending guest tap). */
export function isGuestMark(row: Entity): boolean { return row.guest === true; }

/**
 * A lesson that took place, who was expected at it and who came (athlete ids as strings). `guests`: guests marked
 * present (0.8.0) — never expected and never in `present`, so guests do not change the group's attendance.
 */
export type LessonTally = { lesson: Entity; start: number; individual: boolean; expected: Set<string>; present: Set<string>; guests: Set<string> };

const isIndividual = (lesson: Entity) => lesson.kind === 'individual' || (lesson.athleteId != null && lesson.athleteId !== '');

export function groupMembersAt(collections: Collections): (groupId: string, at: number) => Set<string> {
  const athletes = new Map((collections.athletes || []).map(athlete => [asText(athlete.id), athlete]));
  // Periods per group → athlete, and current active members per group.
  const periods = new Map<string, Map<string, Array<{ start: number | null; end: number | null }>>>();
  for (const period of collections.membershipPeriods || []) {
    const groupId = asText(period.groupId); const athleteId = asText(period.athleteId);
    if (!groupId || !athleteId) continue;
    if (!periods.has(groupId)) periods.set(groupId, new Map());
    const byAthlete = periods.get(groupId)!;
    if (!byAthlete.has(athleteId)) byAthlete.set(athleteId, []);
    byAthlete.get(athleteId)!.push({ start: periodBoundary(period.startsAt, false), end: period.endsAt == null || period.endsAt === '' ? null : periodBoundary(period.endsAt, true) });
  }
  const activeMembers = new Map<string, Set<string>>();
  for (const membership of collections.memberships || []) {
    if (membership.active === false) continue;
    const groupId = asText(membership.groupId);
    if (!activeMembers.has(groupId)) activeMembers.set(groupId, new Set());
    activeMembers.get(groupId)!.add(asText(membership.athleteId));
  }
  return (groupId: string, at: number): Set<string> => {
    const result = new Set<string>();
    const byAthlete = periods.get(groupId);
    for (const [athleteId, list] of byAthlete || []) {
      const athlete = athletes.get(athleteId);
      const inactiveFrom = periodBoundary(athlete?.inactiveFrom, false);
      if (athlete?.status === 'inactive' && inactiveFrom !== null && at >= inactiveFrom) continue;
      if (list.some(p => (p.start === null || p.start <= at) && (p.end === null || at < p.end))) result.add(athleteId);
    }
    for (const athleteId of activeMembers.get(groupId) || []) {
      if (byAthlete?.has(athleteId)) continue;
      const athlete = athletes.get(athleteId);
      const inactiveFrom = periodBoundary(athlete?.inactiveFrom, false);
      // Legacy memberships can remain active after an athlete stops. Use their dated status only in this fallback;
      // explicit membership history and existing attendance remain authoritative.
      if (athlete?.status === 'inactive' && (inactiveFrom === null || at >= inactiveFrom)) continue;
      result.add(athleteId);
    }
    return result;
  };
}

/** Expected members at the lesson's date, including persisted non-guest attendance marks. */
export function expectedLessonAthleteIds(collections: Collections, lesson: Entity, membersAt = groupMembersAt(collections), marks: Iterable<Entity> = collections.attendance || []): Set<string> {
  const at = Date.parse(asText(lesson.startsAt));
  if (!Number.isFinite(at)) return new Set();
  const expected = membersAt(asText(lesson.groupId), at);
  if (isIndividual(lesson)) {
    expected.clear(); expected.add(asText(lesson.athleteId));
  }
  for (const mark of marks) {
    if (!isGuestMark(mark) && asText(mark.lessonId) === asText(lesson.id)) expected.add(asText(mark.athleteId));
  }
  return expected;
}

/**
 * Lessons that took place (`lessonTookPlace`) with the athletes expected at each of them:
 * - group lesson: members of the group at the lesson's start — by the athlete's membership periods in that group
 *   when the server sent any for them, otherwise by the current active membership (e.g. a membership added offline
 *   has no period yet) — plus every athlete with a mark on the lesson (present or absent);
 * - individual lesson: its athlete plus every athlete with a mark.
 * Guest marks (0.8.0) are kept apart in `guests`. `present` holds the athletes marked as present. Pending taps are already in `collections.attendance`
 * (projectPending), so the numbers match the attendance screen at once.
 */
export function lessonTallies(collections: Collections, now: number | Date = Date.now()): LessonTally[] {
  const attendance = collections.attendance || [];
  const marked = markedLessonIds(attendance);
  const marks = new Map<string, Map<string, boolean>>();
  const guestMarks = new Map<string, Set<string>>();
  for (const row of attendance) {
    if (row.lessonId == null || row.lessonId === '' || row.athleteId == null) continue;
    const lessonId = asText(row.lessonId);
    if (isGuestMark(row)) {
      if (!guestMarks.has(lessonId)) guestMarks.set(lessonId, new Set());
      if (row.present === true) guestMarks.get(lessonId)!.add(asText(row.athleteId));
      continue;
    }
    if (!marks.has(lessonId)) marks.set(lessonId, new Map());
    marks.get(lessonId)!.set(asText(row.athleteId), row.present === true);
  }
  const membersAt = groupMembersAt(collections);

  const tallies: LessonTally[] = [];
  for (const lesson of collections.lessons || []) {
    if (!lessonTookPlace(lesson, marked, now)) continue;
    const start = Date.parse(asText(lesson.startsAt));
    const lessonMarks = marks.get(asText(lesson.id)) || new Map<string, boolean>();
    const individual = isIndividual(lesson);
    const expected = individual ? new Set([asText(lesson.athleteId)])
      : lesson.groupId == null || lesson.groupId === '' ? new Set<string>() : membersAt(asText(lesson.groupId), start);
    for (const athleteId of lessonMarks.keys()) expected.add(athleteId);
    const present = new Set([...lessonMarks].filter(([, came]) => came).map(([athleteId]) => athleteId));
    tallies.push({ lesson, start, individual, expected, present, guests: new Set(guestMarks.get(asText(lesson.id)) || []) });
  }
  return tallies;
}

/**
 * 0.8.5: usual length of a group's lesson for the manual lesson form: the most common `durationMinutes` of the group's
 * live schedule slots (the shorter one on a tie); 60 when the group has no usable slot.
 */
export function usualLessonMinutes(collections: Collections, groupId: unknown): number {
  const counts = new Map<number, number>();
  for (const slot of collections.schedules || []) {
    if (asText(slot.groupId) !== asText(groupId) || slot.archivedAt || slot.archived_at || slot.active === false) continue;
    const minutes = Number(slot.durationMinutes);
    if (Number.isInteger(minutes) && minutes >= 15 && minutes <= 300) counts.set(minutes, (counts.get(minutes) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 60;
}
/** 0.8.5: start offered by the manual lesson form: the next full hour from now (local time). */
export function nextFullHour(now = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1, 0);
}
