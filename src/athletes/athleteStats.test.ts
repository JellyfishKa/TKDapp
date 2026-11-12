import { describe, expect, it } from 'vitest';
import { Collections } from '../types';
import {
  ageLabel, ageOn, athleteBalance, athleteCoaches, athleteEvents, athleteGroups, athletePoint, attendanceByMonth, canEditAthletes, chargeLine,
  dateOnly, familyParentsText, filterAthletes, formatKopecks, formatRuDate, groupCoaches, kopecks, lastVisits, membershipHistory, monthLabel, paymentsByMonth,
  isFormerForCoach, performanceLabel, phoneDigits, phoneHref, pointsByClub, searchFamilies, unassignedAthletes,
} from './athleteStats';

const base = (): Collections => ({
  clubs: [{ id: 1, name: 'Клуб Север' }, { id: 2, name: 'Клуб Юг' }],
  points: [{ id: '10', clubId: '1', name: 'Зал на Ленина' }, { id: 11, clubId: 2, name: 'Зал Южный' }],
  groups: [{ id: 100, pointId: 10, name: 'Младшая' }, { id: 101, pointId: 10, name: 'Старшая' }, { id: 102, pointId: 11, name: 'Юг-1' }],
  athletes: [
    { id: '1', familyId: 7, fullName: 'Иванов Пётр', birthDate: '2015-03-05', status: 'active', version: 3 },
    { id: 2, familyId: 8, fullName: 'Сидорова Анна', birthDate: '2012-12-01', status: 'inactive' },
    { id: 3, familyId: 8, fullName: 'Сидоров Олег', birthDate: 'garbage', homePointId: 11 },
    { id: 4, familyId: 9, fullName: 'Без Зала', birthDate: '2016-01-01' },
  ],
  families: [{ id: 7, representativeName: 'Иванова Мария', phone: '+7 (900) 123-45-67' }, { id: 8, representativeName: 'Сидоров Иван', phone: '8 900 000 00 00' }, { id: 9, representativeName: 'Кузнецова Ольга', phone: '' }],
  memberships: [
    { id: '100:1', groupId: 100, athleteId: 1, active: true, version: 2 },
    { id: '101:1', groupId: 101, athleteId: '1', active: false, version: 4 },
    { id: '102:2', groupId: 102, athleteId: 2, active: true },
  ],
  membershipPeriods: [
    { id: '100:1:a', groupId: 100, athleteId: 1, startsAt: '2026-08-15T00:00:00Z', endsAt: null },
    { id: '101:1:a', groupId: 101, athleteId: 1, startsAt: '1900-01-01T00:00:00Z', endsAt: '2026-08-20T00:00:00Z' },
  ],
  staffGrants: [
    { id: '5:100', staffId: 5, staffName: 'Петров Сергей', staffRole: 'coach', groupId: 100 },
    { id: '6:100', staffId: 6, staffName: 'Алексеева Нина', staffRole: 'club_leader', groupId: '100' },
    { id: '5:101', staffId: 5, staffName: 'Петров Сергей', staffRole: 'coach', groupId: 101 },
    { id: '7:102', staffId: 7, staffName: 'Южный Тренер', staffRole: 'coach', groupId: 102 },
  ],
  lessons: [
    { id: 1, groupId: 101, startsAt: '2026-08-10T12:00:00Z', kind: 'group' },
    { id: 2, groupId: 100, startsAt: '2026-08-10T12:00:00Z', kind: 'group' },
    { id: 3, groupId: 100, startsAt: '2026-09-10T12:00:00Z', kind: 'group' },
    { id: 4, groupId: 100, startsAt: '2026-09-12T12:00:00Z', kind: 'group' },
    { id: 5, groupId: 100, startsAt: '2026-09-14T12:00:00Z', kind: 'group' },
    { id: 6, athleteId: 1, startsAt: '2026-09-15T12:00:00Z', kind: 'individual' },
    { id: 7, groupId: 101, startsAt: '2026-09-16T12:00:00Z', kind: 'group' },
    { id: 8, groupId: 100, startsAt: '2026-12-01T12:00:00Z', kind: 'group' },
    { id: 9, groupId: 100, startsAt: 'not a date' },
    { id: 10, athleteId: 2, startsAt: '2026-09-15T12:00:00Z', kind: 'individual' },
  ],
  attendance: [
    { id: '1:a', lessonId: 1, athleteId: 1, present: true },
    { id: '3:a', lessonId: 3, athleteId: '1', present: true },
    { id: '4:a', lessonId: 4, athleteId: 1, present: false },
    { id: '6:a', lessonId: 6, athleteId: 1, present: true },
    { id: '10:a', lessonId: 10, athleteId: 2, present: true },
  ],
  charges: [
    { id: 1, athleteId: 1, kind: 'monthly_subscription', periodStart: '2026-09-01', amountKopecks: 300000, paidKopecks: '100000', status: 'open' },
    { id: 2, athleteId: 1, kind: 'event', dueAt: '2026-09-20T20:59:00Z', amountKopecks: 150050, paidKopecks: 150050, status: 'open' },
    { id: 3, athleteId: 1, kind: 'camp', periodStart: '2026-08-01', amountKopecks: 'oops', paidKopecks: null, status: 'open' },
    { id: 4, athleteId: 1, kind: 'monthly_subscription', periodStart: '2026-07-01', amountKopecks: 300000, status: 'cancelled' },
    { id: 5, athleteId: 2, kind: 'monthly_subscription', periodStart: '2026-09-01', amountKopecks: 1, status: 'open' },
  ],
  paymentReceipts: [
    { id: 'r1', athleteId: 1, periodStart: '2026-09-01', totalKopecks: 100000, status: 'succeeded', currency: 'RUB' },
    { id: 'r2', athleteId: 1, periodStart: '2026-10-01', totalKopecks: 300000, status: 'succeeded', currency: 'RUB' },
    { id: 'r3', athleteId: 1, periodStart: '2026-10-01', totalKopecks: 1, status: 'pending', currency: 'RUB' },
    { id: 'r4', athleteId: 1, periodStart: null, totalKopecks: 5000, status: 'succeeded' },
    { id: 'r5', athleteId: 2, periodStart: '2026-09-01', totalKopecks: 1, status: 'succeeded' },
  ],
  events: [{ id: 50, title: 'Кубок города', startsOn: '2026-05-10' }, { id: 51, title: 'Первенство области', startsOn: '2026-10-01' }],
  eventEntries: [{ id: 500, eventId: 50, athleteId: 1, status: 'confirmed' }, { id: 501, eventId: 51, athleteId: '1', status: 'waitlisted' }, { id: 502, eventId: 99, athleteId: 1, status: 'weird' }],
  performances: [{ id: 1, entryId: 500, discipline: 'tul', category: '10–11 лет', placing: 2, award: 'Серебро' }, { id: 2, entryId: 500, discipline: 'sparring', category: '−30 кг', placing: null }],
});
const now = new Date('2026-10-19T12:00:00Z');

describe('dates and formatting', () => {
  it('normalises dates and rejects impossible ones', () => {
    expect(dateOnly('2015-03-05')).toBe('2015-03-05');
    expect(dateOnly('2015-02-30')).toBe('');
    expect(dateOnly('abc')).toBe('');
    expect(dateOnly(null)).toBe('');
    expect(dateOnly(12345)).toBe('');
    expect(formatRuDate('2015-03-05')).toBe('05.03.2015');
    expect(formatRuDate(undefined)).toBe('');
  });
  it('computes age with birthday not yet reached', () => {
    expect(ageOn('2015-03-05', new Date(2026, 2, 4))).toBe(10);
    expect(ageOn('2015-03-05', new Date(2026, 2, 5))).toBe(11);
    expect(ageOn('2030-01-01', new Date(2026, 0, 1))).toBeNull();
    expect(ageOn('garbage')).toBeNull();
    expect([1, 2, 5, 11, 14, 21, 22].map(ageLabel)).toEqual(['1 год', '2 года', '5 лет', '11 лет', '14 лет', '21 год', '22 года']);
    expect(ageLabel(null)).toBe('');
  });
  it('formats integer kopecks and months', () => {
    expect(formatKopecks(150050).replace(/\s/g, ' ')).toBe('1 500,50 ₽');
    expect(formatKopecks(300000).replace(/\s/g, ' ')).toBe('3 000 ₽');
    expect(formatKopecks(Number.NaN)).toBe('0 ₽');
    expect(monthLabel('2026-03')).toBe('март 2026');
    expect(monthLabel('')).toBe('Период не указан');
    expect(kopecks('15000')).toBe(15000);
    for (const bad of [null, '', true, -1, 1.5, 'x', Number.MAX_SAFE_INTEGER + 2]) expect(kopecks(bad)).toBeNull();
  });
  it('builds tel: links only from plausible phones', () => {
    expect(phoneHref('+7 (900) 123-45-67')).toBe('tel:+79001234567');
    expect(phoneHref('8 900 000 00 00')).toBe('tel:89000000000');
    expect(phoneHref('12')).toBeNull();
    expect(phoneHref(undefined)).toBeNull();
  });
  it('limits editing to admins and club leaders', () => {
    expect(canEditAthletes('federation_admin')).toBe(true);
    expect(canEditAthletes('club_leader')).toBe(true);
    expect(canEditAthletes('coach')).toBe(false);
  });
});

describe('groups, hall, history, coaches', () => {
  it('lists active groups with hall and club names across id types', () => {
    const groups = athleteGroups(base(), '1');
    expect(groups.map(g => [g.group.name, g.pointName, g.clubName])).toEqual([['Младшая', 'Зал на Ленина', 'Клуб Север']]);
  });
  it('prefers the explicit home hall and falls back to the group hall', () => {
    const c = base();
    expect(athletePoint(c, c.athletes![0]).point?.name).toBe('Зал на Ленина');
    expect(athletePoint(c, c.athletes![0]).explicit).toBe(false);
    expect(athletePoint(c, c.athletes![2])).toMatchObject({ explicit: true, point: { name: 'Зал Южный' }, club: { name: 'Клуб Юг' } });
    expect(athletePoint(c, undefined).point).toBeUndefined();
  });
  it('returns membership history with open period first and legacy start flagged', () => {
    const history = membershipHistory(base(), 1);
    expect(history.map(h => [h.groupName, h.open, h.startUnknown])).toEqual([['Младшая', true, false], ['Старшая', false, true]]);
  });
  it('lists coaches of active groups once and coach names per group', () => {
    expect(athleteCoaches(base(), 1)).toEqual([
      { staffId: '6', name: 'Алексеева Нина', role: 'club_leader', groupNames: ['Младшая'] },
      { staffId: '5', name: 'Петров Сергей', role: 'coach', groupNames: ['Младшая'] },
    ]);
    expect(groupCoaches(base(), 100)).toEqual(['Алексеева Нина', 'Петров Сергей']);
    expect(groupCoaches({}, 100)).toEqual([]);
  });
});

describe('attendance', () => {
  it('counts lessons only while a member, plus individual and marked lessons, ignoring future and invalid', () => {
    const months = attendanceByMonth(base(), '1', now);
    // August: lesson 1 (group 101, member until 20.08, attended); lesson 2 (group 100 before joining 15.08) excluded.
    // September: lessons 3,4 (group 100, have marks) + 6 (individual); 5 (no marks, not conducted) and 7 (group 101 after leaving) excluded.
    expect(months).toEqual([
      { month: '2026-09', held: 3, attended: 2, guest: 0, visits: 2, percent: 67 },
      { month: '2026-08', held: 1, attended: 1, guest: 0, visits: 1, percent: 100 },
    ]);
  });
  it('counts an unmarked lesson only when the coach marked it as conducted (same rule as reports)', () => {
    const c = base();
    c.lessons = c.lessons!.map(l => l.id === 5 ? { ...l, conductedBy: 5 } : l);
    expect(attendanceByMonth(c, 1, now).find(m => m.month === '2026-09')).toEqual({ month: '2026-09', held: 4, attended: 2, guest: 0, visits: 2, percent: 50 });
    c.lessons = c.lessons!.map(l => l.id === 5 ? { ...l, conductedBy: null, conducted: true } : l);
    expect(attendanceByMonth(c, 1, now).find(m => m.month === '2026-09')?.held).toBe(4);
  });
  it('counts a lesson with marks of other athletes, but never a future one', () => {
    const c = base();
    c.attendance = [...c.attendance!, { id: '5:x', lessonId: 5, athleteId: 99, present: true }, { id: '8:x', lessonId: 8, athleteId: 99, present: true }];
    const months = attendanceByMonth(c, 1, now);
    expect(months.find(m => m.month === '2026-09')?.held).toBe(4);
    expect(months.find(m => m.month === '2026-12')).toBeUndefined();
  });
  it('falls back to the current membership when there are no periods', () => {
    const c = base(); c.membershipPeriods = [];
    const sep = attendanceByMonth(c, 1, now).find(m => m.month === '2026-09')!;
    expect(sep.held).toBe(3);
    expect(attendanceByMonth({}, 1, now)).toEqual([]);
  });
  it('lists last visits newest first', () => {
    expect(lastVisits(base(), 1, 2).map(v => [v.lessonId, v.title, v.individual])).toEqual([['6', 'Индивидуальное занятие', true], ['3', 'Младшая', false]]);
    expect(lastVisits(base(), 1, 0)).toEqual([]);
  });
});

describe('payments', () => {
  it('groups charges and confirmed receipts by month without NaN', () => {
    const months = paymentsByMonth(base(), 1);
    expect(months.map(m => m.month)).toEqual(['2026-10', '2026-09', '2026-08', '']);
    const sep = months[1];
    expect(sep).toMatchObject({ amount: 450050, paid: 250050, due: 200000, receiptTotal: 100000 });
    expect(sep.charges.map(c => c.title)).toEqual(['Абонемент на месяц', 'Участие в соревновании']);
    expect(months[0]).toMatchObject({ charges: [], receiptTotal: 300000 });
    expect(months[0].receipts.map(r => r.id)).toEqual(['r2']);
    expect(months[2].charges[0]).toMatchObject({ amount: 0, paid: 0, due: 0, invalid: true });
    expect(months[3].receipts.map(r => r.id)).toEqual(['r4']);
    for (const month of months) for (const value of [month.amount, month.paid, month.due]) expect(Number.isSafeInteger(value)).toBe(true);
  });
  it('computes the balance over open charges and counts malformed ones', () => {
    expect(athleteBalance(base(), 1)).toEqual({ amount: 450050, paid: 250050, due: 200000, reconciliationRequired: false, invalidCharges: 1 });
    const c = base(); c.charges![0].reconciliationRequired = true;
    expect(athleteBalance(c, 1)).toMatchObject({ due: 0, reconciliationRequired: true });
    expect(chargeLine({ id: 1, amountKopecks: 100, paidKopecks: 500 }).due).toBe(0);
  });
  it('shows base price and discount of a discounted charge', () => {
    const line = chargeLine({ id: 1, kind: 'monthly_subscription', amountKopecks: 275000, baseKopecks: 350000, discountKopecks: 75000, paidKopecks: 0 });
    expect(line.amountText).toBe('3 500 ₽ · скидка 750 ₽ → 2 750 ₽');
    expect(line).toMatchObject({ amount: 275000, due: 275000, discount: { base: 350000, discount: 75000, amount: 275000 } });
    const plain = chargeLine({ id: 2, amountKopecks: 350000, baseKopecks: null, discountKopecks: null });
    expect(plain.discount).toBeNull();
    expect(plain.amountText).toBe('3 500 ₽');
  });
});

describe('events', () => {
  it('lists entries with event, status and performances newest first', () => {
    const events = athleteEvents(base(), 1);
    expect(events.map(e => [e.title, e.statusLabel])).toEqual([['Первенство области', 'В очереди'], ['Кубок города', 'Участие подтверждено'], ['Мероприятие № 99', 'weird']]);
    expect(events[1].performances.map(performanceLabel)).toEqual(['Туль · 10–11 лет · 2 место · Серебро', 'Спарринг · −30 кг']);
  });
});

describe('lists and search', () => {
  it('hides inactive athletes unless asked', () => {
    const athletes = base().athletes!;
    expect(filterAthletes(athletes, '').map(a => a.id)).toEqual(['1', 3, 4]);
    expect(filterAthletes(athletes, 'сидор', true).map(a => a.id)).toEqual([2, 3]);
  });
  it('finds athletes without an active group, hall-less first', () => {
    expect(unassignedAthletes(base()).map(i => [i.athlete.id, i.hasPoint])).toEqual([[4, false], [3, true]]);
    expect(unassignedAthletes(base(), '', true).map(i => i.athlete.id)).toEqual([4, 3]);
    expect(unassignedAthletes(base(), 'олег').map(i => i.athlete.id)).toEqual([3]);
  });
  it('searches families by representative or athlete name', () => {
    expect(searchFamilies(base(), 'мария').map(f => f.family.id)).toEqual([7]);
    expect(searchFamilies(base(), 'Олег').map(f => [f.family.id, f.athletes.length])).toEqual([[8, 2]]);
    expect(searchFamilies(base(), 'и')).toEqual([]);
  });
  it('groups halls by club', () => {
    expect(pointsByClub(base()).map(r => [r.clubName, r.points.map(p => p.name)])).toEqual([['Клуб Север', ['Зал на Ленина']], ['Клуб Юг', ['Зал Южный']]]);
  });
});

describe('family search by phone and former members', () => {
  const collections: Collections = {
    families: [{ id: 5, representativeName: 'Иванова Мария', phone: '+7 (900) 123-45-67' }, { id: 6, representativeName: 'Петрова Анна', phone: '8 912 000-11-22' }],
    athletes: [{ id: 1, fullName: 'Иванов Пётр', familyId: 5 }, { id: 2, fullName: 'Петров Олег', familyId: 6 }],
    memberships: [{ id: '7:1', groupId: 7, athleteId: 1, active: true }, { id: '7:2', groupId: 7, athleteId: 2, active: false }],
  };
  it('finds a family by phone digits in any format (8 and +7 alike)', () => {
    expect(phoneDigits('8 (912) 000-11-22')).toBe('79120001122');
    expect(searchFamilies(collections, '900 123').map(m => m.family.id)).toEqual([5]);
    expect(searchFamilies(collections, '89001234567').map(m => m.family.id)).toEqual([5]);
    expect(searchFamilies(collections, '+7 912 000').map(m => m.family.id)).toEqual([6]);
    expect(searchFamilies(collections, '8912').map(m => m.family.id)).toEqual([6]);
    expect(searchFamilies(collections, '12')).toEqual([]);
    expect(searchFamilies(collections, 'петров').map(m => m.family.id)).toEqual([6]);
  });
  it('0.9.1: finds a family by any parent (name or phone of parents #2..) and shows every parent', () => {
    const several: Collections = {
      families: [{ id: 9, representativeName: 'Тестова Анна', phone: '+7 900 111-22-33',
        otherParents: [{ fullName: 'Тестов Борис', phone: '8 900 444-55-66', email: null }, { fullName: 'Тестова Вера', phone: null, email: null }] }],
      athletes: [{ id: 3, fullName: 'Тестов Глеб', familyId: 9 }],
    };
    expect(searchFamilies(several, 'борис').map(m => m.family.id)).toEqual([9]);
    expect(searchFamilies(several, 'вера').map(m => m.family.id)).toEqual([9]);
    expect(searchFamilies(several, '900 444').map(m => m.family.id)).toEqual([9]);
    expect(searchFamilies(several, '+7 900 444 55').map(m => m.family.id)).toEqual([9]);
    expect(searchFamilies(several, 'семёнов')).toEqual([]);
    expect(familyParentsText(several.families![0])).toBe('Тестова Анна, +7 900 111-22-33; Тестов Борис, 8 900 444-55-66; Тестова Вера');
    expect(familyParentsText({ id: 1, representativeName: 'Тестова Анна', phone: '+7 900 111-22-33' })).toBe('Тестова Анна, +7 900 111-22-33');
  });
  it('treats an athlete without an active membership as former only for coaches', () => {
    expect(isFormerForCoach(collections, collections.athletes![1], 'coach')).toBe(true);
    expect(isFormerForCoach(collections, collections.athletes![0], 'coach')).toBe(false);
    expect(isFormerForCoach(collections, collections.athletes![1], 'club_leader')).toBe(false);
  });
});
