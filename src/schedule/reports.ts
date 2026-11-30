import { Collections, Entity, asText, entityName, sameId } from '../types';
import { nameWithArchive } from '../archive';
import { federationDay } from '../events/entryRules';
import { isCancelled, isConducted as isHeld, lessonTallies, expectedLessonAthleteIds } from '../lessonRules';
import { athleteGuestVisits } from '../guestVisits';
import { cancelledLessonLabel } from './daysOff';

/** Calendar month as 'YYYY-MM' in the federation's Moscow time. */
export type MonthKey = string;
/** guestVisits (0.8.0): the athlete's visits as a guest in other groups that month — not in this group's numbers. */
export type AttendanceVisit = { lessonId: string; startsAt: string; status: 'present' | 'absent' | 'unmarked' };
export type AthleteAttendance = { athleteId: string; name: string; expected: number; attended: number; percent: number | null; guestVisits: number;
  absent: number; unmarked: number; visits: AttendanceVisit[] };
export type LessonLine = {
  lessonId: string; groupId: string; startsAt: string; past: boolean; held: boolean;
  conductedBy: string | null; conductedByName: string;
  /** Server flag when present; otherwise null when it cannot be decided on this device (coach snapshot has only own grants). */
  substitution: boolean | null;
  expected: number; present: number; counted: boolean;
  /** 0.8.0: guests marked present; never in `expected` / `present`. */
  guests: number;
  cancelled: boolean; cancelledLabel: string; cancelReason: string; confirmed: boolean; absent: number; unmarked: number;
  presentNames: string[]; absentNames: string[]; unmarkedNames: string[];
};
export type GroupReport = {
  groupId: string; groupName: string; hallName: string; coachNames: string[];
  planned: number; held: number; unmarked: number; upcoming: number; substitutions: number; individual: number;
  /** 0.7.0: cancelled group lessons of the month; they are not in `planned` and not in attendance. */
  cancelled: number;
  expected: number; present: number; percent: number | null;
  /** 0.8.0: guest visits to the group's lessons (counted separately, «гости: N»). */
  guests: number;
  athletes: AthleteAttendance[]; lessons: LessonLine[];
};
export type CoachReport = { staffId: string; name: string; groupIds: string[]; planned: number; conducted: number; substitutions: number; unmarked: number };
export type MonthReport = {
  month: MonthKey; substitutionsKnown: boolean;
  groups: GroupReport[]; coaches: CoachReport[];
  totals: { planned: number; held: number; unmarked: number; substitutions: number; cancelled: number; percent: number | null; guests: number };
};
export type ReportOptions = {
  now?: Date;
  /** false for coaches: their snapshot has only their own grants, so substitutions cannot be detected. */
  substitutionsKnown?: boolean;
  /** Show only this staff member in the per-coach section. */
  onlyStaffId?: string | number;
};

const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
export function monthKey(date: Date): MonthKey { return federationDay(date).slice(0, 7); }
export function monthLabel(month: MonthKey): string {
  const [year, index] = month.split('-').map(Number);
  return `${MONTHS[index - 1] || '?'} ${year}`;
}
export function shiftMonth(month: MonthKey, delta: number): MonthKey {
  const [year, index] = month.split('-').map(Number);
  return monthKey(new Date(Date.UTC(year, index - 1 + delta, 1, 12)));
}
/** Report dates use the federation's Moscow calendar, matching server Excel exports. */
export function reportLessonWhen(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(date);
}
/** Months that have lessons, plus the current month, newest first. */
export function reportMonths(collections: Collections, now: Date = new Date()): MonthKey[] {
  const months = new Set<MonthKey>([monthKey(now)]);
  for (const lesson of collections.lessons || []) {
    const start = Date.parse(asText(lesson.startsAt));
    if (Number.isFinite(start)) months.add(monthKey(new Date(start)));
  }
  return [...months].sort().reverse();
}

const percent = (part: number, whole: number) => whole > 0 ? Math.round(part * 100 / whole) : null;
export { isConducted as isHeld } from '../lessonRules';

export function buildMonthReport(collections: Collections, month: MonthKey, options: ReportOptions = {}): MonthReport {
  const now = (options.now || new Date()).getTime();
  const substitutionsKnown = options.substitutionsKnown !== false;
  const grants = collections.staffGrants || [];
  const granted = (staffId: unknown, groupId: unknown) => grants.some(grant => sameId(grant.staffId, staffId) && sameId(grant.groupId, groupId));
  const athleteNames = new Map((collections.athletes || []).map(athlete => [asText(athlete.id), entityName(athlete)]));
  const points = collections.points || [];
  const clubOfGroup = (groupId: unknown) => {
    const group = (collections.groups || []).find(item => sameId(item.id, groupId));
    const point = group ? points.find(item => sameId(item.id, group.pointId)) : undefined;
    return point && point.clubId != null ? asText(point.clubId) : '';
  };
  // Club leaders are not substitutes in their own club. The snapshot has no club assignments, so a leader is
  // recognised only through a grant row (staffRole) on some group of the same club.
  const leadsClub = (staffId: unknown, groupId: unknown) => {
    const club = clubOfGroup(groupId);
    return !!club && grants.some(grant => sameId(grant.staffId, staffId) && asText(grant.staffRole) === 'club_leader' && clubOfGroup(grant.groupId) === club);
  };
  /** Server decides at mark time (conductedSubstitute); older lessons fall back to grants in this snapshot. */
  const substitutionOf = (lesson: Entity, conductedBy: string | null, groupId: unknown): boolean | null => {
    if (conductedBy === null) return false;
    if (typeof lesson.conductedSubstitute === 'boolean') return lesson.conductedSubstitute;
    if (!substitutionsKnown) return null;
    return !granted(conductedBy, groupId) && !leadsClub(conductedBy, groupId);
  };
  // Same lessons and expected athletes as the athlete card (lessonTallies): the numbers must agree.
  const tallies = new Map(lessonTallies(collections, now).map(tally => [asText(tally.lesson.id), tally]));
  const inMonth = (collections.lessons || []).filter(lesson => {
    const start = Date.parse(asText(lesson.startsAt));
    return Number.isFinite(start) && monthKey(new Date(start)) === month;
  }).sort((a, b) => Date.parse(asText(a.startsAt)) - Date.parse(asText(b.startsAt)));
  const conductorNames = new Map<string, string>();
  // 0.8.0: an athlete's visits as a guest elsewhere this month (shown next to his own attendance, not added to it).
  const guestVisitCounts = new Map<string, number>();
  for (const athleteId of new Set((collections.attendance || []).filter(row => row.guest === true && row.present === true).map(row => asText(row.athleteId))))
    guestVisitCounts.set(athleteId, athleteGuestVisits(collections, athleteId, now).filter(visit => monthKey(new Date(visit.startsAt)) === month).length);
  const guestVisitsIn = (athleteId: string) => guestVisitCounts.get(athleteId) || 0;

  const groups: GroupReport[] = (collections.groups || []).map(group => {
    const groupId = asText(group.id);
    const groupLessons = inMonth.filter(lesson => sameId(lesson.groupId, group.id));
    const cancelled = inMonth.filter(lesson => sameId(lesson.groupId, group.id) && !lesson.athleteId && isCancelled(lesson)).length;
    const athletes = new Map<string, { expected: number; attended: number; absent: number; unmarked: number; visits: AttendanceVisit[] }>();
    const lessons: LessonLine[] = groupLessons.filter(lesson => !lesson.athleteId && lesson.kind !== 'individual').map(lesson => {
      const lessonId = asText(lesson.id);
      const start = Date.parse(asText(lesson.startsAt));
      const past = start <= now;
      const cancelled = isCancelled(lesson);
      const confirmed = past && !cancelled && isHeld(lesson);
      const tally = tallies.get(lessonId);
      const held = !!tally;
      const conductedBy = confirmed && lesson.conductedBy != null && lesson.conductedBy !== '' ? asText(lesson.conductedBy) : null;
      const conductedByName = asText(lesson.conductedByName);
      if (conductedBy && conductedByName) conductorNames.set(conductedBy, conductedByName);
      // Attendance counts only lessons that took place: past and either marked as held or with attendance marks.
      const counted = !!tally;
      const present = tally?.present || new Set<string>();
      const expected = tally?.expected || new Set<string>();
      const displayExpected = past && !cancelled ? expectedLessonAthleteIds(collections, lesson) : expected;
      const marks = new Map((collections.attendance || []).filter(row => sameId(row.lessonId, lesson.id) && row.guest !== true)
        .map(row => [asText(row.athleteId), row.present === true]));
      const absent = [...expected].filter(athleteId => marks.get(athleteId) === false);
      const unmarked = [...displayExpected].filter(athleteId => !marks.has(athleteId));
      const names = (ids: string[]) => ids.map(athleteId => athleteNames.get(athleteId) || `Спортсмен № ${athleteId}`);
      for (const athleteId of expected) {
        const row = athletes.get(athleteId) || { expected: 0, attended: 0, absent: 0, unmarked: 0, visits: [] };
        row.expected += 1;
        if (present.has(athleteId)) row.attended += 1;
        const status = !marks.has(athleteId) ? 'unmarked' : marks.get(athleteId) ? 'present' : 'absent';
        if (status === 'absent') row.absent += 1;
        if (status === 'unmarked') row.unmarked += 1;
        row.visits.push({ lessonId, startsAt: asText(lesson.startsAt), status });
        athletes.set(athleteId, row);
      }
      return {
        lessonId, groupId, startsAt: asText(lesson.startsAt), past, held, conductedBy, conductedByName,
        substitution: substitutionOf(lesson, conductedBy, group.id),
        expected: expected.size, present: counted ? [...expected].filter(id => present.has(id)).length : 0, counted,
        guests: tally?.guests.size || 0,
        cancelled, cancelledLabel: cancelledLessonLabel(lesson, new Date(now)), cancelReason: asText(lesson.cancelReason), confirmed, absent: absent.length, unmarked: unmarked.length,
        presentNames: names([...expected].filter(athleteId => present.has(athleteId))), absentNames: names(absent), unmarkedNames: names(unmarked),
      };
    });
    const expected = lessons.reduce((sum, line) => sum + line.expected, 0);
    const present = lessons.reduce((sum, line) => sum + line.present, 0);
    return {
      groupId, groupName: nameWithArchive(group), hallName: nameWithArchive(points.find(point => sameId(point.id, group.pointId)) || { id: '', name: '' }),
      coachNames: [...new Set(grants.filter(grant => sameId(grant.groupId, group.id)).map(grant => asText(grant.staffName)).filter(Boolean))],
      planned: lessons.filter(line => !line.cancelled).length, held: lessons.filter(line => line.held).length,
      unmarked: lessons.filter(line => line.past && !line.cancelled && !line.confirmed).length,
      upcoming: lessons.filter(line => !line.past && !line.cancelled).length,
      substitutions: lessons.filter(line => line.substitution === true).length,
      individual: groupLessons.filter(lesson => (lesson.athleteId || lesson.kind === 'individual') && !isCancelled(lesson)).length, cancelled,
      expected, present, percent: percent(present, expected), guests: lessons.reduce((sum, line) => sum + line.guests, 0),
      athletes: [...athletes].map(([athleteId, row]) => ({ athleteId, name: athleteNames.get(athleteId) || `Спортсмен № ${athleteId}`, ...row, percent: percent(row.attended, row.expected), guestVisits: guestVisitsIn(athleteId) }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ru')),
      lessons,
    };
  }).filter(report => report.planned > 0 || report.individual > 0 || report.cancelled > 0 || report.coachNames.length > 0);

  const allLines = groups.flatMap(report => report.lessons);
  const staffIds = new Set<string>([...grants.map(grant => asText(grant.staffId)), ...allLines.map(line => line.conductedBy).filter((id): id is string => !!id)]);
  for (const grant of grants) if (asText(grant.staffName) && !conductorNames.has(asText(grant.staffId))) conductorNames.set(asText(grant.staffId), asText(grant.staffName));
  const coaches: CoachReport[] = [...staffIds]
    .filter(staffId => options.onlyStaffId === undefined || sameId(staffId, options.onlyStaffId))
    .map(staffId => {
      const groupIds = [...new Set(grants.filter(grant => sameId(grant.staffId, staffId)).map(grant => asText(grant.groupId)))];
      const own = allLines.filter(line => groupIds.includes(line.groupId));
      const conducted = allLines.filter(line => line.conductedBy === staffId);
      return {
        staffId, name: conductorNames.get(staffId) || `Сотрудник № ${staffId}`, groupIds,
        planned: own.filter(line => !line.cancelled).length, conducted: conducted.length,
        substitutions: conducted.filter(line => line.substitution === true).length,
        unmarked: own.filter(line => line.past && !line.cancelled && !line.confirmed).length,
      };
    }).sort((a, b) => a.name.localeCompare(b.name, 'ru'));

  const expected = groups.reduce((sum, report) => sum + report.expected, 0);
  const present = groups.reduce((sum, report) => sum + report.present, 0);
  return {
    month, substitutionsKnown, groups, coaches,
    totals: {
      planned: groups.reduce((sum, report) => sum + report.planned, 0), held: groups.reduce((sum, report) => sum + report.held, 0),
      unmarked: groups.reduce((sum, report) => sum + report.unmarked, 0), substitutions: groups.reduce((sum, report) => sum + report.substitutions, 0),
      cancelled: groups.reduce((sum, report) => sum + report.cancelled, 0),
      percent: percent(present, expected), guests: groups.reduce((sum, report) => sum + report.guests, 0),
    },
  };
}

const showPercent = (value: number | null) => value === null ? 'нет данных' : `${value}%`;
/** Plain-text version of the report for sharing (messenger, e-mail). */
export function reportText(report: MonthReport, options: { groupId?: string; includeNames?: boolean } = {}): string {
  const selected = options.groupId === undefined ? report.groups : report.groups.filter(group => group.groupId === options.groupId);
  if (options.groupId !== undefined && !selected.length) return '';
  const totals = options.groupId === undefined ? report.totals : selected[0];
  const includeNames = options.includeNames !== false;
  const lines = [`Отчёт по занятиям: ${monthLabel(report.month)}`, `Занятий по плану: ${totals.planned}, проведено: ${totals.held}, без отметки тренера: ${totals.unmarked}${report.substitutionsKnown ? `, замен: ${totals.substitutions}` : ''}${totals.cancelled ? `, отменено: ${totals.cancelled}` : ''}`, `Посещаемость: ${showPercent(totals.percent)}${totals.guests ? ` (гости: ${totals.guests} — не входят)` : ''}`];
  for (const group of selected) {
    lines.push('', `${group.hallName ? `${group.hallName} · ` : ''}${group.groupName}`);
    if (includeNames && group.coachNames.length) lines.push(`Тренеры: ${group.coachNames.join(', ')}`);
    lines.push(`По плану ${group.planned}, проведено ${group.held}, без отметки ${group.unmarked}${report.substitutionsKnown ? `, замен ${group.substitutions}` : ''}${group.cancelled ? `, отменено ${group.cancelled}` : ''}. Посещаемость ${showPercent(group.percent)}${group.guests ? `, гости: ${group.guests}` : ''}`);
    if (!includeNames) continue;
    for (const athlete of group.athletes) {
      lines.push(`  ${athlete.name}: ${athlete.attended} из ${athlete.expected} (${showPercent(athlete.percent)}), не был: ${athlete.absent}, без отметки: ${athlete.unmarked}${athlete.guestVisits && options.groupId === undefined ? `, гостем в других группах: ${athlete.guestVisits}` : ''}`);
      for (const visit of athlete.visits) lines.push(`    ${reportLessonWhen(visit.startsAt)} — ${visit.status === 'present' ? 'был' : visit.status === 'absent' ? 'не был' : 'нет отметки'}`);
    }
    for (const lesson of group.lessons.filter(line => line.cancelled)) lines.push(`  ${reportLessonWhen(lesson.startsAt)} — ${lesson.cancelledLabel.toLocaleLowerCase('ru')}${lesson.cancelReason ? ': ' + lesson.cancelReason : ''}`);
    for (const lesson of group.lessons.filter(line => !line.cancelled)) {
      lines.push(`  ${reportLessonWhen(lesson.startsAt)} — ${lesson.confirmed ? 'проведено' : lesson.held ? 'есть посещения, проведение не подтверждено' : lesson.past ? 'проведение не подтверждено' : 'впереди'}`);
      if (lesson.presentNames.length) lines.push(`    Были: ${lesson.presentNames.join(', ')}`);
      if (lesson.absentNames.length) lines.push(`    Не были: ${lesson.absentNames.join(', ')}`);
      if (lesson.unmarkedNames.length) lines.push(`    Нет отметки: ${lesson.unmarkedNames.join(', ')}`);
    }
  }
  if (includeNames && options.groupId === undefined && report.coaches.length) {
    lines.push('', 'Тренеры');
    for (const coach of report.coaches) lines.push(`${coach.name}: провёл ${coach.conducted}${report.substitutionsKnown ? `, из них замен ${coach.substitutions}` : ''}; в своих группах по плану ${coach.planned}, без отметки ${coach.unmarked}`);
  }
  return lines.join('\n');
}
