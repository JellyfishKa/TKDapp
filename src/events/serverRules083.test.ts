import { describe, expect, it } from 'vitest';
import type { Collections } from '../types';
import {
  ATHLETE_ANONYMIZED_ENTRY, ATHLETE_INACTIVE_ENTRY, buildDisciplinesSet, deadlinePassed, disciplinesBlockReason, entryBlockReason, federationDay, sheetEntries,
} from './entryRules';
import { EVENT_LOCATION_MAX, buildEventCreate, entryCandidates, leaderAthleteClubIds } from './federationEvents';
import { applicationClubs, clubApplication, federationSummary } from './sendRules';
import { resultRows } from './resultRules';

// TKDsite 0.8.3 rules mirrored in the app: inactive / anonymized athletes, club-leader scope, deadline day, text limits.
const collections: Collections = {
  clubs: [{ id: 1, name: 'Сокол' }, { id: 2, name: 'Барс' }],
  points: [{ id: 10, clubId: 1, name: 'Зал 1' }, { id: 20, clubId: 2, name: 'Зал 2' }],
  groups: [{ id: 100, pointId: 10, name: 'Младшие' }, { id: 200, pointId: 20, name: 'Старшие' }],
  memberships: [
    { id: '100:5', groupId: 100, athleteId: 5, active: true }, { id: '100:6', groupId: 100, athleteId: 6, active: true }, { id: '100:7', groupId: 100, athleteId: 7, active: true },
    // 8: in a group of «Барс», home hall of «Сокол».
    { id: '200:8', groupId: 200, athleteId: 8, active: true },
  ],
  athletes: [
    { id: 5, fullName: 'Активный', status: 'active' },
    { id: 6, fullName: 'Выбывший', status: 'inactive' },
    { id: 7, fullName: 'Удалённый', status: 'active', anonymizedAt: '2026-10-01T10:00:00Z' },
    { id: 8, fullName: 'Чужая группа', status: 'active', homePointId: 10 },
    { id: 9, fullName: 'Без групп, зал Сокола', status: 'active', homePointId: 10 },
    { id: 10, fullName: 'Удалённый (snake)', status: 'active', anonymized_at: '2026-10-01' },
  ],
  events: [{ id: 7, title: 'Первенство', type: 'competition', clubId: null, startsOn: '2026-11-15' }],
  eventEntries: [
    { id: 15, eventId: 7, athleteId: 5, status: 'verified' }, { id: 16, eventId: 7, athleteId: 6, status: 'verified' },
    { id: 17, eventId: 7, athleteId: 7, status: 'verified' }, { id: 18, eventId: 7, athleteId: 99, status: 'verified' },
  ],
};
const event = collections.events![0];
const leader = { id: 2, role: 'club_leader' as const, groupIds: [], clubIds: [1] };
const names = (rows: Array<Record<string, unknown>>) => rows.map(row => row.fullName);

describe('entryBlockReason', () => {
  it('refuses inactive and anonymized athletes with the server wording', () => {
    expect(entryBlockReason(collections.athletes![0])).toBeNull();
    expect(entryBlockReason(collections.athletes![1])).toBe(ATHLETE_INACTIVE_ENTRY);
    expect(entryBlockReason(collections.athletes![2])).toBe(ATHLETE_ANONYMIZED_ENTRY);
    expect(entryBlockReason(collections.athletes![5])).toBe(ATHLETE_ANONYMIZED_ENTRY);
    expect(ATHLETE_INACTIVE_ENTRY).toBe('Спортсмен не занимается: сначала верните его в занимающиеся');
    expect(ATHLETE_ANONYMIZED_ENTRY).toBe('Данные спортсмена удалены по запросу: в заявку его не добавить');
  });
  it('a missing athlete or status does not block', () => {
    expect(entryBlockReason(undefined)).toBeNull();
    expect(entryBlockReason({ id: 1 })).toBeNull();
  });
});

describe('candidate pickers', () => {
  it('exclude inactive and anonymized athletes for the administrator', () => {
    expect(names(entryCandidates(collections, { id: 1, role: 'federation_admin', groupIds: [] }, event))).toEqual(['Чужая группа', 'Без групп, зал Сокола']);
  });
  it('a club leader reaches a home hall only when the athlete has no active membership', () => {
    expect(leaderAthleteClubIds(collections, 8)).toEqual(['2']);
    expect(leaderAthleteClubIds(collections, 9)).toEqual(['1']);
    expect(names(entryCandidates(collections, leader, event))).toEqual(['Без групп, зал Сокола']);
  });
  it('a coach keeps seeing active members of his groups only', () => {
    expect(names(entryCandidates(collections, { id: 3, role: 'coach', groupIds: [100] }, event))).toEqual([]);
  });
  it('club events drop anonymized athletes too', () => {
    const clubEvent = { id: 8, type: 'competition', clubId: 1 };
    expect(names(entryCandidates(collections, leader, clubEvent))).not.toContain('Удалённый');
    expect(names(entryCandidates(collections, leader, clubEvent))).not.toContain('Выбывший');
  });
});

describe('draw sheet, summary and application scope', () => {
  it('sheetEntries leaves out inactive and anonymized athletes, results keep them', () => {
    expect(sheetEntries(collections, 7).map(entry => entry.id)).toEqual([15, 18]);
    expect(resultRows(collections, 7).map(row => row.entry.id).sort()).toEqual([15, 16, 17, 18]);
  });
  it('the summary, clubs and club part count only the sheet entries', () => {
    expect(federationSummary(collections, 7).total).toBe(2);
    expect(applicationClubs(collections, 7).map(club => club.id)).toEqual(['1']);
    expect(clubApplication(collections, 7, '1').count).toBe(1);
  });
});

describe('disciplines.set before the start', () => {
  const entry = { id: 16, eventId: 7, athleteId: 6, status: 'verified', version: 1 };
  const form = { disciplines: ['tul' as const], weightCategory: '', judge: false };
  const before = new Date('2026-11-14T20:59:00Z'); // 23:59 on 14.11 in Moscow
  const startDay = new Date('2026-11-14T21:00:00Z'); // 00:00 on 15.11 in Moscow
  it('federation day is Moscow time', () => {
    expect(federationDay(before)).toBe('2026-11-14');
    expect(federationDay(startDay)).toBe('2026-11-15');
  });
  it('is refused with the server message until the tournament starts, allowed from startsOn', () => {
    expect(disciplinesBlockReason(collections.athletes![1], event, before)).toBe(ATHLETE_INACTIVE_ENTRY);
    expect(disciplinesBlockReason(collections.athletes![1], event, startDay)).toBeNull();
    expect(disciplinesBlockReason(collections.athletes![0], event, before)).toBeNull();
    expect(disciplinesBlockReason(collections.athletes![1], { id: 7 }, before)).toBeNull();
    expect(buildDisciplinesSet(entry, form, { role: 'federation_admin', event, now: before, athlete: collections.athletes![1] })).toEqual({ ok: false, error: ATHLETE_INACTIVE_ENTRY });
    expect(buildDisciplinesSet(entry, form, { role: 'federation_admin', event, now: startDay, athlete: collections.athletes![1] }).ok).toBe(true);
    expect(buildDisciplinesSet({ ...entry, athleteId: 7 }, form, { role: 'coach', event, now: before, athlete: collections.athletes![2] })).toEqual({ ok: false, error: ATHLETE_ANONYMIZED_ENTRY });
    expect(buildDisciplinesSet({ ...entry, athleteId: 5 }, form, { role: 'coach', event, now: before, athlete: collections.athletes![0] }).ok).toBe(true);
  });
});

describe('registration deadline as a plain date', () => {
  it('a plain YYYY-MM-DD ends at 23:59:59.999 Moscow time', () => {
    const day = { id: 1, registrationDeadline: '2026-11-15' };
    expect(deadlinePassed(day, new Date('2026-11-15T20:59:00Z'))).toBe(false);
    expect(deadlinePassed(day, new Date('2026-11-15T21:00:00Z'))).toBe(true);
    expect(deadlinePassed({ id: 1, registrationDeadline: '2026-11-15T20:59:59.999Z' }, new Date('2026-11-15T21:00:00Z'))).toBe(true);
  });
});

describe('text limits', () => {
  it('refuses a location above 500 characters when creating an event', () => {
    const base = { form: 'competition' as const, role: 'federation_admin', scope: '', defaultClubId: 1, title: 'Т', startsOn: '2026-11-15', endsOn: '2026-11-15' };
    expect(buildEventCreate({ ...base, location: 'а'.repeat(EVENT_LOCATION_MAX) }).ok).toBe(true);
    expect(buildEventCreate({ ...base, location: 'а'.repeat(EVENT_LOCATION_MAX + 1) }).ok).toBe(false);
  });
});
