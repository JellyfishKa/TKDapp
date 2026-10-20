import { athleteStatus, isFormerForCoach } from './athletes/athleteStats';
import { Collections, Entity, Role, asText, sameId } from './types';
import { live } from './archive';

/** Club / hall / group chips of «Кто в какой группе»: archived ones are left out, halls and groups narrowed by the choice above. */
export function trainingPlaces(collections: Collections, clubId: string, pointId: string): { clubs: Entity[]; points: Entity[]; groups: Entity[] } {
  const clubs = live(collections.clubs); const points = live(collections.points).filter(p => !clubId || sameId(p.clubId, clubId));
  const groups = live(collections.groups).filter(g => (!clubId || sameId(g.clubId, clubId) || points.some(p => sameId(p.id, g.pointId))) && (!pointId || sameId(g.pointId, pointId)));
  return { clubs, points, groups };
}

/**
 * Athletes for group distribution. Athletes marked «не занимается» are hidden unless `includeInactive`
 * (their card stays reachable through that toggle). «Без группы» follows `unassignedAthletes`: no active membership.
 */
export function trainingAthletes(collections: Collections, search: string, groupId: string, unassigned: boolean, includeInactive = false, role?: Role): Entity[] {
  const memberships = collections.memberships || [];
  const query = search.trim().toLocaleLowerCase('ru');
  return (collections.athletes || []).filter(athlete => {
    const active = memberships.filter(m => sameId(m.athleteId, athlete.id) && m.active !== false);
    // Coaches: athletes who left their groups are listed separately (formerAthletes), never as «без группы».
    if (role === 'coach' && active.length === 0) return false;
    return (includeInactive || athleteStatus(athlete) === 'active')
      && matchesName(athlete, query)
      && (!unassigned || active.length === 0) && (!groupId || active.some(m => sameId(m.groupId, groupId)));
  });
}
function matchesName(athlete: Entity, query: string): boolean {
  return !query || asText(athlete.fullName || athlete.full_name || athlete.name).toLocaleLowerCase('ru').includes(query);
}
/**
 * Coach view: athletes who are no longer in any of the coach's groups (the server keeps their names for the
 * attendance history). Shown in a collapsed «Ушли из ваших групп» list. Empty for other roles.
 */
export function formerAthletes(collections: Collections, role: Role | undefined, search = ''): Entity[] {
  if (role !== 'coach') return [];
  const query = search.trim().toLocaleLowerCase('ru');
  return (collections.athletes || []).filter(athlete => isFormerForCoach(collections, athlete, role) && matchesName(athlete, query))
    .sort((a, b) => asText(a.fullName || a.name).localeCompare(asText(b.fullName || b.name), 'ru'));
}
/** Group roster without athletes marked «не занимается», except those marked on the lesson (history stays visible). */
export function activeRoster(groupRoster: Entity[], keep: (athlete: Entity) => boolean = () => false): Entity[] {
  return groupRoster.filter(athlete => athleteStatus(athlete) === 'active' || keep(athlete));
}
export function lessonRoster(lesson: Entity | undefined, athletes: Entity[], groupRoster: Entity[]): Entity[] {
  return lesson?.athleteId ? athletes.filter(a => sameId(a.id, lesson.athleteId)) : groupRoster;
}
export function eligibleIndividualAthlete(athleteId: string, groupRoster: Entity[]): boolean {
  return !!athleteId && groupRoster.some(athlete => sameId(athlete.id, athleteId));
}

/** Staff row as returned by `fetchStaff` (only id and fullName are required). */
export type StaffOption = { id: number | string; fullName: string; role?: string; active?: boolean; clubIds?: Array<number | string>; groupIds?: Array<number | string> };
export type SubstituteCandidate = { id: string; name: string };
const coachRoles = ['coach', 'club_leader'];

/**
 * Who may be marked as the coach who conducted `lesson` instead of the current user: active coaches and club leaders
 * linked to the lesson's club. Uses synced `staffGrants` and, when given, a staff list loaded online.
 * Staff rows without any club/group links are kept (older servers do not send them); the server checks the link.
 */
export function substituteCandidates(collections: Collections, lesson: Entity, selfId: unknown, loaded: StaffOption[] = []): SubstituteCandidate[] {
  const groups = collections.groups || []; const points = collections.points || [];
  const clubOf = (group: Entity | undefined) => group?.clubId ?? points.find(p => sameId(p.id, group?.pointId))?.clubId;
  const clubId = clubOf(groups.find(g => sameId(g.id, lesson.groupId)));
  const clubGroupIds = clubId == null ? [asText(lesson.groupId)] : groups.filter(g => sameId(clubOf(g), clubId)).map(g => asText(g.id));
  const byId = new Map<string, SubstituteCandidate>();
  const add = (id: unknown, name: unknown) => {
    const key = asText(id);
    if (!key || sameId(id, selfId) || byId.has(key)) return;
    byId.set(key, { id: key, name: asText(name).trim() || `Тренер № ${key}` });
  };
  for (const grant of collections.staffGrants || []) {
    if (grant.staffId == null || !clubGroupIds.includes(asText(grant.groupId))) continue;
    if (grant.staffRole != null && !coachRoles.includes(asText(grant.staffRole))) continue;
    add(grant.staffId, grant.staffName);
  }
  for (const member of loaded) {
    if (member.active === false || (member.role != null && !coachRoles.includes(member.role))) continue;
    const clubs = member.clubIds || []; const memberGroups = member.groupIds || [];
    const linked = (!clubs.length && !memberGroups.length) || (clubId != null && clubs.some(id => sameId(id, clubId))) || memberGroups.some(id => clubGroupIds.includes(asText(id)));
    if (linked) add(member.id, member.fullName);
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}
