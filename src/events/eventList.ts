// 0.9.1 simpler «Турниры»: the list of big cards and the separate event screen (src/screens/EventsScreen.tsx,
// src/events/EventScreen.tsx). Pure rules, unit-tested.
import { isEventArchived } from '../archive';
import type { Route } from '../navigation';
import { Collections, Command, Entity, asText, sameId } from '../types';
import { date } from '../ui/format';
import { INACTIVE_ENTRY_STATUSES, buildEntryWithdraw, buildGuardianConfirm, federationDay, isLocalId } from './entryRules';
import { StaffLike, canArchiveEvent, canEditEvent } from './federationEvents';

export type EventKind = 'competition' | 'camp';

const day = (value: unknown) => /^\d{4}-\d{2}-\d{2}/.exec(asText(value))?.[0] || '';
const startOf = (event: Entity) => day(event.startsOn ?? event.starts_on);
const endOf = (event: Entity) => day(event.endsOn ?? event.ends_on) || startOf(event);

/**
 * Events of one kind as the list shows them, nearest start first: running and coming ones by start date, then past
 * ones from the latest back, undated ones last. Archived ones only with «Показать архив», after the others.
 */
export function listEvents(events: readonly Entity[], kind: EventKind, showArchive: boolean, now: Date = new Date()): Entity[] {
  const today = federationDay(now);
  const rank = (event: Entity): [number, string] => {
    if (isEventArchived(event)) return [3, ''];
    const start = startOf(event);
    if (!start) return [2, ''];
    return endOf(event) >= today ? [0, start] : [1, start];
  };
  return events.filter(event => asText(event.type) === kind && (showArchive || !isEventArchived(event)))
    .map(event => ({ event, rank: rank(event) }))
    .sort((a, b) => a.rank[0] - b.rank[0] || (a.rank[0] === 1 ? b.rank[1].localeCompare(a.rank[1]) : a.rank[1].localeCompare(b.rank[1])))
    .map(item => item.event);
}

/** «20.11.2026–21.11.2026»; one date for a one-day event; '' without dates. */
export function eventDates(event: Entity): string {
  const start = startOf(event);
  if (!start) return '';
  const end = endOf(event);
  return end && end !== start ? `${date(start)}–${date(end)}` : date(start);
}

/** Lines under the title of the event screen: dates, place, «Заявки до …». */
export function eventHeaderLines(event: Entity): string[] {
  const deadline = asText(event.registrationDeadline ?? event.registration_deadline);
  return [eventDates(event), asText(event.location).trim(), deadline ? `Заявки до ${date(deadline)}` : ''].filter(Boolean);
}

const entriesOf = (collections: Collections, event: Entity) =>
  (collections.eventEntries || []).filter(entry => sameId(entry.eventId ?? entry.event_id, event.id) && asText(entry.status) !== 'withdrawn');

/**
 * A tournament's entries: «В заявке» (verified; with obligatory payment only fully paid ones — the 0.8.x rule),
 * «Ждут ответа или проверки» (the parent or the coach still has to act), «Отказались». A withdrawn entry is in none.
 */
export function competitionEntries(collections: Collections, event: Entity): { participants: Entity[]; awaitingPayment: Entity[]; waiting: Entity[]; declined: Entity[] } {
  const entries = entriesOf(collections, event);
  const requiresPayment = (event.paymentRequired ?? event.payment_required) === true;
  const paid = new Map<string, boolean>();
  if (requiresPayment) {
    for (const charge of collections.charges || []) {
      const entryId = asText(charge.eventEntryId ?? charge.event_entry_id);
      if (!entryId || charge.status !== 'open') continue;
      const amount = charge.amountKopecks ?? charge.amount_kopecks;
      const received = Number(charge.paidKopecks ?? charge.paid_kopecks ?? 0);
      paid.set(entryId, paid.get(entryId) !== false && amount != null && received >= Number(amount));
    }
  }
  const verified = entries.filter(entry => asText(entry.status) === 'verified');
  return {
    participants: verified.filter(entry => !requiresPayment || paid.get(asText(entry.id))),
    awaitingPayment: requiresPayment ? verified.filter(entry => !paid.get(asText(entry.id))) : [],
    waiting: entries.filter(entry => asText(entry.status) !== 'verified' && !INACTIVE_ENTRY_STATUSES.includes(asText(entry.status))),
    declined: entries.filter(entry => INACTIVE_ENTRY_STATUSES.includes(asText(entry.status))),
  };
}

/** Seats of a camp: confirmed places and the capacity. */
export function campSeats(collections: Collections, event: Entity): { taken: number; capacity: number } {
  return { taken: entriesOf(collections, event).filter(entry => asText(entry.status) === 'confirmed').length, capacity: Number(event.capacity) || 0 };
}

/** The count line of a card: «в заявке N, ждут ответа M» (tournament), «мест X из Y…» (camp). */
export function eventCardLine(collections: Collections, event: Entity): string {
  if (asText(event.type) === 'camp') {
    const seats = campSeats(collections, event);
    const entries = entriesOf(collections, event);
    const waitlisted = entries.filter(entry => asText(entry.status) === 'waitlisted').length;
    const waiting = entries.filter(entry => ['invited', 'queued'].includes(asText(entry.status))).length;
    return [`мест ${seats.taken} из ${seats.capacity}`, waitlisted ? `в листе ожидания ${waitlisted}` : '', waiting ? `ждут ответа ${waiting}` : ''].filter(Boolean).join(', ');
  }
  const lists = competitionEntries(collections, event);
  return [`в заявке ${lists.participants.length}`, `ждут ответа ${lists.waiting.length}`,
    lists.awaitingPayment.length ? `оплата не подтверждена: ${lists.awaitingPayment.length}` : ''].filter(Boolean).join(', ');
}

/**
 * 0.9.1 the server keeps who confirmed for the parent (guardian_confirmed_by, a staff id): the row says so, with the
 * name from the snapshot (guardian_confirmed_by_name) or staffGrants, so staff see the parent did not answer in the bot.
 * '' when the parent did.
 */
export function guardianConfirmedByText(entry: Entity, collections: Collections): string {
  const staffId = entry.guardianConfirmedBy ?? entry.guardian_confirmed_by;
  if (staffId == null || asText(staffId) === '') return '';
  const name = asText(entry.guardianConfirmedByName ?? entry.guardian_confirmed_by_name).trim()
    || asText((collections.staffGrants || []).find(grant => sameId(grant.staffId ?? grant.staff_id, staffId))?.staffName).trim();
  return name ? `подтвердил(а) ${name}` : 'подтвердил тренер';
}

export type EntryActions = { confirm: boolean; verify: boolean; withdraw: boolean };
const NONE: EntryActions = { confirm: false, verify: false, withdraw: false };

/**
 * Buttons of one entry row: «Родитель подтвердил» (only an 'invited' entry, never a declined one), «Проверить заявку»
 * (a tournament entry the parent confirmed), «Снять с заявки» (the 0.8.4 withdraw rules). None while a command of the
 * row waits to be sent (no double send), for an entry not on the server yet, or in an archived event.
 */
export function entryActions(input: { staff: StaffLike; event: Entity; entry: Entity; collections: Collections; pending: boolean; now?: Date }): EntryActions {
  const { staff, event, entry, collections, pending, now } = input;
  if (pending || entry.pendingSync === true || isLocalId(entry.id) || isEventArchived(event)) return NONE;
  const camp = asText(event.type) === 'camp';
  return {
    confirm: buildGuardianConfirm(entry, { event }).ok,
    verify: !camp && asText(entry.status) === 'guardian_confirmed',
    withdraw: buildEntryWithdraw(collections, entry, { role: staff.role, event, now }).ok,
  };
}

/** What «Ещё действия» offers (Ruling R8): edit tools for canEditEvent, archive / restore only for canArchiveEvent. */
export function eventMenu(staff: StaffLike, event: Entity): { edit: boolean; archive: boolean; restore: boolean } {
  const archived = isEventArchived(event);
  const mayArchive = canArchiveEvent(staff, event);
  return {
    edit: !archived && canEditEvent(staff, event),
    archive: !archived && mayArchive && !isLocalId(event.id),
    restore: archived && mayArchive,
  };
}

/** Entries with a command still waiting to be sent: their buttons stay locked until the sync (spec 5.4). */
export function pendingEntryIds(outbox: readonly Command[], applied: readonly string[] = []): Set<string> {
  const done = new Set(applied);
  return new Set(outbox.filter(command => command.type.startsWith('event.entry.') && !done.has(command.id))
    .map(command => asText(command.payload.entryId ?? command.entityId)).filter(Boolean));
}

/** An event.archive / event.restore of this event still waits to be sent: the archive buttons stay locked. */
export function archivePending(outbox: readonly Command[], eventId: unknown, applied: readonly string[] = []): boolean {
  return outbox.some(command => (command.type === 'event.archive' || command.type === 'event.restore') && !applied.includes(command.id)
    && sameId(command.payload.eventId ?? command.entityId, eventId));
}

/** A created event is opened by its local id; once the server answered, the open screens move to the server id. */
export function remapEventRoute(stack: readonly Route[], localId: string, serverId: string): Route[] {
  return stack.map(route => 'eventId' in route && asText(route.eventId) === localId ? { ...route, eventId: serverId } as Route : route);
}
