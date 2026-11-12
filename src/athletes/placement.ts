import { isArchived } from '../archive';
import { Collections, Command, Entity, Role, asText, entityName, sameId } from '../types';

// 0.8.1: one definition of where an athlete trains, shared by «Кто в какой группе», «Не распределены», the athlete
// card and «Ведомость» (before, every screen had its own idea of «без группы» / «без зала»).
//
// - A PLACE is an active membership (`active !== false`) in a group that is not archived. Archiving a group keeps its
//   memberships on the server, so those are history, not a place. A group the phone does not know counts as live.
// - The HALL of an athlete is the explicit home hall (`homePointId`) when it is not archived, otherwise the hall of
//   the first live group.
// - «Без группы» = no place, the athlete is not trained elsewhere (`placedElsewhere`, sent to club leaders by 0.8.1
//   servers: an active membership in a live group outside the leader's clubs) and the viewer is not a coach (a coach
//   only gets the athletes of the coach's own groups; those without a place there LEFT the coach's groups).
// - «Без зала» = «без группы» and no hall.
// - 0.8.2: club leaders also get FORMER members of their groups by name only (only inactive membership rows, home
//   hall outside the leader's clubs). The server refuses any change to them, so they are 'former', not «без группы».

export type PlaceState = 'grouped' | 'unassigned' | 'elsewhere' | 'former';
/**
 * `candidates` (the «Распределить по группам» list only): athletes with no hall at all count as in every place, so
 * they can be put into a group of the chosen hall. 0.9.1: the «Спортсмены» list leaves them out of a hall / club
 * filter (they are in «Без группы»), otherwise the halls add up to more than everyone.
 */
export type PlaceFilter = { clubId?: string; pointId?: string; candidates?: boolean };

/** `memberRows`: athlete → has an active membership row (archived groups too); athletes without rows are absent. */
type Index = { byAthlete: Map<string, Entity[]>; memberRows: Map<string, boolean>; groups: Map<string, Entity>; points: Map<string, Entity> };
const indexes = new WeakMap<Collections, Index>();

/** Live memberships by athlete, groups and halls by id; built once per collections object (lists of 1000+ athletes). */
function indexOf(collections: Collections): Index {
  const cached = indexes.get(collections);
  if (cached) return cached;
  const groups = new Map((collections.groups || []).map(group => [asText(group.id), group] as const));
  const points = new Map((collections.points || []).map(point => [asText(point.id), point] as const));
  const byAthlete = new Map<string, Entity[]>(); const memberRows = new Map<string, boolean>();
  for (const membership of collections.memberships || []) {
    const key = asText(membership.athleteId);
    memberRows.set(key, memberRows.get(key) === true || membership.active !== false);
    if (membership.active === false || isArchived(groups.get(asText(membership.groupId)))) continue;
    const list = byAthlete.get(key);
    if (list) list.push(membership); else byAthlete.set(key, [membership]);
  }
  const index = { byAthlete, memberRows, groups, points };
  indexes.set(collections, index);
  return index;
}

/** Active memberships of the athlete in groups that are still in work. */
export function liveMemberships(collections: Collections, athleteId: unknown): Entity[] {
  return indexOf(collections).byAthlete.get(asText(athleteId)) || [];
}
/** Live groups of the athlete (a group unknown to the phone is left out of names, it still counts as a place). */
export function liveGroups(collections: Collections, athleteId: unknown): Entity[] {
  const { groups } = indexOf(collections);
  return liveMemberships(collections, athleteId).map(m => groups.get(asText(m.groupId))).filter((group): group is Entity => !!group);
}
/** Explicit home hall, only when it exists on the phone and is not archived. */
export function homeHall(collections: Collections, athlete: Entity | undefined): Entity | undefined {
  if (!athlete || athlete.homePointId == null || athlete.homePointId === '') return undefined;
  const point = indexOf(collections).points.get(asText(athlete.homePointId));
  return point && !isArchived(point) ? point : undefined;
}
/** Hall of the athlete: live home hall, otherwise the live hall of the first live group. */
export function athleteHall(collections: Collections, athlete: Entity | undefined): Entity | undefined {
  const home = homeHall(collections, athlete);
  if (home || !athlete) return home;
  const { points } = indexOf(collections);
  for (const group of liveGroups(collections, athlete.id)) {
    const point = points.get(asText(group.pointId));
    if (point && !isArchived(point)) return point;
  }
  return undefined;
}

export function placeState(collections: Collections, athlete: Entity, role?: Role | string): PlaceState {
  if (liveMemberships(collections, athlete.id).length) return 'grouped';
  if (role === 'coach') return 'former';
  if (athlete.placedElsewhere === true) return 'elsewhere';
  if (role === 'club_leader') {
    // The server's rule (allowedAthlete): no active membership in the leader's groups and no home hall of the leader's clubs.
    const { memberRows, points } = indexOf(collections);
    if (memberRows.get(asText(athlete.id)) === false && !points.has(asText(athlete.homePointId))) return 'former';
  }
  return 'unassigned';
}
export function isWithoutGroup(collections: Collections, athlete: Entity, role?: Role | string): boolean {
  return placeState(collections, athlete, role) === 'unassigned';
}
export function isWithoutHall(collections: Collections, athlete: Entity, role?: Role | string): boolean {
  return isWithoutGroup(collections, athlete, role) && !athleteHall(collections, athlete);
}

/**
 * Club / hall filter: athletes whose live groups or home hall are there; athletes with no hall at all only with
 * `candidates` (distribution). No filter → everyone.
 */
export function inPlace(collections: Collections, athlete: Entity, filter: PlaceFilter): boolean {
  if (!filter.clubId && !filter.pointId) return true;
  const { groups, points } = indexOf(collections);
  const halls = new Set<string>(); const clubs = new Set<string>();
  const home = homeHall(collections, athlete);
  if (home) { halls.add(asText(home.id)); clubs.add(asText(home.clubId)); }
  for (const membership of liveMemberships(collections, athlete.id)) {
    const group = groups.get(asText(membership.groupId));
    if (!group) continue;
    halls.add(asText(group.pointId));
    const club = points.get(asText(group.pointId))?.clubId ?? group.clubId;
    if (club != null) clubs.add(asText(club));
  }
  if (!halls.size) return filter.candidates === true;
  if (filter.pointId) return halls.has(asText(filter.pointId));
  return clubs.has(asText(filter.clubId));
}

/** Lower case, «ё» as «е», single spaces: «Семёнов» is found by «семенов». */
export function normalizeSearch(text: unknown): string {
  return asText(text).toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}
/** Every word of the query is somewhere in the name (any order: «Иванов Пётр» finds «Пётр Иванов»). */
export function nameMatches(athlete: Entity, query: string, extra: unknown[] = []): boolean {
  const words = normalizeSearch(query).split(' ').filter(Boolean);
  if (!words.length) return true;
  const haystack = normalizeSearch([entityName(athlete), athlete.fullName, athlete.lastName, athlete.firstName, athlete.patronymic, ...extra]
    .filter(value => value != null && value !== '').join(' '));
  return words.every(word => haystack.includes(word));
}

/** A selection that is no longer offered (archived after a sync, other club chosen) counts as «Все». */
export function offeredOrAll(items: readonly Entity[], id: string): string {
  return id && items.some(item => sameId(item.id, id)) ? id : '';
}

export type PendingAthlete = { commandId: string; name: string; pointId: string; groupId: string };
/**
 * New athletes added on this phone and not yet sent (athlete.create / family.create in the outbox). They get their
 * server id only after the sync, so they are listed apart and cannot be changed until then.
 * `applied` (AppData.applied): commands the server already applied are not «ждут отправки» (0.8.3).
 */
export function pendingNewAthletes(commands: readonly Command[], applied: readonly string[] = []): PendingAthlete[] {
  const result: PendingAthlete[] = [];
  for (const command of commands) {
    if ((command.type !== 'athlete.create' && command.type !== 'family.create') || applied.includes(command.id)) continue;
    const p = command.payload || {};
    const athletes = command.type === 'athlete.create' ? [p] : Array.isArray(p.athletes) ? p.athletes as Array<Record<string, unknown>> : [];
    athletes.forEach((athlete, index) => {
      const name = asText(athlete?.fullName).trim();
      if (name) result.push({ commandId: `${command.id}:${index}`, name, pointId: asText(p.pointId), groupId: asText(p.groupId) });
    });
  }
  return result.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}
