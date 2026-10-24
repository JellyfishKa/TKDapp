import { describe, expect, it } from 'vitest';
import { projectPending } from './offlineQueue';
import { athletePaymentStatus, openExtraDebts } from './paymentStatus';
import type { Collections, Command, Staff } from './types';

// 0.8.5: payment completeness per athlete and month.
const OCT = '2026-10-01';
const base = (): Collections => ({
  points: [{ id: 5, name: 'Зал А' }],
  groups: [{ id: 7, pointId: 5, name: 'Группа А' }],
  memberships: [{ id: '7:3', groupId: 7, athleteId: 3, active: true }],
  athletes: [{ id: 3, fullName: 'Иванов Иван', status: 'active' }],
  prices: [{ id: 1, code: 'monthly_subscription', amountKopecks: 350000, effectiveFrom: '2026-01-01', pointId: null }],
  charges: [{ id: 31, athleteId: 3, kind: 'monthly_subscription', status: 'open', periodStart: OCT, amountKopecks: 350000, paidKopecks: 0 }],
  settlements: [],
  paymentReceipts: [],
  events: [{ id: 50, title: 'Кубок города', startsOn: '2026-11-15' }],
  eventEntries: [{ id: 60, eventId: 50, athleteId: 3, status: 'confirmed' }],
});
/** Money texts use a no-break space (ui/format); compare them as plain text. */
const plain = (text: string) => text.replace(/ /g, ' ');
const site = (id: string, total: number, extra: Record<string, unknown> = {}) => ({ id, athleteId: 3, serviceCode: 'monthly_subscription', periodStart: OCT, chargeId: null, totalKopecks: total, status: 'succeeded', currency: 'RUB', ...extra });

describe('athletePaymentStatus', () => {
  it('website-only full month (unlinked line of «Абонемент»)', () => {
    const data = base();
    data.paymentReceipts = [site('line:1', 350000)];
    const status = athletePaymentStatus(data, 3, OCT);
    expect(status).toMatchObject({ tone: 'full', text: 'Оплачено полностью', label: 'Оплачено полностью', owes: false, debts: [] });
    expect(status.sources).toEqual({ site: 350000, cash: 0, transfer: 0 });
    expect(plain(status.sourcesText)).toBe('сайт 3 500 ₽ · наличные 0 ₽');
  });

  it('website line linked to the charge counts once and as the site', () => {
    const data = base();
    data.charges![0].paidKopecks = 350000;
    data.paymentReceipts = [site('line:2', 350000, { chargeId: 31 })];
    const status = athletePaymentStatus(data, 3, OCT);
    expect(status.tone).toBe('full');
    expect(status.sources).toEqual({ site: 350000, cash: 0, transfer: 0 });
  });

  it('website partial payment', () => {
    const data = base();
    data.paymentReceipts = [site('line:1', 200000)];
    const status = athletePaymentStatus(data, 3, OCT);
    expect(status).toMatchObject({ tone: 'partial', label: 'Частично', owes: true });
    expect(plain(status.text)).toBe('Оплачено частично: 2 000 ₽ из 3 500 ₽');
  });

  it('website full month with an open equipment bill and an unpaid tournament', () => {
    const data = base();
    data.paymentReceipts = [site('line:1', 350000)];
    data.charges!.push(
      { id: 40, athleteId: 3, kind: 'equipment', status: 'open', periodStart: null, createdAt: '2026-10-05T10:00:00Z', amountKopecks: 200000, paidKopecks: 0 },
      { id: 41, athleteId: 3, kind: 'event', status: 'open', eventEntryId: 60, createdAt: '2026-10-02T10:00:00Z', amountKopecks: 150000, paidKopecks: 0 },
    );
    const status = athletePaymentStatus(data, 3, OCT);
    expect(status.tone).toBe('debt');
    expect(status.label).toBe('Есть долг');
    expect(plain(status.text)).toBe('Абонемент оплачен, есть долг: экипировка 2 000 ₽, турнир «Кубок города» 1 500 ₽');
    expect(status.debtTotal).toBe(350000);
    expect(status.headline).toBe('Абонемент оплачен, есть долг');
    expect(status.debts.map(debt => [debt.label, debt.amount])).toEqual([['экипировка', 200000], ['турнир «Кубок города»', 150000]]);
    expect(status.owes).toBe(true);
  });

  it('equipment sold and paid on the spot is not a debt', () => {
    const data = base();
    data.charges![0].paidKopecks = 350000;
    data.charges!.push({ id: 40, athleteId: 3, kind: 'equipment', source: 'sale', status: 'open', createdAt: '2026-10-05T10:00:00Z', amountKopecks: 200000, paidKopecks: 200000 });
    expect(athletePaymentStatus(data, 3, OCT).tone).toBe('full');
  });

  it('cash + website together cover the month', () => {
    const data = base();
    data.charges![0].paidKopecks = 150000; // a cash settlement linked to the charge (server sums it into paidKopecks)
    data.settlements = [{ id: 1, chargeId: 31, amountKopecks: 150000, method: 'cash', voided: false }];
    data.paymentReceipts = [site('line:1', 200000)];
    const status = athletePaymentStatus(data, 3, OCT);
    expect(status.tone).toBe('full');
    expect(status.sources).toEqual({ site: 200000, cash: 150000, transfer: 0 });
    expect(plain(status.sourcesText)).toBe('сайт 2 000 ₽ · наличные 1 500 ₽');
  });

  it('a transfer is shown separately', () => {
    const data = base();
    data.charges![0].paidKopecks = 350000;
    data.settlements = [{ id: 1, chargeId: 31, amountKopecks: 350000, method: 'transfer', voided: false }];
    expect(plain(athletePaymentStatus(data, 3, OCT).sourcesText)).toBe('сайт 0 ₽ · наличные 0 ₽ · перевод 3 500 ₽');
  });

  it('respects the family discount of the charge', () => {
    const data = base();
    data.charges = [{ id: 31, athleteId: 3, kind: 'monthly_subscription', status: 'open', periodStart: OCT, amountKopecks: 275000, baseKopecks: 350000, discountKopecks: 75000, paidKopecks: 0 }];
    data.paymentReceipts = [site('line:1', 275000)];
    expect(athletePaymentStatus(data, 3, OCT).tone).toBe('full');
    // Without a charge for November the hint keeps the earlier discount.
    data.paymentReceipts = [site('line:2', 275000, { periodStart: '2026-11-01' })];
    expect(athletePaymentStatus(data, 3, '2026-11-01').tone).toBe('full');
  });

  it('a voided settlement no longer pays the month (offline void projected)', () => {
    const data = base();
    data.charges![0].paidKopecks = 350000;
    data.settlements = [{ id: 9, chargeId: 31, athleteId: 3, amountKopecks: 350000, method: 'cash', voided: false }];
    expect(athletePaymentStatus(data, 3, OCT).tone).toBe('full');
    const staff: Staff = { id: 1, fullName: 'Админ', role: 'federation_admin', groupIds: [] };
    const command: Command = { id: '00000000-0000-4000-8000-000000000001', type: 'settlement.void', payload: { settlementId: 9, reason: 'ошибка' } };
    const projected = projectPending(data, [command], () => null, staff);
    const status = athletePaymentStatus(projected, 3, OCT);
    expect(status).toMatchObject({ tone: 'unpaid', text: 'Не оплачено' });
    expect(status.sources).toEqual({ site: 0, cash: 0, transfer: 0 });
  });

  it('a cancelled bill is not a debt', () => {
    const data = base();
    data.charges![0].paidKopecks = 350000;
    data.charges!.push({ id: 41, athleteId: 3, kind: 'event', status: 'cancelled', eventEntryId: 60, createdAt: '2026-10-02T10:00:00Z', amountKopecks: 150000, paidKopecks: 0 });
    expect(athletePaymentStatus(data, 3, OCT).tone).toBe('full');
  });

  it('a bill due in a later month is not a debt yet; one from an earlier month still is', () => {
    const data = base();
    data.charges![0].paidKopecks = 350000;
    data.charges!.push({ id: 42, athleteId: 3, kind: 'camp', status: 'open', eventEntryId: 60, dueAt: '2026-11-20T20:59:00Z', amountKopecks: 500000, paidKopecks: 100000 });
    expect(athletePaymentStatus(data, 3, OCT).tone).toBe('full');
    expect(openExtraDebts(data, 3, '2026-11-01')).toMatchObject([{ label: 'сборы «Кубок города»', amount: 400000 }]);
    data.charges!.push({ id: 43, athleteId: 3, kind: 'travel', status: 'open', dueAt: '2026-08-10T20:59:00Z', amountKopecks: 80000, paidKopecks: 0 });
    expect(plain(athletePaymentStatus(data, 3, OCT).text)).toBe('Абонемент оплачен, есть долг: дорога 800 ₽');
  });

  it('other month subscription debt does not change this month', () => {
    const data = base();
    data.charges![0].paidKopecks = 350000;
    data.charges!.push({ id: 30, athleteId: 3, kind: 'monthly_subscription', status: 'open', periodStart: '2026-09-01', amountKopecks: 350000, paidKopecks: 0 });
    expect(athletePaymentStatus(data, 3, OCT).tone).toBe('full');
    expect(athletePaymentStatus(data, 3, '2026-09-01').tone).toBe('unpaid');
  });

  it('unpaid month also lists other debts; no price → nothing to judge by', () => {
    const data = base();
    data.charges!.push({ id: 40, athleteId: 3, kind: 'equipment', status: 'open', createdAt: '2026-10-05T10:00:00Z', amountKopecks: 200000, paidKopecks: 50000 });
    expect(plain(athletePaymentStatus(data, 3, OCT).text)).toBe('Не оплачено; ещё долг: экипировка 1 500 ₽');
    const empty = base(); empty.charges = []; empty.prices = [];
    expect(athletePaymentStatus(empty, 3, OCT)).toMatchObject({ tone: 'none', label: 'Нет цены абонемента', text: 'Нет цены абонемента', owes: false });
    empty.paymentReceipts = [site('line:1', 100000)];
    expect(plain(athletePaymentStatus(empty, 3, OCT).text)).toBe('Нет цены абонемента · оплачено 1 000 ₽');
  });

  it('other athletes\' bills and reconciliation-required bills are ignored', () => {
    const data = base();
    data.charges![0].paidKopecks = 350000;
    data.charges!.push(
      { id: 44, athleteId: 4, kind: 'equipment', status: 'open', createdAt: '2026-10-05T10:00:00Z', amountKopecks: 200000, paidKopecks: 0 },
      { id: 45, athleteId: 3, kind: 'event', status: 'open', reconciliationRequired: true, createdAt: '2026-10-05T10:00:00Z', amountKopecks: 200000, paidKopecks: 0 },
    );
    expect(athletePaymentStatus(data, 3, OCT).tone).toBe('full');
  });
});
