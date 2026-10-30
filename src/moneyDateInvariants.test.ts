/**
 * Money and calendar invariants of the app side (see docs/testing/coverage-matrix.md, rows M* and D*).
 * Money: integer kopecks only; due = max(0, amount − paid); the server's paidKopecks already contains website
 * lines and cash/transfer receipts, so the app never adds receipts on top of it.
 * Dates: DATE fields ('YYYY-MM-DD') keep their calendar day in every time zone; timestamps fall into the phone's
 * local day/month (the federation works in Moscow time).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { athleteBalance, attendanceByMonth, chargeLine, dateOnly, paymentsByMonth } from './athletes/athleteStats';
import { dueDateEndIso, parseAmountKopecks } from './billingRules';
import { buildMonthReport } from './schedule/reports';
import { lessonsForDay, scheduleWindow } from './schedule/scheduleSync';
import type { Collections } from './types';
import { localPaymentMonth, receiptPeriod } from './websitePayments';

const ZONES = ['Europe/Moscow', 'UTC', 'America/Los_Angeles', 'Asia/Vladivostok'];
const originalZone = process.env.TZ;
function setZone(zone: string) { process.env.TZ = zone; }
afterEach(() => { if (originalZone === undefined) delete process.env.TZ; else process.env.TZ = originalZone; });

describe('money: integer kopecks and balances', () => {
  const amounts = [0, 1, 99, 100, 275000, 350000, 2147483647];
  it('due is max(0, amount − paid) and an integer for every integer pair, including overpayment', () => {
    for (const amount of amounts) {
      for (const paid of [0, 1, Math.floor(amount / 2), amount, amount + 1]) {
        const line = chargeLine({ id: 1, amountKopecks: amount, paidKopecks: paid });
        expect(line.invalid).toBe(false);
        expect(line.due).toBe(Math.max(0, amount - paid));
        expect(Number.isSafeInteger(line.due)).toBe(true);
      }
    }
  });

  it('accepts kopecks as strings from pg NUMERIC but flags fractional, negative or garbage amounts instead of computing a balance', () => {
    expect(chargeLine({ id: 1, amountKopecks: '350000', paidKopecks: '100000' })).toMatchObject({ invalid: false, due: 250000 });
    for (const bad of [3500.5, -100, 'abc', Number.NaN, Number.MAX_SAFE_INTEGER + 2]) {
      expect(chargeLine({ id: 1, amountKopecks: bad, paidKopecks: 0 })).toMatchObject({ invalid: true, amount: 0, due: 0 });
      expect(chargeLine({ id: 1, amountKopecks: 1000, paidKopecks: bad })).toMatchObject({ invalid: true, paid: 0 });
    }
  });

  it('never adds website receipts to the paid sum of a charge (the server paid sum already includes linked lines)', () => {
    const collections: Collections = {
      charges: [{ id: 30, athleteId: 3, kind: 'monthly_subscription', periodStart: '2026-10-01', amountKopecks: 275000, paidKopecks: 275000, status: 'open' }],
      paymentReceipts: [{ id: 'line:61', athleteId: 3, chargeId: 30, periodStart: '2026-10-01', totalKopecks: 275000 }],
    };
    const [october] = paymentsByMonth(collections, 3);
    expect(october).toMatchObject({ month: '2026-10', amount: 275000, paid: 275000, due: 0, receiptTotal: 275000 });
    expect(athleteBalance(collections, 3)).toMatchObject({ amount: 275000, paid: 275000, due: 0 });
  });

  it('balance sums open charges, ignores cancelled ones and keeps reconciliation charges out of the debt', () => {
    const collections: Collections = { charges: [
      { id: 1, athleteId: 3, amountKopecks: 350000, paidKopecks: 100000, status: 'open' },
      { id: 2, athleteId: 3, amountKopecks: 275000, paidKopecks: 0, status: 'cancelled' },
      { id: 3, athleteId: 3, amountKopecks: 50000, paidKopecks: 0, status: 'open', reconciliationRequired: true },
      { id: 4, athleteId: 4, amountKopecks: 999999, paidKopecks: 0, status: 'open' },
    ] };
    expect(athleteBalance(collections, 3)).toEqual({ amount: 350000, paid: 100000, due: 250000, reconciliationRequired: true, invalidCharges: 0 });
  });

  it('turns typed roubles into exact integer kopecks and refuses anything ambiguous', () => {
    expect(parseAmountKopecks('3500')).toBe(350000);
    expect(parseAmountKopecks('2750,5')).toBe(275050);
    expect(parseAmountKopecks('0,1')).toBe(10);
    expect(parseAmountKopecks(' 1500.25 ')).toBe(150025);
    for (const value of ['3 500', '1e3', '0x10', '3500,', ',5', '-1', '0', '0,00', '10.005']) expect(parseAmountKopecks(value)).toBeNull();
  });
});

describe('dates: DATE fields never shift, timestamps use the local calendar', () => {
  it('keeps a DATE field on its calendar day in every time zone', () => {
    for (const zone of ZONES) {
      setZone(zone);
      expect([zone, dateOnly('2026-10-01')]).toEqual([zone, '2026-10-01']);
      expect([zone, receiptPeriod({ id: 1, periodStart: '2026-10-01' })]).toEqual([zone, '2026-10']);
      const [month] = paymentsByMonth({ charges: [{ id: 1, athleteId: 3, periodStart: '2026-11-01', amountKopecks: 100, paidKopecks: 0 }] }, 3);
      expect([zone, month.month]).toEqual([zone, '2026-11']);
    }
  });

  it('counts a lesson at 00:30 Moscow time on 1 November in November, on the card and in the month report', () => {
    setZone('Europe/Moscow');
    const collections: Collections = {
      groups: [{ id: 3, name: 'Младшие' }],
      athletes: [{ id: 'a', fullName: 'Аверин' }],
      memberships: [{ id: '3:a', groupId: 3, athleteId: 'a', active: true }],
      lessons: [{ id: 1, groupId: 3, startsAt: '2026-10-31T21:30:00.000Z', endsAt: '2026-10-31T23:00:00.000Z', kind: 'group', conductedBy: 9 }],
      attendance: [{ id: '1:a', lessonId: 1, athleteId: 'a', present: true }],
    };
    const now = new Date('2026-11-10T09:00:00.000Z');
    expect(attendanceByMonth(collections, 'a', now)).toEqual([{ month: '2026-11', held: 1, attended: 1, guest: 0, visits: 1, percent: 100 }]);
    expect(buildMonthReport(collections, '2026-11', { now }).groups[0]).toMatchObject({ held: 1, present: 1 });
    expect(buildMonthReport(collections, '2026-10', { now }).groups.flatMap(group => group.lessons)).toEqual([]);
    expect(localPaymentMonth(new Date('2026-10-31T21:00:00.000Z'))).toBe('2026-11');
  });

  it('places the Monday 18:30 Moscow lesson (15:30Z) on Monday and a 00:30 lesson on the next local day', () => {
    setZone('Europe/Moscow');
    const collections: Collections = { lessons: [
      { id: 1, groupId: 3, startsAt: '2026-10-19T15:30:00.000Z' },
      { id: 2, groupId: 3, startsAt: '2026-10-19T21:30:00.000Z' },
    ] };
    expect(lessonsForDay(collections, '2026-10-19').map(lesson => lesson.id)).toEqual([1]);
    expect(lessonsForDay(collections, '2026-10-20').map(lesson => lesson.id)).toEqual([2]);
    expect(new Date('2026-10-19T15:30:00.000Z').getDay()).toBe(1);
  });

  it('asks the server for scheduled lessons around the local day, also just after local midnight', () => {
    setZone('Europe/Moscow');
    // 22:30 UTC on 18 October is 01:30 on 19 October in Moscow.
    expect(scheduleWindow(new Date('2026-10-18T22:30:00.000Z'))).toEqual({ from: '2026-10-12', to: '2026-11-02' });
  });

  it('ends a due date at 23:59 local time of that calendar day', () => {
    setZone('Europe/Moscow');
    expect(dueDateEndIso('2026-11-15')).toBe('2026-11-15T20:59:00.000Z');
    expect(dueDateEndIso('2026-02-29')).toBeNull();
  });
});
