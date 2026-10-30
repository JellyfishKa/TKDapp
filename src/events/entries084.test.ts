import { describe, expect, it } from 'vitest';
import { entryStatusLabels } from '../athletes/athleteStats';
import { projectPending } from '../offlineQueue';
import { commandLabel, entryStatusLabel } from '../screens/model';
import type { Collections, Command } from '../types';
import { applicationEntries, buildEntryWithdraw } from './entryRules';
import { entryCandidates, eventDatesUpdate } from './federationEvents';
import { resultRows } from './resultRules';

// 0.8.4: tournament dates in «Изменить сведения о турнире» and «Убрать из заявки». Demo data only.
const event = { id: 7, type: 'competition', title: 'Кубок Тестовой области', clubId: 1, startsOn: '2026-10-25', endsOn: '2026-10-26', registrationDeadline: '2026-10-20', version: 3 };
const beforeDeadline = new Date(2026, 9, 19, 12, 0);
const afterDeadline = new Date(2026, 9, 24, 12, 0);
const base: Collections = {
  events: [event],
  athletes: [{ id: 5, fullName: 'Тестов Пётр Иванович', status: 'active' }, { id: 6, fullName: 'Пробная Анна Сергеевна', status: 'active' }],
  eventEntries: [{ id: 15, eventId: 7, athleteId: 5, status: 'verified', version: 4 }, { id: 16, eventId: 7, athleteId: 6, status: 'verified', version: 1 }],
  entryDisciplines: [{ id: '15:tul', entryId: 15, discipline: 'tul' }, { id: '16:tul', entryId: 16, discipline: 'tul' }],
  performances: [{ id: 41, entryId: 16, discipline: 'tul', placing: 2 }],
};
const entry15 = base.eventEntries![0];
const command = (type: string, payload: Record<string, unknown>, id = 'c1'): Command => ({ id, type, payload });

describe('tournament dates', () => {
  it('sends only changed dates as YYYY-MM-DD', () => {
    expect(eventDatesUpdate(event, '25.10.2026', '26.10.2026')).toEqual({ ok: true, changes: {} });
    expect(eventDatesUpdate(event, '24.10.2026', '26.10.2026')).toEqual({ ok: true, changes: { startsOn: '2026-10-24' } });
    expect(eventDatesUpdate(event, '25.10.2026', '27.10.2026')).toEqual({ ok: true, changes: { endsOn: '2026-10-27' } });
  });
  it('an empty end is a one-day tournament', () => {
    expect(eventDatesUpdate(event, '25.10.2026', '')).toEqual({ ok: true, changes: { endsOn: '2026-10-25' } });
    expect(eventDatesUpdate({ id: 8, startsOn: '2026-11-01', endsOn: null }, '01.11.2026', '')).toEqual({ ok: true, changes: { endsOn: '2026-11-01' } });
  });
  it('refuses a missing or wrong start, a wrong end and an end before the start', () => {
    expect(eventDatesUpdate(event, '', '26.10.2026').ok).toBe(false);
    expect(eventDatesUpdate(event, '32.10.2026', '26.10.2026').ok).toBe(false);
    expect(eventDatesUpdate(event, '25.10.2026', '26.13.2026').ok).toBe(false);
    expect(eventDatesUpdate(event, '25.10.2026', '24.10.2026')).toEqual({ ok: false, error: 'Турнир не может закончиться раньше, чем начался: проверьте даты.' });
  });
});

describe('«Убрать из заявки»', () => {
  it('coach before the deadline: event.entry.withdraw with the entry (its version becomes baseVersion)', () => {
    expect(buildEntryWithdraw(base, entry15, { role: 'coach', event, now: beforeDeadline })).toEqual({ ok: true, type: 'event.entry.withdraw', payload: { entryId: 15 }, entity: entry15 });
  });
  it('after the deadline only the administrator', () => {
    expect(buildEntryWithdraw(base, entry15, { role: 'club_leader', event, now: afterDeadline }).ok).toBe(false);
    expect(buildEntryWithdraw(base, entry15, { role: 'federation_admin', event, now: afterDeadline }).ok).toBe(true);
  });
  it('refused with results, for an unsent entry and twice', () => {
    expect(buildEntryWithdraw(base, base.eventEntries![1], { role: 'federation_admin', event, now: beforeDeadline }))
      .toEqual({ ok: false, error: 'У спортсмена уже есть результаты на этом турнире. Сначала отмените их в «Результатах».' });
    expect(buildEntryWithdraw(base, { ...entry15, id: 'local:x' }, { role: 'coach', event, now: beforeDeadline }).ok).toBe(false);
    expect(buildEntryWithdraw(base, { ...entry15, status: 'withdrawn' }, { role: 'coach', event, now: beforeDeadline }).ok).toBe(false);
  });
  it('offline: the entry is withdrawn at once, leaves the application and results, and the athlete is a candidate again', () => {
    const projected = projectPending(base, [{ ...command('event.entry.withdraw', { entryId: 15 }), entityId: 15, baseVersion: 4 }]);
    expect(projected.eventEntries!.find(entry => entry.id === 15)).toMatchObject({ status: 'withdrawn', pendingSync: true });
    expect(applicationEntries(projected, 7).map(entry => entry.id)).toEqual([16]);
    expect(resultRows(projected, 7).map(row => row.athleteId)).toEqual(['6']);
    expect(entryCandidates(projected, { role: 'club_leader', groupIds: [] }, event).map(athlete => athlete.id)).toEqual([5]);
    expect(entryCandidates(base, { role: 'club_leader', groupIds: [] }, event)).toEqual([]);
  });
  it('Russian labels: never raw statuses', () => {
    expect(commandLabel('event.entry.withdraw')).toBe('Снятие спортсмена с заявки');
    expect([entryStatusLabel('withdrawn'), entryStatusLabel('guardian_declined'), entryStatusLabel('queued')]).toEqual(['Снят с заявки', 'Родитель отказался', 'Ждёт отправки на сервер']);
    expect([entryStatusLabels.withdrawn, entryStatusLabels.guardian_declined]).toEqual(['Снят с заявки', 'Родитель отказался']);
  });
});
