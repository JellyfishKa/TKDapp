import { Entity, asText, entityName, sameId } from '../types';
import { athleteGroups } from '../athletes/athleteStats';
import { athleteHall, homeHall, nameMatches, placeState } from '../athletes/placement';
import { isArchived } from '../archive';
import type { Role } from '../types';
import { Completeness, RequiredKey, RegisterCollections, ageOn, completeness, currentGrade, field, fioOf, isDan, sexOf } from './profileRules';
import { ConsentStatus, consentState, localDay } from '../consents/consentRules';

// Pure list logic of the «Ведомость» screen: one entry per athlete with place, grade and gaps; filters and counts.

export type RegisterEntry = {
  athlete: Entity; id: string; fio: string; age: number | null; grade: string; check: Completeness;
  clubIds: string[]; pointIds: string[]; groupIds: string[]; place: string;
  /** 0.8.0: consent to the processing of personal data (152-ФЗ). */
  consent: ConsentStatus;
};
export type MissingFilter = 'all' | 'incomplete' | 'complete' | RequiredKey;
export type RegisterFilters = {
  search?: string; clubId?: string; pointId?: string; groupId?: string;
  missing?: MissingFilter;
  /** 'all' | 'none' (no grade) | 'gup' | 'dan' | exact grade («7 гуп»). */
  grade?: string;
  /** 'all' | 'none' (not filled) | exact rank («КМС»). */
  rank?: string;
  sex?: 'all' | 'm' | 'f' | 'none';
  ageFrom?: number | null; ageTo?: number | null;
  includeInactive?: boolean;
  /** Only athletes without a valid consent («нет согласия»: none or revoked). */
  noConsent?: boolean;
};
export const lacksConsent = (entry: RegisterEntry) => entry.consent === 'none' || entry.consent === 'revoked';

/**
 * 0.8.1: places by the shared rule (../athletes/placement): live groups and the live home hall; archived groups and
 * halls are history and no longer match the club / hall / group filters. Athletes kept only for history (a coach's
 * former members, a club leader's athletes who now train in another club) are not in the register.
 */
export function registerEntries(collections: RegisterCollections, today: Date = new Date(), role?: Role): RegisterEntry[] {
  return (collections.athletes || []).filter(athlete => {
    const state = placeState(collections, athlete, role);
    return state !== 'former' && state !== 'elsewhere';
  }).map(athlete => {
    const groups = athleteGroups(collections, athlete.id).filter(item => !isArchived(item.group));
    const home = homeHall(collections, athlete);
    const homeClub = home ? (collections.clubs || []).find(club => sameId(club.id, home.clubId)) : undefined;
    const pointIds = [...new Set([home?.id, ...groups.map(place => place.point?.id ?? place.group.pointId)].filter(value => value != null && value !== '').map(asText))];
    const clubIds = [...new Set([homeClub?.id ?? home?.clubId, ...groups.map(place => place.club?.id)].filter(value => value != null && value !== '').map(asText))];
    const grade = currentGrade(collections, athlete.id);
    const hall = athleteHall(collections, athlete);
    const place = groups.length ? groups.map(item => entityName(item.group)).join(', ') : hall ? entityName(hall) : 'без зала';
    return { athlete, id: asText(athlete.id), fio: fioOf(athlete) || entityName(athlete), age: ageOn(field(athlete, 'birthDate'), today), grade,
      check: completeness(athlete, grade), clubIds, pointIds, groupIds: groups.map(item => asText(item.group.id)), place,
      consent: consentState(collections, athlete.id, localDay(today)).status };
  }).sort((a, b) => a.fio.localeCompare(b.fio, 'ru'));
}

export function filterRegister(entries: readonly RegisterEntry[], f: RegisterFilters): RegisterEntry[] {
  const search = (f.search || '').trim().toLowerCase();
  return entries.filter(entry => {
    const a = entry.athlete;
    if (!f.includeInactive && a.status === 'inactive') return false;
    if (search && !nameMatches(a, search, [entry.fio, field(a, 'sportsPassportNo')])) return false;
    if (f.clubId && !entry.clubIds.includes(f.clubId)) return false;
    if (f.pointId && !entry.pointIds.includes(f.pointId)) return false;
    if (f.groupId && !entry.groupIds.some(id => sameId(id, f.groupId))) return false;
    const missing = f.missing || 'all';
    if (missing === 'incomplete' && entry.check.complete) return false;
    if (missing === 'complete' && !entry.check.complete) return false;
    if (missing !== 'all' && missing !== 'incomplete' && missing !== 'complete' && !entry.check.missing.includes(missing)) return false;
    const grade = f.grade || 'all';
    if (grade === 'none' ? !!entry.grade : grade === 'gup' ? !entry.grade || isDan(entry.grade) : grade === 'dan' ? !isDan(entry.grade) : grade !== 'all' && entry.grade !== grade) return false;
    const rank = f.rank || 'all';
    if (rank !== 'all' && (rank === 'none' ? !!field(a, 'sportRank') : field(a, 'sportRank') !== rank)) return false;
    const sex = f.sex || 'all';
    if (sex !== 'all' && (sex === 'none' ? sexOf(a) !== null : sexOf(a) !== sex)) return false;
    if (f.ageFrom != null && (entry.age === null || entry.age < f.ageFrom)) return false;
    if (f.ageTo != null && (entry.age === null || entry.age > f.ageTo)) return false;
    if (f.noConsent && !lacksConsent(entry)) return false;
    return true;
  });
}

/** Counts for the header: shown, complete, incomplete, and how many lack each required field. */
export function registerCounts(entries: readonly RegisterEntry[]) {
  const byField = {} as Record<RequiredKey, number>;
  for (const entry of entries) for (const key of entry.check.missing) byField[key] = (byField[key] || 0) + 1;
  const incomplete = entries.filter(entry => !entry.check.complete).length;
  return { total: entries.length, complete: entries.length - incomplete, incomplete, byField, noConsent: entries.filter(lacksConsent).length };
}
