import type { CommandDraft } from '../athletes/athleteForm';
import { activeMemberships } from '../athletes/athleteStats';
import { EVENT_ARCHIVED_TEXT, isEventArchived, live } from '../archive';
import { parentLinkCount } from '../parents/parentBot';
import { asText, Collections, Command, Entity, entityName, Role, sameId, Staff } from '../types';
import { deadlinePassed, entryBlockReason } from './entryRules';
import { isFederationEvent } from './federationEvents';

// 0.9.0 «Пригласить группы» (TKDsite services/parentBot/trips.js, trip.inviteGroups { eventId, groupIds }): every
// training member of the groups without an entry of the event gets one, and the parents get the VK invitation with
// «Участвуем». An unconfirmed child drops out at the deadline (`withdrawn`, withdrawnReason 'deadline').

const MAX_GROUPS = 20;
const byName = (a: Entity, b: Entity) => entityName(a).localeCompare(entityName(b), 'ru');
const entryEventId = (entry: Entity) => entry.eventId ?? entry.event_id;
const entryAthleteId = (entry: Entity) => entry.athleteId ?? entry.athlete_id;

/** The club of a group: its own clubId, else the club of its hall. */
function groupClubId(collections: Collections, group: Entity): string {
  const point = (collections.points || []).find(row => sameId(row.id, group.pointId ?? group.point_id));
  return asText(group.clubId ?? group.club_id ?? point?.clubId ?? point?.club_id);
}

/**
 * Groups the staff member may invite: live visible groups (a coach his own: `groupIds` and his synced `staffGrants`, as
 * entryCandidates), for a club event only its club's, by name.
 */
export function inviteGroupChoices(collections: Collections, staff: Staff, event: Entity): Entity[] {
  let groups = live(collections.groups);
  if (staff.role === 'coach') {
    const own = new Set([...(staff.groupIds || []).map(asText),
      ...(collections.staffGrants || []).filter(grant => sameId(grant.staffId ?? grant.staff_id, staff.id) && (grant.groupId ?? grant.group_id) != null)
        .map(grant => asText(grant.groupId ?? grant.group_id))]);
    groups = groups.filter(group => own.has(asText(group.id)));
  }
  if (!isFederationEvent(event)) groups = groups.filter(group => sameId(groupClubId(collections, group), event.clubId ?? event.club_id));
  return [...groups].sort(byName);
}

/** Who the groups bring (active members who train, by name) and how many of them already have an entry in any status. */
export function inviteGroupsPreview(collections: Collections, event: Entity, groupIds: string[]): { invite: Entity[]; already: number } {
  const groups = new Set(groupIds.map(asText));
  const entered = new Set((collections.eventEntries || []).filter(entry => sameId(entryEventId(entry), event.id)).map(entry => asText(entryAthleteId(entry))));
  const members = (collections.athletes || []).filter(athlete => entryBlockReason(athlete) === null
    && activeMemberships(collections, athlete.id).some(membership => groups.has(asText(membership.groupId))));
  const invite = members.filter(athlete => !entered.has(asText(athlete.id))).sort(byName);
  return { invite, already: members.length - invite.length };
}

/** trip.inviteGroups for the chosen groups, or why not. */
export function buildTripInvite(collections: Collections, role: Role | string, event: Entity, groupIds: string[], now: Date = new Date()): CommandDraft {
  if (isEventArchived(event)) return { ok: false, error: EVENT_ARCHIVED_TEXT };
  if (asText(event.id).startsWith('local:')) return { ok: false, error: 'Турнир ещё не отправлен на сервер. Дождитесь отправки и повторите.' };
  if (role !== 'federation_admin' && deadlinePassed(event, now)) return { ok: false, error: 'Срок подачи заявок истёк. Пригласить группы может только администратор федерации.' };
  if (!groupIds.length) return { ok: false, error: 'Выберите группы.' };
  if (groupIds.length > MAX_GROUPS) return { ok: false, error: `Не больше ${MAX_GROUPS} групп за раз.` };
  if (!inviteGroupsPreview(collections, event, groupIds).invite.length) return { ok: false, error: 'Все спортсмены этих групп уже в заявке.' };
  return { ok: true, type: 'trip.inviteGroups', payload: { eventId: Number(event.id), groupIds: groupIds.map(Number) } };
}

/** A queued group invitation shows its athletes at once as entries waiting to be sent (ids '<localId>:<athleteId>'). */
export function projectTripInvite(collections: Collections, command: Command, localId: string): Pick<Collections, 'eventEntries'> {
  const rows = collections.eventEntries || [];
  const event = (collections.events || []).find(row => sameId(row.id, command.payload.eventId));
  const groupIds = Array.isArray(command.payload.groupIds) ? command.payload.groupIds.map(asText) : [];
  if (!event) return { eventEntries: rows };
  const queued = inviteGroupsPreview(collections, event, groupIds).invite.map(athlete => ({
    id: `${localId}:${asText(athlete.id)}`, eventId: command.payload.eventId, athleteId: athlete.id, status: 'queued', pendingSync: true }));
  return { eventEntries: [...rows, ...queued] };
}

/** The question before a group invitation; the same wording for any number. */
export const inviteConfirmTitle = (count: number) => `Пригласить спортсменов: ${count}?`;

/** Entries of the event still in the application (a withdrawn one shows only under «Сняты по сроку» or nowhere). */
export function activeEntries(collections: Collections, eventId: unknown): Entity[] {
  return (collections.eventEntries || []).filter(entry => sameId(entryEventId(entry), eventId) && asText(entry.status) !== 'withdrawn');
}

/** Entries of the event taken out at the deadline because no parent confirmed. */
export function deadlineDrops(collections: Collections, eventId: unknown): Entity[] {
  return (collections.eventEntries || []).filter(entry => sameId(entryEventId(entry), eventId) && asText(entry.status) === 'withdrawn'
    && asText(entry.withdrawnReason ?? entry.withdrawn_reason) === 'deadline');
}

/** A parent of the athlete's family is connected to the VK bot. */
export function parentsLinked(collections: Collections, athleteId: unknown): boolean {
  const athlete = (collections.athletes || []).find(row => sameId(row.id, athleteId));
  return !!athlete && asText(athlete.familyId ?? athlete.family_id) !== '' && parentLinkCount(collections, athlete.familyId ?? athlete.family_id) > 0;
}
