import { asText, sameId, type Collections, type Command, type Entity, type Role } from '../types';
import type { CommandDraft } from './athleteForm';

// 0.9.0 possible duplicates of an athlete: the `athleteDuplicates` snapshot collection (the server finds the pairs, services/athleteDuplicates.js)
// and the offline «Это разные люди». Pure: the screens only render what these functions return.

export type DuplicatePair = {
  /** `<low id>:<high id>`, as the server writes it. */
  id: string;
  ids: [string, string];
  names: [string, string];
  birthDate: string;
  /** The record came from the website (a payment contract), not from a coach. */
  website: [boolean, boolean];
  clubs: [string | null, string | null];
  canMerge: boolean;
  /** A merge of this pair waits for the administrator (a double payment). */
  review: { id: string; by: string | null; at: string | null } | null;
};

const orNull = (value: unknown): string | null => (value === null || value === undefined || value === '' ? null : asText(value));
const pairKey = (a: unknown, b: unknown) => [Number(a), Number(b)].sort((x, y) => x - y).join(':');

function toPair(row: Entity): DuplicatePair {
  return {
    id: asText(row.id), ids: [asText(row.athleteA), asText(row.athleteB)], names: [asText(row.nameA), asText(row.nameB)],
    birthDate: asText(row.birthDate), website: [row.websiteA === true, row.websiteB === true], clubs: [orNull(row.clubA), orNull(row.clubB)],
    canMerge: row.canMerge === true,
    review: row.reviewId === null || row.reviewId === undefined ? null : { id: asText(row.reviewId), by: orNull(row.reviewBy), at: orNull(row.reviewAt) },
  };
}

/** Pairs under review first, then by the first name. */
export function duplicatePairs(collections: Collections): DuplicatePair[] {
  return (collections.athleteDuplicates || []).map(toPair)
    .sort((a, b) => Number(Boolean(b.review)) - Number(Boolean(a.review)) || a.names[0].localeCompare(b.names[0], 'ru'));
}

export function pairsOfAthlete(collections: Collections, athleteId: unknown): DuplicatePair[] {
  return duplicatePairs(collections).filter(pair => pair.ids.some(id => sameId(id, athleteId)));
}

export function duplicateCounts(collections: Collections): { total: number; review: number } {
  const pairs = duplicatePairs(collections);
  return { total: pairs.length, review: pairs.filter(pair => pair.review).length };
}

/** The record of the pair that is not `athleteId`. */
export function otherSide(pair: DuplicatePair, athleteId: unknown): { id: string; name: string; website: boolean; club: string | null } {
  const index = sameId(pair.ids[0], athleteId) ? 1 : 0;
  return { id: pair.ids[index], name: pair.names[index], website: pair.website[index], club: pair.clubs[index] };
}

/**
 * «Это разные люди» hides the pair for everyone: the administrator, or who may merge it (not a leader who only sees
 * another club's record); a pair under review only the administrator. The server checks the same.
 */
export function canDismissPair(pair: DuplicatePair, role: Role | string): boolean {
  return role === 'federation_admin' || (pair.canMerge && !pair.review);
}

export function buildDuplicateDismiss(pair: DuplicatePair, role: Role | string): CommandDraft {
  if (pair.review && role !== 'federation_admin') return { ok: false, error: 'Объединение ждёт проверки администратора.' };
  if (!canDismissPair(pair, role)) return { ok: false, error: '«Это разные люди» отмечает тот, кто может объединить эти записи, или администратор федерации.' };
  return { ok: true, type: 'athleteDuplicate.dismiss', payload: { athleteIds: [Number(pair.ids[0]), Number(pair.ids[1])] } };
}

/** The dismissed pair leaves the list at once; the next snapshot confirms it. */
export function projectDuplicateCommand(collections: Collections, command: Command): Pick<Collections, 'athleteDuplicates'> {
  const ids = Array.isArray(command.payload?.athleteIds) ? command.payload.athleteIds as unknown[] : [];
  if (ids.length !== 2) return { athleteDuplicates: collections.athleteDuplicates || [] };
  const key = pairKey(ids[0], ids[1]);
  return { athleteDuplicates: (collections.athleteDuplicates || []).filter(row => asText(row.id) !== key) };
}
