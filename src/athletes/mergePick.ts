import { Collections, Entity, Role, asText, entityName, sameId } from '../types';
import { date } from '../ui/format';
import { isAnonymized } from '../consents/consentRules';
import { liveGroups, nameMatches } from './placement';

// 0.9.1 «Объединить с другой записью»: the administrator picks the second record by hand, for two records of one child
// that the duplicate hint never pairs (other spelling, other birth date). Pure logic; MergePickScreen only draws it.

export const MERGE_PICK_LIMIT = 50;

export type MergeCandidate = { id: string; name: string; birth: string; groups: string };

/** The server lets only the federation administrator merge any two records. */
export const canMergeManually = (role: Role) => role === 'federation_admin';

/** `<smaller id>:<larger id>` by number, as the server writes the pair and AthleteMergeScreen reads it; null for a non-numeric id (local records). */
export function mergePairId(a: unknown, b: unknown): string | null {
  const ids = [Number(a), Number(b)];
  return ids.every(id => Number.isInteger(id) && id > 0) ? ids.sort((x, y) => x - y).join(':') : null;
}

/** Records on the phone only (local id, waiting to be sent) do not exist on the server yet and cannot be merged. */
const notOnServer = (athlete: Entity) => athlete.pendingSync === true || asText(athlete.id).startsWith('local:');

/** Everyone except the athlete itself, anonymized and unsent records, filtered by name words, sorted by name. */
export function mergeCandidates(collections: Collections, athleteId: unknown, query: string): { rows: MergeCandidate[]; more: number } {
  const all = (collections.athletes || [])
    .filter(a => !sameId(a.id, athleteId) && !isAnonymized(a) && !notOnServer(a) && nameMatches(a, query))
    .sort((x, y) => entityName(x).localeCompare(entityName(y), 'ru'));
  const rows = all.slice(0, MERGE_PICK_LIMIT).map(a => ({
    id: asText(a.id), name: entityName(a), birth: a.birthDate ? date(a.birthDate) : '',
    groups: liveGroups(collections, a.id).map(g => entityName(g)).join(', '),
  }));
  return { rows, more: all.length - rows.length };
}
