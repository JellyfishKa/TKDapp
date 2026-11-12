// Federation tournaments (0.6.0): events with club_id NULL, visible to every staff member. Pure rules, unit-tested.
import { activeMemberships, athleteGroups, isFormerForCoach } from '../athletes/athleteStats';
import { live } from '../archive';
import { Collections, Entity, Role, Staff, asText, entityName, sameId } from '../types';
import { athleteClubIds, entryBlockReason } from './entryRules';
import { dateInputToIso } from '../ui/format';

export const FEDERATION_EVENT_LABEL = 'Турнир федерации';

/** A federation tournament has no club (clubId / club_id null or absent). */
export function isFederationEvent(event: Entity | undefined): boolean {
  if (!event) return false;
  const clubId = event.clubId ?? event.club_id;
  return clubId == null || clubId === '';
}

/** Who is asking: a bare role (enough for the edit rule) or the staff profile (the archive rule needs `id` and, when known, `clubIds`). */
export type StaffLike = { role: Role | string; id?: unknown; clubIds?: unknown };

/** Mirrors the server's canEditEvent (0.9.0; event.update, categories, organizer template): federation events only the administrator, club events every staff member. */
export function canEditEvent(staff: StaffLike | Role | string, event: Entity | undefined): boolean {
  const role = typeof staff === 'string' ? staff : staff.role;
  return role === 'federation_admin' || !isFederationEvent(event);
}

/**
 * Mirrors the server's canArchiveEvent (0.9.1; event.archive / event.restore): the administrator every event; a club
 * leader the events of his clubs (when the profile lists them; otherwise the server decides); a coach the club events he
 * created. A federation tournament only the administrator.
 */
export function canArchiveEvent(staff: StaffLike, event: Entity | undefined): boolean {
  if (staff.role === 'federation_admin') return true;
  if (!event || isFederationEvent(event)) return false;
  if (staff.role === 'club_leader') {
    const clubs = Array.isArray(staff.clubIds) ? staff.clubIds.map(asText).filter(Boolean) : [];
    return !clubs.length || clubs.includes(asText(event.clubId ?? event.club_id));
  }
  const creator = event.createdBy ?? event.created_by;
  return staff.role === 'coach' && creator != null && staff.id != null && sameId(creator, staff.id);
}

/** Clubs of the signed-in leader: `clubIds` when the profile carries them, otherwise the clubs the server sent. */
export function ownClubIds(collections: Collections, staff: Pick<Staff, 'role'> & { clubIds?: unknown }): string[] {
  if (Array.isArray(staff.clubIds) && staff.clubIds.length) return staff.clubIds.map(asText).filter(Boolean);
  return live(collections.clubs).map(club => asText(club.id));
}

/**
 * Clubs a leader reaches an athlete through (server 0.8.3): the clubs of the active groups; the home hall's club only
 * when the athlete has no active membership anywhere.
 */
export function leaderAthleteClubIds(collections: Collections, athleteId: unknown): string[] {
  if (!activeMemberships(collections, athleteId).length) return athleteClubIds(collections, athleteId);
  return [...new Set(athleteGroups(collections, athleteId).map(place => asText(place.club?.id ?? place.point?.clubId ?? place.group.clubId)).filter(Boolean))];
}

/**
 * Athletes that can be added to the event's application (active and not anonymized, not entered yet). In a federation
 * tournament: coach → active members of his groups; leader → athletes of his clubs (active group, or home hall when
 * the athlete is in no group); admin → anyone.
 * Club events keep the old list (every active athlete the phone has), except a coach's former athletes.
 */
export function entryCandidates(collections: Collections, staff: Pick<Staff, 'role' | 'groupIds'> & { id?: unknown; clubIds?: unknown }, event: Entity | undefined): Entity[] {
  if (!event) return [];
  // 0.8.4: an athlete taken out of the application («Убрать из заявки») can be added again (the server revives the entry).
  const entered = new Set((collections.eventEntries || []).filter(entry => sameId(entry.eventId ?? entry.event_id, event.id) && asText(entry.status) !== 'withdrawn')
    .map(entry => asText(entry.athleteId ?? entry.athlete_id)));
  const active = (collections.athletes || []).filter(athlete => entryBlockReason(athlete) === null && !entered.has(asText(athlete.id)));
  // A coach's former athletes (names kept for attendance history) are refused by the server (canAccessEventAthlete).
  if (!isFederationEvent(event)) return staff.role === 'coach' ? active.filter(athlete => !isFormerForCoach(collections, athlete, staff.role)) : active;
  if (staff.role === 'federation_admin') return active;
  if (staff.role === 'coach') {
    const groups = new Set([
      ...(staff.groupIds || []).map(asText),
      ...(collections.staffGrants || []).filter(grant => staff.id != null && sameId(grant.staffId ?? grant.staff_id, staff.id) && (grant.groupId ?? grant.group_id) != null).map(grant => asText(grant.groupId ?? grant.group_id)),
    ]);
    return active.filter(athlete => activeMemberships(collections, athlete.id).some(membership => groups.has(asText(membership.groupId))));
  }
  const clubs = new Set(ownClubIds(collections, staff));
  return active.filter(athlete => leaderAthleteClubIds(collections, athlete.id).some(clubId => clubs.has(clubId)));
}

export type EventCreateInput = {
  form: 'competition' | 'camp'; role: Role | string;
  /** Admin's choice for a competition: 'federation' (default) or a club id. */
  scope: string;
  /** The club the form would use (leaders: their club). */
  defaultClubId: unknown;
  title: string; startsOn: string; endsOn: string; location: string; capacity?: number;
};
/** Server limits of the event text fields (0.8.3). */
export const EVENT_LOCATION_MAX = 500;
export const EVENT_ORGANIZER_MAX = 500;
export const EVENT_DESCRIPTION_MAX = 10000;

export type EventCreateResult = { ok: true; payload: Record<string, unknown> } | { ok: false; error: string };

/** `event.create` payload: an admin's competition defaults to the whole federation (no clubId); camps always need a club; leaders always send theirs. */
export function buildEventCreate(input: EventCreateInput): EventCreateResult {
  const admin = input.role === 'federation_admin';
  if (input.location.length > EVENT_LOCATION_MAX) return { ok: false, error: `Место проведения: не больше ${EVENT_LOCATION_MAX} символов.` };
  const federation = admin && input.form === 'competition' && (input.scope === 'federation' || input.scope === '');
  const clubId = admin && input.scope && input.scope !== 'federation' ? input.scope : input.defaultClubId;
  if (!federation && (clubId == null || clubId === '')) return { ok: false, error: input.form === 'camp' ? 'Сборы проводит клуб: выберите клуб.' : 'Выберите клуб.' };
  return { ok: true, payload: {
    type: input.form, ...(federation ? {} : { clubId }), title: input.title, startsOn: input.startsOn, endsOn: input.endsOn, location: input.location,
    ...(input.form === 'camp' ? { capacity: input.capacity } : {}),
  } };
}

/** Line under the event title: «Турнир федерации» or the club's name. */
export function eventOwnerLine(collections: Collections, event: Entity | undefined): string {
  if (!event) return '';
  if (isFederationEvent(event)) return FEDERATION_EVENT_LABEL;
  const club = (collections.clubs || []).find(row => sameId(row.id, event.clubId ?? event.club_id));
  return club ? `Клуб: ${entityName(club)}` : '';
}

export type ClubOption = { id: string; name: string };
export type SendClubChoice = {
  /** Club chips to show (empty = nothing to choose). */
  options: ClubOption[];
  /** clubId for `event.application.sent`; null = omitted. */
  clubId: string | null;
  /** ?clubId= of the draw sheet; null = the whole sheet the server lets this person see. */
  sheetClubId: string | null;
  /** Must pick a chip before sending. */
  needsChoice: boolean;
};

/**
 * Which club a club-level «Отправить организатору» is for.
 * Federation tournament: a leader with one club may omit clubId (his club is used when known); a leader with several
 * clubs or the administrator must pass one (chips; a single option is picked automatically).
 * Club event: as in 0.5.0 — chips only when the application has several clubs; a leader's only club otherwise.
 */
export function sendClubChoice(input: { role: Role | string; event: Entity | undefined; applicationClubs: ClubOption[]; ownClubs: ClubOption[]; chosen: string }): SendClubChoice {
  const pick = (options: ClubOption[], required: boolean): SendClubChoice => {
    const single = options.length === 1 ? options[0].id : null;
    const chosen = options.find(option => option.id === input.chosen)?.id ?? single;
    return { options: options.length > 1 ? options : [], clubId: chosen, sheetClubId: chosen, needsChoice: required && !chosen };
  };
  if (isFederationEvent(input.event)) {
    if (input.role === 'federation_admin') return pick(input.applicationClubs, true);
    if (input.ownClubs.length <= 1) return { options: [], clubId: input.ownClubs[0]?.id ?? null, sheetClubId: null, needsChoice: false };
    const own = new Set(input.ownClubs.map(club => club.id));
    const withAthletes = input.applicationClubs.filter(club => own.has(club.id));
    return pick(withAthletes.length ? withAthletes : input.ownClubs, true);
  }
  if (input.applicationClubs.length) return pick(input.applicationClubs, input.applicationClubs.length > 1);
  return { options: [], clubId: input.ownClubs.length === 1 ? input.ownClubs[0].id : null, sheetClubId: null, needsChoice: false };
}

export type EventDatesResult = { ok: true; changes: { startsOn?: string; endsOn?: string } } | { ok: false; error: string };
/**
 * 0.8.4 dates of `event.update` from the form's «ДД.ММ.ГГГГ» inputs: the start is required, an empty end means a
 * one-day tournament (end = start), the end is not before the start. Only changed dates are sent, so an edit of
 * other fields never touches them.
 */
export function eventDatesUpdate(event: Entity, startInput: string, endInput: string): EventDatesResult {
  const startsOn = dateInputToIso(startInput);
  const endsOn = dateInputToIso(endInput);
  // An event without dates (and both fields left empty) still saves its other fields.
  if (!startsOn && !asText(startInput).trim() && !asText(endInput).trim() && !(event.startsOn ?? event.starts_on)) return { ok: true, changes: {} };
  if (!startsOn) return { ok: false, error: 'Укажите дату начала турнира: ДД.ММ.ГГГГ, например 25.10.2026.' };
  if (endsOn === null) return { ok: false, error: 'Проверьте дату окончания: ДД.ММ.ГГГГ, например 26.10.2026.' };
  const end = endsOn || startsOn;
  if (end < startsOn) return { ok: false, error: 'Турнир не может закончиться раньше, чем начался: проверьте даты.' };
  const day = (value: unknown) => /^\d{4}-\d{2}-\d{2}/.exec(asText(value))?.[0] || '';
  const changes: { startsOn?: string; endsOn?: string } = {};
  if (startsOn !== day(event.startsOn ?? event.starts_on)) changes.startsOn = startsOn;
  if (end !== day(event.endsOn ?? event.ends_on)) changes.endsOn = end;
  return { ok: true, changes };
}
