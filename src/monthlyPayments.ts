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
  const points = collections.points || [];
  const training = trainingHallIds(collections, athleteId);
  return (training.length ? training : homeHallIds(collections, athleteId)).map(id => points.find(p => sameId(p.id, id)) || { id, name: `Зал № ${id}` });
}

/** Halls of the athlete's active groups, each once. */
function trainingHallIds(collections: Collections, athleteId: unknown): string[] {
  const groups = collections.groups || [];
  const ids = new Set<string>();
  for (const m of collections.memberships || []) {
    if (!sameId(m.athleteId, athleteId) || m.active === false) continue;
    const group = groups.find(g => sameId(g.id, m.groupId));
    if (group?.pointId != null) ids.add(asText(group.pointId));
  }
  return [...ids];
}

function homeHallIds(collections: Collections, athleteId: unknown): string[] {
  const athlete = (collections.athletes || []).find(a => sameId(a.id, athleteId));
  return athlete && !blank(athlete.homePointId) ? [asText(athlete.homePointId)] : [];
}

/**
 * Price hint for a month without a charge: the site price of the hall (or the federation-wide one) effective on the
 * first day of the month, minus the discount the server gave the athlete's latest charge at that same base price.
 */
export function expectedMonthlyPrice(collections: Collections, athleteId: unknown, period: string): PriceHint | null {
  const halls = athleteHalls(collections, athleteId).map(p => asText(p.id));
  const price = monthPrices(collections, halls, period).sort(byMonthPriority(period))[0];
  if (!price) return null;
  const base = amountOf(price.amountKopecks);
  const discount = earlierDiscount(collections, athleteId, base);
  return { amount: base - discount, base, discount };
}
type PriceHint = { amount: number; base: number; discount: number };

const blank = (value: unknown) => value == null || value === '';
const sum = (rows: Entity[], field: string) => rows.reduce((total, row) => total + amountOf(row[field]), 0);
const effectiveFrom = (price: Entity) => asText(price.effectiveFrom).slice(0, 10);
const isMonthlyPrice = (price: Entity) => price.code === 'monthly_subscription' || price.serviceKind === 'monthly_subscription';

/** Monthly prices of the athlete's halls or federation-wide (no hall), above zero, that took effect before the month ends. */
function monthPrices(collections: Collections, halls: string[], period: string): Entity[] {
  const monthEnd = shiftPeriod(period, 1);
  return (collections.prices || []).filter(p => isMonthlyPrice(p) && effectiveFrom(p) < monthEnd && amountOf(p.amountKopecks) > 0
    && (blank(p.pointId) || halls.includes(asText(p.pointId))));
}

/**
 * As the server's createCharge: a hall price before a federation-wide one; then the price in force on the 1st (the
 * latest of those); if none was, the earliest that took effect within the month (offer 1.6 replaced the old prices on
 * 13 October 2026); then the higher id.
 */
function byMonthPriority(period: string): (a: Entity, b: Entity) => number {
  const inForce = (p: Entity) => effectiveFrom(p) <= period;
  return (a, b) => Number(!blank(b.pointId)) - Number(!blank(a.pointId))
    || Number(inForce(b)) - Number(inForce(a))
    || (inForce(a) ? effectiveFrom(b).localeCompare(effectiveFrom(a)) : effectiveFrom(a).localeCompare(effectiveFrom(b)))
    || Number(b.id) - Number(a.id);
}

/** The discount the server gave the athlete's latest monthly charge at this same base price; never more than the price. */
function earlierDiscount(collections: Collections, athleteId: unknown, base: number): number {
  const earlier = (collections.charges || []).filter(c => sameId(c.athleteId, athleteId) && c.kind === 'monthly_subscription' && amountOf(c.baseKopecks) === base && amountOf(c.discountKopecks) > 0)
    .sort((a, b) => asText(b.periodStart).localeCompare(asText(a.periodStart)))[0];
  return earlier ? Math.min(base, amountOf(earlier.discountKopecks)) : 0;
}

/**
 * The family discount the website gave this month's payment (base and discount written on the line), when our own
 * charge does not already carry one: the website's price is what the parent was asked to pay, so it is the month's
 * price, even when our family records would not discount it. The latest such line; null when there is none.
 */
export function websiteMonthDiscount(lines: Entity[], charges: Entity[]): { base: number; discount: number } | null {
  // A charge with its own family discount, or a contract-tariff charge (the agreed price), is never reduced again.
  if (charges.some(c => amountOf(c.discountKopecks) > 0 || (c.source != null && c.source !== 'site'))) return null;
  // The largest discount of the month (a line split between children keeps only its part); the latest on a tie.
  const line = lines.filter(r => amountOf(r.discountKopecks) > 0 && amountOf(r.baseKopecks) > amountOf(r.discountKopecks))
    .reduce<Entity | undefined>((best, r) => !best || amountOf(r.discountKopecks) >= amountOf(best.discountKopecks) ? r : best, undefined);
  return line ? { base: amountOf(line.baseKopecks), discount: amountOf(line.discountKopecks) } : null;
}

export function monthPayment(collections: Collections, athleteId: unknown, period: string): MonthPayment {
  const charges = monthlyCharges(collections, athleteId, period);
  const lines = monthlyReceipts(collections.paymentReceipts || [], monthKey(period), athleteId)
    .filter(r => r.serviceCode == null || r.serviceCode === 'monthly_subscription');
  // Website lines linked to a charge are already in its paidKopecks; unlinked ones of the month count on top.
  const website = sum(lines.filter(r => blank(r.chargeId)), 'totalKopecks');
  const unsent = unsentOfMonth(collections.settlements || [], charges, athleteId, period);
  const paid = sum(charges, 'paidKopecks') + website + unsent.paid;
  const site = websiteMonthDiscount(lines, charges);
  const price = charges.length ? chargedPrice(charges, site)
    : hintedPrice(site ? { amount: site.base - site.discount, ...site } : expectedMonthlyPrice(collections, athleteId, period));
  const target = price.amount ?? price.expected;
  return {
    period, charges, ...price, paid, websitePaid: website,
    remaining: target === null ? null : Math.max(0, target - paid),
    status: monthStatus(paid, target),
    pending: unsent.pending,
  };
}

type MonthPrice = Pick<MonthPayment, 'amount' | 'expected' | 'base' | 'discount'>;
const shownDiscount = (given: { base: number; discount: number } | null) => given ? { base: given.base, discount: given.discount } : { base: null, discount: null };

/** A month with a charge: the charged amount, less the website's family discount when the charge has none of its own. */
function chargedPrice(charges: Entity[], site: { base: number; discount: number } | null): MonthPrice {
  const discounted = charges.find(c => amountOf(c.discountKopecks) > 0);
  return {
    amount: Math.max(0, sum(charges, 'amountKopecks') - (site?.discount ?? 0)), expected: null,
    ...(discounted ? { base: amountOf(discounted.baseKopecks), discount: amountOf(discounted.discountKopecks) } : shownDiscount(site)),
  };
}

/** A month without a charge: the price hint, with its base and discount only when it has a discount. */
function hintedPrice(hint: PriceHint | null): MonthPrice {
  return { amount: null, expected: hint?.amount ?? null, ...shownDiscount(hint?.discount ? hint : null) };
}

/**
 * Payments taken offline and not sent yet: those without a charge, of this athlete and month and not voided, add to the
 * paid sum (the ones of a charge are already in its paidKopecks); any of the month's charges or of the month marks it pending.
 */
function unsentOfMonth(settlements: Entity[], charges: Entity[], athleteId: unknown, period: string): { paid: number; pending: boolean } {
  const chargeIds = new Set(charges.map(c => asText(c.id)));
  const unsent = settlements.filter(s => s.pendingSync);
  const ofMonth = (s: Entity) => blank(s.chargeId) && sameId(s.athleteId, athleteId) && periodOf(s.periodStart) === monthKey(period);
  return {
    paid: sum(unsent.filter(s => s.voided !== true && ofMonth(s)), 'amountKopecks'),
    pending: unsent.some(s => chargeIds.has(asText(s.chargeId)) || ofMonth(s)),
  };
}

function monthStatus(paid: number, target: number | null): MonthStatus {
  if (paid <= 0) return 'unpaid';
  return target !== null && paid >= target ? 'paid' : 'partial';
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
  return (collections.settlements || []).map(settlement => settlementLine(settlement, charges, athleteId))
    .filter((line): line is SettlementLine => line !== null)
    .sort(newestFirst);
}

/** A receipt of one of the athlete's charges, or one without a charge taken for the athlete; null for anyone else's. */
function settlementLine(settlement: Entity, charges: Entity[], athleteId: unknown): SettlementLine | null {
  const charge = charges.find(c => sameId(c.id, settlement.chargeId));
  if (!charge && !(blank(settlement.chargeId) && sameId(settlement.athleteId, athleteId))) return null;
  return {
    settlement, period: asText(charge?.periodStart || settlement.periodStart).slice(0, 10), amount: amountOf(settlement.amountKopecks),
    method: asText(settlement.method), recordedBy: asText(settlement.recordedByName).trim(), createdAt: asText(settlement.createdAt),
    voided: settlement.voided === true, pending: settlement.pendingSync === true, voidReason: asText(settlement.voidReason),
  };
}

/** Not sent yet (no time) first, then the newest, then the higher id. */
const newestFirst = (a: SettlementLine, b: SettlementLine) =>
  Number(!b.createdAt) - Number(!a.createdAt) || b.createdAt.localeCompare(a.createdAt) || Number(b.settlement.id) - Number(a.settlement.id);
