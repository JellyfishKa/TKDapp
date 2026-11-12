export type Role = 'coach' | 'club_leader' | 'federation_admin';
export type Entity = { id: string | number; version?: number; [key: string]: unknown };
/** 0.9.1: one parent of a family (parent #1 = representativeName/phone/email of the family row, the rest = `otherParents`). */
export type Parent = { fullName: string; phone: string; email: string };
export type CollectionName = 'clubs' | 'points' | 'groups' | 'schedules' | 'athletes' | 'families' | 'prices' | 'memberships' | 'lessons' | 'attendance' | 'charges' | 'settlements' | 'events' | 'eventEntries' | 'eventCategories' | 'performances' | 'paymentReceipts' | 'membershipPeriods' | 'staffGrants' | 'athleteGrades' | 'entryDisciplines' | 'eventApplicationSends' | 'eventDrawTemplates' | 'daysOff' | 'pdConsents' | 'protocolPlacements' | 'priceItems' | 'clubPrices' | 'parentLinks' | 'parentMessages' | 'lateEntryRequests' | 'athleteDuplicates';
export type Collections = Partial<Record<CollectionName, Entity[]>>;
export type Staff = { id: string | number; fullName: string; role: Role; groupIds: Array<string | number> };
export type Federation = { name: string; logoUrl?: string | null; primaryColor?: string; secondaryColor?: string; privacyUrl?: string | null };
/** `license` (0.8.0): the tariff of the server as sent; read through normalizeLicense (src/license.ts).
 *  `fingerprints` (0.8.0 servers): per-collection hash of the server's copy, sent back as `have` on the next sync. */
export type Bootstrap = { federation: Federation; staff: Staff; collections: Collections; cursor: number | string; license?: unknown; fingerprints?: Record<string, string> };
export type Command = { id: string; type: string; entityId?: string | number; baseVersion?: number; payload: Record<string, unknown> };
/** A tariff refusal (0.8.0) carries code LICENSE_LIMIT / LICENSE_FEATURE with the limit, its max and the places used. */
export type CommandResult = { id: string; status: 'applied' | 'conflict' | 'rejected'; entity?: Entity; serverVersion?: number; error?: string;
  code?: string; limit?: string; max?: number; used?: number };
export type SyncResponse = { results: CommandResult[]; cursor: number | string };
export type Conflict = { id: string; command: Command; result: CommandResult };
export type Tab = 'today' | 'athletes' | 'events' | 'payments' | 'more';

export const COLLECTION_NAMES: CollectionName[] = ['clubs', 'points', 'groups', 'schedules', 'athletes', 'families', 'prices', 'memberships', 'lessons', 'attendance', 'charges', 'settlements', 'events', 'eventEntries', 'eventCategories', 'performances', 'paymentReceipts', 'membershipPeriods', 'staffGrants', 'athleteGrades', 'entryDisciplines', 'eventApplicationSends', 'eventDrawTemplates', 'daysOff', 'pdConsents', 'protocolPlacements', 'priceItems', 'clubPrices', 'parentLinks', 'parentMessages', 'lateEntryRequests', 'athleteDuplicates'];

export function asText(value: unknown): string { return value === null || value === undefined ? '' : String(value); }
export function entityName(entity: Entity): string { return asText(entity.fullName || entity.full_name || entity.name || entity.title || `№ ${entity.id}`); }
export function sameId(a: unknown, b: unknown): boolean { return asText(a) === asText(b); }
