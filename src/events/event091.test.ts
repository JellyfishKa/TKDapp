import { describe, expect, it } from 'vitest';
import { projectPending } from '../offlineQueue';
import { commandLabel } from '../screens/model';
import type { Collections, Command } from '../types';
import { buildEntryWithdraw, buildGuardianConfirm } from './entryRules';
import { eventChangedNotice, eventEditFields, eventFormOf, mergeEventForm, registrationDeadlineProblem, versionChangeAction } from './eventEditRules';
import { guardianConfirmedByText } from './eventList';

// 0.9.1 task 10. Synthetic data only.
const tournament = { id: 7, type: 'competition', title: 'Кубок Тестовой области', clubId: 1, startsOn: '2026-10-25', registrationDeadline: '2026-10-20', version: 3 };
const camp = { id: 8, type: 'camp', title: 'Летние сборы', clubId: 1, startsOn: '2026-07-01', endsOn: '2026-07-10', capacity: 20, version: 2 };
const invited = { id: 21, eventId: 7, athleteId: 5, status: 'invited', version: 1 };
const campInvited = { id: 22, eventId: 8, athleteId: 6, status: 'invited', version: 1 };
const base: Collections = { events: [tournament, camp], eventEntries: [invited, campInvited, { id: 23, eventId: 8, athleteId: 9, status: 'confirmed', version: 1 }] };
const command = (type: string, payload: Record<string, unknown>, extra: Partial<Command> = {}): Command => ({ id: 'c1', type, payload, ...extra });

describe('event.entry.guardianConfirm builder', () => {
  it('takes only an invited entry; the entry travels as the version entity', () => {
    expect(buildGuardianConfirm(invited, { event: tournament })).toEqual({ ok: true, type: 'event.entry.guardianConfirm', payload: { entryId: 21 }, entity: invited });
    expect(buildGuardianConfirm(campInvited, { event: camp }).ok).toBe(true);
  });
  it('refuses a declined parent with a plain message, and any other status', () => {
    const declined = buildGuardianConfirm({ ...invited, status: 'guardian_declined' }, { event: tournament });
    expect(declined).toEqual({ ok: false, error: 'Родитель отказался от участия: подтвердить за него нельзя.' });
    for (const status of ['guardian_confirmed', 'verified', 'confirmed', 'waitlisted', 'withdrawn', 'queued']) {
      expect(buildGuardianConfirm({ ...invited, status }, { event: tournament }).ok).toBe(false);
    }
  });
  it('refuses an unsent entry and an archived event', () => {
    expect(buildGuardianConfirm({ ...invited, id: 'local:x' }, { event: tournament }).ok).toBe(false);
    expect(buildGuardianConfirm(invited, { event: { ...tournament, archivedAt: '2026-10-01T00:00:00Z' } }).ok).toBe(false);
  });
});

describe('event.entry.guardianConfirm offline projection', () => {
  const confirm = (entryId: number) => ({ ...command('event.entry.guardianConfirm', { entryId }), entityId: entryId, baseVersion: 1 });
  it('tournament: guardian_confirmed, pending', () => {
    const projected = projectPending(base, [confirm(21)]);
    expect(projected.eventEntries!.find(e => e.id === 21)).toMatchObject({ status: 'guardian_confirmed', pendingSync: true });
  });
  it('camp: the status is left to the server (seats), only pendingSync is set', () => {
    const projected = projectPending(base, [confirm(22)]);
    const entry = projected.eventEntries!.find(e => e.id === 22)!;
    expect(entry.status).toBe('invited');
    expect(entry.pendingSync).toBe(true);
    expect(projected.eventEntries!.find(e => e.id === 21)!.status).toBe('invited');
  });
  it('has a plain label', () => {
    expect(commandLabel('event.entry.guardianConfirm')).toBe('Подтверждение за родителя');
  });
});

describe('camp entry withdraw', () => {
  it('is allowed for a camp entry and projected as withdrawn', () => {
    const entry = base.eventEntries![2];
    expect(buildEntryWithdraw(base, entry, { role: 'coach', event: camp, now: new Date(2026, 5, 1) })).toEqual({ ok: true, type: 'event.entry.withdraw', payload: { entryId: 23 }, entity: entry });
    const projected = projectPending(base, [{ ...command('event.entry.withdraw', { entryId: 23 }), entityId: 23, baseVersion: 1 }]);
    expect(projected.eventEntries!.find(e => e.id === 23)).toMatchObject({ status: 'withdrawn', pendingSync: true });
  });
});

describe('EventTools rules', () => {
  it('registration deadline must not be after the start', () => {
    expect(registrationDeadlineProblem('2026-10-26', '2026-10-25')).toBe('Срок заявок должен быть не позже начала');
    expect(registrationDeadlineProblem('2026-10-25', '2026-10-25')).toBeNull();
    expect(registrationDeadlineProblem('2026-10-01', '2026-10-25')).toBeNull();
    expect(registrationDeadlineProblem('', '2026-10-25')).toBeNull();
    expect(registrationDeadlineProblem('2026-10-26', '')).toBeNull();
  });
  it('a newer version while editing keeps typed values and shows a notice; otherwise it re-seeds', () => {
    expect(versionChangeAction({ id: 7, version: 3 }, { id: 7, version: 4 }, true)).toBe('keep');
    expect(versionChangeAction({ id: 7, version: 3 }, { id: 7, version: 4 }, false)).toBe('seed');
    expect(versionChangeAction({ id: 7, version: 3 }, { id: 8, version: 1 }, true)).toBe('seed');
    expect(versionChangeAction(null, { id: 7, version: 3 }, false)).toBe('seed');
    expect(versionChangeAction({ id: 7, version: 3 }, { id: 7, version: 3 }, true)).toBe('none');
  });
  it('notice names a tournament or a camp', () => {
    expect(eventChangedNotice(tournament)).toBe('Турнир изменили на другом устройстве. Проверьте поля перед сохранением.');
    expect(eventChangedNotice(camp)).toBe('Сборы изменили на другом устройстве. Проверьте поля перед сохранением.');
  });
});

describe('mergeEventForm', () => {
  const at = (event: Record<string, unknown>) => eventFormOf({ id: 7, ...event }, '', [], value => String(value ?? ''));
  const old = at({ title: 'Кубок', location: 'Саранск' });
  const typed = { ...old, title: 'Кубок области' };
  it('untouched field takes the new value, touched field keeps the typed one', () => {
    const next = at({ title: 'Кубок (другой)', location: 'Рузаевка' });
    const merged = mergeEventForm(typed, new Set(['title']), next);
    expect(merged.form.title).toBe('Кубок области');
    expect(merged.form.location).toBe('Рузаевка');
    expect(merged.notice).toBe(true);
  });
  it('no notice when nothing touched differs from the new server value', () => {
    expect(mergeEventForm(typed, new Set(['title']), at({ title: 'Кубок области', location: 'Рузаевка' })).notice).toBe(false);
    expect(mergeEventForm(old, new Set(), at({ title: 'Новое', location: 'Саранск' }))).toMatchObject({ notice: false, form: { title: 'Новое' } });
  });
});

describe('0.9.1 final review: camp edit form fields', () => {
  it('a camp form hides the tournament-only fields and says «сборы» in the date hints', () => {
    const camp = eventEditFields({ camp: true, isAdmin: true, canEditOrganizerEmail: true });
    expect(camp).toMatchObject({ level: false, festival: false, paymentRequired: false, organizerEmail: false, drawSheetHeader: false });
    expect(camp.startHint).toBe('Первый день сборов.');
    expect(camp.endHint).toContain('сбор');
    expect(`${camp.startHint} ${camp.endHint}`).not.toMatch(/турнир|Результат/);
  });
  it('a tournament form keeps its fields; e-mail and the draw-sheet header follow the role', () => {
    expect(eventEditFields({ camp: false, isAdmin: true, canEditOrganizerEmail: true })).toMatchObject({
      level: true, festival: true, paymentRequired: true, organizerEmail: true, drawSheetHeader: true,
      startHint: 'Результаты на турнире можно отмечать с этого дня.' });
    expect(eventEditFields({ camp: false, isAdmin: false, canEditOrganizerEmail: true })).toMatchObject({ organizerEmail: true, drawSheetHeader: false });
    expect(eventEditFields({ camp: false, isAdmin: false, canEditOrganizerEmail: false })).toMatchObject({ organizerEmail: false, drawSheetHeader: false });
  });
});

describe('0.9.1 final review: who confirmed for the parent', () => {
  const grants = { staffGrants: [{ id: 'g1', staffId: 12, staffName: 'Тренеров Иван', groupId: 7 }] } as Collections;
  it('says the staff member confirmed, by name when the app knows it', () => {
    expect(guardianConfirmedByText({ id: 1, guardianConfirmedBy: 12 }, grants)).toBe('подтвердил(а) Тренеров Иван');
    expect(guardianConfirmedByText({ id: 1, guardianConfirmedBy: '40' }, grants)).toBe('подтвердил тренер');
    expect(guardianConfirmedByText({ id: 1, guardian_confirmed_by: 40 }, {})).toBe('подтвердил тренер');
    // The server's snapshot carries the name (guardian_confirmed_by_name → guardianConfirmedByName); it wins.
    expect(guardianConfirmedByText({ id: 1, guardianConfirmedBy: 40, guardianConfirmedByName: 'Руководитель Ольга' }, grants)).toBe('подтвердил(а) Руководитель Ольга');
  });
  it('says nothing when the parent answered in the bot', () => {
    expect(guardianConfirmedByText({ id: 1, guardianConfirmedBy: null }, grants)).toBe('');
    expect(guardianConfirmedByText({ id: 1 }, grants)).toBe('');
  });
});
