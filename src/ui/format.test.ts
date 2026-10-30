import { expect, it } from 'vitest';
import { chargeAmountText, chargeDiscount, chargeLabel, chargeTitle, date, dateTime, dayShort, dateInputToIso, dateTimeInputOf, dateTimeInputToDate, disciplineLabel, isoToDateInput, kopecksToInput, maskDateInput, maskDateTimeInput, money, moneyKopecks, periodLabel, serviceLabel } from './format';

const flat = (text: string) => text.replace(/ /g, ' ');

it('formats money with thousands groups and shows kopecks only when non-zero', () => {
  expect(flat(moneyKopecks(350000))).toBe('3 500 ₽');
  expect(flat(moneyKopecks(315050))).toBe('3 150,50 ₽');
  expect(flat(moneyKopecks(5))).toBe('0,05 ₽');
  expect(flat(moneyKopecks(0))).toBe('0 ₽');
  expect(flat(moneyKopecks(123456789))).toBe('1 234 567,89 ₽');
  expect(flat(money(1500))).toBe('1 500 ₽');
  expect(flat(money(3150.5))).toBe('3 150,50 ₽');
  expect(flat(moneyKopecks(undefined))).toBe('0 ₽');
  expect(flat(moneyKopecks(-100))).toBe('0 ₽');
  expect(moneyKopecks(350000)).toContain(' ₽');
  expect(kopecksToInput(350000)).toBe('3500');
  expect(kopecksToInput(315050)).toBe('3150,50');
});

it('formats dates as ДД.ММ.ГГГГ', () => {
  expect(date('2026-10-19')).toBe('19.10.2026');
  expect(date(new Date(2026, 0, 5, 23, 59))).toBe('05.01.2026');
  expect(date(new Date(2026, 9, 19, 12).toISOString())).toBe('19.10.2026');
  expect(date('')).toBe('');
  expect(date(undefined)).toBe('');
  expect(date('скоро')).toBe('скоро');
});

it('formats date with time and a short weekday day', () => {
  expect(dateTime(new Date(2026, 9, 19, 18, 5))).toBe('19.10.2026 18:05');
  expect(dateTime(new Date(2026, 9, 19, 18, 5).toISOString())).toBe('19.10.2026 18:05');
  expect(dateTime('2026-10-19')).toBe('19.10.2026');
  expect(dateTime('')).toBe('');
  expect(dateTime('скоро')).toBe('');
  expect(dayShort(new Date(2026, 9, 19, 18, 5))).toBe('пн 19.10');
  expect(dayShort('2026-10-14')).toBe('ср 14.10');
  expect(dayShort('')).toBe('');
});

it('formats periods as «октябрь 2026»', () => {
  expect(periodLabel('2026-10')).toBe('октябрь 2026');
  expect(periodLabel('2026-10-01')).toBe('октябрь 2026');
  expect(periodLabel('2026-03', true)).toBe('Март 2026');
  expect(periodLabel('2026-13')).toBe('2026-13');
  expect(periodLabel('')).toBe('');
});

it('maps every service kind to Russian and never shows a raw code', () => {
  expect(serviceLabel('monthly_subscription')).toBe('Абонемент');
  expect(serviceLabel('annual_membership')).toBe('Членский взнос');
  expect(serviceLabel('single_group_lesson')).toBe('Разовое занятие');
  expect(serviceLabel('individual_lesson')).toBe('Индивидуальное занятие');
  expect(serviceLabel('event')).toBe('Турнир');
  expect(serviceLabel('camp')).toBe('Сборы');
  expect(serviceLabel('travel')).toBe('Дорога');
  expect(serviceLabel('lodging')).toBe('Проживание');
  expect(serviceLabel('something_new')).toBe('Другое');
  expect(serviceLabel(undefined)).toBe('Другое');
  expect(serviceLabel('toString')).toBe('Другое');
});

it('builds charge titles from readable text or the kind', () => {
  expect(chargeTitle({ id: 1, title: 'monthly_subscription' })).toBe('Абонемент');
  expect(chargeTitle({ id: 1, title: 'event', kind: 'event' })).toBe('Турнир');
  expect(chargeTitle({ id: 1, title: 'Кубок осени', kind: 'event' })).toBe('Кубок осени');
  expect(chargeTitle({ id: 1, kind: 'camp' })).toBe('Сборы');
  expect(chargeTitle({ id: 1 })).toBe('Другое');
  expect(chargeTitle(undefined, 'monthly_subscription')).toBe('Абонемент');
  expect(chargeLabel({ id: 1, kind: 'monthly_subscription', periodStart: '2026-10-01' })).toBe('Абонемент, октябрь 2026');
  expect(chargeLabel({ id: 1, kind: 'monthly_subscription' }, undefined, '2026-10')).toBe('Абонемент, октябрь 2026');
  expect(chargeLabel({ id: 1, kind: 'monthly_subscription' })).toBe('Абонемент');
});

it('translates discipline codes', () => {
  expect(disciplineLabel('tul')).toBe('Туль');
  expect(disciplineLabel('power_breaking')).toBe('Силовое разбивание');
  expect(disciplineLabel('unknown_code')).toBe('Другая дисциплина');
  expect(disciplineLabel('Вольная программа')).toBe('Вольная программа');
});

it('masks and converts ДД.ММ.ГГГГ input to ISO', () => {
  expect(maskDateInput('1511')).toBe('15.11');
  expect(maskDateInput('15112026')).toBe('15.11.2026');
  expect(maskDateInput('15.11.20261')).toBe('15.11.2026');
  expect(maskDateInput('abc')).toBe('abc');
  expect(dateInputToIso('15.11.2026')).toBe('2026-11-15');
  expect(dateInputToIso('5.1.2026')).toBe('2026-01-05');
  expect(dateInputToIso('')).toBe('');
  expect(dateInputToIso('  ')).toBe('');
  expect(dateInputToIso('31.02.2026')).toBeNull();
  expect(dateInputToIso('2026-11-15')).toBeNull();
  expect(dateInputToIso('15.11')).toBeNull();
  expect(dateInputToIso('29.02.2028')).toBe('2028-02-29');
  expect(isoToDateInput('2026-11-15')).toBe('15.11.2026');
  expect(isoToDateInput('')).toBe('');
  expect(isoToDateInput(null)).toBe('');
});

it('masks and parses ДД.ММ.ГГГГ ЧЧ:ММ input', () => {
  expect(maskDateTimeInput('191020261830')).toBe('19.10.2026 18:30');
  expect(maskDateTimeInput('1910202618')).toBe('19.10.2026 18');
  expect(maskDateTimeInput('19.10.2026 1')).toBe('19.10.2026 1');
  const parsed = dateTimeInputToDate('19.10.2026 18:30');
  expect(parsed && [parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), parsed.getHours(), parsed.getMinutes()]).toEqual([2026, 9, 19, 18, 30]);
  expect(dateTimeInputToDate('19.10.2026 25:00')).toBeNull();
  expect(dateTimeInputToDate('31.02.2026 10:00')).toBeNull();
  expect(dateTimeInputToDate('19.10.2026')).toBeNull();
});

it('shows base price, discount and the discounted total of a charge', () => {
  const nb = ' ';
  expect(chargeAmountText({ id: 1, amountKopecks: 275000, baseKopecks: 350000, discountKopecks: 75000 })).toBe(`3${nb}500${nb}₽ · скидка 750${nb}₽ → 2${nb}750${nb}₽`);
  expect(chargeDiscount({ id: 1, amountKopecks: 275000, baseKopecks: 350000, discountKopecks: 75000 })).toEqual({ base: 350000, discount: 75000, amount: 275000 });
  // NULL discount (no discount) and zero discount: only the amount.
  expect(chargeDiscount({ id: 2, amountKopecks: 350000, baseKopecks: null, discountKopecks: null })).toBeNull();
  expect(chargeAmountText({ id: 2, amountKopecks: 350000, baseKopecks: null, discountKopecks: null })).toBe(`3${nb}500${nb}₽`);
  expect(chargeDiscount({ id: 3, amountKopecks: 350000, baseKopecks: 350000, discountKopecks: 0 })).toBeNull();
  expect(chargeAmountText({ id: 4, amountKopecks: 150000 })).toBe(`1${nb}500${nb}₽`);
  // Strings from pg and a missing amount (falls back to base − discount).
  expect(chargeDiscount({ id: 5, baseKopecks: '350000', discountKopecks: '50000' })).toEqual({ base: 350000, discount: 50000, amount: 300000 });
});

it('0.8.5: prefills a date-time input that reads back to the same moment', () => {
  const at = new Date(2026, 9, 4, 9, 5);
  expect(dateTimeInputOf(at)).toBe('04.10.2026 09:05');
  expect(dateTimeInputToDate(dateTimeInputOf(at))).toEqual(at);
});
