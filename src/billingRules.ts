import type { CommandDraft } from './athletes/athleteForm';
import { Collections, Entity, Role, asText, sameId } from './types';

export function parseAmountKopecks(value: string): number | null {
  const text = value.trim();
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(text)) return null;
  const [rubles, kopecks = ''] = text.replace(',', '.').split('.');
  const amount = Number(rubles) * 100 + Number(kopecks.padEnd(2, '0'));
  return Number.isSafeInteger(amount) && amount > 0 && amount <= 2147483647 ? amount : null;
}

export function dueDateEndIso(value: string): string | null | undefined {
  if (!value) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T23:59:00`);
  if (Number.isNaN(date.getTime()) ||
      `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` !== value) return null;
  return date.toISOString();
}

/**
 * 0.8.5 «Отменить счёт»: why a tournament / camp bill cannot be cancelled with charge.cancel, or null when it can.
 * Administrator only and only while nothing was paid on it: no paid sum, no live cash / transfer record and no
 * website receipt linked to it (the server refuses the rest; a payment is voided first).
 */
export function chargeCancelBlock(collections: Collections, charge: Entity, role: Role | string): string | null {
  if (role !== 'federation_admin') return 'Отменить счёт может только администратор федерации.';
  if (charge.status === 'cancelled') return 'Счёт уже отменён.';
  if (asText(charge.id).startsWith('local:')) return 'Счёт ещё не отправлен на сервер.';
  if (charge.pendingSync === true) return 'Предыдущее изменение счёта ещё не отправлено.';
  const paid = Number(charge.paidKopecks || 0) > 0
    || (collections.settlements || []).some(s => sameId(s.chargeId, charge.id) && s.voided !== true)
    || (collections.paymentReceipts || []).some(r => r.chargeId != null && r.chargeId !== '' && sameId(r.chargeId, charge.id) && (r.status == null || r.status === 'succeeded'));
  return paid ? CHARGE_PAID_TEXT : null;
}
export const CHARGE_PAID_TEXT = 'Сначала отмените оплату';

/** charge.cancel { chargeId, reason }; the reason (3–1000 characters) is required. entity = the bill (its version). */
export function buildChargeCancel(collections: Collections, charge: Entity, reason: string, role: Role | string): CommandDraft {
  const blocked = chargeCancelBlock(collections, charge, role);
  if (blocked) return { ok: false, error: blocked === CHARGE_PAID_TEXT ? 'По счёту уже есть оплата. Сначала отмените оплату.' : blocked };
  const text = reason.trim();
  if (text.length < 3) return { ok: false, error: 'Напишите, почему отменяете счёт.' };
  if (text.length > 1000) return { ok: false, error: 'Причина слишком длинная (не больше 1000 символов).' };
  return { ok: true, type: 'charge.cancel', payload: { chargeId: charge.id, reason: text }, entity: charge };
}
