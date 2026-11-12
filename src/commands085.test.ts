import { describe, expect, it } from 'vitest';
import { buildFamilyUpdate } from './athletes/athleteForm';
import { CHARGE_PAID_TEXT, buildChargeCancel, chargeCancelBlock } from './billingRules';
import { buildDisciplinesSet, buildEntryWithdraw } from './events/entryRules';
import { buildEventArchive, isEventArchived, projectEventArchive, visibleEvents } from './events/eventArchive';
import { buildResultCommand } from './events/resultRules';
import { projectPending } from './offlineQueue';
import { commandLabel, conflictSubject } from './screens/model';
import { leaderClubRemoval, pendingLeaderRemoval } from './staff/coachAssignment';
import type { Collections, Command } from './types';

// 0.8.5 app side of the new server commands: family.update, coach.club.set { assigned: false }, event.archive /
// event.restore, charge.cancel.

describe('family.update («Изменить контакты»)', () => {
  const family = { id: 7, version: 3, representativeName: 'Иванова Мария', phone: '+7 900 123-45-67', email: 'old@mail.ru' };

  it('sends only the changed fields with the family as the version entity', () => {
    const draft = buildFamilyUpdate(family, { representativeName: ' Иванова Мария ', phone: '+7 900 765-43-21', email: 'old@mail.ru' });
    expect(draft).toEqual({ ok: true, type: 'family.update', payload: { familyId: 7, phone: '+7 900 765-43-21' }, entity: family });
    const all = buildFamilyUpdate(family, { representativeName: 'Петрова Анна', phone: '89001112233', email: 'anna@mail.ru' });
    expect(all.ok && all.payload).toEqual({ familyId: 7, representativeName: 'Петрова Анна', phone: '89001112233', email: 'anna@mail.ru' });
  });
  it('an emptied e-mail is sent as "" (remove it)', () => {
    const draft = buildFamilyUpdate(family, { representativeName: 'Иванова Мария', phone: '+7 900 123-45-67', email: '  ' });
    expect(draft.ok && draft.payload).toEqual({ familyId: 7, email: '' });
  });
  it('checks name, phone and e-mail with the intake validators', () => {
    expect(buildFamilyUpdate(family, { representativeName: 'И', phone: family.phone, email: '' })).toEqual({ ok: false, error: 'Введите имя родителя или представителя' });
    expect(buildFamilyUpdate(family, { representativeName: family.representativeName, phone: '123', email: family.email })).toMatchObject({ ok: false, error: expect.stringContaining('телефон') });
    expect(buildFamilyUpdate(family, { representativeName: family.representativeName, phone: family.phone, email: 'нет-почты' })).toMatchObject({ ok: false, error: expect.stringContaining('e-mail') });
    expect(buildFamilyUpdate(family, { representativeName: family.representativeName, phone: family.phone, email: family.email })).toEqual({ ok: false, error: 'Контакты не изменились' });
  });
  it('an old odd phone does not block a name fix; pending and local families are refused', () => {
    const odd = { ...family, phone: '12-34' };
    expect(buildFamilyUpdate(odd, { representativeName: 'Иванова Мария Ивановна', phone: '12-34', email: 'old@mail.ru' }).ok).toBe(true);
    expect(buildFamilyUpdate({ ...family, pendingSync: true }, { representativeName: 'Новое Имя', phone: family.phone, email: '' }).ok).toBe(false);
    expect(buildFamilyUpdate({ ...family, id: 'local:x' }, { representativeName: 'Новое Имя', phone: family.phone, email: '' }).ok).toBe(false);
  });
  it('projects the new contacts onto the families row at once', () => {
    const command: Command = { id: 'f1', type: 'family.update', entityId: 7, baseVersion: 3, payload: { familyId: 7, phone: '+7 900 765-43-21', email: '' } };
    const projected = projectPending({ families: [family, { id: 8, representativeName: 'Другая' }] }, [command]);
    expect(projected.families?.[0]).toEqual({ ...family, phone: '+7 900 765-43-21', email: null, pendingSync: true });
    expect(projected.families?.[1]).toEqual({ id: 8, representativeName: 'Другая' });
  });
});

describe('club leader removal (coach.club.set { assigned: false })', () => {
  it('builds the administrator command and finds it while unsent', () => {
    const draft = leaderClubRemoval({ id: '12', fullName: 'Руководов Олег', role: 'club_leader' }, '4');
    expect(draft).toEqual({ type: 'coach.club.set', payload: { staffId: 12, clubId: 4, assigned: false, staffName: 'Руководов Олег' } });
    const outbox: Command[] = [{ id: 'c1', ...draft }];
    expect(pendingLeaderRemoval(outbox, 12, 4)).toBe(true);
    expect(pendingLeaderRemoval(outbox, 12, 5)).toBe(false);
    expect(pendingLeaderRemoval([{ id: 'c2', type: 'coach.club.set', payload: { staffId: 12, clubId: 4, coach: false } }], 12, 4)).toBe(false);
  });
  it('leaves the coach grants alone (club assignments of others come only from the server)', () => {
    const collections: Collections = { points: [{ id: 1, clubId: 4 }], groups: [{ id: 10, pointId: 1 }], staffGrants: [{ id: '12:10', staffId: 12, groupId: 10 }] };
    const projected = projectPending(collections, [{ id: 'c1', type: 'coach.club.set', payload: { staffId: 12, clubId: 4, assigned: false } }]);
    expect(projected.staffGrants).toEqual(collections.staffGrants);
  });
});

describe('tournament archive (event.archive / event.restore)', () => {
  const open = { id: 5, version: 2, clubId: 4, type: 'competition', title: 'Кубок', startsOn: '2026-10-01', archivedAt: null };
  const archived = { id: 6, version: 4, clubId: 4, createdBy: 3, type: 'competition', title: 'Первенство', startsOn: '2026-09-01', archivedAt: '2026-10-20T10:00:00Z' };
  const admin = { id: 1, role: 'federation_admin' as const, groupIds: [] };
  const leader = { id: 2, role: 'club_leader' as const, groupIds: [] };
  const coach = { id: 3, role: 'coach' as const, groupIds: [] };
  const federation = { id: 9, version: 1, type: 'competition', title: 'Чемпионат федерации', clubId: null };

  it('hides archived tournaments unless «Показать архив» is on', () => {
    expect(isEventArchived(archived)).toBe(true);
    expect(isEventArchived({ id: 1, archived_at: '2026-10-20' })).toBe(true);
    expect(isEventArchived(open)).toBe(false);
    expect(visibleEvents([open, archived], false)).toEqual([open]);
    expect(visibleEvents([open, archived], true)).toEqual([open, archived]);
  });
  it('archives and restores with the event as the version entity (baseVersion = event.version)', () => {
    expect(buildEventArchive(leader, open, true)).toEqual({ ok: true, type: 'event.archive', payload: { eventId: 5 }, entity: open });
    expect(buildEventArchive(coach, archived, false)).toEqual({ ok: true, type: 'event.restore', payload: { eventId: 6 }, entity: archived });
    expect(buildEventArchive(leader, archived, true)).toEqual({ ok: false, error: 'Турнир уже в архиве.' });
    expect(buildEventArchive(leader, open, false)).toEqual({ ok: false, error: 'Турнир не в архиве.' });
  });
  it('only those who may archive it (canArchiveEvent); not before it reaches the server', () => {
    expect(buildEventArchive(leader, federation, true).ok).toBe(false);
    expect(buildEventArchive(admin, federation, true).ok).toBe(true);
    expect(buildEventArchive(coach, open, true).ok).toBe(false);
    expect(buildEventArchive(coach, { ...open, createdBy: 3 }, true).ok).toBe(true);
    expect(buildEventArchive(leader, { ...open, id: 'local:e1' }, true).ok).toBe(false);
    expect(buildEventArchive(leader, { ...open, pendingSync: true }, true).ok).toBe(false);
  });
  it('projects archivedAt at once and clears it on restore', () => {
    const now = new Date('2026-10-24T08:00:00Z');
    const [a] = projectEventArchive([open], { id: 'a1', type: 'event.archive', entityId: 5, payload: { eventId: 5 } }, now);
    expect(a).toEqual({ ...open, archivedAt: '2026-10-24T08:00:00.000Z', pendingSync: true });
    const [b] = projectEventArchive([{ ...archived, archived_at: archived.archivedAt }], { id: 'r1', type: 'event.restore', payload: { eventId: 6 } }, now);
    expect(b).toMatchObject({ archivedAt: null, archived_at: null, pendingSync: true });
    const projected = projectPending({ events: [open, archived] }, [{ id: 'a2', type: 'event.archive', payload: { eventId: 5 } }, { id: 'r2', type: 'event.restore', payload: { eventId: 6 } }]);
    expect(projected.events?.map(isEventArchived)).toEqual([true, false]);
  });
  it('an archived tournament is read-only: no results, discipline changes or withdrawals', () => {
    const now = new Date('2026-10-24T08:00:00Z');
    const entry = { id: 31, eventId: 6, athleteId: 3, status: 'verified', version: 1 };
    const collections = { eventEntries: [entry], entryDisciplines: [{ id: '31:tul', entryId: 31, discipline: 'tul' }] };
    expect(buildResultCommand(collections, entry, 'tul', '1', { role: 'federation_admin', event: archived, now })).toMatchObject({ ok: false, error: expect.stringContaining('архиве') });
    expect(buildDisciplinesSet(entry, { disciplines: ['tul'], weightCategory: '', judge: false }, { role: 'federation_admin', event: archived, now })).toMatchObject({ ok: false, error: expect.stringContaining('архиве') });
    expect(buildEntryWithdraw(collections, entry, { role: 'federation_admin', event: archived, now })).toMatchObject({ ok: false, error: expect.stringContaining('архиве') });
    expect(buildResultCommand(collections, entry, 'tul', '1', { role: 'federation_admin', event: { ...archived, archivedAt: null }, now }).ok).toBe(true);
  });
});

describe('charge.cancel («Отменить счёт»)', () => {
  const bill = { id: 40, version: 2, athleteId: 3, eventEntryId: 31, kind: 'event', status: 'open', amountKopecks: 150000, paidKopecks: 0 };

  it('administrator only, unpaid bills only', () => {
    expect(chargeCancelBlock({}, bill, 'federation_admin')).toBeNull();
    expect(chargeCancelBlock({}, bill, 'club_leader')).toBe('Отменить счёт может только администратор федерации.');
    expect(chargeCancelBlock({}, { ...bill, paidKopecks: 500 }, 'federation_admin')).toBe(CHARGE_PAID_TEXT);
    expect(chargeCancelBlock({ settlements: [{ id: 1, chargeId: 40, amountKopecks: 500, voided: false }] }, bill, 'federation_admin')).toBe(CHARGE_PAID_TEXT);
    expect(chargeCancelBlock({ settlements: [{ id: 1, chargeId: 40, amountKopecks: 500, voided: true }] }, bill, 'federation_admin')).toBeNull();
    expect(chargeCancelBlock({ paymentReceipts: [{ id: 'r', chargeId: 40, status: 'succeeded' }] }, bill, 'federation_admin')).toBe(CHARGE_PAID_TEXT);
    expect(chargeCancelBlock({ paymentReceipts: [{ id: 'r', chargeId: 40, status: 'canceled' }] }, bill, 'federation_admin')).toBeNull();
    expect(chargeCancelBlock({}, { ...bill, status: 'cancelled' }, 'federation_admin')).toBe('Счёт уже отменён.');
    expect(chargeCancelBlock({}, { ...bill, pendingSync: true }, 'federation_admin')).not.toBeNull();
  });
  it('requires a reason and carries the bill as the version entity', () => {
    expect(buildChargeCancel({}, bill, ' ', 'federation_admin')).toEqual({ ok: false, error: 'Напишите, почему отменяете счёт.' });
    expect(buildChargeCancel({}, { ...bill, paidKopecks: 1 }, 'Ошибка', 'federation_admin')).toMatchObject({ ok: false, error: expect.stringContaining('Сначала отмените оплату') });
    expect(buildChargeCancel({}, bill, ' Выставили не тому ', 'federation_admin')).toEqual({ ok: true, type: 'charge.cancel', payload: { chargeId: 40, reason: 'Выставили не тому' }, entity: bill });
  });
  it('projects the bill as cancelled at once', () => {
    const projected = projectPending({ charges: [bill] }, [{ id: 'x1', type: 'charge.cancel', entityId: 40, baseVersion: 2, payload: { chargeId: 40, reason: 'Ошибка' } }]);
    expect(projected.charges?.[0]).toEqual({ ...bill, status: 'cancelled', cancelReason: 'Ошибка', pendingSync: true });
  });
});

describe('«Требуют решения» for the 0.8.5 commands', () => {
  const collections: Collections = {
    athletes: [{ id: 3, fullName: 'Иванов Иван' }], families: [{ id: 7, representativeName: 'Иванова Мария' }],
    clubs: [{ id: 4, name: 'Клуб Альфа' }], events: [{ id: 5, title: 'Кубок города' }],
    charges: [{ id: 40, athleteId: 3, kind: 'event', amountKopecks: 150000 }],
  };
  it('labels', () => {
    expect(commandLabel('family.update')).toBe('Изменение контактов родителей');
    expect(commandLabel('event.archive')).toBe('Турнир в архив');
    expect(commandLabel('event.restore')).toBe('Возврат турнира из архива');
    expect(commandLabel('charge.cancel')).toBe('Отмена счёта');
    expect(commandLabel('coach.club.set', { staffId: 12, clubId: 4, assigned: false })).toBe('Снятие руководителя клуба');
    expect(commandLabel('coach.club.set', { staffId: 12, clubId: 4, coach: true })).toBe('Назначение тренера клуба');
  });
  it('subjects', () => {
    expect(conflictSubject(collections, { id: 'a', type: 'family.update', entityId: 7, payload: { familyId: 7, phone: '+7 900 765-43-21' } })).toBe('Иванова Мария');
    expect(conflictSubject(collections, { id: 'b', type: 'coach.club.set', payload: { staffId: 12, clubId: 4, assigned: false, staffName: 'Руководов Олег' } })).toBe('Руководов Олег · Клуб Альфа');
    expect(conflictSubject(collections, { id: 'c', type: 'event.archive', entityId: 5, payload: { eventId: 5 } })).toBe('Кубок города');
    expect(conflictSubject(collections, { id: 'd', type: 'charge.cancel', payload: { chargeId: 40, reason: 'Ошибка' } })).toMatch(/^Иванов Иван · /);
  });
});
