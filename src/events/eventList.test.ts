import { describe, expect, it } from 'vitest';
import type { Collections, Command, Entity } from '../types';
import type { Route } from '../navigation';
import { eventFormHasText } from './eventEditRules';
import {
  archivePending, campSeats, competitionEntries, entryActions, eventCardLine, eventDates, eventHeaderLines, eventMenu, listEvents, pendingEntryIds, remapEventRoute,
} from './eventList';

// Demo data only.
const now = new Date('2026-11-12T09:00:00Z');
const coach = { id: 3, role: 'coach' };
const admin = { id: 1, role: 'federation_admin' };

describe('event list', () => {
  const events: Entity[] = [
    { id: 1, type: 'competition', title: 'Прошлый', startsOn: '2026-10-01', endsOn: '2026-10-02', clubId: 1 },
    { id: 2, type: 'competition', title: 'Дальний', startsOn: '2027-03-01', endsOn: '2027-03-01', clubId: 1 },
    { id: 3, type: 'competition', title: 'Ближний', startsOn: '2026-11-20', endsOn: '2026-11-21', clubId: 1 },
    { id: 4, type: 'competition', title: 'Идёт сейчас', startsOn: '2026-11-11', endsOn: '2026-11-13', clubId: 1 },
    { id: 5, type: 'competition', title: 'Позапрошлый', startsOn: '2026-09-01', clubId: 1 },
    { id: 6, type: 'competition', title: 'Без даты', clubId: 1 },
    { id: 7, type: 'camp', title: 'Сборы', startsOn: '2026-12-01', clubId: 1 },
    { id: 8, type: 'competition', title: 'В архиве', startsOn: '2026-11-15', clubId: 1, archivedAt: '2026-11-01T00:00:00Z' },
  ];
  it('lists one kind, nearest start first: running and coming ones by date, then past ones from the latest, undated last', () => {
    expect(listEvents(events, 'competition', false, now).map(e => e.id)).toEqual([4, 3, 2, 1, 5, 6]);
    expect(listEvents(events, 'camp', false, now).map(e => e.id)).toEqual([7]);
  });
  it('shows archived events only with the archive switched on, after the others', () => {
    expect(listEvents(events, 'competition', true, now).map(e => e.id)).toEqual([4, 3, 2, 1, 5, 6, 8]);
  });
  it('writes the dates as «дата–дата», one date for a one-day event', () => {
    expect(eventDates({ id: 1, startsOn: '2026-11-20', endsOn: '2026-11-21' })).toBe('20.11.2026–21.11.2026');
    expect(eventDates({ id: 1, startsOn: '2026-11-20', endsOn: '2026-11-20' })).toBe('20.11.2026');
    expect(eventDates({ id: 1, startsOn: '2026-11-20' })).toBe('20.11.2026');
    expect(eventDates({ id: 1 })).toBe('');
  });
  it('header: dates, place and the registration deadline', () => {
    expect(eventHeaderLines({ id: 1, startsOn: '2026-11-20', endsOn: '2026-11-21', location: 'Саранск', registrationDeadline: '2026-11-15' }))
      .toEqual(['20.11.2026–21.11.2026', 'Саранск', 'Заявки до 15.11.2026']);
    expect(eventHeaderLines({ id: 1, startsOn: '2026-11-20' })).toEqual(['20.11.2026']);
  });
});

describe('card counts', () => {
  const collections: Collections = {
    events: [
      { id: 7, type: 'competition', startsOn: '2026-11-20' },
      { id: 8, type: 'competition', startsOn: '2026-11-20', paymentRequired: true },
      { id: 9, type: 'camp', startsOn: '2026-12-01', capacity: 20 },
    ],
    eventEntries: [
      { id: 1, eventId: 7, athleteId: 1, status: 'verified' },
      { id: 2, eventId: 7, athleteId: 2, status: 'verified' },
      { id: 3, eventId: 7, athleteId: 3, status: 'invited' },
      { id: 4, eventId: 7, athleteId: 4, status: 'guardian_confirmed' },
      { id: 5, eventId: 7, athleteId: 5, status: 'guardian_declined' },
      { id: 6, eventId: 7, athleteId: 6, status: 'withdrawn' },
      { id: 10, eventId: 8, athleteId: 1, status: 'verified' },
      { id: 11, eventId: 8, athleteId: 2, status: 'verified' },
      { id: 20, eventId: 9, athleteId: 1, status: 'confirmed' },
      { id: 21, eventId: 9, athleteId: 2, status: 'confirmed' },
      { id: 22, eventId: 9, athleteId: 3, status: 'waitlisted' },
      { id: 23, eventId: 9, athleteId: 4, status: 'invited' },
    ],
    charges: [
      { id: 1, eventEntryId: 10, status: 'open', amountKopecks: 100, paidKopecks: 100 },
      { id: 2, eventEntryId: 11, status: 'open', amountKopecks: 100, paidKopecks: 0 },
    ],
  };
  it('splits a tournament into «в заявке», «ждут ответа» and «отказались» (withdrawn ones nowhere)', () => {
    const lists = competitionEntries(collections, collections.events![0]);
    expect(lists.participants.map(e => e.id)).toEqual([1, 2]);
    expect(lists.waiting.map(e => e.id)).toEqual([3, 4]);
    expect(lists.declined.map(e => e.id)).toEqual([5]);
  });
  it('counts only paid verified entries when payment is required', () => {
    const event = collections.events![1];
    const lists = competitionEntries(collections, event);
    expect(lists.participants.map(e => e.id)).toEqual([10]);
    expect(lists.awaitingPayment.map(e => e.id)).toEqual([11]);
    expect(eventCardLine(collections, event)).toContain('оплата не подтверждена: 1');
    const missingOrPartial = { ...collections, charges: [{ id: 3, event_entry_id: 10, status: 'open', amount_kopecks: 100, paid_kopecks: 99 }] };
    expect(competitionEntries(missingOrPartial, { id: 8, payment_required: true }).awaitingPayment.map(e => e.id)).toEqual([10, 11]);
  });
  it('card line: «в заявке N, ждут ответа M» for a tournament, «мест X из Y» for a camp', () => {
    expect(eventCardLine(collections, collections.events![0])).toBe('в заявке 2, ждут ответа 2');
    expect(campSeats(collections, collections.events![2])).toEqual({ taken: 2, capacity: 20 });
    expect(eventCardLine(collections, collections.events![2])).toBe('мест 2 из 20, в листе ожидания 1, ждут ответа 1');
    expect(eventCardLine({ eventEntries: [] }, { id: 9, type: 'camp', capacity: 20 })).toBe('мест 0 из 20');
  });
});

describe('row actions', () => {
  const event: Entity = { id: 7, type: 'competition', startsOn: '2026-11-20', registrationDeadline: '2026-11-15', clubId: 1 };
  const collections: Collections = { events: [event], eventEntries: [] };
  const act = (entry: Entity, extra: Partial<Parameters<typeof entryActions>[0]> = {}) =>
    entryActions({ staff: coach, event, entry, collections, pending: false, now, ...extra });
  it('a waiting row gets «Родитель подтвердил» and «Снять с заявки»', () => {
    expect(act({ id: 3, eventId: 7, status: 'invited' })).toEqual({ confirm: true, verify: false, withdraw: true });
  });
  it('a parent-confirmed row gets «Проверить заявку» and «Снять с заявки», no confirm', () => {
    expect(act({ id: 4, eventId: 7, status: 'guardian_confirmed' })).toEqual({ confirm: false, verify: true, withdraw: true });
  });
  it('never offers «Родитель подтвердил» on a declined row', () => {
    expect(act({ id: 5, eventId: 7, status: 'guardian_declined' }).confirm).toBe(false);
    expect(act({ id: 5, eventId: 7, status: 'declined' }).confirm).toBe(false);
  });
  it('offers nothing on a row that is still being sent, an entry not on the server yet or an archived event', () => {
    expect(act({ id: 3, eventId: 7, status: 'invited' }, { pending: true })).toEqual({ confirm: false, verify: false, withdraw: false });
    expect(act({ id: 'local:abc', eventId: 7, status: 'queued' })).toEqual({ confirm: false, verify: false, withdraw: false });
    expect(act({ id: 3, eventId: 7, status: 'invited' }, { event: { ...event, archivedAt: '2026-11-01T00:00:00Z' } })).toEqual({ confirm: false, verify: false, withdraw: false });
  });
  it('after the deadline a coach cannot withdraw, the administrator can', () => {
    const late = new Date('2026-11-17T09:00:00Z');
    expect(act({ id: 3, eventId: 7, status: 'invited' }, { now: late }).withdraw).toBe(false);
    expect(act({ id: 3, eventId: 7, status: 'invited' }, { now: late, staff: admin }).withdraw).toBe(true);
  });
  it('a camp record can be confirmed for a parent and taken off; no verify on camps', () => {
    const camp: Entity = { id: 9, type: 'camp', startsOn: '2026-12-01', clubId: 1 };
    expect(act({ id: 23, eventId: 9, status: 'invited' }, { event: camp })).toEqual({ confirm: true, verify: false, withdraw: true });
    expect(act({ id: 20, eventId: 9, status: 'confirmed' }, { event: camp })).toEqual({ confirm: false, verify: false, withdraw: true });
    expect(act({ id: 22, eventId: 9, status: 'waitlisted' }, { event: camp })).toEqual({ confirm: false, verify: false, withdraw: true });
  });
});

describe('«Ещё действия»', () => {
  const clubEvent: Entity = { id: 7, type: 'competition', clubId: 1, createdBy: 3 };
  const othersEvent: Entity = { id: 8, type: 'competition', clubId: 1, createdBy: 4 };
  const federation: Entity = { id: 9, type: 'competition' };
  it('archive only for those who may archive (R8); edit for those who may edit', () => {
    expect(eventMenu(coach, clubEvent)).toEqual({ edit: true, archive: true, restore: false });
    expect(eventMenu(coach, othersEvent)).toEqual({ edit: true, archive: false, restore: false });
    expect(eventMenu(coach, federation)).toEqual({ edit: false, archive: false, restore: false });
    expect(eventMenu(admin, federation)).toEqual({ edit: true, archive: true, restore: false });
  });
  it('an archived event: no edit, «Вернуть из архива» only for those who may archive', () => {
    expect(eventMenu(coach, { ...clubEvent, archivedAt: '2026-11-01' })).toEqual({ edit: false, archive: false, restore: true });
    expect(eventMenu(coach, { ...othersEvent, archivedAt: '2026-11-01' })).toEqual({ edit: false, archive: false, restore: false });
  });
  it('no archive for an event that is not on the server yet', () => {
    expect(eventMenu(admin, { id: 'local:x', type: 'competition' }).archive).toBe(false);
  });
});

describe('busy lock and new events', () => {
  it('entries with a command still waiting to be sent are locked', () => {
    const outbox: Command[] = [
      { id: 'a', type: 'event.entry.verify', payload: { entryId: 4 } },
      { id: 'b', type: 'event.entry.withdraw', payload: { entryId: 5 }, entityId: 5 },
      { id: 'c', type: 'event.entry.guardianConfirm', payload: { entryId: 6 } },
      { id: 'd', type: 'athlete.update', payload: { athleteId: 7 } },
    ];
    expect([...pendingEntryIds(outbox, ['c'])].sort()).toEqual(['4', '5']);
  });
  it('archive / restore of the event is locked while its command waits to be sent', () => {
    const outbox: Command[] = [{ id: 'a', type: 'event.archive', payload: { eventId: 7 }, entityId: 7 }, { id: 'b', type: 'event.restore', payload: { eventId: 8 } }];
    expect(archivePending(outbox, 7)).toBe(true);
    expect(archivePending(outbox, '8')).toBe(true);
    expect(archivePending(outbox, 8, ['b'])).toBe(false);
    expect(archivePending(outbox, 9)).toBe(false);
  });
  it('a created event opened by its local id moves to the server id after the sync', () => {
    const stack: Route[] = [{ name: 'event', eventId: 'local:x' }, { name: 'application', eventId: 'local:x' }];
    expect(remapEventRoute(stack, 'local:x', '91')).toEqual([{ name: 'event', eventId: '91' }, { name: 'application', eventId: '91' }]);
  });
  it('Esc on «Новый турнир» asks only when something was typed', () => {
    expect(eventFormHasText({ name: '', start: '', end: '', place: '', capacity: '' })).toBe(false);
    expect(eventFormHasText({ name: ' ', start: '', end: '', place: '', capacity: '' })).toBe(false);
    expect(eventFormHasText({ name: 'Кубок', start: '', end: '', place: '', capacity: '' })).toBe(true);
    expect(eventFormHasText({ name: '', start: '15.11', end: '', place: '', capacity: '' })).toBe(true);
  });
});
