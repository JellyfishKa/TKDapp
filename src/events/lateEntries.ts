import type { CommandDraft } from '../athletes/athleteForm';
import { EVENT_ARCHIVED_TEXT, isEventArchived } from '../archive';
import { asText, Collections, Command, Entity, Role, sameId, Staff } from '../types';
import { deadlinePassed, entryBlockReason } from './entryRules';
import { entryCandidates } from './federationEvents';

// 0.9.0 «Добавить после срока» (TKDsite services/parentBot/lateEntries.js): after the registration deadline a coach asks
// (lateEntry.request { eventId, athleteId, note? }) and the administrator or the club leader decides
// (lateEntry.decide { requestId, approve }). An approval enters the child as a late entry and the parents get the
// invitation. The administrator still adds directly.

const NOTE_MAX = 200;
const eventOf = (row: Entity) => row.eventId ?? row.event_id;
const athleteOf = (row: Entity) => row.athleteId ?? row.athlete_id;
const requestedAt = (row: Entity) => asText(row.requestedAt ?? row.requested_at);
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const NOT_SENT = 'ещё не отправлен на сервер. Дождитесь отправки и повторите.';

/** Pending requests of the event. */
const pendingOf = (collections: Collections, eventId: unknown) =>
  (collections.lateEntryRequests || []).filter(row => sameId(eventOf(row), eventId) && asText(row.status) === 'pending');

/** The athletes the staff member could enter before the deadline, without those who already have a pending request. */
export function lateRequestCandidates(collections: Collections, staff: Pick<Staff, 'role' | 'groupIds'> & { id?: unknown; clubIds?: unknown }, event: Entity): Entity[] {
  const asked = new Set(pendingOf(collections, event.id).map(row => asText(athleteOf(row))));
  return entryCandidates(collections, staff, event).filter(athlete => !asked.has(asText(athlete.id)));
}

/** lateEntry.request for one athlete, or why not (the server's refusals, with a final period). */
export function buildLateEntryRequest(collections: Collections, role: Role | string, event: Entity, athleteId: unknown, note: string, now: Date = new Date()): CommandDraft {
  if (isEventArchived(event)) return { ok: false, error: EVENT_ARCHIVED_TEXT };
  if (asText(event.id).startsWith('local:')) return { ok: false, error: `Турнир ${NOT_SENT}` };
  if (role === 'federation_admin') return { ok: false, error: 'Администратор добавляет спортсмена в заявку сам.' };
  if (role !== 'coach' && role !== 'club_leader') return { ok: false, error: 'Недостаточно прав.' };
  const lastDay = asText(event.endsOn ?? event.ends_on ?? event.startsOn ?? event.starts_on).slice(0, 10);
  if (lastDay && lastDay < isoDay(now)) return { ok: false, error: 'Мероприятие уже прошло.' };
  if (!deadlinePassed(event, now)) return { ok: false, error: 'Срок подачи ещё не прошёл — добавьте спортсмена в заявку как обычно.' };
  const blocked = entryBlockReason((collections.athletes || []).find(row => sameId(row.id, athleteId)));
  if (blocked) return { ok: false, error: `${blocked}.` };
  if ((collections.eventEntries || []).some(entry => sameId(eventOf(entry), event.id) && sameId(athleteOf(entry), athleteId) && asText(entry.status) !== 'withdrawn'))
    return { ok: false, error: 'Спортсмен уже в заявке.' };
  const text = note.trim();
  if (text.length > NOTE_MAX) return { ok: false, error: `Комментарий — не длиннее ${NOTE_MAX} символов.` };
  if (pendingOf(collections, event.id).some(row => sameId(athleteOf(row), athleteId))) return { ok: false, error: 'Запрос уже отправлен.' };
  return { ok: true, type: 'lateEntry.request', payload: { eventId: Number(event.id), athleteId: Number(athleteId), ...(text ? { note: text } : {}) } };
}

/** Requests of the event: waiting for a decision first, then the newest (a request not yet sent counts as the newest). */
export function lateRequestsFor(collections: Collections, eventId: unknown): Entity[] {
  const rank = (row: Entity) => (asText(row.status) === 'pending' ? 0 : 1);
  return (collections.lateEntryRequests || []).filter(row => sameId(eventOf(row), eventId))
    .sort((a, b) => rank(a) - rank(b) || (requestedAt(b) || '￿').localeCompare(requestedAt(a) || '￿') || Number(b.id) - Number(a.id));
}

/** The administrator and the club leader decide (the snapshot holds only the leader's athletes). */
export const canDecideLate = (role: Role | string): boolean => role === 'federation_admin' || role === 'club_leader';

/** lateEntry.decide; the request's version travels as baseVersion (entity). */
export function buildLateEntryDecision(role: Role | string, request: Entity, approve: boolean): CommandDraft {
  if (!canDecideLate(role)) return { ok: false, error: 'Недостаточно прав.' };
  if (asText(request.id).startsWith('local:')) return { ok: false, error: `Запрос ${NOT_SENT}` };
  if (asText(request.status) !== 'pending') return { ok: false, error: 'Запрос уже рассмотрен.' };
  return { ok: true, type: 'lateEntry.decide', payload: { requestId: Number(request.id), approve }, entity: request };
}

export function lateStatusLabel(status: unknown): string {
  const labels: Record<string, string> = { pending: 'ждёт решения', approved: 'одобрено — родитель получит приглашение', declined: 'отклонено' };
  return labels[asText(status)] || asText(status);
}

/**
 * A queued request shows as «ждёт решения» at once; a queued decision shows the new status and, for an approval, the
 * queued entry. The snapshot replaces both after sync.
 */
export function projectLateEntryCommand(collections: Collections, command: Command, localId: string): Pick<Collections, 'lateEntryRequests' | 'eventEntries'> {
  const requests = collections.lateEntryRequests || [];
  const entries = collections.eventEntries || [];
  const { eventId, athleteId, note } = command.payload;
  if (command.type === 'lateEntry.request') {
    if (pendingOf(collections, eventId).some(row => sameId(athleteOf(row), athleteId))) return { lateEntryRequests: requests, eventEntries: entries };
    const row: Entity = { id: localId, eventId, athleteId, ...(note ? { note } : {}), status: 'pending', version: 0, pendingSync: true };
    return { lateEntryRequests: [...requests, row], eventEntries: entries };
  }
  const request = requests.find(row => sameId(row.id, command.payload.requestId));
  if (!request || asText(request.status) !== 'pending') return { lateEntryRequests: requests, eventEntries: entries };
  const approve = command.payload.approve === true;
  const lateEntryRequests = requests.map(row => row === request ? { ...row, status: approve ? 'approved' : 'declined', pendingSync: true } : row);
  const entered = entries.some(entry => sameId(eventOf(entry), eventOf(request)) && sameId(athleteOf(entry), athleteOf(request)) && asText(entry.status) !== 'withdrawn');
  if (!approve || entered) return { lateEntryRequests, eventEntries: entries };
  const queued: Entity = { id: localId, eventId: eventOf(request), athleteId: athleteOf(request), status: 'queued', lateEntry: true, pendingSync: true };
  return { lateEntryRequests, eventEntries: [...entries, queued] };
}
