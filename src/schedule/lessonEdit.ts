import type { CommandDraft } from '../athletes/athleteForm';
import { isCancelled, isConducted } from '../lessonRules';
import { Collections, Command, Entity, Staff, asText, sameId } from '../types';
import { dateInputToIso, isoToDateInput } from '../ui/format';
import { localClockOf, localDateTime, localDayOf } from '../ui/timePick';

// «Изменить занятие» (TKDsite migration 040): a lesson added by hand (no schedule slot) gets a new day, start, length,
// planned coach and note through the offline command lesson.update {lessonId, startsAt?, endsAt?, coachId?, note?}.
// The server (routes/mobile.js) refuses the same cases: a lesson of the schedule, cancelled or conducted, and a new
// time once attendance is marked.

export const LESSON_NOTE_MAX = 500;
export type LessonEditForm = { day: string; clock: string; minutes: number; coachId: string; note: string };

/** Added by hand: no schedule slot (scheduleId empty). */
export function isManualLesson(lesson: Entity): boolean {
  const slot = lesson.scheduleId ?? lesson.schedule_id;
  return slot === null || slot === undefined || slot === '';
}
const hasMarks = (lesson: Entity, attendance: readonly Entity[]) => attendance.some(row => sameId(row.lessonId ?? row.lesson_id, lesson.id));

/** Why the lesson cannot be edited at all; null when it can. */
export function lessonEditBlocker(lesson: Entity): string | null {
  if (!isManualLesson(lesson)) return 'Занятие из расписания: его время меняется в расписании группы («Ещё → Настройка клубов и залов»).';
  if (isCancelled(lesson)) return 'Занятие отменено: сначала верните его.';
  if (isConducted(lesson)) return 'Занятие уже проведено: изменить его нельзя.';
  return null;
}
/** The time is fixed once attendance is marked (coach and note can still change). */
export const lessonTimeLocked = (lesson: Entity, attendance: readonly Entity[]) => hasMarks(lesson, attendance);

export function lessonMinutes(lesson: Entity): number {
  const start = Date.parse(asText(lesson.startsAt)), end = Date.parse(asText(lesson.endsAt));
  return Number.isFinite(start) && Number.isFinite(end) && end > start ? Math.round((end - start) / 60000) : 60;
}
export function lessonEditFormOf(lesson: Entity): LessonEditForm {
  const start = new Date(asText(lesson.startsAt));
  const valid = !Number.isNaN(start.getTime());
  return { day: valid ? isoToDateInput(localDayOf(start)) : '', clock: valid ? localClockOf(start) : '', minutes: lessonMinutes(lesson),
    coachId: asText(lesson.coachId ?? lesson.coach_id), note: asText(lesson.note) };
}

/** lesson.update with only the changed fields (entity = the lesson). */
export function buildLessonUpdate(lesson: Entity, form: LessonEditForm, attendance: readonly Entity[] = [], lessons: readonly Entity[] = []): CommandDraft {
  const blocked = lessonEditBlocker(lesson);
  if (blocked) return { ok: false, error: blocked };
  const before = lessonEditFormOf(lesson);
  const payload: Record<string, unknown> = { lessonId: lesson.id };
  if (form.day !== before.day || form.clock !== before.clock || form.minutes !== before.minutes) {
    if (lessonTimeLocked(lesson, attendance)) return { ok: false, error: 'На занятии уже отмечено посещение: время изменить нельзя.' };
    const day = dateInputToIso(form.day);
    const start = day ? localDateTime(day, form.clock) : null;
    if (!start) return { ok: false, error: 'Укажите дату (ДД.ММ.ГГГГ) и выберите время начала.' };
    if (!Number.isInteger(form.minutes) || form.minutes < 5 || form.minutes > 480) return { ok: false, error: 'Занятие длится от 5 минут до 8 часов.' };
    // Same rule as the server: one group lesson per start time of the group (a lesson of the schedule included).
    const group = lesson.groupId ?? lesson.group_id;
    const individual = lesson.kind === 'individual' || (lesson.athleteId != null && lesson.athleteId !== '');
    if (!individual && lessons.some(other => !sameId(other.id, lesson.id) && sameId(other.groupId ?? other.group_id, group)
      && other.kind !== 'individual' && (other.athleteId == null || other.athleteId === '') && Date.parse(asText(other.startsAt)) === start.getTime()))
      return { ok: false, error: 'В это время у группы уже есть занятие.' };
    payload.startsAt = start.toISOString();
    payload.endsAt = new Date(start.getTime() + form.minutes * 60000).toISOString();
  }
  if (form.coachId !== before.coachId) payload.coachId = form.coachId ? Number(form.coachId) || form.coachId : null;
  const note = form.note.trim();
  if (note.length > LESSON_NOTE_MAX) return { ok: false, error: `Заметка длиннее ${LESSON_NOTE_MAX} символов.` };
  if (note !== before.note.trim()) payload.note = note;
  if (Object.keys(payload).length === 1) return { ok: false, error: 'Ничего не изменилось.' };
  return { ok: true, type: 'lesson.update', payload, entity: lesson };
}

export type CoachOption = { id: string; name: string };
/**
 * Who can be the lesson's coach — the server's rule: active staff with a grant on a group of the lesson's club or
 * assigned to that club. The phone knows the grants (synced staffGrants); the signed-in person is offered only when he
 * works in the club (a grant there, one of his groups, or — a club leader — one of his clubs). The current coach stays
 * listed even when the phone does not know him otherwise.
 */
export function lessonCoachOptions(collections: Collections, lesson: Entity, actor?: Pick<Staff, 'id' | 'fullName'> & Partial<Pick<Staff, 'role' | 'groupIds'>>): CoachOption[] {
  const groups = collections.groups || []; const points = collections.points || [];
  const clubOf = (groupId: unknown) => {
    const group = groups.find(item => sameId(item.id, groupId));
    return asText(group?.clubId ?? points.find(point => sameId(point.id, group?.pointId))?.clubId);
  };
  const club = clubOf(lesson.groupId ?? lesson.group_id);
  const options = new Map<string, string>();
  for (const grant of collections.staffGrants || []) {
    if (club && clubOf(grant.groupId) === club && asText(grant.staffId)) options.set(asText(grant.staffId), asText(grant.staffName) || `Сотрудник № ${asText(grant.staffId)}`);
  }
  const actorInClub = !!actor && !!club && (options.has(asText(actor.id))
    || (actor.groupIds || []).some(groupId => clubOf(groupId) === club)
    || (actor.role === 'club_leader' && (collections.clubs || []).some(row => asText(row.id) === club)));
  if (actor && actorInClub) options.set(asText(actor.id), asText(actor.fullName) || 'Я');
  const current = asText(lesson.coachId ?? lesson.coach_id);
  if (current && !options.has(current)) options.set(current, asText(lesson.coachName ?? lesson.coach_name) || `Сотрудник № ${current}`);
  return [...options].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

/** Offline projection of lesson.update: the new time, coach and note show at once; the server's row replaces them. */
export function projectLessonUpdate(lessons: Entity[], command: Command, matches: (lesson: Entity) => boolean, collections: Collections, actor?: Staff): Entity[] {
  const p = command.payload;
  return lessons.map(lesson => {
    if (!matches(lesson)) return lesson;
    const next: Entity = { ...lesson, pendingSync: true };
    if (typeof p.startsAt === 'string') next.startsAt = p.startsAt;
    if (typeof p.endsAt === 'string') next.endsAt = p.endsAt;
    if ('coachId' in p) {
      next.coachId = p.coachId ?? null;
      next.coachName = p.coachId == null ? null : lessonCoachOptions(collections, lesson, actor).find(option => sameId(option.id, p.coachId))?.name ?? null;
    }
    if ('note' in p) next.note = asText(p.note).trim() || null;
    return next;
  });
}
