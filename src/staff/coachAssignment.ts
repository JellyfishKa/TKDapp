import { isArchived } from '../archive';
import { Collections, Command, Entity, Role, asText, sameId } from '../types';

// 0.8.1 coach assignment (server: services/coachAssignments.js). Any active staff member — a coach, a club leader or a
// federation administrator, the person assigning included — is made a coach of groups or of a whole club. Stored as
// staff grants, so the group coach shows everywhere coaches are shown (staffGrants of the snapshot). Offline-capable
// commands: coach.group.set { staffId, groupId, coach } and coach.club.set { staffId, clubId, coach }; staffName and
// staffRole ride along only for the phone's own view until the sync.

export const COACH_COMMANDS = ['coach.group.set', 'coach.club.set'] as const;
export type CoachTarget = { id: string | number; fullName: string; role?: Role | string };
export type CommandDraft = { type: string; payload: Record<string, unknown> };

const display = (target: CoachTarget) => ({ staffName: target.fullName, staffRole: target.role ?? null });
export function coachGroupCommand(target: CoachTarget, groupId: string | number, coach: boolean): CommandDraft {
  return { type: 'coach.group.set', payload: { staffId: Number(target.id), groupId: Number(groupId), coach, ...display(target) } };
}
export function coachClubCommand(target: CoachTarget, clubId: string | number, coach: boolean): CommandDraft {
  return { type: 'coach.club.set', payload: { staffId: Number(target.id), clubId: Number(clubId), coach, ...display(target) } };
}

/**
 * 0.8.5 «Снять» a club leader from a club (administrator only): coach.club.set { staffId, clubId, assigned: false }
 * (no `coach` key, so projectCoachCommand leaves the coach grants alone). The phone keeps no club assignments of other
 * staff (they come with GET /staff), so nothing is projected: the row says «ждёт отправки» until the sync.
 */
export function leaderClubRemoval(target: CoachTarget, clubId: string | number): CommandDraft {
  return { type: 'coach.club.set', payload: { staffId: Number(target.id), clubId: Number(clubId), assigned: false, staffName: target.fullName } };
}
/** 0.8.5: the leader's removal from the club is saved on the phone and not sent yet. */
export function pendingLeaderRemoval(outbox: readonly Command[], staffId: unknown, clubId: unknown): boolean {
  return outbox.some(command => command.type === 'coach.club.set' && command.payload?.assigned === false
    && sameId(command.payload.staffId, staffId) && sameId(command.payload.clubId, clubId));
}

function clubOf(collections: Collections, group: Entity): string {
  const point = (collections.points || []).find(p => sameId(p.id, group.pointId));
  return asText(point?.clubId ?? group.clubId);
}
/** Groups of a club; `liveOnly`: neither the group nor its hall is archived (what coach.club.set grants). */
export function clubGroups(collections: Collections, clubId: unknown, liveOnly: boolean): Entity[] {
  const points = collections.points || [];
  return (collections.groups || []).filter(group => clubOf(collections, group) === asText(clubId)
    && (!liveOnly || (!isArchived(group) && !isArchived(points.find(p => sameId(p.id, group.pointId))))));
}
export function isGroupCoach(collections: Collections, staffId: unknown, groupId: unknown): boolean {
  return (collections.staffGrants || []).some(grant => sameId(grant.staffId, staffId) && sameId(grant.groupId, groupId));
}
/** How many live groups of the club the person coaches, of how many. */
export function clubCoachState(collections: Collections, staffId: unknown, clubId: unknown): { coached: number; total: number } {
  const groups = clubGroups(collections, clubId, true);
  return { coached: groups.filter(group => isGroupCoach(collections, staffId, group.id)).length, total: groups.length };
}

/** Offline view of a queued coach command: staffGrants with the assignment applied (the snapshot replaces it). */
export function projectCoachCommand(collections: Collections, command: Command): Entity[] {
  const grants = collections.staffGrants || [];
  const p = command.payload || {};
  if (p.staffId == null || typeof p.coach !== 'boolean') return grants;
  const groupIds = command.type === 'coach.group.set'
    ? (p.groupId == null ? [] : [asText(p.groupId)])
    : command.type === 'coach.club.set' ? clubGroups(collections, p.clubId, p.coach).map(group => asText(group.id)) : [];
  if (!groupIds.length) return grants;
  const touched = (grant: Entity) => sameId(grant.staffId, p.staffId) && groupIds.includes(asText(grant.groupId));
  if (!p.coach) return grants.filter(grant => !touched(grant));
  const existing = new Set(grants.filter(touched).map(grant => asText(grant.groupId)));
  const added = groupIds.filter(id => !existing.has(id)).map(groupId => ({
    id: `${asText(p.staffId)}:${groupId}`, staffId: p.staffId, groupId, staffName: p.staffName ?? null, staffRole: p.staffRole ?? null, pendingSync: true,
  }));
  return [...grants, ...added];
}
