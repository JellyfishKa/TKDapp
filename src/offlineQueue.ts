import { projectedSend } from './events/sendRules';
import { projectDayOff, setCancelled } from './schedule/daysOff';
import { projectResult } from './events/resultRules';
import { projectConsentCommand } from './consents/consentRules';
import { projectCoachCommand } from './staff/coachAssignment';
import { projectEventArchive } from './events/eventArchive';
import { projectCategoryCommand } from './events/categoryRules';
import { projectLessonUpdate } from './schedule/lessonEdit';
import { projectReceiptCommand } from './receiptAssign';
import { projectPriceCommand } from './prices/priceList';
import { projectDuplicateCommand } from './athletes/duplicates';
import { projectTripInvite } from './events/tripInvite';
import { projectLateEntryCommand } from './events/lateEntries';
import { projectMessageRead } from './parents/parentMessages';
import { sameId, type Collections, type Command, type Entity, type Staff } from './types';

export function localIdFor(commandId: string): string { return `local:${commandId}`; }

/** Payload keys of athlete.profile.update (= PROFILE_FIELDS of the server and of src/register/profileRules). */
const PROFILE_KEYS = ['lastName', 'firstName', 'patronymic', 'sex', 'sportsPassportNo', 'sportRank', 'sportRankDate', 'department',
  'weightKg', 'weightMeasuredOn', 'medicalValidUntil', 'insuranceValidUntil'] as const;
/** 0.8.5: payload keys of family.update. */
const FAMILY_KEYS = ['representativeName', 'phone', 'email'] as const;
/** The phone's local calendar day, 'YYYY-MM-DD'. */
function localToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function canonicalLessonId(lessonId: unknown, lookup: (localId: string) => string | number | null = () => null): string {
  const value = String(lessonId);
  return value.startsWith('local:') ? String(lookup(value) ?? value) : value;
}

export function attendanceKey(command: Command, lookup: (localId: string) => string | number | null = () => null): string | null {
  if (command.type !== 'attendance.upsert') return null;
  const { lessonId, athleteId } = command.payload;
  return lessonId == null || athleteId == null ? null : `${canonicalLessonId(lessonId, lookup)}:${athleteId}`;
}

export function pendingAttendanceFor(commands: Command[], lessonId: unknown, athleteId: unknown, lookup: (localId: string) => string | number | null = () => null): boolean | null {
  const key = `${canonicalLessonId(lessonId, lookup)}:${athleteId}`;
  const command = [...commands].reverse().find(item => attendanceKey(item, lookup) === key);
  return command ? command.payload.present === true : null;
}

export function supersededAttendanceIds(commands: Command[], sentIds: ReadonlySet<string> = new Set(), lookup: (localId: string) => string | number | null = () => null): string[] {
  const latest = new Set<string>();
  const superseded: string[] = [];
  for (const command of [...commands].reverse()) {
    const key = attendanceKey(command, lookup);
    if (key === null) continue;
    if (latest.has(key) && !sentIds.has(command.id)) superseded.push(command.id);
    else latest.add(key);
  }
  return superseded;
}

function guestFields(existing: Entity | undefined, payload: Record<string, unknown>): Record<string, unknown> {
  return {
    guest: true,
    athleteName: payload.guestName ?? existing?.athleteName ?? null,
    athleteClubName: payload.guestClubName ?? existing?.athleteClubName ?? null,
    guestMonthPaid: typeof payload.guestMonthPaid === 'boolean' ? payload.guestMonthPaid : existing?.guestMonthPaid ?? null,
  };
}

export function projectPending(collections: Collections, commands: Command[], lookup: (localId: string) => string | number | null = () => null, actor?: Staff): Collections {
  const projected: Collections = { ...collections };
  for (const command of commands) {
    if (command.type === 'groupMembership.upsert') {
      const { groupId, athleteId } = command.payload;
      const rows = projected.memberships || [];
      const existing = rows.find(m => sameId(m.groupId, groupId) && sameId(m.athleteId, athleteId));
      const membership = { ...existing, ...command.payload, id: `${groupId}:${athleteId}`, version: existing?.version ?? 0, pendingSync: true };
      projected.memberships = existing ? rows.map(m => m === existing ? membership : m) : [...rows, membership];
      // 0.8.3 server rule: an athlete without a home hall gets the group's hall when added to a group, and when the last
      // active membership ends (otherwise a club leader would lose the athlete as «ушёл» right after «Убрать из группы»).
      const pointId = (projected.groups || []).find(group => sameId(group.id, groupId))?.pointId;
      // `placedElsewhere`: an active membership in another club, not on this phone.
      const otherActive = projected.memberships.some(m => m !== membership && sameId(m.athleteId, athleteId) && m.active !== false);
      if (pointId != null) {
        projected.athletes = (projected.athletes || []).map(athlete => sameId(athlete.id, athleteId) && (athlete.homePointId == null || athlete.homePointId === '')
          && (command.payload.active !== false || (!otherActive && athlete.placedElsewhere !== true)) ? { ...athlete, homePointId: pointId, pendingSync: true } : athlete);
      }
    } else if (command.type === 'attendance.upsert') {
      // Pending taps count everywhere at once (athlete card, reports), not only on the attendance screen.
      const { lessonId: rawLessonId, athleteId } = command.payload;
      if (rawLessonId == null || athleteId == null) continue;
      const lessonId = canonicalLessonId(rawLessonId, lookup);
      const rows = projected.attendance || [];
      const existing = rows.find(row => sameId(canonicalLessonId(row.lessonId, lookup), lessonId) && sameId(row.athleteId, athleteId));
      const mark: Entity = { ...existing, id: existing?.id ?? `${lessonId}:${athleteId}`, lessonId: existing?.lessonId ?? lessonId, athleteId, present: command.payload.present === true, version: existing?.version ?? 0, pendingSync: true,
        // 0.8.0 guest tap: name, club and month status come with the tap (the guest may be outside this phone's athletes).
        ...(command.payload.guest === true ? guestFields(existing, command.payload) : {}) };
      projected.attendance = existing ? rows.map(row => row === existing ? mark : row) : [...rows, mark];
    } else if (command.type === 'lesson.conducted') {
      // Optimistic view only: after sync the server's conducted_by_name / conducted_substitute replace these values.
      const lessonId = canonicalLessonId(command.payload.lessonId, lookup);
      const conducted = command.payload.conducted === true;
      // The server ignores conductedBy from coaches: they always mark themselves.
      const chosen = actor?.role === 'coach' ? undefined : command.payload.conductedBy;
      const by = chosen ?? actor?.id;
      const self = by != null && sameId(by, actor?.id);
      const lesson = (projected.lessons || []).find(item => sameId(canonicalLessonId(item.id, lookup), lessonId));
      const substitute = conducted && by != null && isSubstitute(projected, lesson?.groupId, by, self ? actor : undefined);
      const grantName = (projected.staffGrants || []).map(grant => sameId(grant.staffId, by) ? String(grant.staffName ?? '').trim() : '').find(Boolean);
      const name = grantName || (self ? actor?.fullName ?? null : null);
      projected.lessons = (projected.lessons || []).map(lesson => sameId(canonicalLessonId(lesson.id, lookup), lessonId) ? {
        ...lesson, conductedBy: conducted ? by : null, conductedByName: conducted ? name : null,
        conductedSubstitute: substitute, conductedPending: true, conducted,
      } : lesson);
    } else if (command.type === 'lesson.cancel' || command.type === 'lesson.restore') {
      // 0.7.0: a cancelled lesson shows muted with its reason at once; the server's row replaces it after sync.
      const lessonId = canonicalLessonId(command.payload.lessonId, lookup);
      projected.lessons = setCancelled(projected.lessons || [], lesson => sameId(canonicalLessonId(lesson.id, lookup), lessonId),
        command.type === 'lesson.cancel' ? String(command.payload.reason ?? '') : null, actor);
    } else if (command.type === 'receipt.assign' || command.type === 'receipt.unassign') {
      // 0.8.x a website receipt recorded from the app counts at once for its months (Абонементы, athlete card).
      Object.assign(projected, projectReceiptCommand(projected, command, localIdFor(command.id), actor));
    } else if (command.type === 'lesson.update') {
      // Migration 040: a lesson added by hand shows its new time, coach and note at once.
      const lessonId = canonicalLessonId(command.payload.lessonId, lookup);
      projected.lessons = projectLessonUpdate(projected.lessons || [], command, lesson => sameId(canonicalLessonId(lesson.id, lookup), lessonId), projected, actor);
    } else if (command.type === 'event.category.create' || command.type === 'event.category.update' || command.type === 'event.category.delete') {
      // Migration 040: the tournament's weight categories change at once (entries pick from them offline too).
      projected.eventCategories = projectCategoryCommand(projected, command, localIdFor(command.id));
    } else if (command.type === 'event.update') {
      // Migration 040: level and festival disciplines show at once (the festival picker of «Результаты» needs them offline).
      const eventId = command.payload.eventId ?? command.entityId;
      const changes = Object.fromEntries((['level', 'festivalDisciplines'] as const).filter(key => key in command.payload).map(key => [key, command.payload[key] ?? null]));
      if (Object.keys(changes).length) projected.events = (projected.events || []).map(event => sameId(event.id, eventId) ? { ...event, ...changes } : event);
    } else if (command.type === 'dayoff.create' || command.type === 'dayoff.update' || command.type === 'dayoff.archive') {
      Object.assign(projected, projectDayOff(projected, command, localIdFor(command.id), actor));
    } else if (command.type.startsWith('priceItem.') || command.type.startsWith('clubPrice.')) {
      // 0.8.11: the price list shows a new item, a club price or «не продаём» at once; the snapshot replaces it after sync.
      Object.assign(projected, projectPriceCommand(projected, command, localIdFor(command.id)));
    } else if (command.type === 'athleteDuplicate.dismiss') {
      // 0.9.0: «Это разные люди» hides the pair at once; the next snapshot confirms it.
      Object.assign(projected, projectDuplicateCommand(projected, command));
    } else if (command.type === 'trip.inviteGroups') {
      // 0.9.0: the invited athletes show at once as entries waiting to be sent; the server's entries replace them after sync.
      Object.assign(projected, projectTripInvite(projected, command, localIdFor(command.id)));
    } else if (command.type === 'lateEntry.request' || command.type === 'lateEntry.decide') {
      // 0.9.0: «добавить после срока» shows «ждёт решения» / the decision at once; an approval adds a queued entry.
      Object.assign(projected, projectLateEntryCommand(projected, command, localIdFor(command.id)));
    } else if (command.type === 'parentMessage.read') {
      // 0.9.0: the message shows as read at once; the snapshot brings the reader's name.
      Object.assign(projected, projectMessageRead(projected, command));
    } else if (command.type === 'athlete.update' || command.type === 'athlete.assignPoint') {
      const athleteId = command.payload.athleteId ?? command.entityId;
      const changes: Record<string, unknown> = command.type === 'athlete.assignPoint'
        ? { homePointId: command.payload.pointId ?? null }
        : Object.fromEntries((['fullName', 'birthDate', 'status', 'inactiveFrom'] as const).filter(key => key in command.payload).map(key => [key, command.payload[key]]));
      // 0.8.3 server rule: «не занимается» ends every active group membership; an athlete without a home hall gets the hall
      // of the lowest-id group among them (otherwise a club leader would lose the athlete).
      if (command.type === 'athlete.update' && changes.status === 'inactive') {
        const ended = (projected.memberships || []).filter(m => sameId(m.athleteId, athleteId) && m.active !== false)
          .sort((a, b) => Number(a.groupId) - Number(b.groupId));
        if (ended.length) {
          projected.memberships = (projected.memberships || []).map(m => ended.includes(m) ? { ...m, active: false, pendingSync: true } : m);
          const pointId = (projected.groups || []).find(group => sameId(group.id, ended[0].groupId))?.pointId;
          const athlete = (projected.athletes || []).find(row => sameId(row.id, athleteId));
          if (pointId != null && (athlete?.homePointId == null || athlete.homePointId === '') && !('homePointId' in changes)) changes.homePointId = pointId;
        }
      }
      projected.athletes = (projected.athletes || []).map(athlete => sameId(athlete.id, athleteId) ? { ...athlete, ...changes, pendingSync: true } : athlete);
    } else if (command.type === 'athlete.profile.update') {
      // Partial register patch; the same derived rules as the server (services/athleteProfile.js).
      const athleteId = command.payload.athleteId ?? command.entityId;
      const changes: Record<string, unknown> = Object.fromEntries(PROFILE_KEYS.filter(key => key in command.payload).map(key => [key, command.payload[key] === '' ? null : command.payload[key]]));
      // A weight without a date was measured today; clearing the weight clears its date; no rank (НЕТ) has no date.
      if ('weightKg' in changes && !('weightMeasuredOn' in changes)) changes.weightMeasuredOn = changes.weightKg == null ? null : localToday();
      if (changes.weightKg === null) changes.weightMeasuredOn = null;
      if ('sportRank' in changes && (changes.sportRank == null || changes.sportRank === 'НЕТ')) changes.sportRankDate = null;
      projected.athletes = (projected.athletes || []).map(athlete => sameId(athlete.id, athleteId) ? { ...athlete, ...changes, pendingSync: true } : athlete);
    } else if (command.type === 'athlete.grade.record') {
      if (lookup(localIdFor(command.id)) !== null) continue;
      const { athleteId, grade, examDate, examiner, note } = command.payload;
      projected.athleteGrades = [...(projected.athleteGrades || []), {
        id: localIdFor(command.id), athleteId, grade, examDate, examiner: examiner ?? null, note: note ?? null,
        recordedBy: actor?.id ?? null, recordedByName: actor?.fullName ?? null, voided: false, pendingSync: true,
      }];
    } else if (command.type === 'athlete.grade.void') {
      projected.athleteGrades = (projected.athleteGrades || []).map(grade => sameId(grade.id, command.payload.gradeId)
        ? { ...grade, voided: true, voidReason: command.payload.reason ?? null, pendingSync: true } : grade);
    } else if (command.type === 'event.create') {
      if (lookup(localIdFor(command.id)) !== null) continue;
      const event: Entity = { ...command.payload, id: localIdFor(command.id), version: 0, pendingSync: true };
      projected.events = [...(projected.events || []), event];
    } else if (command.type === 'lesson.create') {
      const projectedId = typeof command.entityId === 'string' && command.entityId.startsWith('local:') ? command.entityId : localIdFor(command.id);
      if (lookup(projectedId) !== null) continue;
      const lesson: Entity = { ...command.payload, id: projectedId, kind: command.payload.athleteId ? 'individual' : 'group', version: 0, pendingSync: true };
      projected.lessons = [...(projected.lessons || []), lesson];
    } else if (command.type === 'event.entry.create') {
      const resolved = resolveReferences(command, lookup);
      const entry: Entity = { ...(resolved || command).payload, id: localIdFor(command.id), status: 'queued', pendingSync: true };
      projected.eventEntries = [...(projected.eventEntries || []), entry];
    } else if (command.type === 'event.entry.withdraw') {
      // 0.8.4: «Убрать из заявки» — the entry leaves the application, draw sheet and results at once.
      const entryId = command.payload.entryId ?? command.entityId;
      if (entryId == null) continue;
      projected.eventEntries = (projected.eventEntries || []).map(entry => sameId(entry.id, entryId) ? { ...entry, status: 'withdrawn', pendingSync: true } : entry);
    } else if (command.type === 'event.entry.guardianConfirm') {
      // 0.9.1: the coach confirms for the parent. A tournament entry becomes guardian_confirmed; a camp entry becomes
      // confirmed or waitlisted by the seats, which only the server knows, so its status stays until the sync.
      const entryId = command.payload.entryId ?? command.entityId;
      if (entryId == null) continue;
      projected.eventEntries = (projected.eventEntries || []).map(entry => {
        if (!sameId(entry.id, entryId)) return entry;
        const event = (projected.events || []).find(row => sameId(row.id, entry.eventId ?? entry.event_id));
        return String(event?.type ?? '') === 'camp' ? { ...entry, pendingSync: true } : { ...entry, status: 'guardian_confirmed', pendingSync: true };
      });
    } else if (command.type === 'event.entry.disciplines.set') {
      // Replaces the entry's discipline set at once (application list, draw-sheet checks); the snapshot replaces it after sync.
      const entryId = command.payload.entryId ?? command.entityId;
      if (entryId == null) continue;
      const list = Array.isArray(command.payload.disciplines) ? command.payload.disciplines as Array<Record<string, unknown>> : [];
      const others = (projected.entryDisciplines || []).filter(row => !sameId(row.entryId ?? row.entry_id, entryId));
      projected.entryDisciplines = [...others, ...list.map(item => ({
        id: `${entryId}:${item.discipline}`, entryId, discipline: item.discipline, weightCategory: item.weightCategory ?? null, categoryId: item.categoryId ?? null, pendingSync: true,
      }))];
      const judge = typeof command.payload.judge === 'boolean' ? { judge: command.payload.judge } : {};
      projected.eventEntries = (projected.eventEntries || []).map(entry => sameId(entry.id, entryId) ? { ...entry, ...judge, pendingSync: true } : entry);
    } else if (command.type === 'monthly.payment' || command.type === 'charge.settle') {
      // Money taken offline counts at once (card, payments tab, outstanding sum); the server's receipt replaces it after sync.
      const amount = Number(command.payload.amountKopecks);
      if (!Number.isSafeInteger(amount) || amount < 1) continue;
      const { athleteId, periodStart, pointId } = command.payload;
      const charge = command.type === 'charge.settle'
        ? (projected.charges || []).find(c => sameId(c.id, command.payload.chargeId))
        : (projected.charges || []).find(c => sameId(c.athleteId, athleteId) && c.kind === 'monthly_subscription' && c.status === 'open'
          && String(c.periodStart ?? '').slice(0, 7) === String(periodStart ?? '').slice(0, 7) && (pointId == null || sameId(c.pointId, pointId)));
      if (charge) projected.charges = (projected.charges || []).map(c => c === charge ? { ...c, paidKopecks: Number(c.paidKopecks || 0) + amount, pendingSync: true } : c);
      const settlement: Entity = {
        id: localIdFor(command.id), chargeId: charge?.id ?? null, athleteId: charge?.athleteId ?? athleteId ?? null,
        periodStart: charge?.periodStart ?? periodStart ?? null, amountKopecks: amount, method: command.payload.method,
        recordedBy: actor?.id ?? null, recordedByName: actor?.fullName ?? null, createdAt: null, voided: false, pendingSync: true,
      };
      projected.settlements = [...(projected.settlements || []), settlement];
    } else if (command.type === 'equipment.sale') {
      // Equipment sold offline shows at once as a paid equipment charge with the receipt of the seller.
      const amount = Number(command.payload.amountKopecks);
      if (!Number.isSafeInteger(amount) || amount < 1 || command.payload.athleteId == null) continue;
      const chargeId = localIdFor(command.id);
      const { athleteId, item, quantity, note, method, pointId } = command.payload;
      projected.charges = [...(projected.charges || []), {
        id: chargeId, athleteId, pointId: pointId ?? null, kind: 'equipment', source: 'sale', status: 'open', periodStart: null,
        amountKopecks: amount, paidKopecks: amount, priceSnapshot: { item, quantity: quantity ?? null, note: note ?? null }, pendingSync: true,
      }];
      projected.settlements = [...(projected.settlements || []), {
        id: chargeId, chargeId, athleteId, periodStart: null, amountKopecks: amount, method,
        recordedBy: actor?.id ?? null, recordedByName: actor?.fullName ?? null, createdAt: null, voided: false, pendingSync: true,
      }];
    } else if (command.type === 'event.application.sent') {
      // «Отправлено … на …» shows at once; the server's journal row replaces it after sync.
      if (command.payload.eventId == null || lookup(localIdFor(command.id)) !== null) continue;
      projected.eventApplicationSends = [...(projected.eventApplicationSends || []), projectedSend(command, localIdFor(command.id), actor?.fullName ?? null)];
    } else if (command.type === 'event.result.set' || command.type === 'event.result.clear') {
      // 0.7.0: the place shows at once on «Результаты» and in the athlete card; the server's row replaces it after sync.
      projected.performances = projectResult(projected, command).performances;
    } else if (command.type === 'consent.record' || command.type === 'consent.revoke' || command.type === 'athlete.anonymize') {
      // 0.8.0: the consent status and an anonymized card show at once; the server's rows replace them after sync.
      Object.assign(projected, projectConsentCommand(projected, command, localIdFor(command.id), actor));
    } else if (command.type === 'coach.group.set' || command.type === 'coach.club.set') {
      // 0.8.1: a coach assignment shows at once (group coaches, «Тренеры и доступ»); the snapshot replaces it after sync.
      projected.staffGrants = projectCoachCommand(projected, command);
    } else if (command.type === 'family.update') {
      // 0.8.5: new parent contacts show at once in the athlete card; '' clears a field (the e-mail).
      const familyId = command.payload.familyId ?? command.entityId;
      const changes = Object.fromEntries(FAMILY_KEYS.filter(key => key in command.payload).map(key => [key, command.payload[key] === '' ? null : command.payload[key]]));
      projected.families = (projected.families || []).map(family => sameId(family.id, familyId) ? { ...family, ...changes, pendingSync: true } : family);
    } else if (command.type === 'family.parents.set') {
      // 0.9.1: the whole parents list shows at once: parent #1 is the representative, the rest replace otherParents.
      const familyId = command.payload.familyId ?? command.entityId;
      const list = Array.isArray(command.payload.parents) ? command.payload.parents as Array<Record<string, unknown>> : [];
      if (!list.length) continue;
      const text = (value: unknown) => typeof value === 'string' ? value : '';
      const [first, ...others] = list;
      const changes = { representativeName: text(first.fullName), phone: text(first.phone), email: text(first.email) || null,
        otherParents: others.map(item => ({ fullName: text(item.fullName), phone: text(item.phone), email: text(item.email) || null })) };
      projected.families = (projected.families || []).map(family => sameId(family.id, familyId) ? { ...family, ...changes, pendingSync: true } : family);
    } else if (command.type === 'event.archive' || command.type === 'event.restore') {
      // 0.8.5: the tournament leaves (or comes back to) the list at once; the server's archivedAt replaces it after sync.
      projected.events = projectEventArchive(projected.events || [], command);
    } else if (command.type === 'charge.cancel') {
      // 0.8.5: a wrong bill stops being a debt at once (only unpaid bills are cancelled).
      const chargeId = command.payload.chargeId ?? command.entityId;
      projected.charges = (projected.charges || []).map(c => sameId(c.id, chargeId) ? { ...c, status: 'cancelled', cancelReason: command.payload.reason ?? null, pendingSync: true } : c);
    } else if (command.type === 'settlement.void') {
      const target = (projected.settlements || []).find(s => sameId(s.id, command.payload.settlementId));
      if (!target || target.voided === true) continue;
      projected.settlements = (projected.settlements || []).map(s => s === target ? { ...s, voided: true, voidReason: command.payload.reason ?? null, pendingSync: true } : s);
      // A voided equipment sale is cancelled as a whole on the server (no debt); a monthly charge becomes unpaid again.
      projected.charges = (projected.charges || []).map(c => sameId(c.id, target.chargeId)
        ? { ...c, paidKopecks: Math.max(0, Number(c.paidKopecks || 0) - Number(target.amountKopecks || 0)), ...(c.kind === 'equipment' ? { status: 'cancelled' } : {}), pendingSync: true } : c);
    }
  }
  return projected;
}

/**
 * Offline guess of the server's `conducted_substitute`: the conductor has no grant on the lesson's group and is not
 * a club leader assigned to that group's club. Uses the synced `staffGrants`; for the signed-in person (`self`)
 * also the role: a club leader sees a lesson only through a grant or an assignment to its club, and a coach only
 * through a grant. Federation admins normally have no grants, so their own marks count as a substitution.
 */
export function isSubstitute(collections: Collections, groupId: unknown, conductorId: unknown, self?: Staff): boolean {
  if (groupId == null || groupId === '') return true;
  const grants = collections.staffGrants || [];
  if (grants.some(grant => sameId(grant.staffId, conductorId) && sameId(grant.groupId, groupId))) return false;
  if (self?.role === 'club_leader') return false;
  if (self?.role === 'coach' && (self.groupIds || []).some(id => sameId(id, groupId))) return false;
  const groups = collections.groups || []; const points = collections.points || [];
  const clubOf = (id: unknown) => {
    const group = groups.find(item => sameId(item.id, id));
    const club = group?.clubId ?? points.find(point => sameId(point.id, group?.pointId))?.clubId;
    return club == null ? '' : String(club);
  };
  const club = clubOf(groupId);
  // Another staff member is recognised as the club's leader only through a grant row in the same club.
  const leadsClub = !!club && grants.some(grant => sameId(grant.staffId, conductorId) && grant.staffRole === 'club_leader' && clubOf(grant.groupId) === club);
  return !leadsClub;
}

export function resolveReferences(command: Command, lookup: (localId: string) => string | number | null): Command | null {
  let payload = command.payload;
  for (const field of ['eventId', 'lessonId'] as const) {
    const reference = payload[field];
    if (typeof reference !== 'string' || !reference.startsWith('local:')) continue;
    const resolved = lookup(reference);
    if (resolved === null) return null;
    payload = { ...payload, [field]: resolved };
  }
  if (command.type === 'lesson.conducted' && typeof command.payload.lessonId === 'string' && command.payload.lessonId.startsWith('local:') && command.baseVersion === 0)
    return { ...command, payload, entityId: payload.lessonId as string | number, baseVersion: 1 };
  return payload === command.payload ? command : { ...command, payload };
}
