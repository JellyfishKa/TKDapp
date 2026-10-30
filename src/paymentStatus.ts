import { dateOnly } from './athletes/athleteStats';
import { MonthPayment, monthPayment } from './monthlyPayments';
import { Collections, Entity, asText, entityName, sameId } from './types';
import { moneyKopecks } from './ui/format';

// 0.8.5: how complete an athlete's payment for a month is. «Абонемент» paid (website and/or cash / transfer, family
// discount as in monthPayment) is a full month only when the athlete owes nothing for equipment, tournaments or camps
// due in or before that month. Pure function over the synced collections (offline payments are already projected).

export type PaymentTone = 'full' | 'debt' | 'partial' | 'unpaid' | 'none';
export type PaymentDebt = { label: string; amount: number; charges: Entity[] };
export type PaymentSources = { site: number; cash: number; transfer: number };
export type AthleteMonthStatus = {
  period: string;
  payment: MonthPayment;
  tone: PaymentTone;
  /** Short chip text: «Оплачено полностью», «Есть долг», «Частично», «Не оплачено», «Нет цены абонемента». */
  label: string;
  /** Full sentence: «Абонемент оплачен, есть долг: экипировка 2 000 ₽, турнир «Кубок» 1 500 ₽». */
  text: string;
  /** `text` without the list of other debts (the athlete card lists them line by line). */
  headline: string;
  /** Open bills other than the subscription (equipment, tournaments, camps, travel, lodging) due by the month's end. */
  debts: PaymentDebt[];
  debtTotal: number;
  /** Where the month's subscription money came from: «сайт 3 500 ₽ · наличные 0 ₽». */
  sources: PaymentSources;
  sourcesText: string;
  /** Anything is owed: the subscription is not fully paid or there is another open bill. */
  owes: boolean;
};

/** Bills that make a paid subscription month «not complete» (the owner's rule: form/equipment orders and trips). */
export const EXTRA_DEBT_KINDS = ['equipment', 'event', 'camp', 'travel', 'lodging'];
const kindNames: Record<string, string> = { equipment: 'экипировка', event: 'турнир', camp: 'сборы', travel: 'дорога', lodging: 'проживание' };
export const toneLabels: Record<PaymentTone, string> = { full: 'Оплачено полностью', debt: 'Есть долг', partial: 'Частично', unpaid: 'Не оплачено', none: 'Нет цены абонемента' };
/** Chip colors (ui StatusTone): green, yellow, orange, red, grey. */
export const toneChips: Record<PaymentTone, 'success' | 'warning' | 'partial' | 'error' | 'neutral'> = { full: 'success', debt: 'warning', partial: 'partial', unpaid: 'error', none: 'neutral' };
/** Order of the payments list: who owes the most attention first. */
export const toneOrder: Record<PaymentTone, number> = { unpaid: 0, partial: 1, debt: 2, none: 3, full: 4 };

const amountOf = (value: unknown): number => { const n = Number(value); return Number.isSafeInteger(n) && n > 0 ? n : 0; };
const monthKey = (period: string) => period.slice(0, 7);

/** Month the bill is due in: its due date, else its period, else when it was made; '' when none is known (counts as due). */
function dueMonth(charge: Entity): string {
  for (const field of ['dueAt', 'periodStart', 'createdAt']) {
    const iso = dateOnly(charge[field]);
    if (iso) return iso.slice(0, 7);
  }
  return '';
}
function eventTitle(collections: Collections, charge: Entity): string {
  const entry = (collections.eventEntries || []).find(e => sameId(e.id, charge.eventEntryId));
  const event = entry ? (collections.events || []).find(e => sameId(e.id, entry.eventId ?? entry.event_id)) : undefined;
  return event ? entityName(event) : '';
}

/** Open (not cancelled, not fully paid) equipment and event bills of the athlete due in or before the month. */
export function openExtraDebts(collections: Collections, athleteId: unknown, period: string): PaymentDebt[] {
  const debts = new Map<string, PaymentDebt>();
  for (const charge of collections.charges || []) {
    if (!sameId(charge.athleteId, athleteId) || charge.status === 'cancelled' || charge.reconciliationRequired === true) continue;
    const kind = asText(charge.kind);
    if (!EXTRA_DEBT_KINDS.includes(kind)) continue;
    const due = amountOf(charge.amountKopecks) - amountOf(charge.paidKopecks);
    if (due <= 0) continue;
    const month = dueMonth(charge);
    if (month && month > monthKey(period)) continue;
    const title = kind === 'equipment' ? '' : eventTitle(collections, charge);
    const key = `${kind}:${title}`;
    const debt = debts.get(key) || { label: title ? `${kindNames[kind]} «${title}»` : kindNames[kind], amount: 0, charges: [] };
    debt.amount += due; debt.charges.push(charge);
    debts.set(key, debt);
  }
  return [...debts.values()];
}

/** Split of the month's paid subscription money: website lines (linked and unlinked) vs cash / transfer. */
function paymentSources(collections: Collections, athleteId: unknown, payment: MonthPayment): PaymentSources {
  const chargeIds = new Set(payment.charges.map(c => asText(c.id)));
  const linkedSite = (collections.paymentReceipts || []).filter(r => r.chargeId != null && r.chargeId !== '' && chargeIds.has(asText(r.chargeId))
    && sameId(r.athleteId ?? athleteId, athleteId) && (r.status == null || r.status === 'succeeded')).reduce((sum, r) => sum + amountOf(r.totalKopecks), 0);
  const site = Math.min(payment.paid, payment.websitePaid + linkedSite);
  const manual = payment.paid - site;
  const transferred = (collections.settlements || []).filter(s => s.voided !== true && s.method === 'transfer' && (chargeIds.has(asText(s.chargeId))
    || ((s.chargeId == null || s.chargeId === '') && sameId(s.athleteId, athleteId) && asText(s.periodStart).slice(0, 7) === monthKey(payment.period))))
    .reduce((sum, s) => sum + amountOf(s.amountKopecks), 0);
  const transfer = Math.min(manual, transferred);
  return { site, cash: manual - transfer, transfer };
}

export function athletePaymentStatus(collections: Collections, athleteId: unknown, period: string): AthleteMonthStatus {
  const payment = monthPayment(collections, athleteId, period);
  const debts = openExtraDebts(collections, athleteId, period);
  const debtTotal = debts.reduce((sum, d) => sum + d.amount, 0);
  const debtList = debts.map(d => `${d.label} ${moneyKopecks(d.amount)}`).join(', ');
  const target = payment.amount ?? payment.expected;
  const tone: PaymentTone = target === null ? 'none'
    : payment.status === 'paid' ? (debts.length ? 'debt' : 'full')
      : payment.status === 'partial' ? 'partial' : 'unpaid';
  const headline = tone === 'full' ? 'Оплачено полностью'
    : tone === 'debt' ? 'Абонемент оплачен, есть долг'
      : tone === 'partial' ? `Оплачено частично: ${moneyKopecks(payment.paid)} из ${moneyKopecks(target)}`
        : tone === 'unpaid' ? 'Не оплачено'
          : `Нет цены абонемента${payment.paid ? ` · оплачено ${moneyKopecks(payment.paid)}` : ''}`;
  const text = !debts.length ? headline : tone === 'debt' ? `${headline}: ${debtList}` : `${headline}; ещё долг: ${debtList}`;
  const sources = paymentSources(collections, athleteId, payment);
  const sourcesText = [`сайт ${moneyKopecks(sources.site)}`, `наличные ${moneyKopecks(sources.cash)}`, sources.transfer ? `перевод ${moneyKopecks(sources.transfer)}` : ''].filter(Boolean).join(' · ');
  return {
    period, payment, tone, label: toneLabels[tone], headline, text, debts, debtTotal, sources, sourcesText,
    owes: tone === 'debt' || tone === 'partial' || tone === 'unpaid' || debts.length > 0,
  };
}
