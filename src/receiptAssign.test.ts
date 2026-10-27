import { describe, expect, it } from 'vitest';
import { monthPayment } from './monthlyPayments';
import { projectPending } from './offlineQueue';
import type { Collections } from './types';
import { reviewReceipts } from './websitePayments';
import {
  AssignService, buildReceiptAssign, buildReceiptUnassign, canAssignReceipt, canUnassignReceipt, defaultAssignRows, familyAthletes, paidMonthMoscow, rowsTotal, searchAthletes,
} from './receiptAssign';

// «Записать как…»: website receipts recorded from the app (receipt.assign / receipt.unassign). Demo data only.
const unknown = { id: 'line:50', athleteId: null, serviceCode: 'monthly_subscription', periodStart: null, chargeId: null, totalKopecks: 700000,
  paidAt: '2026-09-30T22:30:00Z', source: 'website', reconciliationRequired: true };
const legacy = { id: 'legacy:9', athleteId: 3, serviceCode: 'monthly_subscription', periodStart: null, chargeId: null, totalKopecks: 350000, paidAt: '2026-09-10T10:00:00Z', source: 'legacy', reconciliationRequired: true };
const base: Collections = {
  athletes: [{ id: 3, fullName: 'Тестов Пётр', familyId: 2 }, { id: 4, fullName: 'Тестова Анна', familyId: 2 }, { id: 5, fullName: 'Другой Иван', familyId: 7 }],
  charges: [{ id: 30, athleteId: 5, kind: 'monthly_subscription', status: 'open', periodStart: '2026-10-01', amountKopecks: 350000, paidKopecks: 350000 }],
  paymentReceipts: [unknown, legacy],
};
const row = (athleteId: string, month: string, amount: string, serviceCode: AssignService = 'monthly_subscription') => ({ athleteId, month, amount, serviceCode });

describe('who records a website receipt', () => {
  it('the administrator any receipt; a club leader one of his athlete, not legacy; coaches never; not twice', () => {
    expect(canAssignReceipt('federation_admin', unknown)).toBe(true);
    expect(canAssignReceipt('federation_admin', legacy)).toBe(true);
    expect(canAssignReceipt('club_leader', unknown)).toBe(false);
    expect(canAssignReceipt('club_leader', legacy)).toBe(false);
    expect(canAssignReceipt('club_leader', { ...unknown, athleteId: 3 })).toBe(true);
    expect(canAssignReceipt('coach', { ...unknown, athleteId: 3 })).toBe(false);
    expect(canAssignReceipt('federation_admin', { ...unknown, assignmentId: 70 })).toBe(false);
    expect(canUnassignReceipt('federation_admin', { ...unknown, assignmentId: 70 })).toBe(true);
    expect(canUnassignReceipt('club_leader', { ...unknown, assignmentId: 70 })).toBe(false);
    expect(buildReceiptUnassign({ ...unknown, assignmentId: 70 }, 'federation_admin')).toEqual({ ok: true, type: 'receipt.unassign', payload: { receiptId: 'line:50' } });
    expect(buildReceiptUnassign(unknown, 'federation_admin').ok).toBe(false);
  });
});

describe('the form', () => {
  it('starts from the receipt: the month of the payment in Moscow time, the service, the whole amount', () => {
    expect(paidMonthMoscow('2026-09-30T22:30:00Z')).toBe('2026-10');
    expect(paidMonthMoscow('')).toBe('');
    expect(defaultAssignRows(unknown)).toEqual([{ athleteId: '', month: '2026-10', serviceCode: 'monthly_subscription', amount: '7000' }]);
    expect(defaultAssignRows({ ...legacy, periodStart: '2026-09-01', totalKopecks: 350050 })).toEqual([{ athleteId: '3', month: '2026-09', serviceCode: 'monthly_subscription', amount: '3500,50' }]);
  });
  it('suggests the family\'s children and finds athletes by name', () => {
    expect(familyAthletes(base, 3).map(a => a.id)).toEqual([3, 4]);
    expect(searchAthletes(base, 'ив').map(a => a.id)).toEqual([5]);
    expect(searchAthletes(base, 'т')).toEqual([]);
    expect(rowsTotal([row('3', '2026-10', '3500'), row('4', '2026-10', '3 500')])).toBe(700000);
    expect(rowsTotal([row('3', '2026-10', 'abc')])).toBeNull();
  });
});

describe('receipt.assign', () => {
  it('a split over two children of one payment adds up to the receipt', () => {
    expect(buildReceiptAssign(base, unknown, [row('3', '2026-10', '3500'), row('4', '2026-10', '3500')], 'federation_admin')).toEqual({ ok: true, type: 'receipt.assign', payload: {
      receiptId: 'line:50', rows: [
        { athleteId: 3, periodStart: '2026-10-01', serviceCode: 'monthly_subscription', amountKopecks: 350000 },
        { athleteId: 4, periodStart: '2026-10-01', serviceCode: 'monthly_subscription', amountKopecks: 350000 }] } });
  });
  it('refusals: the sum, empty fields, a row twice, a month already paid, a coach', () => {
    expect(buildReceiptAssign(base, unknown, [row('3', '2026-10', '3500')], 'federation_admin'))
      .toEqual({ ok: false, error: expect.stringMatching(/^Распределено 3.500.₽ из 7.000.₽: суммы строк должны сложиться в сумму платежа.$/) });
    expect(buildReceiptAssign(base, unknown, [row('', '2026-10', '7000')], 'federation_admin').ok).toBe(false);
    expect(buildReceiptAssign(base, unknown, [row('3', '', '7000')], 'federation_admin').ok).toBe(false);
    expect(buildReceiptAssign(base, unknown, [row('3', '2026-10', '3500'), row('3', '2026-10', '3500')], 'federation_admin'))
      .toEqual({ ok: false, error: 'Одна и та же строка указана дважды.' });
    expect(buildReceiptAssign(base, unknown, [row('5', '2026-10', '7000')], 'federation_admin')).toEqual({ ok: false, error: 'Абонемент за октябрь 2026 уже оплачен.' });
    expect(buildReceiptAssign(base, { ...unknown, athleteId: 3 }, [row('3', '2026-10', '7000')], 'coach').ok).toBe(false);
  });
  it('the receipt itself does not count against the month it already pays', () => {
    const own = { ...unknown, athleteId: 3, periodStart: '2026-10-01', totalKopecks: 350000 };
    const collections = { ...base, charges: [{ id: 31, athleteId: 3, kind: 'monthly_subscription', status: 'open', periodStart: '2026-10-01', amountKopecks: 350000, paidKopecks: 0 }], paymentReceipts: [own] };
    expect(monthPayment(collections, 3, '2026-10-01').status).toBe('paid');
    expect(buildReceiptAssign(collections, own, [row('3', '2026-10', '3500', 'annual_membership')], 'federation_admin').ok).toBe(true);
    expect(buildReceiptAssign(collections, own, [row('3', '2026-10', '3500')], 'federation_admin').ok).toBe(true);
  });
  it('offline: the months count as paid at once and the receipt leaves «нужно проверить»', () => {
    const command = { id: 'c1', type: 'receipt.assign', payload: { receiptId: 'line:50', rows: [
      { athleteId: 3, periodStart: '2026-10-01', serviceCode: 'monthly_subscription', amountKopecks: 350000 },
      { athleteId: 3, periodStart: '2026-11-01', serviceCode: 'monthly_subscription', amountKopecks: 350000 }] } };
    const collections = { ...base, prices: [{ id: 1, code: 'monthly_subscription', amountKopecks: 350000, effectiveFrom: '2026-01-01', pointId: null }] };
    expect(monthPayment(collections, 3, '2026-10-01').status).toBe('unpaid');
    const projected = projectPending(collections, [command]);
    expect(projected.paymentReceipts!.map(r => [r.id, r.athleteId, r.periodStart, r.totalKopecks, r.pendingSync])).toEqual([
      ['legacy:9', 3, null, 350000, undefined], ['line:50', 3, '2026-10-01', 350000, true], ['local:c1:1', 3, '2026-11-01', 350000, true]]);
    expect(monthPayment(projected, 3, '2026-10-01').status).toBe('paid');
    expect(monthPayment(projected, 3, '2026-11-01').status).toBe('paid');
    expect(reviewReceipts(projected.paymentReceipts!).map(r => r.id)).toEqual(['legacy:9']);
    const undo = projectPending({ ...base, paymentReceipts: [{ ...unknown, athleteId: 3, assignmentId: 70 }] }, [{ id: 'u1', type: 'receipt.unassign', payload: { receiptId: 'line:50' } }]);
    expect(undo.paymentReceipts![0]).toMatchObject({ unassignPending: true, pendingSync: true });
  });
});

describe('0.8.x review: remainders and moved lines offline (as the server)', () => {
  const charge = { id: 31, athleteId: 3, kind: 'monthly_subscription', status: 'open', periodStart: '2026-10-01', amountKopecks: 350000, paidKopecks: 100000 };
  it('a row over what is left of the month is refused (not only a fully paid month)', () => {
    const collections = { ...base, charges: [charge] };
    expect(buildReceiptAssign(collections, unknown, [row('3', '2026-10', '7000')], 'federation_admin'))
      .toEqual({ ok: false, error: expect.stringMatching(/^Сумма больше остатка: за октябрь 2026 осталось оплатить 2.500.₽\.$/) });
    // Two rows of the same month count together.
    expect(buildReceiptAssign(collections, unknown, [row('3', '2026-10', '2000', 'monthly_subscription'), row('4', '2026-10', '5000')], 'federation_admin').ok).toBe(true);
    expect(buildReceiptAssign(collections, unknown, [row('3', '2026-10', '2500'), row('4', '2026-10', '4500')], 'federation_admin').ok).toBe(true);
  });
  it('a receipt linked to a charge is moved: its money leaves that charge (check and projection)', () => {
    const linked = { ...unknown, id: 'line:51', athleteId: 3, periodStart: '2026-10-01', chargeId: 31, totalKopecks: 100000, reconciliationRequired: false };
    const collections = { ...base, charges: [charge], paymentReceipts: [linked] };
    // Re-recorded into its own month: allowed, the charge is not counted twice.
    expect(buildReceiptAssign(collections, linked, [row('3', '2026-10', '1000')], 'federation_admin').ok).toBe(true);
    const projected = projectPending(collections, [{ id: 'm1', type: 'receipt.assign', payload: { receiptId: 'line:51', rows: [{ athleteId: 3, periodStart: '2026-11-01', serviceCode: 'monthly_subscription', amountKopecks: 100000 }] } }]);
    expect(projected.charges![0]).toMatchObject({ id: 31, paidKopecks: 0 });
    expect(monthPayment(projected, 3, '2026-10-01').paid).toBe(0);
    expect(projected.paymentReceipts!.find(r => r.id === 'line:51')).toMatchObject({ periodStart: '2026-11-01', chargeId: null });
  });
  it('a club leader sees offline only the rows the server would send him', () => {
    const command = { id: 'l1', type: 'receipt.assign', payload: { receiptId: 'line:50', rows: [
      { athleteId: 3, periodStart: '2026-10-01', serviceCode: 'monthly_subscription', amountKopecks: 300000 },
      { athleteId: 3, periodStart: '2026-10-01', serviceCode: 'annual_membership', amountKopecks: 200000 },
      { athleteId: 99, periodStart: '2026-10-01', serviceCode: 'monthly_subscription', amountKopecks: 200000 }] } };
    const leader = projectPending(base, [command], () => null, { id: 2, fullName: 'Руководитель', role: 'club_leader', groupIds: [] });
    expect(leader.paymentReceipts!.filter(r => r.pendingSync).map(r => [r.athleteId, r.serviceCode])).toEqual([[3, 'monthly_subscription']]);
    const admin = projectPending(base, [command], () => null, { id: 1, fullName: 'Админ', role: 'federation_admin', groupIds: [] });
    expect(admin.paymentReceipts!.filter(r => r.pendingSync)).toHaveLength(3);
  });
});
