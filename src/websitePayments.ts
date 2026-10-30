import { Entity, asText, sameId } from './types';
import { moneyKopecks } from './ui/format';

export function localPaymentMonth(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}
export function shiftPaymentMonth(month: string, offset: number): string {
  const [year, value] = month.split('-').map(Number);
  return localPaymentMonth(new Date(year, value - 1 + offset, 1));
}
export function receiptAmount(receipt: Entity): number | null {
  const value = receipt.totalKopecks;
  if (value == null || value === '' || typeof value === 'boolean') return null;
  const amount = Number(value);
  return Number.isSafeInteger(amount) && amount >= 0 ? amount : null;
}
export function receiptPeriod(receipt: Entity): string {
  const value = asText(receipt.periodStart).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value.slice(0, 7) : '';
}
function safeReceipts(receipts: Entity[]): Entity[] {
  const seen = new Set<string>();
  return receipts.filter(receipt => {
    const id = asText(receipt.id);
    if (!id || seen.has(id) || (receipt.status != null && receipt.status !== 'succeeded') || (receipt.currency != null && receipt.currency !== 'RUB')) return false;
    seen.add(id); return true;
  });
}
export function monthlyReceipts(receipts: Entity[], month: string, athleteId: unknown): Entity[] {
  return safeReceipts(receipts).filter(row => row.athleteId != null && sameId(row.athleteId, athleteId) && receiptPeriod(row) === month);
}
export function reviewReceipts(receipts: Entity[]): Entity[] {
  return safeReceipts(receipts).filter(row => !receiptPeriod(row) || row.athleteId == null || row.source === 'legacy');
}
/** «3 500 ₽»; kopecks only when non-zero («3 150,50 ₽»), same as everywhere else in the app. */
export function formatReceiptAmount(amount: number): string {
  return moneyKopecks(amount);
}
export function sumReceiptAmounts(receipts: Entity[]): number | null {
  let sum = 0;
  for (const row of receipts) {
    const amount = receiptAmount(row);
    if (amount === null || !Number.isSafeInteger(sum + amount)) return null;
    sum += amount;
  }
  return sum;
}

export type WebsitePaymentRow = { athlete: Entity; receipts: Entity[] };
/**
 * Rows of «Оплаты с сайта» for a month. Without a search only athletes with receipts for that month are listed;
 * a search finds any athlete by name. Athletes marked «не занимается» (same rule as `athleteStatus`) appear only with receipts.
 */
export function websitePaymentRows(athletes: Entity[], receipts: Entity[], month: string, search: string): WebsitePaymentRow[] {
  const query = search.trim().toLocaleLowerCase('ru');
  const name = (athlete: Entity) => asText(athlete.fullName || athlete.full_name || athlete.name || athlete.title).toLocaleLowerCase('ru');
  return athletes.map(athlete => ({ athlete, receipts: monthlyReceipts(receipts, month, athlete.id) }))
    .filter(row => query ? name(row.athlete).includes(query) && (row.receipts.length > 0 || row.athlete.status !== 'inactive') : row.receipts.length > 0);
}
