import { describe, expect, it } from 'vitest';
import { EVENT_ARCHIVED_TEXT } from '../archive';
import { projectPending } from '../offlineQueue';
import { commandLabel } from '../screens/model';
import type { Collections, Staff } from '../types';
import { buildLateEntryDecision, buildLateEntryRequest, canDecideLate, lateRequestCandidates, lateRequestsFor, lateStatusLabel,
  projectLateEntryCommand } from './lateEntries';

// 0.9.0 «добавить после срока» (TKDsite lateEntry.request / lateEntry.decide). Demo data only.
// Tournament 9 of the federation, its deadline has passed; athletes 11, 12 train in group 7 (the coach's), 13 in group 8
// of club 3; 12 is already entered, 11 has a pending request, 14 was taken out of the application.
const now = new Date('2026-11-08T09:00:00Z');
const late = { id: 9, type: 'competition', title: 'Кубок Мордовии', clubId: null, registrationDeadline: '2026-11-07T20:59:59.999Z', startsOn: '2026-11-15', endsOn: '2026-11-15' };
const open = { ...late, registrationDeadline: '2026-11-10T20:59:59.999Z' };
const c: Collections = {
  clubs: [{ id: 3, name: 'Клуб' }],
  points: [{ id: 30, clubId: 3 }],
  groups: [{ id: 7, name: 'Дети', pointId: 30 }, { id: 8, name: 'Подростки', pointId: 30 }],
  athletes: [
    { id: 11, fullName: 'Антонов Антон', status: 'active' }, { id: 12, fullName: 'Борисов Борис', status: 'active' },
    { id: 13, fullName: 'Васильев Василий', status: 'active' }, { id: 14, fullName: 'Григорьев Григорий', status: 'active' },
    { id: 15, fullName: 'Дмитриев Дмитрий', status: 'inactive' },
  ],
  memberships: [
    { id: 1, athleteId: 11, groupId: 7, active: true }, { id: 2, athleteId: 12, groupId: 7, active: true },
    { id: 3, athleteId: 13, groupId: 8, active: true }, { id: 4, athleteId: 14, groupId: 7, active: true },
  ],
  events: [late],
  eventEntries: [{ id: 40, eventId: 9, athleteId: 12, status: 'invited' }, { id: 41, eventId: 9, athleteId: 14, status: 'withdrawn' }],
  lateEntryRequests: [
    { id: 3, eventId: 9, athleteId: 13, status: 'declined', requestedAt: '2026-11-08T05:00:00Z', version: 2 },
    { id: 4, eventId: 9, athleteId: 11, status: 'pending', requestedAt: '2026-11-08T06:00:00Z', version: 1 },
    { id: 5, eventId: 9, athleteId: 14, status: 'approved', requestedAt: '2026-11-08T07:00:00Z', version: 2 },
    { id: 6, event_id: 20, athlete_id: 11, status: 'pending', requested_at: '2026-11-08T08:00:00Z', version: 1 },
    { id: 7, eventId: 9, athleteId: 13, status: 'pending', requestedAt: '2026-11-08T08:30:00Z', version: 1 },
  ],
};
const coach: Staff = { id: 5, fullName: 'Тренер', role: 'coach', groupIds: [7] };
const leader: Staff = { id: 6, fullName: 'Руководитель', role: 'club_leader', groupIds: [] };
const admin: Staff = { id: 1, fullName: 'Администратор', role: 'federation_admin', groupIds: [] };

describe('request after the deadline', () => {
  it('after the deadline a coach asks; before it, or for the administrator, the command is refused', () => {
    expect(buildLateEntryRequest(c, 'coach', late, 14, '  Болел  ', now)).toEqual({ ok: true, type: 'lateEntry.request', payload: { eventId: 9, athleteId: 14, note: 'Болел' } });
    expect(buildLateEntryRequest(c, 'club_leader', late, '14', '', now)).toEqual({ ok: true, type: 'lateEntry.request', payload: { eventId: 9, athleteId: 14 } });
    expect(buildLateEntryRequest(c, 'coach', open, 14, '', now)).toEqual({ ok: false, error: 'Срок подачи ещё не прошёл — добавьте спортсмена в заявку как обычно.' });
    expect(buildLateEntryRequest(c, 'federation_admin', late, 14, '', now)).toEqual({ ok: false, error: 'Администратор добавляет спортсмена в заявку сам.' });
  });

  it('other refusals: archived, not on the server yet, finished, already entered, does not train, a long note, already asked', () => {
    expect(buildLateEntryRequest(c, 'coach', { ...late, archivedAt: '2026-11-01T00:00:00Z' }, 14, '', now)).toEqual({ ok: false, error: EVENT_ARCHIVED_TEXT });
    expect(buildLateEntryRequest(c, 'coach', { ...late, id: 'local:abc' }, 14, '', now)).toMatchObject({ ok: false, error: expect.stringContaining('ещё не отправлен') });
    expect(buildLateEntryRequest(c, 'coach', { ...late, startsOn: '2026-11-06', endsOn: '2026-11-07' }, 14, '', now)).toEqual({ ok: false, error: 'Мероприятие уже прошло.' });
    expect(buildLateEntryRequest(c, 'coach', late, 12, '', now)).toEqual({ ok: false, error: 'Спортсмен уже в заявке.' });
    expect(buildLateEntryRequest(c, 'coach', late, 15, '', now)).toMatchObject({ ok: false, error: expect.stringContaining('не занимается') });
    expect(buildLateEntryRequest(c, 'coach', late, 14, 'я'.repeat(201), now)).toEqual({ ok: false, error: 'Комментарий — не длиннее 200 символов.' });
    expect(buildLateEntryRequest(c, 'coach', late, 14, 'я'.repeat(200), now).ok).toBe(true);
    expect(buildLateEntryRequest(c, 'coach', late, 11, '', now)).toEqual({ ok: false, error: 'Запрос уже отправлен.' });
  });

  it('candidates: the coach\'s athletes without an entry or a pending request', () => {
    expect(lateRequestCandidates(c, coach, late).map(a => a.id)).toEqual([14]);
    // Athlete 13 (group 8) is not the coach's; for the leader of the club he has a pending request (7), so he is not offered again.
    expect(lateRequestCandidates(c, leader, late).map(a => a.id)).toEqual([14]);
    expect(lateRequestCandidates({ ...c, lateEntryRequests: [] }, leader, late).map(a => a.id)).toEqual([11, 13, 14]);
  });
});

describe('decisions', () => {
  it('requests of the tournament: pending first; leader and administrator decide, a coach does not', () => {
    expect(lateRequestsFor(c, 9).map(r => r.id)).toEqual([7, 4, 5, 3]);
    expect(lateRequestsFor(c, 20).map(r => r.id)).toEqual([6]);
    expect(canDecideLate('club_leader')).toBe(true);
    expect(canDecideLate('federation_admin')).toBe(true);
    expect(canDecideLate('coach')).toBe(false);
    const pending = c.lateEntryRequests![1];
    expect(buildLateEntryDecision('club_leader', pending, true)).toEqual({ ok: true, type: 'lateEntry.decide', payload: { requestId: 4, approve: true }, entity: pending });
    expect(buildLateEntryDecision('federation_admin', pending, false)).toMatchObject({ ok: true, payload: { requestId: 4, approve: false } });
    expect(buildLateEntryDecision('coach', pending, true)).toEqual({ ok: false, error: 'Недостаточно прав.' });
    expect(buildLateEntryDecision('federation_admin', c.lateEntryRequests![0], true)).toEqual({ ok: false, error: 'Запрос уже рассмотрен.' });
    expect(buildLateEntryDecision('federation_admin', { id: 'local:x', status: 'pending' }, true)).toMatchObject({ ok: false, error: expect.stringContaining('ещё не отправлен') });
  });

  it('labels', () => {
    expect(lateStatusLabel('pending')).toBe('ждёт решения');
    expect(lateStatusLabel('approved')).toBe('одобрено — родитель получит приглашение');
    expect(lateStatusLabel('declined')).toBe('отклонено');
    expect(commandLabel('lateEntry.request')).toBe('Запрос «добавить после срока»');
    expect(commandLabel('lateEntry.decide')).toBe('Решение по запросу «добавить после срока»');
  });
});

describe('offline', () => {
  it('offline: the request shows as «ждёт решения» at once; an approval adds a queued entry', () => {
    const request = { id: 'cmd-1', type: 'lateEntry.request', payload: { eventId: 9, athleteId: 14, note: 'Болел' } };
    const asked = projectLateEntryCommand(c, request, 'local:cmd-1');
    expect(asked.lateEntryRequests?.slice(-1)).toEqual([{ id: 'local:cmd-1', eventId: 9, athleteId: 14, note: 'Болел', status: 'pending', version: 0, pendingSync: true }]);
    expect(lateRequestsFor({ ...c, ...asked }, 9)[0].id).toBe('local:cmd-1');
    expect(lateStatusLabel(lateRequestsFor({ ...c, ...asked }, 9)[0].status)).toBe('ждёт решения');
    // Asked again while one is pending: nothing is added.
    expect(projectLateEntryCommand(c, { ...request, payload: { eventId: 9, athleteId: 11 } }, 'local:cmd-1').lateEntryRequests).toEqual(c.lateEntryRequests);

    const approve = { id: 'cmd-2', type: 'lateEntry.decide', payload: { requestId: 4, approve: true } };
    const approved = projectLateEntryCommand(c, approve, 'local:cmd-2');
    expect(approved.lateEntryRequests?.find(r => r.id === 4)).toMatchObject({ status: 'approved', pendingSync: true });
    expect(approved.eventEntries?.slice(-1)).toEqual([{ id: 'local:cmd-2', eventId: 9, athleteId: 11, status: 'queued', lateEntry: true, pendingSync: true }]);
    const declined = projectLateEntryCommand(c, { ...approve, payload: { requestId: 4, approve: false } }, 'local:cmd-2');
    expect(declined.lateEntryRequests?.find(r => r.id === 4)?.status).toBe('declined');
    expect(declined.eventEntries).toEqual(c.eventEntries);

    // projectPending routes both commands; the candidate list no longer offers the asked athlete.
    const projected = projectPending(c, [request, approve]);
    expect(projected.lateEntryRequests?.find(r => r.id === 4)?.status).toBe('approved');
    expect(projected.eventEntries?.filter(e => e.status === 'queued').map(e => e.athleteId)).toEqual([11]);
    expect(lateRequestCandidates(projectPending(c, [request]), coach, late).map(a => a.id)).toEqual([]);
    // An approval of an athlete who is already entered adds no second entry.
    const entered = { ...c, eventEntries: [...(c.eventEntries || []), { id: 50, eventId: 9, athleteId: 11, status: 'invited' }] };
    expect(projectLateEntryCommand(entered, approve, 'local:cmd-2').eventEntries).toEqual(entered.eventEntries);
  });
});
