import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  athleteGuestVisits, canAddGuests, filterGuestResults, guestPayload, guestQueryReady, guestSearchFailure, guestVisitTitle, lessonGuests, lessonPeriod,
  localGuestCandidates, monthPaidOf,
} from './guestVisits';
import { fetchGuests, toGuestCandidate } from './guestApi';
import { UNEXPECTED_ANSWER_MESSAGE } from './api';
import { lessonTallies } from './lessonRules';
import { projectPending } from './offlineQueue';
import { buildMonthReport, reportText } from './schedule/reports';
import { attendanceByMonth, lastVisits } from './athletes/athleteStats';
import { selectAttendance } from './screens/model';
import type { Collections, Command } from './types';

// Demo data: group 7 (hall «Зал на Ленина», club «Дракон») with members 1 and 2; athlete 3 trains in group 9 (hall «Зал
// на Мира», club «Тигр»); athlete 4 has stopped training. Lessons of October 2026, «now» is 20 October.
const now = new Date('2026-10-20T12:00:00');
const at = (day: string, time = '18:00') => new Date(`2026-10-${day}T${time}:00`).toISOString();
function base(): Collections {
  return {
    clubs: [{ id: 1, name: 'Дракон' }, { id: 2, name: 'Тигр' }],
    points: [{ id: 10, clubId: 1, name: 'Зал на Ленина' }, { id: 20, clubId: 2, name: 'Зал на Мира' }],
    groups: [{ id: 7, pointId: 10, name: 'Младшая' }, { id: 9, pointId: 20, name: 'Старшая' }],
    athletes: [
      { id: 1, fullName: 'Иванов Иван', status: 'active', birthDate: '2015-04-03' },
      { id: 2, fullName: 'Петрова Анна', status: 'active', birthDate: '2014-02-01' },
      { id: 3, fullName: 'Гостев Пётр', status: 'active', birthDate: '2013-06-07' },
      { id: 4, fullName: 'Гостева Ольга', status: 'inactive', birthDate: '2012-01-01' },
    ],
    memberships: [{ id: '7:1', groupId: 7, athleteId: 1, active: true }, { id: '7:2', groupId: 7, athleteId: 2, active: true }, { id: '9:3', groupId: 9, athleteId: 3, active: true }],
    lessons: [
      { id: 100, groupId: 7, startsAt: at('05'), conductedBy: 5 },
      { id: 101, groupId: 7, startsAt: at('12'), conductedBy: 5 },
      { id: 200, groupId: 9, startsAt: at('06'), conductedBy: 6 },
      { id: 201, groupId: 9, startsAt: at('13'), conductedBy: 6 },
      { id: 102, groupId: 7, startsAt: at('26') },
    ],
    attendance: [
      { id: '100:1', lessonId: 100, athleteId: 1, present: true, version: 1 },
      { id: '100:2', lessonId: 100, athleteId: 2, present: false, version: 1 },
      { id: '101:1', lessonId: 101, athleteId: 1, present: true, version: 1 },
      { id: '101:2', lessonId: 101, athleteId: 2, present: true, version: 1 },
      { id: '200:3', lessonId: 200, athleteId: 3, present: false, version: 1 },
      { id: '201:3', lessonId: 201, athleteId: 3, present: true, version: 1 },
      // Athlete 3 made up the missed lesson of 6 October as a guest of group 7.
      { id: '101:3', lessonId: 101, athleteId: 3, present: true, version: 1, guest: true, athleteName: 'Гостев Пётр', athleteClubName: 'Тигр', guestMonthPaid: false },
    ],
    charges: [{ id: 1, athleteId: 3, kind: 'monthly_subscription', periodStart: '2026-10-01', amountKopecks: 350000, paidKopecks: 100000, status: 'open' }],
  };
}

describe('guest search rules', () => {
  it('needs at least three letters, like the server', () => {
    expect(['', 'ab', ' и в ', '123', '%%%'].map(guestQueryReady)).toEqual([false, false, false, false, false]);
    expect(['Ива', 'и в а', 'Ёлк'].map(guestQueryReady)).toEqual([true, true, true]);
  });
  it('month status: paid / unpaid or partly paid / nothing to judge by (server monthPaid)', () => {
    const c = base();
    expect(monthPaidOf(c, 3, '2026-10-01')).toBe(false);
    c.charges = [{ ...c.charges![0], paidKopecks: 350000 }];
    expect(monthPaidOf(c, 3, '2026-10-01')).toBe(true);
    expect(monthPaidOf(c, 1, '2026-10-01')).toBe(null);
    c.prices = [{ id: 1, code: 'monthly_subscription', amountKopecks: 300000, effectiveFrom: '2026-01-01', pointId: null }];
    expect(monthPaidOf(c, 1, '2026-10-01')).toBe(false);
  });
  it('offline pick: active athletes outside the group, not yet on the lesson, every word in the name', () => {
    const c = base();
    const lesson = c.lessons![4];
    expect(localGuestCandidates(c, lesson, 'гост')).toEqual([
      { id: '3', fullName: 'Гостев Пётр', clubName: 'Тигр', birthYear: 2013, monthPaid: false },
    ]);
    expect(localGuestCandidates(c, lesson, 'Иванов')).toEqual([]);                 // a member of the group
    expect(localGuestCandidates(c, c.lessons![1], 'Гостев')).toEqual([]);         // already a guest of this lesson
    expect(localGuestCandidates(c, lesson, 'Пётр Гостев').map(row => row.id)).toEqual(['3']);
    expect(localGuestCandidates(c, lesson, 'Го')).toEqual([]);
  });
  it('online results drop members and athletes already on the lesson', () => {
    const c = base();
    const rows = [1, 3, 8].map(id => ({ id: String(id), fullName: `Спортсмен ${id}`, clubName: null, birthYear: null, monthPaid: null }));
    expect(filterGuestResults(c, c.lessons![1], rows).map(row => row.id)).toEqual(['8']);
    expect(filterGuestResults(c, c.lessons![4], rows).map(row => row.id)).toEqual(['3', '8']);
  });
  it('guests only on group lessons that are not cancelled', () => {
    expect(canAddGuests({ id: 1, groupId: 7 })).toBe(true);
    expect(canAddGuests({ id: 1, groupId: 7, cancelledAt: '2026-10-19T10:00:00Z' })).toBe(false);
    expect(canAddGuests({ id: 1, athleteId: 3, kind: 'individual' })).toBe(false);
    expect(canAddGuests(undefined)).toBe(false);
  });
  it('the lesson month decides which month must be paid', () => {
    expect(lessonPeriod({ id: 1, startsAt: at('12') })).toBe('2026-10-01');
    expect(lessonPeriod(undefined, now)).toBe('2026-10-01');
  });
});

describe('offline projection of a guest tap', () => {
  const guest = { id: '3', fullName: 'Гостев Пётр', clubName: 'Тигр', birthYear: 2013, monthPaid: false };
  it('shows the guest with name, club and the unpaid month before the server answers', () => {
    const c = base();
    c.attendance = c.attendance!.filter(row => row.lessonId !== 101 || !row.guest);
    const tap: Command = { id: 'g1', type: 'attendance.upsert', baseVersion: 0, payload: guestPayload(102, guest, true) };
    expect(tap.payload).toEqual({ lessonId: 102, athleteId: '3', present: true, guest: true, guestName: 'Гостев Пётр', guestClubName: 'Тигр', guestMonthPaid: false });
    const projected = projectPending(c, [tap]);
    expect(projected.attendance!.at(-1)).toMatchObject({ lessonId: '102', athleteId: '3', present: true, guest: true, athleteName: 'Гостев Пётр',
      athleteClubName: 'Тигр', guestMonthPaid: false, pendingSync: true, version: 0 });
    expect(lessonGuests(projected, 102)).toMatchObject([{ id: '3', fullName: 'Гостев Пётр', clubName: 'Тигр', monthPaid: false, present: true }]);
  });
  it('unmarking a synced guest keeps it a guest mark with its name', () => {
    const c = base();
    const untap: Command = { id: 'g2', type: 'attendance.upsert', baseVersion: 1, payload: { lessonId: 101, athleteId: 3, present: false, guest: true } };
    const row = projectPending(c, [untap]).attendance!.find(item => item.id === '101:3');
    expect(row).toMatchObject({ present: false, guest: true, athleteName: 'Гостев Пётр', athleteClubName: 'Тигр', guestMonthPaid: false, version: 1 });
  });
  it('a member tap stays a plain mark', () => {
    const tap: Command = { id: 'm1', type: 'attendance.upsert', payload: { lessonId: 102, athleteId: 1, present: true } };
    expect(projectPending(base(), [tap]).attendance!.at(-1)!.guest).toBeUndefined();
  });
  it('the attendance screen lists guests apart from the group roster', () => {
    const view = selectAttendance(base(), [], {}, '7', '101', now);
    expect(view.roster.map(a => a.id)).toEqual([1, 2]);
    expect(view.guests.map(g => [g.id, g.fullName, g.monthPaid, g.present])).toEqual([['3', 'Гостев Пётр', false, true]]);
    expect(view.presentFor({ id: '3' })).toBe(true);
  });
});

describe('statistics with guests', () => {
  it('guest marks are never expected and never in the group attendance, but the lesson took place', () => {
    const tallies = lessonTallies(base(), now);
    const lesson101 = tallies.find(t => t.lesson.id === 101)!;
    expect([[...lesson101.expected], [...lesson101.present], [...lesson101.guests]]).toEqual([['1', '2'], ['1', '2'], ['3']]);
    const onlyGuest = lessonTallies({ lessons: [{ id: 5, groupId: 7, startsAt: at('19') }], attendance: [{ id: 'x', lessonId: 5, athleteId: 3, present: true, guest: true }] }, now);
    expect(onlyGuest.map(t => [t.expected.size, t.present.size, t.guests.size])).toEqual([[0, 0, 1]]);
  });
  it('month report: guests counted separately («гости: N»), group percent unchanged, the guest\'s own visits shown', () => {
    const report = buildMonthReport(base(), '2026-10', { now });
    const younger = report.groups.find(g => g.groupId === '7')!;
    expect([younger.expected, younger.present, younger.percent, younger.guests]).toEqual([4, 3, 75, 1]);
    expect(younger.lessons.map(line => [line.lessonId, line.present, line.expected, line.guests])).toEqual([['100', 1, 2, 0], ['101', 2, 2, 1], ['102', 0, 0, 0]]);
    expect(younger.athletes.map(a => a.athleteId)).toEqual(['1', '2']);
    const older = report.groups.find(g => g.groupId === '9')!;
    expect(older.athletes).toEqual([{ athleteId: '3', name: 'Гостев Пётр', expected: 2, attended: 1,
      absent: 1, unmarked: 0, percent: 50, guestVisits: 1,
      visits: [{ lessonId: '200', startsAt: at('06'), status: 'absent' }, { lessonId: '201', startsAt: at('13'), status: 'present' }] }]);
    expect(report.totals).toMatchObject({ guests: 1, percent: 67 });
    const text = reportText(report);
    expect(text).toContain('Посещаемость 75%, гости: 1');
    expect(text).toContain('Гостев Пётр: 1 из 2 (50%), не был: 1, без отметки: 0, гостем в других группах: 1');
  });
  it('athlete card: the guest visit counts in the athlete\'s own month (made-up lesson), at most 100%', () => {
    expect(attendanceByMonth(base(), 3, now)).toEqual([{ month: '2026-10', held: 2, attended: 1, guest: 1, visits: 2, percent: 100 }]);
    const extra = base();
    extra.attendance = [...extra.attendance!, { id: '100:3', lessonId: 100, athleteId: 3, present: true, guest: true }];
    expect(attendanceByMonth(extra, 3, now)[0]).toMatchObject({ guest: 2, visits: 3, percent: 100 });
    expect(attendanceByMonth(base(), 1, now)[0]).toMatchObject({ held: 2, attended: 2, guest: 0, visits: 2 });
  });
  it('the guest\'s own coach sees visits of a lesson outside his snapshot («в другом зале: …»)', () => {
    // Coach of group 9: the snapshot has no lessons of group 7, the mark carries the lesson time and hall.
    const c = base();
    c.lessons = c.lessons!.filter(l => l.groupId === 9);
    c.attendance = c.attendance!.map(row => row.guest ? { ...row, lessonStartsAt: at('12'), lessonPointName: 'Зал на Ленина', lessonGroupName: 'Младшая' } : row);
    expect(athleteGuestVisits(c, 3, now)).toEqual([{ lessonId: '101', startsAt: at('12'), month: '2026-10', hallName: 'Зал на Ленина', groupName: 'Младшая' }]);
    expect(attendanceByMonth(c, 3, now)[0]).toMatchObject({ held: 2, attended: 1, guest: 1, visits: 2 });
    expect(lastVisits(c, 3, 5).map(v => [v.lessonId, v.title, v.guest === true])).toEqual([['201', 'Старшая', false], ['101', 'в другом зале: Зал на Ленина', true]]);
  });
  it('future, absent and cancelled guest marks are not visits', () => {
    const c = base();
    c.attendance = [
      { id: 'a', lessonId: 102, athleteId: 3, present: true, guest: true },
      { id: 'b', lessonId: 100, athleteId: 3, present: false, guest: true },
      { id: 'c', lessonId: 300, athleteId: 3, present: true, guest: true, lessonStartsAt: at('07') },
    ];
    c.lessons = [...c.lessons!, { id: 300, groupId: 7, startsAt: at('07'), cancelledAt: '2026-10-06T10:00:00Z' }];
    expect(athleteGuestVisits(c, 3, now)).toEqual([]);
  });
  it('visit titles', () => {
    expect(guestVisitTitle({ hallName: 'Зал на Мира', groupName: 'Старшая' })).toBe('в другом зале: Зал на Мира');
    expect(guestVisitTitle({ hallName: '', groupName: 'Старшая' })).toBe('гостем в группе «Старшая»');
    expect(guestVisitTitle({ hallName: '', groupName: '' })).toBe('гостем в другой группе');
  });
});

describe('guest search API', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it('reads only the minimal fields and encodes the query', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ period: '2026-10-01', athletes: [
      { id: '3', fullName: 'Гостев Пётр', clubName: 'Тигр', birthYear: 2013, monthPaid: false, phone: '+7999' },
      { id: '8', fullName: 'Без Клуба', clubName: null, birthYear: null, monthPaid: null },
      { id: '', fullName: 'Без id' },
    ] }) }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await fetchGuests('https://tkd.example', 'token', ' Гост ')).toEqual([
      { id: '3', fullName: 'Гостев Пётр', clubName: 'Тигр', birthYear: 2013, monthPaid: false },
      { id: '8', fullName: 'Без Клуба', clubName: null, birthYear: null, monthPaid: null },
    ]);
    expect(fetchMock).toHaveBeenCalledWith(`https://tkd.example/api/mobile/athletes/guest-search?q=${encodeURIComponent('Гост')}`,
      expect.objectContaining({ headers: { Accept: 'application/json', Authorization: 'Bearer token' }, signal: expect.anything() }));
  });
  it('passes the server message and status on (400 short query, 401 expired token)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ error: 'Введите не меньше трёх букв фамилии или имени' }) })));
    await expect(fetchGuests('https://tkd.example', 'token', 'ab')).rejects.toMatchObject({ status: 400, message: 'Введите не меньше трёх букв фамилии или имени' });
  });
  it('treats a 2xx page that is not JSON (Wi-Fi login page) as no connection: the athletes on the phone are offered (0.8.3)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } })));
    const error = await fetchGuests('https://tkd.example', 'token', 'Гост').catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 200, message: UNEXPECTED_ANSWER_MESSAGE });
    expect(guestSearchFailure(error)).toEqual({ offline: true });
  });
  it('normalises odd rows', () => {
    expect(toGuestCandidate({ id: 5, fullName: 'Имя', birthYear: '2014', monthPaid: 'yes', clubName: '' })).toEqual({ id: '5', fullName: 'Имя', clubName: null, birthYear: 2014, monthPaid: null });
  });
});

describe('0.8.1 guest search failures', () => {
  const withStatus = (status: number, message: string) => Object.assign(new Error(message), { status });
  it('falls back to the athletes on the phone only on a network failure (no status)', () => {
    expect(guestSearchFailure(new TypeError('Network request failed'))).toEqual({ offline: true });
    expect(guestSearchFailure(undefined)).toEqual({ offline: true });
  });
  it('shows the server message for 400 / 404 / 429 / 500', () => {
    expect(guestSearchFailure(withStatus(400, 'Введите хотя бы три буквы'))).toEqual({ offline: false, message: 'Введите хотя бы три буквы' });
    expect(guestSearchFailure(withStatus(429, 'Слишком много запросов'))).toEqual({ offline: false, message: 'Слишком много запросов' });
    expect(guestSearchFailure(withStatus(500, ''))).toEqual({ offline: false, message: 'Ошибка сервера (500)' });
    expect(guestSearchFailure(withStatus(404, 'Not found'))).toMatchObject({ offline: false });
  });
});
