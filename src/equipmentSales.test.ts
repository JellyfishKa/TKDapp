import { describe, expect, it } from 'vitest';
import { buildEquipmentSale, confirmEquipmentText, equipmentPurchases, equipmentTotals } from './equipmentSales';
import { athleteSettlements } from './monthlyPayments';
import { projectPending } from './offlineQueue';
import type { Collections, Command, Staff } from './types';
import { moneyKopecks } from './ui/format';

const coach: Staff = { id: 12, fullName: 'Тренер Тест', role: 'coach', groupIds: [7] };
const rub = (k: number) => moneyKopecks(k);

describe('equipment.sale payload builder', () => {
  it('builds the payload in kopecks with optional quantity and note', () => {
    expect(buildEquipmentSale({ athleteId: '3', item: '  Добок   140 ', amount: '3 500', method: 'cash' }))
      .toEqual({ ok: true, payload: { athleteId: 3, item: 'Добок 140', amountKopecks: 350000, method: 'cash' } });
    expect(buildEquipmentSale({ athleteId: 3, item: 'Защита голени', amount: '1250,50', method: 'transfer', quantity: '2', note: ' размер M ' }))
      .toEqual({ ok: true, payload: { athleteId: 3, item: 'Защита голени', amountKopecks: 125050, method: 'transfer', quantity: 2, note: 'размер M' } });
  });
  it('refuses what the server would refuse, in plain Russian', () => {
    const ok = { athleteId: 3, item: 'Пояс', amount: '500', method: 'cash' as const };
    expect(buildEquipmentSale({ ...ok, athleteId: '' })).toEqual({ ok: false, error: 'Выберите спортсмена.' });
    expect(buildEquipmentSale({ ...ok, item: ' ' })).toMatchObject({ ok: false, error: expect.stringContaining('что продали') });
    expect(buildEquipmentSale({ ...ok, item: 'Д'.repeat(121) })).toMatchObject({ ok: false, error: expect.stringContaining('120') });
    expect(buildEquipmentSale({ ...ok, item: 'Д'.repeat(120) }).ok).toBe(true);
    for (const amount of ['', '0', '-5', '10,555', 'abc']) expect(buildEquipmentSale({ ...ok, amount })).toMatchObject({ ok: false, error: expect.stringContaining('сумму') });
    for (const quantity of ['0', '1.5', '100']) expect(buildEquipmentSale({ ...ok, quantity })).toMatchObject({ ok: false, error: expect.stringContaining('Количество') });
    expect(buildEquipmentSale({ ...ok, method: 'card' as never })).toEqual({ ok: false, error: 'Выберите, как оплатили.' });
  });
  it('asks for confirmation with item, sum, method and athlete', () => {
    expect(confirmEquipmentText({ item: 'Добок 140', amountKopecks: 350000, method: 'cash' }, 'Иванов Иван'))
      .toBe(`Записать продажу: Добок 140 — ${rub(350000)} наличными, Иванов Иван?`);
    expect(confirmEquipmentText({ item: 'Капа', amountKopecks: 60000, method: 'transfer', quantity: 2 }, 'Петров Пётр'))
      .toBe(`Записать продажу: Капа × 2 — ${rub(60000)} переводом, Петров Пётр?`);
  });
});

describe('equipment sales offline projection', () => {
  const base = (): Collections => ({
    athletes: [{ id: 3, fullName: 'Иванов Иван' }],
    charges: [{ id: 31, athleteId: 3, kind: 'monthly_subscription', status: 'open', periodStart: '2026-10-01', amountKopecks: 275000, paidKopecks: 0 }],
    settlements: [],
  });
  const sale: Command = { id: 'c1', type: 'equipment.sale', payload: { athleteId: 3, item: 'Добок 140', quantity: 1, amountKopecks: 350000, method: 'cash' } };

  it('shows a pending sale at once as a paid equipment purchase by the seller, apart from monthly receipts', () => {
    const projected = projectPending(base(), [sale], () => null, coach);
    const charge = projected.charges!.find(c => c.id === 'local:c1');
    expect(charge).toMatchObject({ kind: 'equipment', status: 'open', amountKopecks: 350000, paidKopecks: 350000, pendingSync: true });
    expect(projected.settlements).toEqual([expect.objectContaining({ id: 'local:c1', chargeId: 'local:c1', amountKopecks: 350000, method: 'cash', recordedByName: 'Тренер Тест', pendingSync: true })]);
    expect(equipmentPurchases(projected, 3)).toEqual([expect.objectContaining({ item: 'Добок 140', quantity: 1, amount: 350000, method: 'cash', recordedBy: 'Тренер Тест', pending: true, cancelled: false })]);
    // The monthly charge is untouched.
    expect(projected.charges!.find(c => c.id === 31)).toMatchObject({ paidKopecks: 0 });
    // Invalid amounts are never projected.
    expect(projectPending(base(), [{ ...sale, payload: { ...sale.payload, amountKopecks: 0 } }], () => null, coach).charges).toHaveLength(1);
  });

  it('a pending void of a synced equipment receipt cancels the sale instead of leaving a debt', () => {
    const synced: Collections = { ...base(),
      charges: [...base().charges!, { id: 50, athleteId: 3, kind: 'equipment', status: 'open', amountKopecks: 350000, paidKopecks: 350000, priceSnapshot: { item: 'Добок 140', quantity: 2, note: 'рост 140' } }],
      settlements: [{ id: 90, chargeId: 50, amountKopecks: 350000, method: 'transfer', recordedByName: 'Тренер Тест', createdAt: '2026-10-19T10:00:00.000Z', voided: false }] };
    expect(equipmentPurchases(synced, 3)).toEqual([expect.objectContaining({ item: 'Добок 140', quantity: 2, note: 'рост 140', method: 'transfer', pending: false, cancelled: false })]);
    const voided = projectPending(synced, [{ id: 'v1', type: 'settlement.void', payload: { settlementId: 90, reason: 'Вернули' } }], () => null, coach);
    expect(voided.charges!.find(c => c.id === 50)).toMatchObject({ status: 'cancelled', paidKopecks: 0 });
    expect(equipmentPurchases(voided, 3)[0]).toMatchObject({ cancelled: true, voidReason: 'Вернули' });
    // Voiding a monthly receipt keeps the month open (unpaid again).
    const monthly: Collections = { ...base(), settlements: [{ id: 91, chargeId: 31, amountKopecks: 1000, method: 'cash' }] };
    expect(projectPending(monthly, [{ id: 'v2', type: 'settlement.void', payload: { settlementId: 91, reason: 'Ошибка' } }]).charges![0]).toMatchObject({ status: 'open' });
    // Monthly receipt lists stay separate when the card filters equipment charges out.
    expect(athleteSettlements({ ...synced, charges: synced.charges!.filter(c => c.kind !== 'equipment') }, 3)).toEqual([]);
  });

  it('totals of today and this month per method skip cancelled and voided sales', () => {
    const now = new Date(2026, 9, 19, 15, 0);
    const collections: Collections = {
      charges: [
        { id: 1, kind: 'equipment', status: 'open' }, { id: 2, kind: 'equipment', status: 'open' }, { id: 3, kind: 'equipment', status: 'cancelled' },
        { id: 4, kind: 'equipment', status: 'open' }, { id: 5, kind: 'monthly_subscription', status: 'open' }, { id: 6, kind: 'equipment', status: 'open' },
      ],
      settlements: [
        { id: 11, chargeId: 1, amountKopecks: 350000, method: 'cash', createdAt: new Date(2026, 9, 19, 10, 0).toISOString() },
        { id: 12, chargeId: 2, amountKopecks: 50000, method: 'transfer', createdAt: new Date(2026, 9, 2, 10, 0).toISOString() },
        { id: 13, chargeId: 3, amountKopecks: 99900, method: 'cash', createdAt: new Date(2026, 9, 19, 11, 0).toISOString(), voided: true },
        { id: 14, chargeId: 4, amountKopecks: 70000, method: 'cash', createdAt: new Date(2026, 8, 30, 10, 0).toISOString() },
        { id: 15, chargeId: 5, amountKopecks: 275000, method: 'cash', createdAt: new Date(2026, 9, 19, 10, 0).toISOString() },
        { id: 16, chargeId: 6, amountKopecks: 30000, method: 'transfer', createdAt: null, pendingSync: true },
      ],
    };
    expect(equipmentTotals(collections, now)).toEqual({ today: { cash: 350000, transfer: 30000 }, month: { cash: 350000, transfer: 80000 }, count: 3 });
  });
});
