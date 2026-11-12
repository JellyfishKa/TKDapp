import { athleteStatus } from './athletes/athleteStats';
import { PlaceFilter, inPlace, liveMemberships, nameMatches, placeState } from './athletes/placement';
import { Collections, Entity, Role, asText, sameId } from './types';
import { live } from './archive';

/** Club / hall / group chips of «Кто в какой группе»: archived ones are left out, halls and groups narrowed by the choice above. */
export function trainingPlaces(collections: Collections, clubId: string, pointId: string): { clubs: Entity[]; points: Entity[]; groups: Entity[] } {
  const clubs = live(collections.clubs); const points = live(collections.points).filter(p => !clubId || sameId(p.clubId, clubId));
  const groups = live(collections.groups).filter(g => (!clubId || sameId(g.clubId, clubId) || points.some(p => sameId(p.id, g.pointId))) && (!pointId || sameId(g.pointId, pointId)));
  return { clubs, points, groups };
}

/**
 * Athletes of «Спортсмены» and «Распределить по группам» (rules: ./athletes/placement). Athletes marked «не занимается»
 * are hidden unless `includeInactive`. `groupId` lists only the group's members (any role; the place is not checked);
 * otherwise the club / hall filter keeps athletes of that place (with `place.candidates`, distribution only, also
 * athletes with no hall yet). «Без группы» = isWithoutGroup.
 * Athletes who left a coach's groups or train in another club are never here (see formerAthletes).
 */
export function trainingAthletes(collections: Collections, search: string, groupId: string, unassigned: boolean, includeInactive = false, role?: Role, place: PlaceFilter = {}): Entity[] {
  return (collections.athletes || []).filter(athlete => {
    const state = placeState(collections, athlete, role);
    if (state === 'former' || state === 'elsewhere') return false;
    if (!includeInactive && athleteStatus(athlete) !== 'active') return false;
    if (!nameMatches(athlete, search)) return false;
    if (unassigned && state !== 'unassigned') return false;
    if (groupId) return liveMemberships(collections, athlete.id).some(m => sameId(m.groupId, groupId));
    return inPlace(collections, athlete, place);
  });
}
/**
 * Athletes kept on the phone only for history, listed apart in a collapsed block: for a coach those who left the
 * coach's groups (attendance history of the coach's lessons); for a club leader (0.8.1 servers) those who now train
 * in a group of another club.
 */
export function formerAthletes(collections: Collections, role: Role | undefined, search = ''): Entity[] {
  return (collections.athletes || []).filter(athlete => {
    const state = placeState(collections, athlete, role);
    return (state === 'former' || state === 'elsewhere') && nameMatches(athlete, search);
  }).sort((a, b) => asText(a.fullName || a.name).localeCompare(asText(b.fullName || b.name), 'ru'));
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
 * linked to the lesson's club, and (0.8.1) administrators assigned as coaches in that club. Uses synced `staffGrants` and, when given, a staff list loaded online.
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
  // 0.8.1: a federation administrator assigned as a coach (a grant in the club) may conduct lessons as well.
  for (const grant of collections.staffGrants || []) {
    if (grant.staffId == null || !clubGroupIds.includes(asText(grant.groupId))) continue;
    if (grant.staffRole != null && !coachRoles.includes(asText(grant.staffRole)) && grant.staffRole !== 'federation_admin') continue;
    add(grant.staffId, grant.staffName);
  }
  for (const member of loaded) {
    const admin = member.role === 'federation_admin';
    if (member.active === false || (member.role != null && !coachRoles.includes(member.role) && !admin)) continue;
    const clubs = member.clubIds || []; const memberGroups = member.groupIds || [];
    // An administrator counts only with a link to the club (as a coach); older servers send no links for anyone.
    const linked = (!admin && !clubs.length && !memberGroups.length) || (clubId != null && clubs.some(id => sameId(id, clubId))) || memberGroups.some(id => clubGroupIds.includes(asText(id)));
    if (linked) add(member.id, member.fullName);
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}
