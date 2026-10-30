import { asText, Collections, Entity, entityName, sameId } from './types';
import { moneyKopecks, periodLabel } from './ui/format';
import { monthlyReceipts } from './websitePayments';

// Monthly subscription payments taken by staff (cash / transfer) and the month status shown on the payments tab and
// in the athlete card. Pure functions over the synced (camelCase) collections, including pending offline commands
// projected by offlineQueue.projectPending (rows with `pendingSync`). The server stays authoritative: prices computed
// here are only a hint for the amount field.

export type PaymentMethod = 'cash' | 'transfer';
export type MonthStatus = 'paid' | 'partial' | 'unpaid';
export type MonthPayment = {
  period: string;
  /** Monthly charges of the month (normally one). */
  charges: Entity[];
  /** Charged amount of the month; null while there is no charge yet. */
  amount: number | null;
  /** Local estimate of the price when there is no charge yet (site price, discount of earlier charges). */
  expected: number | null;
  base: number | null;
  discount: number | null;
  paid: number;
  /** Website payments of the month that are not linked to a charge (already in `paid`). */
  websitePaid: number;
  remaining: number | null;
  status: MonthStatus;
  /** A payment or void of this month is still waiting to be sent. */
  pending: boolean;
};

const pad = (n: number) => String(n).padStart(2, '0');
const amountOf = (value: unknown): number => { const n = Number(value); return Number.isSafeInteger(n) && n > 0 ? n : 0; };

/** First day of the local month: 'YYYY-MM-01'. */
export function currentPeriod(now = new Date()): string { return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`; }
export function shiftPeriod(period: string, offset: number): string {
  const [y, m] = period.split('-').map(Number);
  const date = new Date(y, m - 1 + offset, 1);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-01`;
}
const monthKey = (period: string) => period.slice(0, 7);
const periodOf = (value: unknown) => /^\d{4}-\d{2}/.test(asText(value)) ? asText(value).slice(0, 7) : '';

/** «2750», «2750,50», «2 750» → kopecks; null for anything that is not a positive amount with at most 2 decimals. */
export function parseRubles(text: string): number | null {
  const clean = text.replace(/[\s ₽]/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const kopecks = Math.round(Number(clean) * 100);
  return Number.isSafeInteger(kopecks) && kopecks > 0 ? kopecks : null;
}
export const methodLabel = (method: unknown) => method === 'transfer' ? 'перевод' : 'наличные';
/** «Принять 2 750 ₽ наличными за октябрь 2026 от Иванов Иван?» */
export function confirmPaymentText(amount: number, method: PaymentMethod, period: string, athleteName: string): string {
  return `Принять ${moneyKopecks(amount)} ${method === 'transfer' ? 'переводом' : 'наличными'} за ${periodLabel(period)} от ${athleteName}?`;
}

export function monthlyCharges(collections: Collections, athleteId: unknown, period: string): Entity[] {
  return (collections.charges || []).filter(c => sameId(c.athleteId, athleteId) && c.kind === 'monthly_subscription'
    && c.status !== 'cancelled' && periodOf(c.periodStart) === monthKey(period));
}

/** Halls the athlete trains in (active groups), otherwise the home hall. More than one: the form asks which. */
export function athleteHalls(collections: Collections, athleteId: unknown): Entity[] {
  const groups = collections.groups || []; const points = collections.points || [];
  const ids = new Set<string>();
  for (const m of collections.memberships || []) {
    if (!sameId(m.athleteId, athleteId) || m.active === false) continue;
    const group = groups.find(g => sameId(g.id, m.groupId));
    if (group?.pointId != null) ids.add(asText(group.pointId));
  }
  if (!ids.size) {
    const athlete = (collections.athletes || []).find(a => sameId(a.id, athleteId));
    if (athlete?.homePointId != null && athlete.homePointId !== '') ids.add(asText(athlete.homePointId));
  }
  return [...ids].map(id => points.find(p => sameId(p.id, id)) || { id, name: `Зал № ${id}` });
}

/**
 * Price hint for a month without a charge: the site price of the hall (or the federation-wide one) effective on the
 * first day of the month, minus the discount the server gave the athlete's latest charge at that same base price.
 */
export function expectedMonthlyPrice(collections: Collections, athleteId: unknown, period: string): { amount: number; base: number; discount: number } | null {
  const halls = athleteHalls(collections, athleteId).map(p => asText(p.id));
  // As the server's createCharge: the price in force on the 1st; if a new offer took effect later in that month (offer
  // 1.6 replaced the old prices on 13 October 2026), the earliest price that took effect within the month.
  const monthEnd = shiftPeriod(period, 1);
  const from = (p: Entity) => asText(p.effectiveFrom).slice(0, 10);
  const candidates = (collections.prices || []).filter(p => (p.code === 'monthly_subscription' || p.serviceKind === 'monthly_subscription')
    && from(p) < monthEnd && amountOf(p.amountKopecks) > 0
    && (p.pointId == null || p.pointId === '' || halls.includes(asText(p.pointId))));
  const inForce = (p: Entity) => from(p) <= period;
  const price = candidates.sort((a, b) => Number(b.pointId != null && b.pointId !== '') - Number(a.pointId != null && a.pointId !== '')
    || Number(inForce(b)) - Number(inForce(a))
    || (inForce(a) ? from(b).localeCompare(from(a)) : from(a).localeCompare(from(b))) || Number(b.id) - Number(a.id))[0];
  if (!price) return null;
  const base = amountOf(price.amountKopecks);
  const earlier = (collections.charges || []).filter(c => sameId(c.athleteId, athleteId) && c.kind === 'monthly_subscription' && amountOf(c.baseKopecks) === base && amountOf(c.discountKopecks) > 0)
    .sort((a, b) => asText(b.periodStart).localeCompare(asText(a.periodStart)))[0];
  const discount = earlier ? Math.min(base, amountOf(earlier.discountKopecks)) : 0;
  return { amount: base - discount, base, discount };
}

/**
 * The family discount the website gave this month's payment (base and discount written on the line), when our own
 * charge does not already carry one: the website's price is what the parent was asked to pay, so it is the month's
 * price, even when our family records would not discount it. The latest such line; null when there is none.
 */
export function websiteMonthDiscount(lines: Entity[], charges: Entity[]): { base: number; discount: number } | null {
  if (charges.some(c => amountOf(c.discountKopecks) > 0)) return null;
  const line = lines.filter(r => amountOf(r.discountKopecks) > 0 && amountOf(r.baseKopecks) > amountOf(r.discountKopecks)).at(-1);
  return line ? { base: amountOf(line.baseKopecks), discount: amountOf(line.discountKopecks) } : null;
}

export function monthPayment(collections: Collections, athleteId: unknown, period: string): MonthPayment {
  const charges = monthlyCharges(collections, athleteId, period);
  const chargeIds = new Set(charges.map(c => asText(c.id)));
  const chargedPaid = charges.reduce((sum, c) => sum + amountOf(c.paidKopecks), 0);
  const lines = monthlyReceipts(collections.paymentReceipts || [], monthKey(period), athleteId)
    .filter(r => r.serviceCode == null || r.serviceCode === 'monthly_subscription');
  // Website lines linked to a charge are already in its paidKopecks; unlinked ones of the month count on top.
  const website = lines.filter(r => r.chargeId == null || r.chargeId === '').reduce((sum, r) => sum + amountOf(r.totalKopecks), 0);
  const site = websiteMonthDiscount(lines, charges);
  const settlements = collections.settlements || [];
  const pendingUnlinked = settlements.filter(s => s.pendingSync && s.voided !== true && (s.chargeId == null || s.chargeId === '')
    && sameId(s.athleteId, athleteId) && periodOf(s.periodStart) === monthKey(period)).reduce((sum, s) => sum + amountOf(s.amountKopecks), 0);
  const pending = settlements.some(s => s.pendingSync && (chargeIds.has(asText(s.chargeId))
    || ((s.chargeId == null || s.chargeId === '') && sameId(s.athleteId, athleteId) && periodOf(s.periodStart) === monthKey(period))));
  const charged = charges.reduce((sum, c) => sum + amountOf(c.amountKopecks), 0);
  const amount = charges.length ? Math.max(0, charged - (site?.discount ?? 0)) : null;
  const hint = amount !== null ? null : site ? { amount: site.base - site.discount, ...site } : expectedMonthlyPrice(collections, athleteId, period);
  const discounted = charges.find(c => amountOf(c.discountKopecks) > 0);
  const paid = chargedPaid + website + pendingUnlinked;
  const target = amount ?? hint?.amount ?? null;
  const remaining = target === null ? null : Math.max(0, target - paid);
  return {
    period, charges, amount, expected: hint?.amount ?? null,
    base: discounted ? amountOf(discounted.baseKopecks) : site ? site.base : hint && hint.discount ? hint.base : null,
    discount: discounted ? amountOf(discounted.discountKopecks) : site ? site.discount : hint && hint.discount ? hint.discount : null,
    paid, websitePaid: website, remaining,
    status: paid > 0 && target !== null && paid >= target ? 'paid' : paid > 0 ? 'partial' : 'unpaid',
    pending,
  };
}

export const statusLabels: Record<MonthStatus, string> = { paid: 'Оплачено', partial: 'Частично', unpaid: 'Не оплачено' };

export type RosterRow = { athlete: Entity; payment: MonthPayment };
/**
 * Payments tab: athletes of the visible groups (active members) plus anyone with a monthly charge of the month,
 * unpaid first, then partly paid, then paid; each group alphabetical. `search` filters by name.
 */
export function monthRoster(collections: Collections, period: string, search = ''): RosterRow[] {
  const query = search.trim().toLocaleLowerCase('ru');
  const members = new Set((collections.memberships || []).filter(m => m.active !== false).map(m => asText(m.athleteId)));
  const charged = new Set((collections.charges || []).filter(c => c.kind === 'monthly_subscription' && periodOf(c.periodStart) === monthKey(period)).map(c => asText(c.athleteId)));
  const order: Record<MonthStatus, number> = { unpaid: 0, partial: 1, paid: 2 };
  return (collections.athletes || [])
    .filter(a => charged.has(asText(a.id)) || (members.has(asText(a.id)) && a.status !== 'inactive'))
    .filter(a => !query || entityName(a).toLocaleLowerCase('ru').includes(query))
    .map(athlete => ({ athlete, payment: monthPayment(collections, athlete.id, period) }))
    .sort((a, b) => order[a.payment.status] - order[b.payment.status] || entityName(a.athlete).localeCompare(entityName(b.athlete), 'ru'));
}

export type SettlementLine = { settlement: Entity; period: string; amount: number; method: string; recordedBy: string; createdAt: string; voided: boolean; pending: boolean; voidReason: string };
/** Cash / transfer receipts of the athlete, newest first (not yet sent ones on top), with who took the money. */
export function athleteSettlements(collections: Collections, athleteId: unknown): SettlementLine[] {
  const charges = (collections.charges || []).filter(c => sameId(c.athleteId, athleteId));
  return (collections.settlements || []).map(settlement => {
    const charge = charges.find(c => sameId(c.id, settlement.chargeId));
    if (!charge && !((settlement.chargeId == null || settlement.chargeId === '') && sameId(settlement.athleteId, athleteId))) return null;
    return {
      settlement, period: asText(charge?.periodStart || settlement.periodStart).slice(0, 10), amount: amountOf(settlement.amountKopecks),
      method: asText(settlement.method), recordedBy: asText(settlement.recordedByName).trim(), createdAt: asText(settlement.createdAt),
      voided: settlement.voided === true, pending: settlement.pendingSync === true, voidReason: asText(settlement.voidReason),
    };
  }).filter((line): line is SettlementLine => line !== null)
    .sort((a, b) => Number(!b.createdAt) - Number(!a.createdAt) || b.createdAt.localeCompare(a.createdAt) || Number(b.settlement.id) - Number(a.settlement.id));
}
