import { describe, expect, it } from 'vitest';
import type { Collections } from '../types';
import { NO_ATHLETE_CLUB, athleteClubIds, entryProblems, entryRowProblems } from './entryRules';
import { FEDERATION_EVENT_LABEL, buildEventCreate, canArchiveEvent, canEditEvent, entryCandidates, eventOwnerLine, isFederationEvent, ownClubIds, sendClubChoice } from './federationEvents';
import { NO_CLUB, applicationClubs, clubApplication, federationSummary, inClubRow } from './sendRules';

// Federation tournament 7 (club_id NULL) and club event 8 of club 1 «Сокол».
const collections: Collections = {
  clubs: [{ id: 1, name: 'Сокол' }, { id: 2, name: 'Барс' }],
  points: [{ id: 10, clubId: 1, name: 'Зал 1' }, { id: 20, clubId: 2, name: 'Зал 2' }],
  groups: [{ id: 100, pointId: 10, name: 'Младшие' }, { id: 200, pointId: 20, name: 'Старшие' }],
  memberships: [
    { id: '100:5', groupId: 100, athleteId: 5, active: true }, { id: '200:6', groupId: 200, athleteId: 6, active: true },
    { id: '100:9', groupId: 100, athleteId: 9, active: false },
  ],
  athletes: [
    { id: 5, fullName: 'А', status: 'active' }, { id: 6, fullName: 'Б', status: 'active' },
    // 7: no group, home hall of «Барс»; 8: no group, no home hall; 9: left group 100, home hall of «Сокол».
    { id: 7, fullName: 'В', status: 'active', homePointId: 20 }, { id: 8, fullName: 'Г', status: 'active' }, { id: 9, fullName: 'Д', status: 'active', home_point_id: 10 },
  ],
  events: [{ id: 7, title: 'Первенство республики', type: 'competition', clubId: null }, { id: 8, title: 'Кубок клуба', type: 'competition', clubId: 1 }],
  eventEntries: [
    { id: 15, eventId: 7, athleteId: 5, status: 'verified' }, { id: 16, eventId: 7, athleteId: 6, status: 'verified' },
    { id: 17, eventId: 7, athleteId: 7, status: 'verified' }, { id: 18, eventId: 7, athleteId: 8, status: 'verified' },
  ],
};
const federationEvent = collections.events![0];
const clubEvent = collections.events![1];
const admin = { id: 1, role: 'federation_admin' as const, groupIds: [] };
const leader = { id: 2, role: 'club_leader' as const, groupIds: [] };
const coach = { id: 3, role: 'coach' as const, groupIds: [100] };

describe('1. federation tournament label and rights', () => {
  it('recognizes events without a club', () => {
    expect(isFederationEvent(federationEvent)).toBe(true);
    expect(isFederationEvent({ id: 1, club_id: null })).toBe(true);
    expect(isFederationEvent({ id: 1 })).toBe(true);
    expect(isFederationEvent(clubEvent)).toBe(false);
    expect(isFederationEvent({ id: 1, club_id: 3 })).toBe(false);
    expect(isFederationEvent(undefined)).toBe(false);
  });
  it('labels it «Турнир федерации» for every role, a club event by its club', () => {
    expect(eventOwnerLine(collections, federationEvent)).toBe(FEDERATION_EVENT_LABEL);
    expect(FEDERATION_EVENT_LABEL).toBe('Турнир федерации');
    expect(eventOwnerLine(collections, clubEvent)).toBe('Клуб: Сокол');
  });
  it('edit rule: only the administrator edits a federation tournament; club events are editable by all staff', () => {
    expect(canEditEvent('federation_admin', federationEvent)).toBe(true);
    expect(canEditEvent('club_leader', federationEvent)).toBe(false);
    expect(canEditEvent({ role: 'coach', id: 3 }, federationEvent)).toBe(false);
    expect(canEditEvent('club_leader', clubEvent)).toBe(true);
    expect(canEditEvent(coach, { ...clubEvent, createdBy: 99 })).toBe(true);
  });
  it('archive rule: admin all; leader his clubs; coach only club events he created; federation events admin only', () => {
    expect(canArchiveEvent(admin, federationEvent)).toBe(true);
    expect(canArchiveEvent(admin, clubEvent)).toBe(true);
    expect(canArchiveEvent(leader, clubEvent)).toBe(true);
    expect(canArchiveEvent({ ...leader, clubIds: [1] }, clubEvent)).toBe(true);
    expect(canArchiveEvent({ ...leader, clubIds: [2] }, clubEvent)).toBe(false);
    expect(canArchiveEvent(leader, federationEvent)).toBe(false);
    expect(canArchiveEvent(coach, { ...clubEvent, createdBy: 3 })).toBe(true);
    expect(canArchiveEvent(coach, { ...clubEvent, created_by: '3' })).toBe(true);
    expect(canArchiveEvent(coach, { ...clubEvent, createdBy: 4 })).toBe(false);
    expect(canArchiveEvent(coach, clubEvent)).toBe(false);
    expect(canArchiveEvent(coach, { ...federationEvent, createdBy: 3 })).toBe(false);
  });
});

describe('2. event.create', () => {
  const base = { title: 'Первенство', startsOn: '2026-11-15', endsOn: '2026-11-15', location: 'Саранск', defaultClubId: 1 };
  it('an admin competition is for the whole federation by default (no clubId)', () => {
    const built = buildEventCreate({ ...base, form: 'competition', role: 'federation_admin', scope: '' });
    expect(built).toEqual({ ok: true, payload: { type: 'competition', title: 'Первенство', startsOn: '2026-11-15', endsOn: '2026-11-15', location: 'Саранск' } });
    const explicit = buildEventCreate({ ...base, form: 'competition', role: 'federation_admin', scope: 'federation' });
    expect(explicit.ok && explicit.payload).not.toHaveProperty('clubId');
    expect(explicit.ok).toBe(true);
  });
  it('an admin may choose a club instead', () => {
    expect(buildEventCreate({ ...base, form: 'competition', role: 'federation_admin', scope: '2' })).toMatchObject({ ok: true, payload: { clubId: '2' } });
  });
  it('camps always need a club', () => {
    expect(buildEventCreate({ ...base, form: 'camp', role: 'federation_admin', scope: '', capacity: 20 })).toMatchObject({ ok: true, payload: { type: 'camp', clubId: 1, capacity: 20 } });
    expect(buildEventCreate({ ...base, form: 'camp', role: 'federation_admin', scope: 'federation', defaultClubId: null, capacity: 20 })).toMatchObject({ ok: false, error: expect.stringContaining('клуб') });
  });
  it('leaders always send their club', () => {
    expect(buildEventCreate({ ...base, form: 'competition', role: 'club_leader', scope: 'federation' })).toMatchObject({ ok: true, payload: { clubId: 1 } });
    expect(buildEventCreate({ ...base, form: 'competition', role: 'club_leader', scope: '', defaultClubId: undefined }).ok).toBe(false);
  });
});

describe('3. athletes that can be added to a federation tournament', () => {
  const fresh = { ...collections, eventEntries: [] };
  const ids = (rows: Array<{ id: unknown }>) => rows.map(row => row.id);
  it('coach: active members of his groups only', () => {
    expect(ids(entryCandidates(fresh, coach, federationEvent))).toEqual([5]);
    const viaGrant = { ...fresh, staffGrants: [{ id: '3:200', staffId: 3, groupId: 200 }] };
    expect(ids(entryCandidates(viaGrant, coach, federationEvent))).toEqual([5, 6]);
  });
  it('leader: athletes of his clubs by active group or home hall', () => {
    expect(ids(entryCandidates(fresh, { ...leader, clubIds: [2] }, federationEvent))).toEqual([6, 7]);
    expect(ids(entryCandidates(fresh, { ...leader, clubIds: [1] }, federationEvent))).toEqual([5, 9]);
    expect(ownClubIds({ clubs: [{ id: 1 }, { id: 4, archivedAt: '2026-01-01' }] }, leader)).toEqual(['1']);
  });
  it('admin: anyone; already entered athletes are left out', () => {
    expect(ids(entryCandidates(fresh, admin, federationEvent))).toEqual([5, 6, 7, 8, 9]);
    expect(ids(entryCandidates(collections, admin, federationEvent))).toEqual([9]);
  });
  it('club events keep the old list (no event-club filter)', () => {
    expect(ids(entryCandidates(fresh, leader, clubEvent))).toEqual([5, 6, 7, 8, 9]);
    // 0.8.1: a coach's former athletes (no live membership in his snapshot) are not offered: the server refuses them.
    expect(ids(entryCandidates(fresh, coach, clubEvent))).toEqual([5, 6]);
  });
});

describe("4. a row's club is the athlete's club, never the event's", () => {
  it('active group first, then the home hall, else none', () => {
    expect(athleteClubIds(collections, 5)).toEqual(['1']);
    expect(athleteClubIds(collections, 7)).toEqual(['2']);
    expect(athleteClubIds(collections, 9)).toEqual(['1']);
    expect(athleteClubIds(collections, 8)).toEqual([]);
  });
  it('drives the federation summary, the club filter and the club scope', () => {
    const summary = federationSummary(collections, 7);
    expect(summary.clubs.map(club => [club.clubId, club.athletes])).toEqual([['2', 2], ['1', 1], [NO_CLUB, 1]]);
    expect(applicationClubs(collections, 7).map(club => club.id)).toEqual(['2', '1']);
    expect(inClubRow(collections, 7, '2')).toBe(true);
    expect(inClubRow(collections, 8, NO_CLUB)).toBe(true);
    expect(clubApplication(collections, 7, '2').count).toBe(2);
  });
  it('reports «Не указан клуб спортсмена» when the athlete has none', () => {
    expect(NO_ATHLETE_CLUB).toBe('Не указан клуб спортсмена');
    expect(entryRowProblems(collections, collections.eventEntries![3])).toContain(NO_ATHLETE_CLUB);
    expect(entryRowProblems(collections, collections.eventEntries![2])).not.toContain(NO_ATHLETE_CLUB);
    expect(entryProblems({ id: 1 }, '', [])).not.toContain(NO_ATHLETE_CLUB);
    expect(entryProblems({ id: 1 }, '', [], new Date(), false)).toContain(NO_ATHLETE_CLUB);
  });
});

describe('5. club send in a federation tournament', () => {
  const clubs = [{ id: '1', name: 'Сокол' }, { id: '2', name: 'Барс' }];
  it('a leader with one club may omit clubId (no chips, sheet not filtered)', () => {
    expect(sendClubChoice({ role: 'club_leader', event: federationEvent, applicationClubs: clubs, ownClubs: [clubs[0]], chosen: '' }))
      .toEqual({ options: [], clubId: '1', sheetClubId: null, needsChoice: false });
    expect(sendClubChoice({ role: 'club_leader', event: federationEvent, applicationClubs: clubs, ownClubs: [], chosen: '' }))
      .toEqual({ options: [], clubId: null, sheetClubId: null, needsChoice: false });
  });
  it('a leader with several clubs must pick one of his clubs', () => {
    const own = [...clubs, { id: '3', name: 'Тигр' }];
    expect(sendClubChoice({ role: 'club_leader', event: federationEvent, applicationClubs: clubs, ownClubs: own, chosen: '' }))
      .toEqual({ options: clubs, clubId: null, sheetClubId: null, needsChoice: true });
    expect(sendClubChoice({ role: 'club_leader', event: federationEvent, applicationClubs: clubs, ownClubs: own, chosen: '2' })).toMatchObject({ clubId: '2', sheetClubId: '2', needsChoice: false });
  });
  it('the administrator must pass clubId (single club picked automatically)', () => {
    expect(sendClubChoice({ role: 'federation_admin', event: federationEvent, applicationClubs: clubs, ownClubs: clubs, chosen: '' })).toMatchObject({ options: clubs, needsChoice: true, clubId: null });
    expect(sendClubChoice({ role: 'federation_admin', event: federationEvent, applicationClubs: [clubs[1]], ownClubs: clubs, chosen: '' })).toEqual({ options: [], clubId: '2', sheetClubId: '2', needsChoice: false });
    expect(sendClubChoice({ role: 'federation_admin', event: federationEvent, applicationClubs: [], ownClubs: clubs, chosen: '' }).needsChoice).toBe(true);
  });
  it('club events keep the 0.5.0 behaviour', () => {
    expect(sendClubChoice({ role: 'club_leader', event: clubEvent, applicationClubs: [clubs[0]], ownClubs: clubs, chosen: '' })).toEqual({ options: [], clubId: '1', sheetClubId: '1', needsChoice: false });
    expect(sendClubChoice({ role: 'club_leader', event: clubEvent, applicationClubs: clubs, ownClubs: clubs, chosen: '' }).needsChoice).toBe(true);
    expect(sendClubChoice({ role: 'club_leader', event: clubEvent, applicationClubs: [], ownClubs: [clubs[0]], chosen: '' })).toEqual({ options: [], clubId: '1', sheetClubId: null, needsChoice: false });
  });
});
