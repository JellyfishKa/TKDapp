import { describe, expect, it } from 'vitest';
import { athleteHalls, athleteSettlements, confirmPaymentText, currentPeriod, expectedMonthlyPrice, methodLabel, monthPayment, monthRoster, parseRubles, shiftPeriod } from './monthlyPayments';
import { projectPending } from './offlineQueue';
import type { Collections, Command, Entity, Staff } from './types';

const coach: Staff = { id: 12, fullName: 'Тренер Тест', role: 'coach', groupIds: [7] };
const base = (): Collections => ({
  points: [{ id: 5, name: 'Зал А' }, { id: 6, name: 'Зал Б' }],
  groups: [{ id: 7, pointId: 5, name: 'Группа А' }, { id: 8, pointId: 6, name: 'Группа Б' }],
  memberships: [{ id: '7:3', groupId: 7, athleteId: 3, active: true }, { id: '7:4', groupId: 7, athleteId: 4, active: true }],
  athletes: [{ id: 3, fullName: 'Иванов Иван', status: 'active' }, { id: 4, fullName: 'Петров Пётр', status: 'active' }, { id: 9, fullName: 'Ушедший', status: 'inactive' }],
  prices: [{ id: 1, code: 'monthly_subscription', amountKopecks: 350000, effectiveFrom: '2026-01-01', pointId: null }],
  charges: [{ id: 31, athleteId: 3, kind: 'monthly_subscription', status: 'open', periodStart: '2026-10-01', amountKopecks: 275000, baseKopecks: 350000, discountKopecks: 75000, paidKopecks: 0 }],
  settlements: [],
  paymentReceipts: [],
});
const cmd = (type: string, payload: Record<string, unknown>, id = `00000000-0000-4000-8000-${String(Math.random()).slice(2, 14).padEnd(12, '0')}`): Command => ({ id, type, payload });

describe('periods and amounts', () => {
  it('works with local months and Russian amounts', () => {
    expect(currentPeriod(new Date(2026, 9, 19))).toBe('2026-10-01');
    expect(shiftPeriod('2026-01-01', -1)).toBe('2025-12-01');
    expect(shiftPeriod('2026-12-01', 1)).toBe('2027-01-01');
    expect(parseRubles('2750')).toBe(275000);
    expect(parseRubles('2 750,50 ₽')).toBe(275050);
    for (const bad of ['', '0', '-5', '12,345', 'abc']) expect(parseRubles(bad)).toBeNull();
    expect(confirmPaymentText(275000, 'cash', '2026-10-01', 'Иванов Иван')).toBe('Принять 2 750 ₽ наличными за октябрь 2026 от Иванов Иван?');
    expect(confirmPaymentText(100000, 'transfer', '2026-11-01', 'Петров Пётр')).toContain('переводом за ноябрь 2026');
  });
});

describe('month status', () => {
  it('uses the charge, settlements already in paidKopecks and unlinked website receipts', () => {
    const data = base();
    expect(monthPayment(data, 3, '2026-10-01')).toMatchObject({ amount: 275000, paid: 0, remaining: 275000, status: 'unpaid', base: 350000, discount: 75000 });
    data.charges![0].paidKopecks = 100000;
    expect(monthPayment(data, 3, '2026-10-01')).toMatchObject({ paid: 100000, remaining: 175000, status: 'partial' });
    data.paymentReceipts = [{ id: 'line:1', athleteId: 3, serviceCode: 'monthly_subscription', periodStart: '2026-10-01', chargeId: null, totalKopecks: 175000 }];
    expect(monthPayment(data, 3, '2026-10-01')).toMatchObject({ paid: 275000, websitePaid: 175000, remaining: 0, status: 'paid' });
    // A receipt linked to the charge is already in its paidKopecks and must not count twice.
    data.paymentReceipts = [{ id: 'line:2', athleteId: 3, serviceCode: 'monthly_subscription', periodStart: '2026-10-01', chargeId: 31, totalKopecks: 100000 }];
    expect(monthPayment(data, 3, '2026-10-01')).toMatchObject({ paid: 100000, status: 'partial' });
  });

  it('estimates the price without a charge from the site price and the earlier discount', () => {
    const data = base();
    expect(expectedMonthlyPrice(data, 3, '2026-11-01')).toEqual({ amount: 275000, base: 350000, discount: 75000 });
    expect(expectedMonthlyPrice(data, 4, '2026-11-01')).toEqual({ amount: 350000, base: 350000, discount: 0 });
    data.prices!.push({ id: 2, code: 'monthly_subscription', amountKopecks: 400000, effectiveFrom: '2026-11-01', pointId: 5 });
    expect(expectedMonthlyPrice(data, 4, '2026-11-01')?.amount).toBe(400000);
    expect(expectedMonthlyPrice(data, 4, '2026-10-01')?.amount).toBe(350000);
    expect(monthPayment(data, 4, '2026-11-01')).toMatchObject({ amount: null, expected: 400000, remaining: 400000, status: 'unpaid' });
  });

  // tkdrm.ru, October 2026: offer 1.6 replaced the price on 13 October and the old one was switched off, so no price was
  // in force on 1 October. The month takes the first price that took effect within it, as the server's createCharge.
  it('a price that took effect in the middle of the month is the month price', () => {
    const data = base();
    data.prices = [{ id: 7, code: 'monthly_subscription', amountKopecks: 350000, effectiveFrom: '2026-10-13', pointId: null }];
    data.paymentReceipts = [{ id: 'line:9', athleteId: 4, serviceCode: 'monthly_subscription', periodStart: '2026-10-01', chargeId: null, baseKopecks: 350000, discountKopecks: 0, totalKopecks: 350000 }];
    expect(expectedMonthlyPrice(data, 4, '2026-10-01')?.amount).toBe(350000);
    expect(monthPayment(data, 4, '2026-10-01')).toMatchObject({ expected: 350000, paid: 350000, remaining: 0, status: 'paid' });
    expect(expectedMonthlyPrice(data, 4, '2026-09-01')).toBeNull();
    // A price in force on the 1st still wins over one that starts later in the month.
    data.prices.push({ id: 8, code: 'monthly_subscription', amountKopecks: 300000, effectiveFrom: '2026-09-01', pointId: null });
    expect(expectedMonthlyPrice(data, 4, '2026-10-01')?.amount).toBe(300000);
  });

  // tkdrm.ru, October 2026: the website gave a family discount (3 500 − 500) and wrote it on the payment line. The month
  // is paid in full, whatever our own family records say, and with or without a charge for the month.
  // 0.8.10, as the server after the money review: a contract-tariff charge is the agreed price and is never reduced by
  // the website discount; of several discounted lines the largest discount is the month's (a split part keeps less).
  it('a contract charge keeps its agreed price; the largest website discount is the month discount', () => {
    const data = base();
    data.charges = [{ id: 40, athleteId: 4, kind: 'monthly_subscription', source: 'contract', status: 'open', periodStart: '2026-10-01', amountKopecks: 450000, paidKopecks: 0 }];
    data.paymentReceipts = [{ id: 'line:30', athleteId: 4, serviceCode: 'monthly_subscription', periodStart: '2026-10-01', chargeId: null, baseKopecks: 350000, discountKopecks: 50000, totalKopecks: 300000 }];
    expect(monthPayment(data, 4, '2026-10-01')).toMatchObject({ amount: 450000, paid: 300000, remaining: 150000, status: 'partial' });

    data.charges = [];
    data.paymentReceipts = [
      { id: 'line:31', athleteId: 4, serviceCode: 'monthly_subscription', periodStart: '2026-10-01', chargeId: null, baseKopecks: 350000, discountKopecks: 50000, totalKopecks: 300000 },
      { id: 'line:32', athleteId: 4, serviceCode: 'monthly_subscription', periodStart: '2026-10-01', chargeId: null, baseKopecks: 175000, discountKopecks: 25000, totalKopecks: 150000 },
    ];
    expect(monthPayment(data, 4, '2026-10-01')).toMatchObject({ expected: 300000, discount: 50000 });
  });

  it('a website payment with the family discount pays the month in full', () => {
    const data = base();
    data.paymentReceipts = [{ id: 'line:24', athleteId: 4, serviceCode: 'monthly_subscription', periodStart: '2026-10-01', chargeId: null, baseKopecks: 350000, discountKopecks: 50000, totalKopecks: 300000 }];
    expect(monthPayment(data, 4, '2026-10-01')).toMatchObject({ amount: null, expected: 300000, base: 350000, discount: 50000, paid: 300000, remaining: 0, status: 'paid' });

    // A charge made at the full price before the payment; the line is linked to it and already in its paidKopecks.
    data.charges!.push({ id: 1, athleteId: 4, kind: 'monthly_subscription', status: 'open', periodStart: '2026-10-01', amountKopecks: 350000, paidKopecks: 300000 });
    data.paymentReceipts[0].chargeId = 1;
    expect(monthPayment(data, 4, '2026-10-01')).toMatchObject({ amount: 300000, base: 350000, discount: 50000, paid: 300000, remaining: 0, status: 'paid' });
  });

  it('does not take the discount twice when the charge already has it, and a smaller payment stays partial', () => {
    const data = base();
    data.charges![0].paidKopecks = 275000;
    data.paymentReceipts = [{ id: 'line:5', athleteId: 3, serviceCode: 'monthly_subscription', periodStart: '2026-10-01', chargeId: 31, baseKopecks: 350000, discountKopecks: 75000, totalKopecks: 275000 }];
    expect(monthPayment(data, 3, '2026-10-01')).toMatchObject({ amount: 275000, discount: 75000, remaining: 0, status: 'paid' });
    // A discounted website line not linked to the discounted charge does not take the discount off again.
    data.charges![0].paidKopecks = 0;
    data.paymentReceipts[0].chargeId = null;
    expect(monthPayment(data, 3, '2026-10-01')).toMatchObject({ amount: 275000, paid: 275000, remaining: 0, status: 'paid' });
    data.charges![0].paidKopecks = 100000;
    data.paymentReceipts = [{ id: 'line:6', athleteId: 3, serviceCode: 'monthly_subscription', periodStart: '2026-10-01', chargeId: 31, baseKopecks: 100000, discountKopecks: 0, totalKopecks: 100000 }];
    expect(monthPayment(data, 3, '2026-10-01')).toMatchObject({ amount: 275000, remaining: 175000, status: 'partial' });
  });

  it('lists my athletes unpaid first and finds them by name', () => {
    const data = base();
    data.charges!.push({ id: 32, athleteId: 4, kind: 'monthly_subscription', status: 'open', periodStart: '2026-10-01', amountKopecks: 350000, paidKopecks: 350000 });
    const rows = monthRoster(data, '2026-10-01');
    expect(rows.map(row => [row.athlete.fullName, row.payment.status])).toEqual([['Иванов Иван', 'unpaid'], ['Петров Пётр', 'paid']]);
    expect(monthRoster(data, '2026-10-01', 'петр').map(row => row.athlete.id)).toEqual([4]);
  });

  it('knows the halls of the athlete for the form', () => {
    const data = base();
    expect(athleteHalls(data, 3).map(p => p.id)).toEqual([5]);
    data.memberships!.push({ id: '8:3', groupId: 8, athleteId: 3, active: true });
    expect(athleteHalls(data, 3).map(p => p.id)).toEqual([5, 6]);
    data.athletes!.push({ id: 10, fullName: 'Без группы', homePointId: 6 });
    expect(athleteHalls(data, 10).map(p => p.id)).toEqual([6]);
  });
});

describe('offline payment projection', () => {
  it('a monthly payment taken offline counts at once against the existing charge', () => {
    const pay = cmd('monthly.payment', { athleteId: 3, periodStart: '2026-10-01', amountKopecks: 275000, method: 'cash' });
    const projected = projectPending(base(), [pay], () => null, coach);
    expect(projected.charges![0]).toMatchObject({ paidKopecks: 275000, pendingSync: true });
    expect(projected.settlements).toEqual([expect.objectContaining({ id: `local:${pay.id}`, chargeId: 31, amountKopecks: 275000, method: 'cash', recordedByName: 'Тренер Тест', pendingSync: true })]);
    expect(monthPayment(projected, 3, '2026-10-01')).toMatchObject({ status: 'paid', remaining: 0, pending: true });
    expect(athleteSettlements(projected, 3)).toEqual([expect.objectContaining({ amount: 275000, pending: true, recordedBy: 'Тренер Тест', period: '2026-10-01' })]);
  });

  it('a payment for a month without a charge is shown as pending for that month only', () => {
    const pay = cmd('monthly.payment', { athleteId: 4, periodStart: '2026-11-01', amountKopecks: 100000, method: 'transfer' });
    const projected = projectPending(base(), [pay], () => null, coach);
    expect(projected.settlements![0]).toMatchObject({ chargeId: null, athleteId: 4, periodStart: '2026-11-01' });
    expect(monthPayment(projected, 4, '2026-11-01')).toMatchObject({ paid: 100000, status: 'partial', pending: true, remaining: 250000 });
    expect(monthPayment(projected, 4, '2026-12-01')).toMatchObject({ paid: 0, pending: false });
    expect(monthPayment(projected, 3, '2026-11-01').paid).toBe(0);
  });

  it('charge.settle adds to the charge and a pending void removes a receipt from the paid sum', () => {
    const data = base();
    data.charges![0].paidKopecks = 100000;
    data.settlements = [{ id: 80, chargeId: 31, amountKopecks: 100000, method: 'cash', recordedByName: 'Тренер А', createdAt: '2026-10-10T10:00:00Z', voided: false }];
    const settle = cmd('charge.settle', { chargeId: 31, amountKopecks: 50000, method: 'cash' });
    const voidIt = cmd('settlement.void', { settlementId: 80, reason: 'Ошибка' });
    const projected = projectPending(data, [settle, voidIt], () => null, coach);
    expect(projected.charges![0].paidKopecks).toBe(50000);
    expect(projected.settlements!.find(s => s.id === 80)).toMatchObject({ voided: true, voidReason: 'Ошибка', pendingSync: true });
    // A second void of the same receipt does not subtract twice.
    expect(projectPending(data, [voidIt, cmd('settlement.void', { settlementId: 80, reason: 'Ещё раз' })], () => null, coach).charges![0].paidKopecks).toBe(0);
    expect(athleteSettlements(projected, 3).map(line => [line.amount, line.voided, line.pending])).toEqual([[50000, false, true], [100000, true, true]]);
  });

  it('ignores malformed amounts', () => {
    const projected = projectPending(base(), [cmd('monthly.payment', { athleteId: 3, periodStart: '2026-10-01', amountKopecks: 0, method: 'cash' })], () => null, coach);
    expect(projected.settlements).toEqual([]);
    expect(projected.charges![0].paidKopecks).toBe(0);
  });
});

// Pinned before monthPayment / expectedMonthlyPrice were split into small functions: every rule of the price hint and
// of the month status, each on its own.
describe('price hint rules', () => {
  const price = (id: number, amountKopecks: number, effectiveFrom: string, pointId: number | string | null = null) =>
    ({ id, code: 'monthly_subscription', amountKopecks, effectiveFrom, pointId });
  const hint = (data: Collections, athleteId: number, period: string) => expectedMonthlyPrice(data, athleteId, period)?.amount;

  it('has no hint without a usable price', () => {
    const data = base();
    delete data.prices;
    expect(expectedMonthlyPrice(data, 4, '2026-11-01')).toBeNull();
    data.prices = [price(1, 0, '2026-01-01'), { id: 2, code: 'equipment', amountKopecks: 100000, effectiveFrom: '2026-01-01' },
      price(3, 500000, '2026-01-01', 6), price(4, 100000, '2026-12-01')];
    expect(expectedMonthlyPrice(data, 4, '2026-11-01')).toBeNull();
  });

  it('takes a price named by its service kind, and an empty hall is federation-wide', () => {
    const data = base();
    data.prices = [{ id: 1, serviceKind: 'monthly_subscription', amountKopecks: 320000, effectiveFrom: '2026-01-01T00:00:00Z', pointId: '' }];
    expect(expectedMonthlyPrice(data, 4, '2026-11-01')).toEqual({ amount: 320000, base: 320000, discount: 0 });
  });

  it('prefers the hall price, then the price in force on the 1st (the latest), then the earliest later in the month, then the higher id', () => {
    const data = base();
    const check = (prices: Entity[], amount: number) => {
      data.prices = prices; expect(hint(data, 4, '2026-11-01')).toBe(amount);
      data.prices = [...prices].reverse(); expect(hint(data, 4, '2026-11-01')).toBe(amount);
    };
    check([price(1, 300000, '2026-01-01'), price(2, 410000, '2026-11-20', 5)], 410000);
    check([price(1, 300000, '2026-01-01'), price(2, 310000, '2026-06-01'), price(3, 320000, '2026-11-05')], 310000);
    check([price(1, 310000, '2026-11-01'), price(2, 300000, '2026-06-01')], 310000);
    check([price(2, 330000, '2026-11-20'), price(3, 320000, '2026-11-05')], 320000);
    check([price(2, 330000, '2026-06-01'), price(3, 320000, '2026-06-01')], 320000);
    check([price(2, 330000, '2026-11-20'), price(3, 320000, '2026-11-20')], 320000);
  });

  it('takes the discount of the latest charge at the same base price, never more than the price', () => {
    const data = base();
    data.charges!.push(
      { id: 30, athleteId: 3, kind: 'monthly_subscription', periodStart: '2026-09-01', baseKopecks: 350000, discountKopecks: 50000 },
      { id: 29, athleteId: 3, kind: 'monthly_subscription', periodStart: '2026-12-01', baseKopecks: 300000, discountKopecks: 100000 },
      { id: 33, athleteId: 3, kind: 'equipment', periodStart: '2026-12-01', baseKopecks: 350000, discountKopecks: 10000 },
      { id: 34, athleteId: 4, kind: 'monthly_subscription', periodStart: '2026-12-01', baseKopecks: 350000, discountKopecks: 20000 },
    );
    expect(expectedMonthlyPrice(data, 3, '2026-11-01')).toEqual({ amount: 275000, base: 350000, discount: 75000 });
    expect(expectedMonthlyPrice(data, 4, '2026-11-01')).toEqual({ amount: 330000, base: 350000, discount: 20000 });
    data.prices = [price(1, 50000, '2026-01-01')];
    data.charges!.push({ id: 35, athleteId: 3, kind: 'monthly_subscription', periodStart: '2027-01-01', baseKopecks: 50000, discountKopecks: 80000 });
    expect(expectedMonthlyPrice(data, 3, '2026-11-01')).toEqual({ amount: 0, base: 50000, discount: 50000 });
  });
});

describe('month payment rules', () => {
  const empty = { charges: [], amount: null, expected: null, base: null, discount: null, paid: 0, websitePaid: 0, remaining: null, status: 'unpaid', pending: false };

  it('an athlete with nothing at all has an unpaid month without a price', () => {
    expect(monthPayment({}, 3, '2026-10-01')).toEqual({ period: '2026-10-01', ...empty });
  });

  it('counts only monthly website lines of the month; an empty charge id is unlinked', () => {
    const data = base();
    data.paymentReceipts = [
      { id: 'l1', athleteId: 3, serviceCode: 'equipment', periodStart: '2026-10-01', chargeId: null, totalKopecks: 10000 },
      { id: 'l2', athleteId: 3, periodStart: '2026-10-01', chargeId: '', totalKopecks: 20000 },
      { id: 'l3', athleteId: 3, serviceCode: 'monthly_subscription', periodStart: '2026-09-01', chargeId: null, totalKopecks: 40000 },
    ];
    expect(monthPayment(data, 3, '2026-10-01')).toEqual({
      period: '2026-10-01', charges: data.charges, amount: 275000, expected: null, base: 350000, discount: 75000,
      paid: 20000, websitePaid: 20000, remaining: 255000, status: 'partial', pending: false,
    });
  });

  it('adds unsent payments without a charge of this athlete and month, and marks the month pending', () => {
    const data = base();
    const unsent = { id: 'local:a', pendingSync: true, chargeId: '', athleteId: 4, periodStart: '2026-11-01', amountKopecks: 100000 };
    const voided = { id: 'local:b', pendingSync: true, chargeId: null, athleteId: 4, periodStart: '2026-11-01', amountKopecks: 50000, voided: true };
    const otherAthlete = { id: 'local:c', pendingSync: true, chargeId: null, athleteId: 3, periodStart: '2026-11-01', amountKopecks: 70000 };
    const otherMonth = { id: 'local:d', pendingSync: true, chargeId: null, athleteId: 4, periodStart: '2026-12-01', amountKopecks: 80000 };
    const sent = { id: 90, chargeId: null, athleteId: 4, periodStart: '2026-11-01', amountKopecks: 90000 };
    data.settlements = [unsent, voided, otherAthlete, otherMonth, sent];
    expect(monthPayment(data, 4, '2026-11-01')).toEqual({
      period: '2026-11-01', charges: [], amount: null, expected: 350000, base: null, discount: null,
      paid: 100000, websitePaid: 0, remaining: 250000, status: 'partial', pending: true,
    });
    data.settlements = [voided];
    expect(monthPayment(data, 4, '2026-11-01')).toMatchObject({ paid: 0, status: 'unpaid', pending: true });
    data.settlements = [otherAthlete, otherMonth, sent];
    expect(monthPayment(data, 4, '2026-11-01')).toMatchObject({ paid: 0, status: 'unpaid', pending: false });
  });

  it('an unsent settle of the charge marks the month pending; one of another charge does not', () => {
    const data = base();
    data.settlements = [{ id: 'local:e', pendingSync: true, chargeId: 31, amountKopecks: 1000 }];
    expect(monthPayment(data, 3, '2026-10-01')).toMatchObject({ paid: 0, pending: true });
    data.settlements = [{ id: 'local:f', pendingSync: true, chargeId: 99, athleteId: 3, periodStart: '2026-10-01', amountKopecks: 1000 },
      { id: 81, chargeId: 31, amountKopecks: 1000 }];
    expect(monthPayment(data, 3, '2026-10-01')).toMatchObject({ paid: 0, pending: false });
  });

  it('sums the monthly charges of the month and ignores cancelled and other charges', () => {
    const data = base();
    const a = { id: 41, athleteId: 4, kind: 'monthly_subscription', status: 'open', periodStart: '2026-10-01', amountKopecks: 200000, paidKopecks: 50000 };
    const b = { id: 42, athleteId: 4, kind: 'monthly_subscription', status: 'open', periodStart: '2026-10-15', amountKopecks: 100000, paidKopecks: 50000 };
    data.charges!.push(a, b,
      { id: 43, athleteId: 4, kind: 'monthly_subscription', status: 'cancelled', periodStart: '2026-10-01', amountKopecks: 999, paidKopecks: 999 },
      { id: 44, athleteId: 4, kind: 'equipment', status: 'open', periodStart: '2026-10-01', amountKopecks: 999, paidKopecks: 999 });
    expect(monthPayment(data, 4, '2026-10-01')).toEqual({
      period: '2026-10-01', charges: [a, b], amount: 300000, expected: null, base: null, discount: null,
      paid: 100000, websitePaid: 0, remaining: 200000, status: 'partial', pending: false,
    });
    a.paidKopecks = 250000;
    expect(monthPayment(data, 4, '2026-10-01')).toMatchObject({ paid: 300000, remaining: 0, status: 'paid' });
    a.paidKopecks = 400000;
    expect(monthPayment(data, 4, '2026-10-01')).toMatchObject({ paid: 450000, remaining: 0, status: 'paid' });
  });

  it('takes the website family discount off a charge without one, never below zero', () => {
    const data = base();
    data.charges!.push({ id: 40, athleteId: 4, kind: 'monthly_subscription', status: 'open', periodStart: '2026-10-01', amountKopecks: 30000, paidKopecks: 0 });
    data.paymentReceipts = [{ id: 'l', athleteId: 4, serviceCode: 'monthly_subscription', periodStart: '2026-10-01', chargeId: 40, baseKopecks: 350000, discountKopecks: 50000, totalKopecks: 0 }];
    expect(monthPayment(data, 4, '2026-10-01')).toMatchObject({ amount: 0, expected: null, base: 350000, discount: 50000, paid: 0, remaining: 0, status: 'unpaid' });
  });

  it('a charge of nothing stays unpaid with nothing remaining', () => {
    const data = base();
    data.charges = [{ id: 45, athleteId: 4, kind: 'monthly_subscription', status: 'open', periodStart: '2026-10-01', amountKopecks: 0, paidKopecks: 0 }];
    expect(monthPayment(data, 4, '2026-10-01')).toMatchObject({ amount: 0, remaining: 0, status: 'unpaid' });
  });

  it('shows the price hint and its discount only when the hint has one', () => {
    const data = base();
    expect(monthPayment(data, 3, '2026-11-01')).toEqual({ period: '2026-11-01', ...empty, expected: 275000, base: 350000, discount: 75000, remaining: 275000 });
    expect(monthPayment(data, 4, '2026-11-01')).toEqual({ period: '2026-11-01', ...empty, expected: 350000, remaining: 350000 });
  });

  it('a payment without a charge and without a price is partial with nothing known remaining', () => {
    const data = base();
    data.prices = [];
    data.settlements = [{ id: 'local:g', pendingSync: true, chargeId: null, athleteId: 4, periodStart: '2026-11-01', amountKopecks: 100000 }];
    expect(monthPayment(data, 4, '2026-11-01')).toEqual({ period: '2026-11-01', ...empty, paid: 100000, status: 'partial', pending: true });
  });
});

// Rules the mutation run found untested.
describe('amounts and labels', () => {
  it('reads the smallest amount, and only whole positive kopecks count', () => {
    expect(parseRubles('0,01')).toBe(1);
    expect(methodLabel('transfer')).toBe('перевод');
    expect(methodLabel('cash')).toBe('наличные');
    const data = base();
    data.charges = [-100, 'abc', 1.5, 1].map((paidKopecks, index) => ({ id: 60 + index, athleteId: 4, kind: 'monthly_subscription', status: 'open', periodStart: '2026-10-01', amountKopecks: 1000, paidKopecks }));
    expect(monthPayment(data, 4, '2026-10-01')).toMatchObject({ amount: 4000, paid: 1, remaining: 3999, status: 'partial' });
  });

  it('a membership in a group that is not on the phone adds no hall', () => {
    const data = base();
    data.memberships!.push({ id: '99:3', groupId: 99, athleteId: 3, active: true });
    expect(athleteHalls(data, 3).map(p => p.id)).toEqual([5]);
  });
});

describe('smallest prices, discounts and payments', () => {
  it('a 1-kopeck price, earlier discount, website discount and payment all count', () => {
    const data = base();
    data.prices = [{ id: 1, code: 'monthly_subscription', amountKopecks: 1, effectiveFrom: '2026-01-01', pointId: null }];
    expect(expectedMonthlyPrice(data, 4, '2026-11-01')).toEqual({ amount: 1, base: 1, discount: 0 });

    const priced = base();
    priced.charges!.push({ id: 50, athleteId: 4, kind: 'monthly_subscription', status: 'open', periodStart: '2026-09-01', amountKopecks: 349999, baseKopecks: 350000, discountKopecks: 1 });
    expect(expectedMonthlyPrice(priced, 4, '2026-11-01')).toEqual({ amount: 349999, base: 350000, discount: 1 });
    // The charge's own 1-kopeck discount is the month's; the website's bigger one is not taken off again.
    priced.paymentReceipts = [{ id: 'l1', athleteId: 4, serviceCode: 'monthly_subscription', periodStart: '2026-09-01', chargeId: 50, baseKopecks: 350000, discountKopecks: 50000, totalKopecks: 0 }];
    expect(monthPayment(priced, 4, '2026-09-01')).toMatchObject({ amount: 349999, base: 350000, discount: 1 });
    // A website line with a 1-kopeck discount sets the price of a month without a charge.
    const site = base();
    site.paymentReceipts = [{ id: 'l2', athleteId: 4, serviceCode: 'monthly_subscription', periodStart: '2026-12-01', chargeId: null, baseKopecks: 350000, discountKopecks: 1, totalKopecks: 0 }];
    expect(monthPayment(site, 4, '2026-12-01')).toMatchObject({ expected: 349999, base: 350000, discount: 1 });
    // One kopeck paid is a partly paid month.
    priced.settlements = [{ id: 'local:h', pendingSync: true, chargeId: null, athleteId: 4, periodStart: '2027-01-01', amountKopecks: 1 }];
    expect(monthPayment(priced, 4, '2027-01-01')).toMatchObject({ paid: 1, status: 'partial' });
  });

  it('only a later charge with a discount gives the hint its discount', () => {
    const data = base();
    data.charges!.push({ id: 51, athleteId: 3, kind: 'monthly_subscription', status: 'open', periodStart: '2026-11-01', amountKopecks: 350000, baseKopecks: 350000, discountKopecks: 0 });
    expect(expectedMonthlyPrice(data, 3, '2026-12-01')).toEqual({ amount: 275000, base: 350000, discount: 75000 });
  });

  it('a discount as big as the price makes a hint of nothing, not no hint', () => {
    const data = base();
    data.prices = [{ id: 1, code: 'monthly_subscription', amountKopecks: 50000, effectiveFrom: '2026-01-01', pointId: null }];
    data.charges!.push({ id: 52, athleteId: 4, kind: 'monthly_subscription', status: 'open', periodStart: '2026-09-01', amountKopecks: 0, baseKopecks: 50000, discountKopecks: 80000 });
    expect(monthPayment(data, 4, '2026-11-01')).toMatchObject({ amount: null, expected: 0, base: 50000, discount: 50000, remaining: 0, status: 'unpaid' });
  });
});

describe('website family discount', () => {
  const line = (id: string, baseKopecks: number, discountKopecks: number, chargeId: number | null = null) =>
    ({ id, athleteId: 4, serviceCode: 'monthly_subscription', periodStart: '2026-11-01', chargeId, baseKopecks, discountKopecks, totalKopecks: 0 });

  it('only a line with a discount below its base counts, and the latest of them', () => {
    const data = base();
    data.prices!.push({ id: 2, code: 'monthly_subscription', amountKopecks: 400000, effectiveFrom: '2026-01-01', pointId: 5 });
    data.paymentReceipts = [line('a', 350000, 0), line('b', 0, 50000), line('c', 50000, 50000)];
    expect(monthPayment(data, 4, '2026-11-01')).toMatchObject({ expected: 400000, base: null, discount: null });
    data.paymentReceipts = [line('d', 350000, 50000), line('e', 350000, 70000)];
    expect(monthPayment(data, 4, '2026-11-01')).toMatchObject({ expected: 280000, base: 350000, discount: 70000 });
  });

  it('a line without a discount leaves the charge as it is', () => {
    const data = base();
    data.charges!.push({ id: 53, athleteId: 4, kind: 'monthly_subscription', status: 'open', periodStart: '2026-11-01', amountKopecks: 350000, paidKopecks: 0 });
    data.paymentReceipts = [line('f', 350000, 0, 53)];
    expect(monthPayment(data, 4, '2026-11-01')).toMatchObject({ amount: 350000, base: null, discount: null });
  });
});

describe('payments tab and receipts', () => {
  it('lists members and anyone charged this month: unpaid, then partly paid, then paid, each alphabetical', () => {
    const data = base();
    const athlete = (id: number, fullName: string, status = 'active') => ({ id, fullName, status });
    const member = (athleteId: number, active = true) => ({ id: `7:${athleteId}`, groupId: 7, athleteId, active });
    const charge = (id: number, athleteId: number, paidKopecks: number, extra: Record<string, unknown> = {}) =>
      ({ id, athleteId, kind: 'monthly_subscription', status: 'open', periodStart: '2026-10-01', amountKopecks: 350000, paidKopecks, ...extra });
    data.athletes = [athlete(3, 'Иванов Иван'), athlete(4, 'Петров Пётр'), athlete(5, 'Алексеев Алексей'), athlete(6, 'Борисов Борис', 'inactive'),
      athlete(10, 'Яковлев Яков', 'inactive'), athlete(11, 'Васильев Василий'), athlete(12, 'Григорьев Григорий'), athlete(13, 'Дмитриев Дмитрий'), athlete(14, 'Евгеньев Евгений')];
    data.memberships = [member(3), member(4), member(5), member(6), member(11, false), member(14)];
    data.charges!.push(charge(32, 4, 350000), charge(33, 5, 100000), charge(34, 10, 0), charge(35, 12, 0, { periodStart: '2026-09-01' }), charge(36, 13, 0, { kind: 'equipment' }));
    expect(monthRoster(data, '2026-10-01').map(row => row.athlete.fullName)).toEqual(['Евгеньев Евгений', 'Иванов Иван', 'Яковлев Яков', 'Алексеев Алексей', 'Петров Пётр']);
  });

  it('lists the athlete\'s receipts: not sent first, then newest, with the month of the charge', () => {
    const data = base();
    data.charges!.push({ id: 40, athleteId: 4, kind: 'monthly_subscription', periodStart: '2026-10-01', amountKopecks: 350000 });
    data.settlements = [
      { id: 81, chargeId: 31, amountKopecks: 100000, method: 'cash', recordedByName: ' Тренер А ', createdAt: '2026-10-10T10:00:00Z' },
      { id: 82, chargeId: 40, amountKopecks: 5000, createdAt: '2026-10-11T10:00:00Z' },
      { id: 83, chargeId: '', athleteId: 3, periodStart: '2026-11-01T00:00:00Z', amountKopecks: 20000, method: 'transfer', createdAt: '2026-10-12T10:00:00Z', voided: true, voidReason: 'Ошибка' },
      { id: 84, chargeId: null, athleteId: 4, periodStart: '2026-11-01', amountKopecks: 7000, createdAt: '2026-10-13T10:00:00Z' },
      { id: 'local:x', chargeId: null, athleteId: 3, periodStart: '2026-12-01', amountKopecks: 30000, method: 'cash', pendingSync: true },
      { id: 85, chargeId: 31, amountKopecks: 1000, createdAt: '2026-10-10T10:00:00Z' },
    ];
    expect(athleteSettlements(data, 3).map(l => [l.settlement.id, l.period, l.amount, l.method, l.recordedBy, l.createdAt, l.voided, l.pending, l.voidReason])).toEqual([
      ['local:x', '2026-12-01', 30000, 'cash', '', '', false, true, ''],
      [83, '2026-11-01', 20000, 'transfer', '', '2026-10-12T10:00:00Z', true, false, 'Ошибка'],
      [85, '2026-10-01', 1000, '', '', '2026-10-10T10:00:00Z', false, false, ''],
      [81, '2026-10-01', 100000, 'cash', 'Тренер А', '2026-10-10T10:00:00Z', false, false, ''],
    ]);
  });
});
