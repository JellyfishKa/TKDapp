import { expectedLessonAthleteIds, groupMembersAt, isCancelled, isConducted } from '../lessonRules';
import { asText, Collections, Entity, sameId, Staff } from '../types';

export const ATTENDANCE_REMINDER_DELAY_MS = 15 * 60 * 1000;
export const REMINDER_HORIZON_DAYS = 28;
export const MAX_REMINDERS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

export type ReminderLesson = { lessonId: string; groupId: string; dueAt: number; missing: number; needsDecision: boolean };
export type ReminderPlan = { key: string; at?: number; daily?: { hour: number; minute: number }; lesson?: ReminderLesson; followUpDueAt?: number };

function assignedTo(lesson: Entity, collections: Collections, staff: Staff): boolean {
  if (lesson.conductedBy != null && lesson.conductedBy !== '') return sameId(lesson.conductedBy, staff.id);
  if (lesson.coachId != null && lesson.coachId !== '') return sameId(lesson.coachId, staff.id);
  if ((collections.staffGrants || []).some(grant => sameId(grant.staffId, staff.id) && sameId(grant.groupId, lesson.groupId))) return true;
  return staff.role === 'coach' && staff.groupIds.some(groupId => sameId(groupId, lesson.groupId));
}

/** Includes unfilled future lessons for OS scheduling; cancelled and fully marked lessons are resolved. */
export function reminderLessons(collections: Collections, staff: Staff): ReminderLesson[] {
  const membersAt = groupMembersAt(collections);
  const rowsByLesson = new Map<string, Entity[]>();
  const marks = new Map<string, Set<string>>();
  for (const row of collections.attendance || []) {
    if (row.guest === true) continue;
    const lessonId = asText(row.lessonId);
    if (!rowsByLesson.has(lessonId)) rowsByLesson.set(lessonId, []);
    rowsByLesson.get(lessonId)!.push(row);
    if (typeof row.present !== 'boolean') continue;
    if (!marks.has(lessonId)) marks.set(lessonId, new Set());
    marks.get(lessonId)!.add(asText(row.athleteId));
  }
  return (collections.lessons || []).flatMap(lesson => {
    if (isCancelled(lesson) || !assignedTo(lesson, collections, staff)) return [];
    const end = Date.parse(asText(lesson.endsAt));
    if (!Number.isFinite(end)) return [];
    const expected = expectedLessonAthleteIds(collections, lesson, membersAt, rowsByLesson.get(asText(lesson.id)) || []);
    const missing = [...expected].filter(id => !marks.get(asText(lesson.id))?.has(id)).length;
    const needsDecision = !isConducted(lesson) && (marks.get(asText(lesson.id))?.size || 0) === 0;
    if (!missing && !needsDecision) return [];
    return [{ lessonId: asText(lesson.id), groupId: asText(lesson.groupId), dueAt: end + ATTENDANCE_REMINDER_DELAY_MS, missing, needsDecision }];
  }).sort((a, b) => a.dueAt - b.dueAt || a.lessonId.localeCompare(b.lessonId));
}

export function outstandingLessons(collections: Collections, staff: Staff, now = Date.now()): ReminderLesson[] {
  return reminderLessons(collections, staff).filter(lesson => lesson.dueAt <= now);
}

/** Daily summaries are at 20:00 device time; one-off reminders follow absolute lesson end timestamps. */
export function attendanceReminderPlan(collections: Collections, staff: Staff, now = Date.now(), delayedDaily = false): ReminderPlan[] {
  const lessons = reminderLessons(collections, staff);
  const horizon = now + REMINDER_HORIZON_DAYS * DAY_MS;
  const plan: ReminderPlan[] = lessons.filter(lesson => lesson.dueAt > now && lesson.dueAt <= horizon)
    .slice(0, delayedDaily ? MAX_REMINDERS - 1 : MAX_REMINDERS - REMINDER_HORIZON_DAYS - 1)
    .map(lesson => ({ key: 'lesson:' + lesson.lessonId + ':' + lesson.dueAt, at: lesson.dueAt, lesson }));
  const first = lessons[0];
  if (!first || first.dueAt > horizon) return plan;
  const firstEvening = new Date(first.dueAt);
  firstEvening.setDate(firstEvening.getDate() + 1);
  firstEvening.setHours(20, 0, 0, 0);
  const nextEvening = new Date(now);
  nextEvening.setHours(20, 0, 0, 0);
  if (nextEvening.getTime() <= now) nextEvening.setDate(nextEvening.getDate() + 1);
  if (firstEvening.getTime() <= nextEvening.getTime()) {
    plan.push({ key: 'daily', daily: { hour: 20, minute: 0 } });
  } else if (delayedDaily) {
    plan.push({ key: 'follow-up:' + first.dueAt, followUpDueAt: first.dueAt, at: firstEvening.getTime() });
  } else {
    const dueDay = (at: number) => {
      const date = new Date(at);
      return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    };
    for (let offset = 0; offset <= REMINDER_HORIZON_DAYS; offset++) {
      const evening = new Date(now);
      evening.setDate(evening.getDate() + offset);
      evening.setHours(20, 0, 0, 0);
      const at = evening.getTime();
      // Repeat begins on the next calendar day after the first post-lesson reminder.
      if (at > now && at <= horizon && lessons.some(lesson => dueDay(lesson.dueAt) < dueDay(at))) {
        plan.push({ key: 'summary:' + at, at });
      }
    }
  }
  return plan.sort((a, b) => (a.at || now) - (b.at || now)).slice(0, MAX_REMINDERS);
}
