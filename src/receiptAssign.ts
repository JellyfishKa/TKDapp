import type { CommandDraft } from './athletes/athleteForm';
import { monthPayment, parseRubles } from './monthlyPayments';
import { Collections, Command, Entity, Role, asText, entityName, sameId } from './types';
import { moneyKopecks, periodLabel } from './ui/format';
import { receiptAmount, receiptPeriod } from './websitePayments';

// «Записать как…» (0.8.x): a website receipt recorded from the app as rows «спортсмен · месяц · услуга · сумма»
// (several months or several children of one payment). Offline command receipt.assign {receiptId, rows}; the
// administrator takes it back with receipt.unassign {receiptId}. The server (TKDsite services/receiptAssignments.js)
// runs the same checks and links the month's subscription charge.

export const ASSIGN_SERVICES = ['monthly_subscription', 'annual_membership', 'individual_lesson', 'single_group_lesson'] as const;
export type AssignService = typeof ASSIGN_SERVICES[number];
export const MAX_ASSIGN_ROWS = 12;
/** One row of the form: athlete id, month 'YYYY-MM', service, amount as typed in rubles. */
export type AssignRow = { athleteId: string; month: string; serviceCode: AssignService; amount: string };

/** Month 'YYYY-MM' of a website payment in Moscow time (paidAt is a UTC instant); '' when unknown. */
export function paidMonthMoscow(paidAt: unknown): string {
  const time = Date.parse(asText(paidAt));
  return Number.isFinite(time) ? new Date(time + 3 * 3600 * 1000).toISOString().slice(0, 7) : '';
}

/** The administrator records any receipt; a club leader a receipt of an athlete he sees (not an old «legacy» one); coaches no. */
export function canAssignReceipt(role: Role | string, receipt: Entity): boolean {
  if (receipt.assignmentId != null && receipt.assignmentId !== '') return false;
  if (receipt.pendingSync === true) return false;
  if (role === 'federation_admin') return true;
  return role === 'club_leader' && receipt.athleteId != null && receipt.athleteId !== '' && receipt.source !== 'legacy';
}
export const canUnassignReceipt = (role: Role | string, receipt: Entity) =>
  role === 'federation_admin' && receipt.assignmentId != null && receipt.assignmentId !== '' && receipt.pendingSync !== true;

const rublesText = (kopecks: number) => (kopecks / 100).toFixed(kopecks % 100 ? 2 : 0).replace('.', ',');
const isService = (value: unknown): value is AssignService => (ASSIGN_SERVICES as readonly unknown[]).includes(value);

/** The form starts from what is known: the athlete, the month of the receipt (or of the payment), its service and amount. */
export function defaultAssignRows(receipt: Entity): AssignRow[] {
  const amount = receiptAmount(receipt);
  return [{
    athleteId: asText(receipt.athleteId), month: receiptPeriod(receipt) || paidMonthMoscow(receipt.paidAt),
    serviceCode: isService(receipt.serviceCode) ? receipt.serviceCode : 'monthly_subscription', amount: amount === null ? '' : rublesText(amount),
  }];
}

/** Brothers and sisters of the receipt's athlete (same family), to suggest first. */
export function familyAthletes(collections: Collections, athleteId: unknown): Entity[] {
  const athletes = collections.athletes || [];
  const athlete = athletes.find(row => sameId(row.id, athleteId));
  const familyId = athlete?.familyId ?? athlete?.family_id;
  if (familyId == null || familyId === '') return athlete ? [athlete] : [];
  return athletes.filter(row => sameId(row.familyId ?? row.family_id, familyId)).sort((a, b) => entityName(a).localeCompare(entityName(b), 'ru'));
}
/** Athletes by name for the row's search (at most `limit`). */
export function searchAthletes(collections: Collections, query: string, limit = 6): Entity[] {
  const text = query.trim().toLocaleLowerCase('ru');
  if (text.length < 2) return [];
  return (collections.athletes || []).filter(row => entityName(row).toLocaleLowerCase('ru').includes(text))
    .sort((a, b) => entityName(a).localeCompare(entityName(b), 'ru')).slice(0, limit);
}

/** Sum of the typed amounts in kopecks; null when one of them is not an amount. */
export function rowsTotal(rows: readonly AssignRow[]): number | null {
  let sum = 0;
  for (const row of rows) {
    const amount = parseRubles(row.amount);
    if (amount === null) return null;
    sum += amount;
  }
  return sum;
}

/**
 * receipt.assign for the outbox, with the same checks as the server: the rows add up to the receipt, each row has an
 * athlete, a month and a service, no row twice, and a subscription month that is already paid without this receipt
 * is refused (no double payment).
 */
export function buildReceiptAssign(collections: Collections, receipt: Entity, rows: readonly AssignRow[], role: Role | string): CommandDraft {
  if (!canAssignReceipt(role, receipt)) return { ok: false, error: role === 'coach' ? 'Платежи с сайта записывает руководитель клуба или администратор федерации.' : 'Этот платёж нельзя записать: обновите данные или отмените прежнюю запись.' };
  const total = receiptAmount(receipt);
  if (total === null || total < 1) return { ok: false, error: 'Сумма платежа не определена: записать его нельзя.' };
  if (!rows.length || rows.length > MAX_ASSIGN_ROWS) return { ok: false, error: `Добавьте от 1 до ${MAX_ASSIGN_ROWS} строк.` };
  const seen = new Set<string>();
  const clean = [];
  for (const row of rows) {
    if (!row.athleteId) return { ok: false, error: 'Выберите спортсмена в каждой строке.' };
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(row.month)) return { ok: false, error: 'Укажите месяц в каждой строке.' };
    if (!isService(row.serviceCode)) return { ok: false, error: 'Выберите услугу.' };
    const amount = parseRubles(row.amount);
    if (amount === null) return { ok: false, error: 'Сумма строки — например 3500 или 3500,50.' };
    const key = `${row.athleteId}:${row.month}:${row.serviceCode}`;
    if (seen.has(key)) return { ok: false, error: 'Одна и та же строка указана дважды.' };
    seen.add(key);
    clean.push({ athleteId: Number(row.athleteId) || row.athleteId, periodStart: `${row.month}-01`, serviceCode: row.serviceCode, amountKopecks: amount });
  }
  const sum = clean.reduce((acc, row) => acc + row.amountKopecks, 0);
  if (sum !== total) return { ok: false, error: `Распределено ${moneyKopecks(sum)} из ${moneyKopecks(total)}: суммы строк должны сложиться в сумму платежа.` };
  // As the server: what is left to pay for each month without this receipt (its own money taken out of its old charge
  // too), and the rows of one month together must not exceed it.
  const others = withoutReceipt(collections, receipt);
  const months = new Map<string, { athleteId: unknown; periodStart: string; amount: number }>();
  for (const row of clean.filter(item => item.serviceCode === 'monthly_subscription')) {
    const key = `${asText(row.athleteId)}:${row.periodStart}`;
    months.set(key, { athleteId: row.athleteId, periodStart: row.periodStart, amount: (months.get(key)?.amount || 0) + row.amountKopecks });
  }
  for (const month of months.values()) {
    const payment = monthPayment(others, month.athleteId, month.periodStart);
    if (payment.remaining === null || month.amount <= payment.remaining) continue;
    return { ok: false, error: payment.remaining <= 0 ? `Абонемент за ${periodLabel(month.periodStart)} уже оплачен.`
      : `Сумма больше остатка: за ${periodLabel(month.periodStart)} осталось оплатить ${moneyKopecks(payment.remaining)}.` };
  }
  return { ok: true, type: 'receipt.assign', payload: { receiptId: receipt.id, rows: clean } };
}

/** The collections as if the receipt were not there: its line removed and its money taken out of the charge it was linked to. */
function withoutReceipt(collections: Collections, receipt: Entity): Collections {
  const amount = receiptAmount(receipt) ?? 0;
  const linked = receipt.chargeId != null && receipt.chargeId !== '';
  return {
    ...collections,
    paymentReceipts: (collections.paymentReceipts || []).filter(row => !sameId(row.id, receipt.id)),
    charges: linked ? (collections.charges || []).map(charge => sameId(charge.id, receipt.chargeId)
      ? { ...charge, paidKopecks: Math.max(0, Number(charge.paidKopecks || 0) - amount) } : charge) : collections.charges,
  };
}
export function buildReceiptUnassign(receipt: Entity, role: Role | string): CommandDraft {
  if (!canUnassignReceipt(role, receipt)) return { ok: false, error: 'Отменить запись платежа может только администратор федерации.' };
  return { ok: true, type: 'receipt.unassign', payload: { receiptId: receipt.id } };
}

/**
 * Offline projection: the receipt is replaced by its rows at once (the month counts as paid in «Абонементы» and the
 * athlete card), not linked to a charge yet; the money leaves the charge the receipt was linked to; the server's lines
 * replace them after sync. A club leader sees only what the server would send him (mobilePaymentReceipts.js): rows of
 * his athletes that are a month's subscription. An undo waits for the server.
 */
export function projectReceiptCommand(collections: Collections, command: Command, localId: string, actor?: { role?: Role | string }): Pick<Collections, 'paymentReceipts' | 'charges'> {
  const receipts = collections.paymentReceipts || [];
  const receipt = receipts.find(row => sameId(row.id, command.payload.receiptId));
  if (!receipt) return { paymentReceipts: receipts, charges: collections.charges };
  if (command.type === 'receipt.unassign') return { paymentReceipts: receipts.map(row => row === receipt ? { ...row, unassignPending: true, pendingSync: true } : row), charges: collections.charges };
  const rows = Array.isArray(command.payload.rows) ? command.payload.rows as Array<Record<string, unknown>> : [];
  if (!rows.length) return { paymentReceipts: receipts, charges: collections.charges };
  const known = new Set((collections.athletes || []).map(athlete => asText(athlete.id)));
  const visible = (row: Record<string, unknown>) => actor?.role === 'federation_admin' || !actor?.role
    || (known.has(asText(row.athleteId)) && row.serviceCode === 'monthly_subscription' && !!row.periodStart);
  const replaced = rows.map((row, index) => ({
    id: index === 0 && asText(receipt.id).startsWith('line:') ? receipt.id : `${localId}:${index}`, athleteId: row.athleteId, serviceCode: row.serviceCode,
    periodStart: row.periodStart, chargeId: null, totalKopecks: row.amountKopecks, paidAt: receipt.paidAt ?? null, source: 'website',
    reconciliationRequired: false, assignmentId: localId, pendingSync: true,
  })).filter(visible);
  const moved = withoutReceipt(collections, receipt);
  return { paymentReceipts: [...(moved.paymentReceipts || []), ...replaced], charges: moved.charges };
}
