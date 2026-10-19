import { expect, it } from 'vitest';
import { formatReceiptAmount, localPaymentMonth, shiftPaymentMonth, monthlyReceipts, reviewReceipts, receiptAmount, receiptPeriod, sumReceiptAmounts, websitePaymentRows } from './websitePayments';

it('selects actual billed month and never infers it from paid date', () => {
  const rows = [{ id: 'line:1', athleteId: 7, periodStart: '2026-09-01', paidAt: '2026-10-19', totalKopecks: 30000 }, { id: 'legacy:2', athleteId: 7, paidAt: '2026-10-19', totalKopecks: 90000 }];
  expect(monthlyReceipts(rows, '2026-09', 7)).toEqual([rows[0]]);
  expect(monthlyReceipts(rows, '2026-10', 7)).toEqual([]);
  expect(reviewReceipts(rows)).toEqual([rows[1]]);
});
it('uses line amounts once and does not attribute siblings or payment parent totals', () => {
  const rows = [{ id: 'line:1', athleteId: 7, periodStart: '2026-10-01', totalKopecks: '10000', amountKopecks: 999999 }, { id: 'line:2', athleteId: 8, periodStart: '2026-10-01', totalKopecks: 20000 }];
  expect(sumReceiptAmounts(monthlyReceipts([...rows, rows[0]], '2026-10', 7))).toBe(10000);
});
it('rejects malformed amounts and periods without rendering NaN or inventing allocation', () => {
  for (const value of [undefined, null, '', 'x', -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) expect(receiptAmount({ id: 1, totalKopecks: value })).toBeNull();
  expect(receiptPeriod({ id: 1, periodStart: '2026-13-01' })).toBe('');
  expect(receiptPeriod({ id: 1, periodStart: '2026-02-31' })).toBe('');
  expect(reviewReceipts([{ id: 1, periodStart: '2026-10-01', athleteId: null }])).toHaveLength(1);
});
it('accepts snapshot guaranteed status but rejects explicitly failed or non-RUB entries', () => {
  const rows = [{ id: 1, athleteId: 7, periodStart: '2026-10-01', totalKopecks: 10 }, { id: 2, athleteId: 7, periodStart: '2026-10-01', totalKopecks: 20, status: 'pending' }, { id: 3, athleteId: 7, periodStart: '2026-10-01', totalKopecks: 30, currency: 'USD' }];
  expect(monthlyReceipts(rows, '2026-10', 7)).toEqual([rows[0]]);
});
it('moves months across year boundaries and formats local calendar month', () => {
  expect(shiftPaymentMonth('2026-01', -1)).toBe('2025-12');
  expect(shiftPaymentMonth('2026-12', 1)).toBe('2027-01');
  expect(localPaymentMonth(new Date(2026, 0, 1, 0, 1))).toBe('2026-01');
});
it('lists only athletes with receipts for the month unless searching, and hides inactive athletes without receipts', () => {
  const athletes = [{ id: 7, fullName: 'Петренко Иван' }, { id: 8, fullName: 'Петрова Анна' }, { id: 9, fullName: 'Петров Олег', status: 'inactive' }, { id: 10, fullName: 'Петрушин Ушёл', status: 'inactive' }];
  const receipts = [{ id: 'line:1', athleteId: 7, periodStart: '2026-10-01', totalKopecks: 30000 }, { id: 'line:2', athleteId: 10, periodStart: '2026-10-01', totalKopecks: 10000 }];
  expect(websitePaymentRows(athletes, receipts, '2026-10', '').map(row => row.athlete.id)).toEqual([7, 10]);
  expect(websitePaymentRows(athletes, receipts, '2026-09', '')).toEqual([]);
  expect(websitePaymentRows(athletes, receipts, '2026-10', 'пет').map(row => [row.athlete.id, row.receipts.length])).toEqual([[7, 1], [8, 0], [10, 1]]);
});
it('formats receipt amounts like the rest of the app', () => {
  expect(formatReceiptAmount(350000).replace(/ /g, ' ')).toBe('3 500 ₽');
  expect(formatReceiptAmount(315050).replace(/ /g, ' ')).toBe('3 150,50 ₽');
});
