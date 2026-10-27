import { describe, expect, it } from 'vitest';
import { athleteHalls, athleteSettlements, confirmPaymentText, currentPeriod, expectedMonthlyPrice, monthPayment, monthRoster, parseRubles, shiftPeriod } from './monthlyPayments';
import { projectPending } from './offlineQueue';
import type { Collections, Command, Staff } from './types';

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
