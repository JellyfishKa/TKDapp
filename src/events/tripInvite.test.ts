import { describe, expect, it } from 'vitest';
import { EVENT_ARCHIVED_TEXT } from '../archive';
import { projectPending } from '../offlineQueue';
import { commandLabel, entryStatusLabel } from '../screens/model';
import type { Collections, Staff } from '../types';
import { entryCandidates } from './federationEvents';
import { activeEntries, buildTripInvite, deadlineDrops, inviteConfirmTitle, inviteGroupChoices, inviteGroupsPreview, parentsLinked, projectTripInvite } from './tripInvite';

// 0.9.0 group invitations (TKDsite trip.inviteGroups) and the drop-out at the deadline. Demo data only.
// Groups 7 «Дети 7–9 лет» and 8 «Подростки» of club 3, group 9 «Взрослые» of club 4 (and an archived group 10 of club 3);
// athletes 11, 12 in group 7, 13 and 14 (not training) in group 8; 12 is already entered; 15 dropped out at the deadline,
// 16 was taken out by the coach. Family 2 (athlete 11) has a parent in the bot, family 6 (athlete 13) has none.
const competition = { id: 9, type: 'competition', title: 'Кубок Мордовии', clubId: null, registrationDeadline: '2099-11-10T20:59:59.999Z' };
const campOfClub3 = { id: 20, type: 'camp', title: 'Летние сборы', clubId: 3, registrationDeadline: '2099-06-01T20:59:59.999Z' };
const afterDeadline = { ...competition, registrationDeadline: '2026-11-01T20:59:59.999Z' };
const c: Collections = {
  points: [{ id: 30, clubId: 3 }, { id: 31, clubId: 4 }],
  groups: [{ id: 8, name: 'Подростки', pointId: 30 }, { id: 7, name: 'Дети 7–9 лет', pointId: 30 }, { id: 9, name: 'Взрослые', pointId: 31 },
    { id: 10, name: 'Старая группа', pointId: 30, archivedAt: '2026-01-01T00:00:00Z' }],
  athletes: [
    { id: 13, fullName: 'Васильев Василий', familyId: 6, status: 'active' },
    { id: 11, fullName: 'Антонов Антон', familyId: 2, status: 'active' },
    { id: 12, fullName: 'Борисов Борис', familyId: 2, status: 'active' },
    { id: 14, fullName: 'Григорьев Григорий', familyId: 6, status: 'inactive' },
    { id: 15, fullName: 'Дмитриев Дмитрий', firstName: 'Дмитрий', familyId: 2, status: 'active' },
    { id: 16, fullName: 'Егоров Егор', familyId: 2, status: 'active' },
  ],
  memberships: [
    { id: 1, athleteId: 11, groupId: 7, active: true }, { id: 2, athleteId: 12, groupId: 7, active: true },
    { id: 3, athleteId: 13, groupId: 8, active: true }, { id: 4, athleteId: 14, groupId: 8, active: true },
  ],
  events: [competition, campOfClub3],
  eventEntries: [
    { id: 40, eventId: 9, athleteId: 12, status: 'invited' },
    { id: 41, eventId: 9, athleteId: 15, status: 'withdrawn', withdrawnReason: 'deadline' },
    { id: 42, eventId: 9, athleteId: 16, status: 'withdrawn', withdrawnReason: null },
    { id: 43, eventId: 20, athleteId: 15, status: 'withdrawn', withdrawn_reason: 'deadline' },
  ],
  parentLinks: [{ id: 2, familyId: 2, parents: 1 }],
};
const coach: Staff = { id: 5, fullName: 'Тренер', role: 'coach', groupIds: [7] };
const leader: Staff = { id: 6, fullName: 'Руководитель', role: 'club_leader', groupIds: [] };
const admin: Staff = { id: 1, fullName: 'Администратор', role: 'federation_admin', groupIds: [] };

describe('group invitations', () => {
  it('groups to invite: a coach his own, a club camp only its club', () => {
    expect(inviteGroupChoices(c, coach, competition).map(g => g.id)).toEqual([7]);
    expect(inviteGroupChoices(c, admin, campOfClub3).map(g => g.id)).toEqual([7, 8]);
    // A federation tournament: every visible group, by name; archived groups never.
    expect(inviteGroupChoices(c, leader, competition).map(g => g.id)).toEqual([9, 7, 8]);
    // A coach also reaches the groups of his synced grants (as entryCandidates).
    const granted = { ...c, staffGrants: [{ id: 1, staffId: 5, groupId: 8 }, { id: 2, staffId: 99, groupId: 9 }] };
    expect(inviteGroupChoices(granted, coach, competition).map(g => g.id)).toEqual([7, 8]);
  });

  it('a camp: a child dropped out (or taken out) can be entered again; «Записаны» lists only entries still in the application', () => {
    // Athlete 15 dropped out of camp 20 at the deadline; 11 is still entered.
    const camp = { ...c, eventEntries: [...(c.eventEntries || []), { id: 44, eventId: 20, athleteId: 11, status: 'confirmed' }] };
    const candidates = entryCandidates(camp, admin, campOfClub3).map(a => a.id);
    expect(candidates).toContain(15);
    expect(candidates).not.toContain(11);
    expect(activeEntries(camp, 20).map(e => e.athleteId)).toEqual([11]);
    expect(deadlineDrops(camp, 20).map(e => e.athleteId)).toEqual([15]);
  });

  it('preview and command', () => {
    expect(inviteGroupsPreview(c, competition, ['7', '8'])).toMatchObject({ already: 1 });
    expect(inviteGroupsPreview(c, competition, ['7', '8']).invite.map(a => a.id)).toEqual([11, 13]);
    // Anyone with an entry of the event, in any status, is skipped (the server does the same).
    expect(inviteGroupsPreview({ ...c, eventEntries: [{ id: 50, eventId: 9, athleteId: 11, status: 'withdrawn' }] }, competition, ['7']))
      .toEqual({ invite: [expect.objectContaining({ id: 12 })], already: 1 });
    expect(buildTripInvite(c, 'coach', competition, ['7'])).toEqual({ ok: true, type: 'trip.inviteGroups', payload: { eventId: 9, groupIds: [7] } });
    expect(buildTripInvite(c, 'coach', afterDeadline, ['7'])).toEqual({ ok: false, error: 'Срок подачи заявок истёк. Пригласить группы может только администратор федерации.' });
    expect(buildTripInvite(c, 'club_leader', afterDeadline, ['7'])).toMatchObject({ ok: false });
    expect(buildTripInvite(c, 'federation_admin', afterDeadline, ['7', '8'])).toEqual({ ok: true, type: 'trip.inviteGroups', payload: { eventId: 9, groupIds: [7, 8] } });
  });

  it('refusals', () => {
    expect(buildTripInvite(c, 'federation_admin', { ...competition, archivedAt: '2026-11-01T00:00:00Z' }, ['7'])).toEqual({ ok: false, error: EVENT_ARCHIVED_TEXT });
    expect(buildTripInvite(c, 'federation_admin', { ...competition, id: 'local:abc' }, ['7'])).toEqual({ ok: false, error: 'Турнир ещё не отправлен на сервер. Дождитесь отправки и повторите.' });
    expect(buildTripInvite(c, 'coach', competition, [])).toEqual({ ok: false, error: 'Выберите группы.' });
    expect(buildTripInvite(c, 'federation_admin', competition, Array.from({ length: 21 }, (_, i) => String(i + 100)))).toEqual({ ok: false, error: 'Не больше 20 групп за раз.' });
    const allIn = { ...c, eventEntries: [...(c.eventEntries || []), { id: 51, eventId: 9, athleteId: 11, status: 'guardian_confirmed' }] };
    expect(buildTripInvite(allIn, 'coach', competition, ['7'])).toEqual({ ok: false, error: 'Все спортсмены этих групп уже в заявке.' });
  });

  it('offline: invited athletes show at once as queued entries (projectPending)', () => {
    const command = { id: 'cmd-1', type: 'trip.inviteGroups', payload: { eventId: 9, groupIds: [7, 8] } };
    expect(projectTripInvite(c, command, 'local:cmd-1').eventEntries?.slice(-2)).toEqual([
      { id: 'local:cmd-1:11', eventId: 9, athleteId: 11, status: 'queued', pendingSync: true },
      { id: 'local:cmd-1:13', eventId: 9, athleteId: 13, status: 'queued', pendingSync: true },
    ]);
    const projected = projectPending(c, [command]);
    expect(projected.eventEntries?.filter(entry => entry.status === 'queued').map(entry => entry.id)).toEqual(['local:cmd-1:11', 'local:cmd-1:13']);
    // Once the server's entries arrive, the projection adds nothing.
    const synced = { ...c, eventEntries: [...(c.eventEntries || []), { id: 60, eventId: 9, athleteId: 11, status: 'invited' }, { id: 61, eventId: 9, athleteId: 13, status: 'invited' }] };
    expect(projectPending(synced, [command]).eventEntries).toEqual(synced.eventEntries);
    expect(commandLabel('trip.inviteGroups')).toBe('Приглашение групп на турнир или сборы');
  });

  it('«снят по сроку» and the label', () => {
    expect(deadlineDrops(c, 9).map(e => e.athleteId)).toEqual([15]);
    expect(deadlineDrops(c, 20).map(e => e.athleteId)).toEqual([15]);
    expect(entryStatusLabel('withdrawn', 'deadline')).toBe('Снят по сроку: родитель не подтвердил');
    expect(entryStatusLabel('withdrawn')).toBe('Снят с заявки');
    expect(entryStatusLabel('invited', 'deadline')).toBe('Ждём ответа родителя');
  });

  it('the confirmation title reads the same for any number', () => {
    expect(inviteConfirmTitle(1)).toBe('Пригласить спортсменов: 1?');
    expect(inviteConfirmTitle(5)).toBe('Пригласить спортсменов: 5?');
  });

  it('whether a parent of the athlete is in the bot', () => {
    expect(parentsLinked(c, 11)).toBe(true);
    expect(parentsLinked(c, 13)).toBe(false);
    expect(parentsLinked(c, 99)).toBe(false);
  });
});
