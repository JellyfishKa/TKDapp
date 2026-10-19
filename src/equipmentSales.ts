import { asText, Collections, Entity, sameId } from './types';
import { moneyKopecks } from './ui/format';
import { parseRubles, PaymentMethod } from './monthlyPayments';

// Equipment sold at the gym (dobok, belt, protection) for cash or transfer, never online. One offline command
// `equipment.sale` creates on the server a charge of kind 'equipment' paid in full by a receipt of the person who
// sold it. Pure functions over the synced (camelCase) collections, including pending commands projected by
// offlineQueue.projectPending (rows with `pendingSync`).

export const EQUIPMENT_KIND = 'equipment';
export const ITEM_MAX = 120;
/** Quick choices for the item field. */
export const equipmentChips = ['Добок', 'Пояс', 'Шлем', 'Жилет', 'Защита голени', 'Защита предплечья', 'Защита кисти', 'Защита стопы', 'Капа', 'Сумка'];

export type EquipmentDraft = { athleteId: string | number; item: string; amount: string; method: PaymentMethod; quantity?: string; note?: string };
export type EquipmentPayload = { athleteId: number; item: string; amountKopecks: number; method: PaymentMethod; quantity?: number; note?: string };
export type EquipmentBuild = { ok: true; payload: EquipmentPayload } | { ok: false; error: string };

/** Form values → the `equipment.sale` payload, with the same limits the server checks. */
export function buildEquipmentSale(draft: EquipmentDraft): EquipmentBuild {
  const athleteId = Number(draft.athleteId);
  if (!Number.isSafeInteger(athleteId) || athleteId < 1) return { ok: false, error: 'Выберите спортсмена.' };
  const item = draft.item.trim().replace(/\s+/g, ' ');
  if (item.length < 2) return { ok: false, error: 'Укажите, что продали, например «Добок 140».' };
  if (item.length > ITEM_MAX) return { ok: false, error: `Название не длиннее ${ITEM_MAX} символов.` };
  const amountKopecks = parseRubles(draft.amount);
  if (amountKopecks === null) return { ok: false, error: 'Укажите сумму в рублях, например 3500 или 3500,50.' };
  if (draft.method !== 'cash' && draft.method !== 'transfer') return { ok: false, error: 'Выберите, как оплатили.' };
  const quantityText = (draft.quantity || '').trim();
  const quantity = quantityText ? Number(quantityText) : undefined;
  if (quantity !== undefined && (!Number.isInteger(quantity) || quantity < 1 || quantity > 99)) return { ok: false, error: 'Количество — целое число от 1 до 99.' };
  const note = (draft.note || '').trim();
  if (note.length > 1000) return { ok: false, error: 'Комментарий не длиннее 1000 символов.' };
  return { ok: true, payload: { athleteId, item, amountKopecks, method: draft.method, ...(quantity !== undefined ? { quantity } : {}), ...(note ? { note } : {}) } };
}

/** «Записать продажу: Добок 140 — 3 500 ₽ наличными, Иванов Иван?» */
export function confirmEquipmentText(payload: Pick<EquipmentPayload, 'item' | 'amountKopecks' | 'method' | 'quantity'>, athleteName: string): string {
  const count = payload.quantity && payload.quantity > 1 ? ` × ${payload.quantity}` : '';
  return `Записать продажу: ${payload.item}${count} — ${moneyKopecks(payload.amountKopecks)} ${payload.method === 'transfer' ? 'переводом' : 'наличными'}, ${athleteName}?`;
}

const snapshotOf = (charge: Entity): Record<string, unknown> => {
  const raw = charge.priceSnapshot ?? charge.price_snapshot;
  if (raw && typeof raw === 'object') return raw as Record<string, unknown>;
  if (typeof raw === 'string') { try { return JSON.parse(raw) as Record<string, unknown>; } catch { return {}; } }
  return {};
};
export const isEquipmentCharge = (charge: Entity | undefined | null) => charge?.kind === EQUIPMENT_KIND;

export type EquipmentLine = {
  charge: Entity; settlement: Entity | null; item: string; quantity: number | null; note: string; amount: number; method: string;
  recordedBy: string; createdAt: string; pending: boolean; cancelled: boolean; voidReason: string;
};
/** Equipment bought by the athlete, newest first (not yet sent on top), with who sold it. */
export function equipmentPurchases(collections: Collections, athleteId: unknown): EquipmentLine[] {
  const settlements = collections.settlements || [];
  return (collections.charges || []).filter(c => isEquipmentCharge(c) && sameId(c.athleteId, athleteId)).map(charge => {
    const settlement = settlements.find(s => sameId(s.chargeId, charge.id)) || null;
    const snapshot = snapshotOf(charge);
    const quantity = Number(snapshot.quantity);
    return {
      charge, settlement, item: asText(snapshot.item).trim() || 'Экипировка', quantity: Number.isInteger(quantity) && quantity > 0 ? quantity : null,
      note: asText(snapshot.note).trim(), amount: Math.max(0, Number(charge.amountKopecks) || 0), method: asText(settlement?.method),
      recordedBy: asText(settlement?.recordedByName).trim(), createdAt: asText(settlement?.createdAt || charge.createdAt),
      pending: charge.pendingSync === true || settlement?.pendingSync === true,
      cancelled: charge.status === 'cancelled' || settlement?.voided === true, voidReason: asText(settlement?.voidReason),
    };
  }).sort((a, b) => Number(!b.createdAt) - Number(!a.createdAt) || b.createdAt.localeCompare(a.createdAt) || asText(b.charge.id).localeCompare(asText(a.charge.id)));
}

export type EquipmentTotals = { today: Record<PaymentMethod, number>; month: Record<PaymentMethod, number>; count: number };
const localDay = (value: Date) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
/** Equipment sales of today and of this month per payment method (local phone time). Not yet sent ones count as today. */
export function equipmentTotals(collections: Collections, now = new Date()): EquipmentTotals {
  const totals: EquipmentTotals = { today: { cash: 0, transfer: 0 }, month: { cash: 0, transfer: 0 }, count: 0 };
  const today = localDay(now);
  const equipment = new Set((collections.charges || []).filter(c => isEquipmentCharge(c) && c.status !== 'cancelled').map(c => asText(c.id)));
  for (const s of collections.settlements || []) {
    if (!equipment.has(asText(s.chargeId)) || s.voided === true) continue;
    const created = s.createdAt ? new Date(asText(s.createdAt)) : now;
    if (Number.isNaN(created.getTime())) continue;
    const day = localDay(created);
    if (day.slice(0, 7) !== today.slice(0, 7)) continue;
    const method: PaymentMethod = s.method === 'transfer' ? 'transfer' : 'cash';
    const amount = Math.max(0, Number(s.amountKopecks) || 0);
    totals.month[method] += amount;
    if (day === today) totals.today[method] += amount;
    totals.count += 1;
  }
  return totals;
}
