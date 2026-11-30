import { describe, expect, it } from 'vitest';
import { canRetryConflict, commandLabel, conflictSubject, entryStatusLabel, greeting, homeLessons, myGroups, roleLabel, selectAttendance, unfinishedLessons, unassignedCount, type LessonCard, type LessonState } from './model';
import { asText, sameId, type Collections, type Command, type Entity, type Staff } from '../types';
import { pendingAttendanceFor } from '../offlineQueue';
import { expectedLessonAthleteIds, isCancelled } from '../lessonRules';

const coach: Staff = { id: 5, fullName: 'Петров Пётр', role: 'coach', groupIds: [1] };
const at = (h: number, m = 0, day = 19) => new Date(2026, 9, day, h, m).toISOString();
const base: Collections = {
  groups: [{ id: 1, name: 'Младшие', pointId: 10 }, { id: 2, name: 'Старшие', pointId: 10 }],
  points: [{ id: 10, name: 'Зал на Ленина' }],
  athletes: [{ id: 7, fullName: 'Иван' }, { id: 8, fullName: 'Анна' }, { id: 9, fullName: 'Без группы' }],
  memberships: [{ id: '1:7', groupId: 1, athleteId: 7 }, { id: '1:8', groupId: 1, athleteId: 8 }, { id: '2:8', groupId: 2, athleteId: 8, active: false }],
  lessons: [
    { id: 100, groupId: 1, startsAt: at(18), endsAt: at(19, 30) },
    { id: 101, groupId: 1, startsAt: at(9), endsAt: at(10) },
    { id: 102, groupId: 2, startsAt: at(18) },
    { id: 103, groupId: 1, startsAt: at(18, 0, 21), endsAt: at(19, 0, 21) },
  ],
  attendance: [{ id: 'a', lessonId: 100, athleteId: 7, present: true }],
};

describe('home screen model', () => {
  it('shows only my groups and orders today lessons by time with states', () => {
    const { today, upcoming } = homeLessons(base, coach, [], undefined, new Date(2026, 9, 19, 18, 30));
    expect(today.map(c => c.lesson.id)).toEqual([101, 100]);
    expect(today.map(c => c.state)).toEqual(['past', 'now']);
    expect(today[1]).toMatchObject({ present: 1, filled: 1, total: 2, place: { name: 'Зал на Ленина' } });
    expect(upcoming).toEqual([]);
  });
  it('counts pending (offline) attendance marks', () => {
    const outbox = [{ id: 'c', type: 'attendance.upsert', payload: { lessonId: 100, athleteId: 8, present: true } }];
    const { today } = homeLessons(base, coach, outbox, undefined, new Date(2026, 9, 19, 17, 0));
    expect(today.find(c => c.lesson.id === 100)).toMatchObject({ present: 2, filled: 2, state: 'soon' });
  });
  it('offers upcoming lessons once today is over', () => {
    const { today, upcoming } = homeLessons(base, coach, [], undefined, new Date(2026, 9, 19, 21, 0));
    expect(today.every(c => c.state === 'past')).toBe(true);
    expect(upcoming.map(c => c.lesson.id)).toEqual([103]);
  });
  it('falls back to every visible group when the staff member has no granted groups', () => {
    expect(myGroups(base, { ...coach, role: 'federation_admin', groupIds: [] }).map(g => g.id)).toEqual([1, 2]);
  });
  it('counts athletes without an active group', () => {
    expect(unassignedCount(base)).toBe(1);
  });
  it('does not count inactive athletes as unassigned', () => {
    expect(unassignedCount({ ...base, athletes: [...base.athletes!, { id: 10, fullName: 'Ушёл', status: 'inactive' }] })).toBe(1);
  });
});

/** Reference implementation using a full scan per lesson. */
function referenceHomeLessons(collections: Collections, staff: Staff, outbox: Command[], idMappings: Record<string, string> | undefined, now: Date, upcomingDays = 14, upcomingLimit = 3) {
  const groups = myGroups(collections, staff);
  const groupIds = new Set(groups.map(g => asText(g.id)));
  const athletes = collections.athletes || []; const attendance = collections.attendance || []; const points = collections.points || [];
  const pendingAttendance = outbox.filter(c => c.type === 'attendance.upsert');
  const markFor = (lessonId: unknown, athleteId: unknown) => {
    const pending = pendingAttendanceFor(pendingAttendance, lessonId, athleteId, local => idMappings?.[local] || null);
    return pending !== null ? pending : attendance.find(a => sameId(a.athleteId, athleteId) && sameId(a.lessonId, lessonId))?.present;
  };
  const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const horizon = new Date(now); horizon.setHours(0, 0, 0, 0); horizon.setDate(horizon.getDate() + upcomingDays + 1);
  const cards = (collections.lessons || []).flatMap(lesson => {
    if (!groupIds.has(asText(lesson.groupId))) return [];
    const start = new Date(asText(lesson.startsAt));
    if (Number.isNaN(start.getTime())) return [];
    const parsedEnd = new Date(asText(lesson.endsAt));
    const end = Number.isNaN(parsedEnd.getTime()) || parsedEnd <= start ? new Date(start.getTime() + 90 * 60 * 1000) : parsedEnd;
    const group = groups.find(g => sameId(g.id, lesson.groupId));
    const expected = expectedLessonAthleteIds(collections, lesson);
    const roster = athletes.filter(a => expected.has(asText(a.id)));
    const values = roster.map(a => markFor(lesson.id, a.id));
    const state: LessonState = end < now ? 'past' : start <= now ? 'now' : 'soon';
    const card: LessonCard = { lesson, group, place: points.find(p => sameId(p.id, group?.pointId)), start, end, state, present: values.filter(value => value === true).length, filled: values.filter(value => typeof value === 'boolean').length, total: roster.length, conducted: lesson.conducted === true || lesson.conductedBy != null, cancelled: isCancelled(lesson) };
    return [card];
  }).sort((a, b) => a.start.getTime() - b.start.getTime());
  const today = cards.filter(c => sameDay(c.start, now));
  const todayLeft = today.some(c => c.state !== 'past' && !c.cancelled);
  const upcoming = todayLeft ? [] : cards.filter(c => c.start > now && !sameDay(c.start, now) && c.start < horizon && !c.cancelled).slice(0, upcomingLimit);
  return { today, upcoming };
}

describe('home lessons (0.8.2 performance rewrite)', () => {
  const rich: Collections = {
    ...base,
    groups: [...base.groups!, { id: 3, name: 'Чужая', pointId: 10 }],
    athletes: [...base.athletes!, { id: 11, fullName: 'Ушёл', status: 'inactive' }, { id: 12, fullName: 'Индивидуал' }],
    memberships: [...base.memberships!, { id: '1:11', groupId: 1, athleteId: 11 }, { id: '3:12', groupId: 3, athleteId: 12 }, { id: '2:7', groupId: 2, athleteId: 7 }],
    lessons: [
      ...base.lessons!,
      { id: 110, groupId: 1, startsAt: at(12), endsAt: at(11), cancelledAt: '2026-10-18T10:00:00Z', cancelReason: 'Праздник' },
      { id: 111, groupId: 1, startsAt: at(18, 0, 20), cancelled: true },
      { id: 112, groupId: 1, startsAt: at(18, 0, 22), athleteId: 12 },
      { id: 113, groupId: 3, startsAt: at(15) },
      { id: 114, groupId: 1, startsAt: at(18, 0, 1) },
      { id: 115, groupId: 1, startsAt: at(18, 0, 1).replace('2026-10', '2026-12') },
      { id: 116, groupId: 1, startsAt: 'bad' },
      { id: 'local:c9', groupId: 1, startsAt: at(20, 0, 19), conductedBy: 5 },
      { id: 117, groupId: 2, startsAt: at(7, 0, 23), endsAt: at(8, 0, 23) },
    ],
    attendance: [
      ...base.attendance!,
      { id: 'b', lessonId: 100, athleteId: 8, present: false },
      { id: 'c', lessonId: 100, athleteId: 11, present: true },
      { id: 'd', lessonId: 114, athleteId: 7, present: true },
      { id: 'e', lessonId: 900, athleteId: 7, present: true },
      { id: 'f', lessonId: 112, athleteId: 12, present: true },
    ],
  };
  const outbox: Command[] = [
    { id: 'p1', type: 'attendance.upsert', payload: { lessonId: 100, athleteId: 8, present: true } },
    { id: 'p2', type: 'attendance.upsert', payload: { lessonId: 100, athleteId: 7, present: false } },
    { id: 'p3', type: 'lesson.create', payload: { groupId: 1 } },
    { id: 'p4', type: 'attendance.upsert', payload: { lessonId: 'local:c9', athleteId: 7, present: true } },
    { id: 'p5', type: 'attendance.upsert', payload: { lessonId: 100, athleteId: 7, present: true } },
    { id: 'p6', type: 'attendance.upsert', payload: { lessonId: 'local:c8', athleteId: 8, present: true } },
  ];
  const mappings = { 'local:c8': 'local:c9' };
  const admin: Staff = { ...coach, role: 'federation_admin', groupIds: [] };
  const twoGroups: Staff = { ...coach, groupIds: [1, 2] };

  it('returns the same cards as the full scan for every staff and time of day', () => {
    for (const staff of [coach, twoGroups, admin]) {
      for (const now of [new Date(2026, 9, 19, 8), new Date(2026, 9, 19, 18, 30), new Date(2026, 9, 19, 21), new Date(2026, 9, 19, 22), new Date(2026, 9, 20, 23, 59), new Date(2026, 9, 24, 12), new Date(2026, 11, 31, 12)]) {
        for (const ids of [undefined, mappings]) expect(homeLessons(rich, staff, outbox, ids, now)).toEqual(referenceHomeLessons(rich, staff, outbox, ids, now));
      }
    }
    expect(homeLessons(rich, coach, outbox, mappings, new Date(2026, 9, 19, 18, 30)).today.find(c => c.lesson.id === 100)).toMatchObject({ present: 3, filled: 3, total: 3 });
  });
  it('keeps a cancelled lesson in «today» but never offers it as upcoming', () => {
    const { today, upcoming } = homeLessons(rich, coach, [], undefined, new Date(2026, 9, 19, 22));
    expect(today.find(c => c.lesson.id === 110)).toMatchObject({ cancelled: true });
    expect(upcoming.map(c => c.lesson.id)).toEqual([103, 112]);
  });
  it('builds the home screen for a season of lessons and marks quickly', () => {
    // Bug hunt 2026-10-22: 300 athletes, 12 groups, 26 weeks (936 lessons, 23 400 marks) took 10 s for an admin on desktop V8.
    const day = 24 * 60 * 60 * 1000; const today = new Date(2026, 9, 19, 12).getTime();
    const big: Collections = { groups: [], points: [{ id: 10, name: 'Зал' }], athletes: [], memberships: [], lessons: [], attendance: [] };
    for (let g = 1; g <= 12; g++) big.groups!.push({ id: g, name: `Группа ${g}`, pointId: 10 });
    for (let a = 1; a <= 300; a++) { big.athletes!.push({ id: a, fullName: `Спортсмен ${a}` }); big.memberships!.push({ id: `${a}`, groupId: (a % 12) + 1, athleteId: a }); }
    let lessonId = 1;
    for (let week = -20; week < 6; week++) for (let g = 1; g <= 12; g++) for (const offset of [0, 2, 4]) {
      const lesson = { id: lessonId++, groupId: g, startsAt: new Date(today + (week * 7 + offset) * day).toISOString() };
      big.lessons!.push(lesson);
      for (const athlete of big.memberships!.filter(m => m.groupId === g)) big.attendance!.push({ id: `${lesson.id}:${athlete.athleteId}`, lessonId: lesson.id, athleteId: athlete.athleteId, present: lesson.id % 3 !== 0 });
    }
    expect(big.lessons).toHaveLength(936);
    expect(big.attendance).toHaveLength(23400);
    const startedAt = performance.now();
    const view = homeLessons(big, admin, [], undefined, new Date(today));
    const elapsed = performance.now() - startedAt;
    expect(view.today.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(1000); // ~10 ms after the fix; generous bound so slow CI never flakes.
  });
});

describe('attendance selection', () => {
  it('defaults to the first group and the lesson in progress', () => {
    const view = selectAttendance(base, [], undefined, '', '', new Date(2026, 9, 19, 18, 30));
    expect(view.selectedGroupEntity?.id).toBe(1);
    expect(view.activeLesson?.id).toBe(100);
    expect(view.roster.map(a => a.id)).toEqual([7, 8]);
  });
  it('otherwise picks the most recent started lesson, never a far future one', () => {
    expect(selectAttendance(base, [], undefined, '1', '', new Date(2026, 9, 19, 20, 0)).activeLesson?.id).toBe(100);
    expect(selectAttendance(base, [], undefined, '1', '', new Date(2026, 9, 19, 12, 0)).activeLesson?.id).toBe(101);
    expect(selectAttendance(base, [], undefined, '1', '', new Date(2026, 9, 22, 12, 0)).activeLesson?.id).toBe(103);
  });
  it('falls back to the nearest upcoming lesson when none has started', () => {
    expect(selectAttendance(base, [], undefined, '1', '', new Date(2026, 9, 19, 8, 0)).activeLesson?.id).toBe(101);
  });
  it('prefers a lesson starting within the hour today over last week\'s one', () => {
    // 17:50 on 21.10: 100 (19.10) has started long ago, 103 starts at 18:00 today.
    expect(selectAttendance(base, [], undefined, '1', '', new Date(2026, 9, 21, 17, 50)).activeLesson?.id).toBe(103);
    expect(selectAttendance(base, [], undefined, '1', '', new Date(2026, 9, 21, 16, 30)).activeLesson?.id).toBe(100);
    // The lesson in progress still wins over the next one.
    const back2back: Collections = { ...base, lessons: [...base.lessons!, { id: 106, groupId: 1, startsAt: at(19, 0), endsAt: at(20, 0) }] };
    expect(selectAttendance(back2back, [], undefined, '1', '', new Date(2026, 9, 19, 18, 30)).activeLesson?.id).toBe(100);
  });
  it('does not jump to tomorrow\'s lesson before midnight', () => {
    const late: Collections = { ...base, lessons: [...base.lessons!, { id: 107, groupId: 1, startsAt: new Date(2026, 9, 20, 0, 15).toISOString() }] };
    expect(selectAttendance(late, [], undefined, '1', '', new Date(2026, 9, 19, 23, 40)).activeLesson?.id).toBe(100);
  });
  it('shows the default lesson first and the rest nearest to now', () => {
    const view = selectAttendance(base, [], undefined, '1', '', new Date(2026, 9, 19, 18, 30));
    expect(view.visibleLessons.map(l => l.id)).toEqual([100, 101, 103]);
    const evening = selectAttendance({ ...base, lessons: [...base.lessons!, { id: 104, groupId: 1, startsAt: at(18, 0, 5) }, { id: 105, groupId: 1, startsAt: 'bad' }] }, [], undefined, '1', '', new Date(2026, 9, 20, 10, 0));
    expect(evening.visibleLessons.map(l => l.id)).toEqual([100, 101, 103, 104, 105]);
  });
  it('ignores a stale lesson selection from another group', () => {
    expect(selectAttendance(base, [], undefined, '1', '102', new Date(2026, 9, 19, 18, 30)).activeLesson?.id).toBe(100);
  });
  it('hides athletes who no longer train, unless already marked present on the lesson', () => {
    const c: Collections = { ...base, athletes: [{ id: 7, fullName: 'Иван' }, { id: 8, fullName: 'Анна', status: 'inactive' }] };
    const view = selectAttendance(c, [], undefined, '1', '101', new Date(2026, 9, 19, 18, 30));
    expect(view.roster.map(a => a.id)).toEqual([7]);
    expect(view.groupRoster.map(a => a.id)).toEqual([7]);
    const marked = selectAttendance({ ...c, attendance: [{ id: 'b', lessonId: 101, athleteId: 8, present: true }] }, [], undefined, '1', '101', new Date(2026, 9, 19, 18, 30));
    expect(marked.roster.map(a => a.id)).toEqual([7, 8]);
    expect(homeLessons(c, coach, [], undefined, new Date(2026, 9, 19, 18, 30)).today.find(card => card.lesson.id === 100)).toMatchObject({ present: 1, filled: 1, total: 1 });
  });
  it('counts historical, absent and offline marks alike on Today and in the journal, excluding guests', () => {
    const now = new Date(2026, 9, 19, 18, 30);
    const data: Collections = { ...base,
      membershipPeriods: [{ id: 'old', groupId: 1, athleteId: 9, startsAt: at(1, 0, 2), endsAt: at(22) },
        { id: 'future', groupId: 1, athleteId: 8, startsAt: at(8, 0, 20) }],
      attendance: [{ id: 1, lessonId: 100, athleteId: 9, present: false }, { id: 2, lessonId: 100, athleteId: 8, present: true, guest: true }],
    };
    const pending = [{ id: 'absent', type: 'attendance.upsert', payload: { lessonId: 'local:x', athleteId: 7, present: false } }];
    const mappings = { 'local:x': '100' };
    const journal = selectAttendance(data, pending, mappings, '1', '100', now);
    expect(journal.roster.map(a => a.id)).toEqual([7, 9]);
    expect(journal.roster.filter(journal.filledFor)).toHaveLength(2);
    expect(journal.roster.filter(journal.presentFor)).toHaveLength(0);
    expect(homeLessons(data, coach, pending, mappings, now).today.find(card => card.lesson.id === 100)).toMatchObject({ total: 2, filled: 2, present: 0 });
  });
  it('uses the chosen lesson and pending marks', () => {
    const outbox = [{ id: 'c', type: 'attendance.upsert', payload: { lessonId: 100, athleteId: 7, present: false } }];
    const view = selectAttendance(base, outbox, undefined, '1', '100');
    expect(view.activeLesson?.id).toBe(100);
    expect(view.presentFor({ id: 7 })).toBe(false);
    expect(view.attendanceVersionFor({ id: 7 })?.id).toBe('a');
  });
});

describe('plain-language labels', () => {
  it('names roles, commands and entry statuses in Russian', () => {
    expect(roleLabel('club_leader')).toBe('Руководитель клуба');
    expect(commandLabel('attendance.upsert')).toBe('Отметка посещения');
    expect(commandLabel('unknown.cmd')).toBe('unknown.cmd');
    expect(entryStatusLabel('guardian_confirmed')).toBe('Родитель согласен, проверьте заявку');
    expect(greeting(new Date(2026, 9, 19, 8))).toBe('Доброе утро');
    expect(greeting(new Date(2026, 9, 19, 23, 30))).toBe('Доброй ночи');
  });
});

describe('0.8.5: «Требуют решения»', () => {
  const collections = {
    athletes: [{ id: 3, fullName: 'Иванов Иван' }], groups: [{ id: 7, name: 'Младшая' }],
    lessons: [{ id: 100, groupId: 7, startsAt: new Date(2026, 9, 19, 18, 0).toISOString() }],
    charges: [{ id: 31, athleteId: 3, kind: 'monthly_subscription', periodStart: '2026-10-01', amountKopecks: 350000 }],
    settlements: [{ id: 9, chargeId: 31, amountKopecks: 150000 }],
  };
  const plain = (text: string) => text.replace(/ /g, ' ');
  it('names who, which lesson and what amount from the payload', () => {
    expect(conflictSubject(collections, { id: 'a', type: 'attendance.upsert', payload: { lessonId: 100, athleteId: 3, present: true } }))
      .toBe('Иванов Иван · занятие 19.10.2026 18:00 · Младшая');
    expect(plain(conflictSubject(collections, { id: 'b', type: 'monthly.payment', payload: { athleteId: 3, periodStart: '2026-10-01', amountKopecks: 275000, method: 'cash' } })))
      .toBe('Иванов Иван · октябрь 2026 · 2 750 ₽');
    expect(plain(conflictSubject(collections, { id: 'c', type: 'settlement.void', payload: { settlementId: 9, reason: 'ошибка' } })))
      .toBe('Иванов Иван · Абонемент, октябрь 2026 · 1 500 ₽');
    expect(conflictSubject(collections, { id: 'd', type: 'athlete.update', entityId: 3, payload: { fullName: 'Иванов Иван Петрович' } })).toBe('Иванов Иван Петрович');
    expect(conflictSubject(collections, { id: 'e', type: 'unknown', payload: {} })).toBe('');
    // 0.8.11: price list changes name the item (from the snapshot, else from the payload) and the club.
    const prices = { ...collections, clubs: [{ id: 2, name: 'Клуб Юг' }], priceItems: [{ id: 5, name: 'Добок 120 см', amountKopecks: 300000 }] };
    expect(plain(conflictSubject(prices, { id: 'f', type: 'priceItem.update', payload: { itemId: 5, name: 'Добок 130 см', amountKopecks: 320000 } })))
      .toBe('Добок 120 см · 3 200 ₽');
    expect(conflictSubject(prices, { id: 'g', type: 'priceItem.create', payload: { name: 'Футы', section: null, amountKopecks: 0, note: null } })).toBe('Футы');
    expect(conflictSubject(prices, { id: 'h', type: 'priceItem.delete', payload: { itemId: 5 } })).toBe('Добок 120 см');
    expect(conflictSubject(prices, { id: 'i', type: 'clubPrice.clear', payload: { clubId: 2, itemId: 5 } })).toBe('Клуб Юг · Добок 120 см');
  });
  it('offers «Отправить ещё раз» only for a version conflict or a tariff limit', () => {
    const command = { id: 'x', type: 'athlete.update', payload: {} };
    expect(canRetryConflict({ id: 'x', command, result: { id: 'x', status: 'conflict' } })).toBe(true);
    expect(canRetryConflict({ id: 'x', command, result: { id: 'x', status: 'rejected', code: 'LICENSE_LIMIT' } })).toBe(true);
    expect(canRetryConflict({ id: 'x', command, result: { id: 'x', status: 'rejected', error: 'Нет доступа' } })).toBe(false);
  });
});


describe('historical attendance', () => {
  it('shares fallback eligibility with reminders and preserves membership before inactiveFrom', () => {
    const c: Collections = { groups: [{ id: 1 }], athletes: [{ id: 1, status: 'inactive' }, { id: 2, status: 'inactive', inactiveFrom: '2026-11-01' }],
      memberships: [{ id: 1, groupId: 1, athleteId: 1, active: true }, { id: 2, groupId: 1, athleteId: 2, active: true }],
      lessons: [{ id: 1, groupId: 1, startsAt: at(18) }] };
    expect(selectAttendance(c, [], undefined, '1', '1').roster.map(a => a.id)).toEqual([2]);
    expect([...expectedLessonAthleteIds(c, c.lessons![0])]).toEqual(['2']);
    c.lessons![0].startsAt = '2026-11-01T18:00:00Z';
    expect(selectAttendance(c, [], undefined, '1', '1').roster).toEqual([]);
    expect([...expectedLessonAthleteIds(c, c.lessons![0])]).toEqual([]);
    c.membershipPeriods = [{ id: 'p', groupId: 1, athleteId: 2, startsAt: '2026-01-01', endsAt: null }];
    expect([...expectedLessonAthleteIds(c, c.lessons![0])]).toEqual([]);
    c.attendance = [{ id: '1:2', lessonId: 1, athleteId: 2, present: false }];
    expect([...expectedLessonAthleteIds(c, c.lessons![0])]).toEqual(['2']);
  });
  it('keeps an inactive athlete visible on their individual lesson', () => {
    const c: Collections = { groups: [{ id: 1 }], athletes: [{ id: 1, status: 'inactive' }],
      lessons: [{ id: 1, groupId: 1, athleteId: 1, kind: 'individual', startsAt: at(18) }] };
    expect(selectAttendance(c, [], undefined, '1', '1').roster.map(a => a.id)).toEqual([1]);
  });
  it('uses membership at the lesson start and keeps previous regular marks editable', () => {
    const c: Collections = {
      groups: [{ id: 1 }],
      athletes: [{ id: 1, status: 'inactive' }, { id: 2 }, { id: 3 }, { id: 4, status: 'inactive' }],
      memberships: [{ id: 1, groupId: 1, athleteId: 2, active: true }, { id: 2, groupId: 1, athleteId: 3, active: true }],
      membershipPeriods: [
        { id: 'old', groupId: 1, athleteId: 1, startsAt: '2026-09-01', endsAt: '2026-10-31' },
        { id: 'new', groupId: 1, athleteId: 2, startsAt: '2026-11-01', endsAt: null },
      ],
      lessons: [{ id: 1, groupId: 1, startsAt: new Date(2026, 9, 19, 18).toISOString() }],
      attendance: [{ id: '1:4', lessonId: 1, athleteId: 4, present: false }],
    };
    expect(selectAttendance(c, [], undefined, '1', '1').roster.map(a => a.id)).toEqual([1, 3, 4]);
  });
  it('lists only ended lessons without a confirmed outcome', () => {
    const lessons = [
      { id: 1, startsAt: '2026-11-01T10:00:00Z', endsAt: '2026-11-01T11:00:00Z' },
      { id: 2, startsAt: '2026-11-01T12:00:00Z', endsAt: '2026-11-01T13:00:00Z' },
      { id: 3, startsAt: '2026-11-01T10:00:00Z', conductedBy: 7 },
      { id: 4, startsAt: '2026-11-01T10:00:00Z', cancelled: true },
      { id: 5, startsAt: 'invalid' },
    ];
    expect(unfinishedLessons(lessons, new Date('2026-11-01T12:30:00Z')).map(l => l.id)).toEqual([1]);
  });
});
