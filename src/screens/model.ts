// Pure view-model helpers for the screens (no React Native imports, unit-tested).
import { attendanceKey, canonicalLessonId, pendingAttendanceFor } from '../offlineQueue';
import { unassignedAthletes } from '../athletes/athleteStats';
import { activeRoster, lessonRoster } from '../training';
import { asText, Collections, Command, Conflict, Entity, entityName, Role, sameId, Staff } from '../types';
import { chargeLabel, dateTime, moneyKopecks, periodLabel } from '../ui/format';
import { live } from '../archive';
import { expectedLessonAthleteIds, isCancelled, isConducted } from '../lessonRules';
import { lessonGuests, type GuestRow } from '../guestVisits';

const id = (e: Entity) => asText(e.id);

/** 0.8.2: changes still to send — the outbox without commands the server already applied (they wait for the next snapshot). */
export function unsentCount(data: { outbox: Command[]; applied?: string[] }): number {
  return Math.max(0, data.outbox.length - (data.applied?.length || 0));
}

export function roleLabel(role: Role | string | undefined): string {
  return role === 'coach' ? 'Тренер' : role === 'club_leader' ? 'Руководитель клуба' : role === 'federation_admin' ? 'Администратор федерации' : asText(role);
}

export function greeting(now: Date): string {
  const h = now.getHours();
  return h >= 5 && h < 12 ? 'Доброе утро' : h >= 12 && h < 17 ? 'Добрый день' : h >= 17 && h < 23 ? 'Добрый вечер' : 'Доброй ночи';
}

/**
 * Human names for outbox command types (shown in «Требуют решения»). 0.8.5: `payload` tells apart the variants of one
 * type (coach.club.set with `assigned: false` takes a club away from its leader).
 */
export function commandLabel(type: string, payload?: Record<string, unknown>): string {
  if (type === 'coach.club.set' && payload?.assigned === false) return 'Снятие руководителя клуба';
  const labels: Record<string, string> = {
    'attendance.upsert': 'Отметка посещения',
    'lesson.create': 'Новое занятие',
    'lesson.conducted': 'Отметка «Я провёл занятие»',
    'lesson.cancel': 'Отмена занятия',
    'lesson.restore': 'Возврат отменённого занятия',
    'lesson.update': 'Изменение занятия',
    'event.category.create': 'Новая весовая категория турнира',
    'event.category.update': 'Изменение весовой категории турнира',
    'event.category.delete': 'Удаление весовой категории турнира',
    'receipt.assign': 'Запись платежа с сайта',
    'receipt.unassign': 'Отмена записи платежа с сайта',
    'dayoff.create': 'Новые выходные',
    'dayoff.update': 'Изменение выходных',
    'dayoff.archive': 'Выходные в архив',
    'athlete.create': 'Новый спортсмен',
    'athlete.update': 'Изменение данных спортсмена',
    'athlete.assignPoint': 'Назначение зала спортсмену',
    'family.create': 'Новая семья',
    'groupMembership.upsert': 'Изменение состава группы',
    'event.create': 'Новый турнир или сборы',
    'event.update': 'Изменение турнира',
    'event.entry.create': 'Заявка спортсмена',
    'event.entry.verify': 'Проверка заявки',
    'event.entry.withdraw': 'Снятие спортсмена с заявки',
    'event.entry.guardianConfirm': 'Подтверждение за родителя',
    'event.entry.disciplines.set': 'Дисциплины и весовая категория в заявке',
    'event.performance.create': 'Новое выступление',
    'event.performance.result': 'Результат выступления',
    'charge.settle': 'Приём оплаты',
    'monthly.payment': 'Оплата абонемента',
    'settlement.void': 'Отмена записи об оплате',
    'equipment.sale': 'Продажа экипировки',
    'athlete.profile.update': 'Данные спортсмена для ведомости',
    'athlete.grade.record': 'Запись об аттестации',
    'athlete.grade.void': 'Отмена записи об аттестации',
    'event.application.sent': 'Отметка «Заявка отправлена организатору»',
    'event.result.set': 'Результат турнира',
    'event.result.clear': 'Отмена результата турнира',
    'consent.record': 'Согласие на обработку данных',
    'consent.revoke': 'Отзыв согласия на обработку данных',
    'athlete.anonymize': 'Удаление персональных данных спортсмена',
    'coach.group.set': 'Назначение тренера группы',
    'coach.club.set': 'Назначение тренера клуба',
    // 0.8.5
    'family.update': 'Изменение контактов родителей',
    'event.archive': 'Турнир в архив',
    'event.restore': 'Возврат турнира из архива',
    'charge.cancel': 'Отмена счёта',
    // 0.8.11
    'priceItem.create': 'Новая позиция прайса',
    'priceItem.update': 'Изменение позиции прайса',
    'priceItem.delete': 'Удаление позиции прайса',
    'priceItem.reorder': 'Порядок прайса',
    'clubPrice.set': 'Цена клуба',
    'clubPrice.clear': 'Цена клуба как у федерации',
    // 0.9.0
    'parentReminder.send': 'Напоминание родителям об оплате',
    'athleteDuplicate.dismiss': 'Отметка «Это разные люди»',
    'trip.inviteGroups': 'Приглашение групп на турнир или сборы',
    'lateEntry.request': 'Запрос «добавить после срока»',
    'lateEntry.decide': 'Решение по запросу «добавить после срока»',
    'parentMessage.read': 'Отметка «прочитано» у сообщения родителя',
    // 0.9.1
    'family.parents.set': 'Родители семьи',
  };
  return labels[type] || type;
}

/**
 * 0.8.5: what a refused change was about, from its payload: «Иванов Иван · занятие 19.10.2026 18:00 · 2 750 ₽».
 * Unknown references are skipped; '' when nothing can be named.
 */
export function conflictSubject(collections: Collections, command: Command): string {
  const p = command.payload || {};
  const find = (name: keyof Collections, value: unknown) => value == null || value === '' ? undefined : (collections[name] || []).find(row => sameId(row.id, value));
  const named = (row: Entity | undefined) => row ? entityName(row) : '';
  const athleteKey = p.athleteId ?? (command.type.startsWith('athlete.') ? command.entityId : undefined);
  const lesson = find('lessons', p.lessonId);
  const settlement = find('settlements', p.settlementId);
  const charge = find('charges', p.chargeId ?? settlement?.chargeId);
  // 0.8.5: family.update names the family (its parent) even when only the phone or e-mail changed.
  const family = find('families', p.familyId ?? (command.type.startsWith('family.') ? command.entityId : undefined));
  const parts = [
    asText(p.fullName).trim() || named(find('athletes', athleteKey ?? charge?.athleteId)),
    asText(p.representativeName).trim() || asText(family?.representativeName).trim(),
    // 0.8.5: coach assignment and club leader removal name the person and the club.
    asText(p.staffName).trim(),
    named(find('clubs', p.clubId)),
    // 0.8.11: priceItem.* / clubPrice.* name the item; a new one (or one gone from the snapshot) by its payload name.
    named(find('priceItems', p.itemId)) || (command.type.startsWith('priceItem.') ? asText(p.name).trim() : ''),
    lesson ? `занятие ${dateTime(lesson.startsAt)}`.trim() : p.startsAt ? `занятие ${dateTime(p.startsAt)}`.trim() : '',
    named(find('groups', p.groupId ?? lesson?.groupId)),
    asText(p.title).trim() || named(find('events', p.eventId)),
    charge ? chargeLabel(charge) : '',
    p.periodStart ? periodLabel(p.periodStart) : '',
    Number(p.amountKopecks) > 0 ? moneyKopecks(p.amountKopecks) : settlement ? moneyKopecks(settlement.amountKopecks) : '',
  ];
  return [...new Set(parts.filter(Boolean))].join(' · ');
}
/** 0.8.5: «Отправить ещё раз» helps only when the record changed meanwhile (version conflict) or a tariff place frees up. */
export function canRetryConflict(conflict: Conflict): boolean {
  return conflict.result.status === 'conflict' || conflict.result.code === 'LICENSE_LIMIT' || conflict.result.code === 'LICENSE_FEATURE';
}

/** Plain-language status of a tournament / camp entry. */
export function entryStatusLabel(status: unknown, withdrawnReason?: unknown): string {
  // 0.9.0: taken out at the registration deadline because no parent confirmed in the VK bot.
  if (asText(status) === 'withdrawn' && asText(withdrawnReason) === 'deadline') return 'Снят по сроку: родитель не подтвердил';
  const labels: Record<string, string> = {
    invited: 'Ждём ответа родителя',
    guardian_confirmed: 'Родитель согласен, проверьте заявку',
    verified: 'Заявка проверена',
    confirmed: 'Место подтверждено',
    waitlisted: 'В листе ожидания',
    declined: 'Родитель отказался',
    guardian_declined: 'Родитель отказался',
    withdrawn: 'Снят с заявки',
    queued: 'Ждёт отправки на сервер',
    cancelled: 'Заявка отменена',
    rejected: 'Заявка отклонена',
  };
  return labels[asText(status)] || asText(status);
}

/** Groups considered "mine" on the home screen: granted groups if the staff member has any, otherwise every visible group. */
export function myGroups(collections: Collections, staff: Staff): Entity[] {
  const groups = live(collections.groups);
  const granted = (staff.groupIds || []).map(asText);
  const mine = granted.length ? groups.filter(g => granted.includes(id(g))) : [];
  return mine.length ? mine : groups;
}

export type Attendance = {
  selectedGroupEntity?: Entity;
  visibleLessons: Entity[];
  activeLesson?: Entity;
  groupRoster: Entity[];
  roster: Entity[];
  presentFor: (athlete: Entity) => boolean;
  attendanceVersionFor: (athlete: Entity) => Entity | undefined;
  /** 0.8.0: guests of the active group lesson (not in `roster`, so the «Отмечены X из Y» counter stays the group's). */
  guests: GuestRow[];
};

type Timed = { lesson: Entity; start: number; end: number };
function timed(lesson: Entity): Timed | null {
  const start = Date.parse(asText(lesson.startsAt));
  if (!Number.isFinite(start)) return null;
  const parsedEnd = Date.parse(asText(lesson.endsAt));
  return { lesson, start, end: Number.isFinite(parsedEnd) && parsedEnd > start ? parsedEnd : start + DEFAULT_LENGTH_MS };
}

/** 0.8.2: a lesson starting today within this time counts as «the lesson now» (coaches open attendance before the start). */
const SOON_MS = 60 * 60 * 1000;

/**
 * Lesson chosen when nothing (or nothing valid) is selected: the lesson in progress, otherwise one starting today
 * within the hour, otherwise the most recent one that has started, otherwise the nearest upcoming one.
 * Lessons without a valid start are a last resort.
 */
export function defaultLesson(lessons: Entity[], now = new Date()): Entity | undefined {
  const at = now.getTime();
  const valid = lessons.map(timed).filter((item): item is Timed => item !== null);
  const running = valid.filter(item => item.start <= at && at < item.end).sort((a, b) => b.start - a.start)[0];
  const started = valid.filter(item => item.start <= at).sort((a, b) => b.start - a.start)[0];
  const upcoming = valid.filter(item => item.start > at).sort((a, b) => a.start - b.start)[0];
  const soon = upcoming && upcoming.start - at <= SOON_MS && new Date(upcoming.start).toDateString() === now.toDateString() ? upcoming : undefined;
  return (running || soon || started || upcoming)?.lesson || lessons.find(lesson => timed(lesson) === null);
}

/** Lesson chips: the default lesson first, then the others by distance from now (nearest first); undated lessons last. */
export function orderLessonsForPicker(lessons: Entity[], now = new Date()): Entity[] {
  const at = now.getTime();
  const first = defaultLesson(lessons, now);
  const distance = (lesson: Entity) => { const item = timed(lesson); return item === null ? Number.POSITIVE_INFINITY : Math.abs(item.start - at); };
  return [...lessons].sort((a, b) => Number(b === first) - Number(a === first) || distance(a) - distance(b) || asText(b.startsAt).localeCompare(asText(a.startsAt)));
}

/** Finished lessons whose outcome still needs the trainer's confirmation. */
export function unfinishedLessons(lessons: Entity[], now = new Date()): Entity[] {
  return lessons.filter(lesson => {
    const start = Date.parse(asText(lesson.startsAt));
    const end = Date.parse(asText(lesson.endsAt));
    return Number.isFinite(start) && (Number.isFinite(end) ? end : start + DEFAULT_LENGTH_MS) <= now.getTime()
      && !isCancelled(lesson) && !isConducted(lesson);
  }).sort((a, b) => asText(b.startsAt).localeCompare(asText(a.startsAt)));
}

/** Attendance screen state. Historical lessons use the membership periods at their start. */
export function selectAttendance(collections: Collections, outbox: Command[], idMappings: Record<string, string> | undefined, selectedGroup: string, selectedLesson: string, now = new Date()): Attendance {
  const groups = live(collections.groups);
  const athletes = collections.athletes || [];
  const lessons = collections.lessons || [];
  const attendance = collections.attendance || [];
  const memberships = collections.memberships || [];
  const selectedGroupEntity = groups.find(g => id(g) === selectedGroup) || groups[0];
  const visibleLessons = orderLessonsForPicker(lessons.filter(l => !selectedGroupEntity || sameId(l.groupId, selectedGroupEntity.id)), now);
  const chosen = selectedLesson ? visibleLessons.find(l => id(l) === selectedLesson) : undefined;
  const activeLesson = chosen || defaultLesson(visibleLessons, now);
  const members = athletes.filter(a => !selectedGroupEntity || memberships.some(m => sameId(m.athleteId, a.id) && sameId(m.groupId, selectedGroupEntity.id) && m.active !== false));
  const pendingAttendance = outbox.filter(c => c.type === 'attendance.upsert');
  const presentFor = (athlete: Entity) => isPresent(attendance, pendingAttendance, idMappings, activeLesson?.id, athlete.id);
  const groupRoster = activeRoster(members);
  const expected = activeLesson ? expectedLessonAthleteIds(collections, activeLesson) : new Set<string>();
  const roster = activeLesson ? athletes.filter(athlete => expected.has(asText(athlete.id))) : [];
  const attendanceVersionFor = (athlete: Entity) => attendance.find(a => sameId(a.athleteId, athlete.id) && sameId(a.lessonId, activeLesson?.id));
  const guests = activeLesson && !activeLesson.athleteId ? lessonGuests(collections, activeLesson.id) : [];
  return { selectedGroupEntity, visibleLessons, activeLesson, groupRoster, roster, presentFor, attendanceVersionFor, guests };
}

function isPresent(attendance: Entity[], pendingAttendance: Command[], idMappings: Record<string, string> | undefined, lessonId: unknown, athleteId: unknown): boolean {
  const pending = pendingAttendanceFor(pendingAttendance, lessonId, athleteId, local => idMappings?.[local] || null);
  if (pending !== null) return pending;
  return attendance.find(a => sameId(a.athleteId, athleteId) && sameId(a.lessonId, lessonId))?.present === true;
}

export type LessonState = 'now' | 'soon' | 'past';
export type LessonCard = { lesson: Entity; group?: Entity; place?: Entity; start: Date; end: Date; state: LessonState; marked: number; total: number; conducted: boolean; cancelled: boolean };

const DEFAULT_LENGTH_MS = 90 * 60 * 1000;
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/**
 * Today's lessons of my groups (sorted by time) and, if there are none left today, the next few upcoming (not cancelled) ones.
 * 0.8.2: only lessons of today and the upcoming horizon get a roster; memberships, attendance and pending marks are indexed
 * once per call (the snapshot carries every lesson and mark ever, the old per-lesson scans took seconds on Hermes).
 */
export function homeLessons(collections: Collections, staff: Staff, outbox: Command[], idMappings: Record<string, string> | undefined, now = new Date(), upcomingDays = 14, upcomingLimit = 3): { today: LessonCard[]; upcoming: LessonCard[] } {
  const groups = myGroups(collections, staff);
  const groupIds = new Set(groups.map(id));
  const athletes = collections.athletes || [];
  const points = collections.points || [];
  const horizon = new Date(now); horizon.setHours(0, 0, 0, 0); horizon.setDate(horizon.getDate() + upcomingDays + 1);

  const windowed = (collections.lessons || []).flatMap(lesson => {
    if (!groupIds.has(asText(lesson.groupId))) return [];
    const start = new Date(asText(lesson.startsAt));
    if (Number.isNaN(start.getTime())) return [];
    return sameDay(start, now) || (start > now && start < horizon) ? [{ lesson, start }] : [];
  });
  if (!windowed.length) return { today: [], upcoming: [] };

  const membersOf = new Map<string, Set<string>>();
  for (const m of collections.memberships || []) {
    if (m.active === false) continue;
    const key = asText(m.groupId);
    const set = membersOf.get(key) || new Set<string>();
    set.add(asText(m.athleteId));
    membersOf.set(key, set);
  }
  const marks = new Map<string, Map<string, Entity>>(windowed.map(({ lesson }) => [id(lesson), new Map<string, Entity>()]));
  for (const a of collections.attendance || []) {
    const byAthlete = marks.get(asText(a.lessonId));
    if (byAthlete && !byAthlete.has(asText(a.athleteId))) byAthlete.set(asText(a.athleteId), a);
  }
  const lookup = (local: string) => idMappings?.[local] || null;
  const pending = new Map<string, boolean>();
  for (const c of outbox) { const key = attendanceKey(c, lookup); if (key !== null) pending.set(key, c.payload.present === true); }
  const present = (lessonId: unknown, athleteId: unknown) => pending.get(`${canonicalLessonId(lessonId, lookup)}:${athleteId}`) ?? marks.get(asText(lessonId))?.get(asText(athleteId))?.present === true;

  const cards = windowed.map(({ lesson, start }) => {
    const parsedEnd = new Date(asText(lesson.endsAt));
    const end = Number.isNaN(parsedEnd.getTime()) || parsedEnd <= start ? new Date(start.getTime() + DEFAULT_LENGTH_MS) : parsedEnd;
    const group = groups.find(g => sameId(g.id, lesson.groupId));
    const memberIds = membersOf.get(asText(lesson.groupId));
    const members = memberIds ? athletes.filter(a => memberIds.has(asText(a.id))) : [];
    const presentHere = (a: Entity) => present(lesson.id, a.id);
    const roster = lessonRoster(lesson, athletes, activeRoster(members, presentHere));
    const marked = roster.filter(presentHere).length;
    const state: LessonState = end < now ? 'past' : start <= now ? 'now' : 'soon';
    const card: LessonCard = { lesson, group, place: points.find(p => sameId(p.id, group?.pointId)), start, end, state, marked, total: roster.length, conducted: lesson.conducted === true || lesson.conductedBy != null, cancelled: isCancelled(lesson) };
    return card;
  }).sort((a, b) => a.start.getTime() - b.start.getTime());

  const today = cards.filter(c => sameDay(c.start, now));
  const todayLeft = today.some(c => c.state !== 'past' && !c.cancelled);
  const upcoming = todayLeft ? [] : cards.filter(c => c.start > now && !sameDay(c.start, now) && c.start < horizon && !c.cancelled).slice(0, upcomingLimit);
  return { today, upcoming };
}

/** Athletes without any active group (shown to editors as «Не распределены»); same rule as that screen, inactive athletes excluded. Always 0 for coaches. */
export function unassignedCount(collections: Collections, role?: Role): number {
  return unassignedAthletes(collections, '', false, role).length;
}
