import { describe, expect, it } from 'vitest';
import { PARENT_BOT_OFF_TEXT } from './parentBot';
import { buildDebtReminder, debtReminderText, debtorFamilies } from './debtReminders';
import { normalizeLicense } from '../license';
import type { Collections } from '../types';
import { moneyKopecks } from '../ui/format';

// 0.9.0 payment reminders (TKDsite parentReminder.send). Demo data only.
const plan = (plan: 'base' | 'individual', parents: boolean) => normalizeLicense({
  plan, limits: { clubs: null, athletes: null, coaches: null, application: null },
  features: { onlinePayments: parents, excelReports: parents, parents }, usage: { clubs: 1, athletes: 1, coaches: 1, applications: {} },
});
const individual = plan('individual', true);
const baseWithoutParents = plan('base', false);

// Athletes 3 «Иванов Иван» (first name «Иван») and 4 «Иванова Мария» of family 2 with one linked parent; athlete 5 of
// family 6 has no link. Period 2026-10-01: monthly 3 500 ₽ unpaid for 3, the tournament «Кубок» 1 500 ₽ open for 4.
const c: Collections = {
  families: [{ id: 2, representativeName: 'Иванова Анна' }, { id: 6, representativeName: 'Петрова Ольга' }],
  athletes: [
    { id: 3, fullName: 'Иванов Иван', firstName: 'Иван', familyId: 2, status: 'active' },
    { id: 4, fullName: 'Иванова Мария', firstName: '', familyId: 2, status: 'active' },
    { id: 5, fullName: 'Петров Пётр', firstName: 'Пётр', familyId: 6, status: 'active' },
  ],
  memberships: [3, 4, 5].map(athleteId => ({ id: athleteId, athleteId, groupId: 70, active: true })),
  charges: [
    { id: 30, athleteId: 3, kind: 'monthly_subscription', periodStart: '2026-10-01', amountKopecks: 350000, paidKopecks: 0, status: 'open' },
    { id: 31, athleteId: 4, kind: 'monthly_subscription', periodStart: '2026-10-01', amountKopecks: 350000, paidKopecks: 350000, status: 'paid' },
    { id: 32, athleteId: 4, kind: 'event', amountKopecks: 150000, paidKopecks: 0, status: 'open', dueAt: '2026-10-20T00:00:00Z', eventEntryId: 40 },
    { id: 33, athleteId: 5, kind: 'monthly_subscription', periodStart: '2026-10-01', amountKopecks: 350000, paidKopecks: 350000, status: 'paid' },
  ],
  eventEntries: [{ id: 40, eventId: 50, athleteId: 4 }],
  events: [{ id: 50, title: 'Кубок' }],
  parentLinks: [{ id: 2, familyId: 2, parents: 1 }],
};

describe('payment reminders to parents', () => {
  it('families that owe, with the bot text per family', () => {
    const families = debtorFamilies(c, '2026-10-01');
    expect(families).toHaveLength(1);
    const [family] = families;
    expect(family).toMatchObject({ familyId: '2', parentName: 'Иванова Анна', parents: 1 });
    expect(family.lines.map(line => [line.athleteId, line.amountKopecks])).toEqual([['3', 350000], ['4', 150000]]);
    expect(family.text).toBe([`За октябрь 2026 не оплачено ${moneyKopecks(350000)} (Иван).`,
      `Турнир «Кубок»: не оплачено ${moneyKopecks(150000)} (Иванова Мария).`, 'Оплатить можно на сайте федерации или у тренера.'].join('\n'));
  });

  it('a family without a link is listed with 0 parents; families go by parent name', () => {
    const debtor: Collections = { ...c, charges: c.charges!.map(charge => charge.id === 33 ? { ...charge, paidKopecks: 0, status: 'open' } : charge) };
    expect(debtorFamilies(debtor, '2026-10-01').map(family => [family.parentName, family.parents])).toEqual([['Иванова Анна', 1], ['Петрова Ольга', 0]]);
  });

  it('nobody owes: no families', () => {
    expect(debtorFamilies(c, '2026-09-01')).toEqual([]);
  });

  it('text: the lines, then where to pay', () => {
    expect(debtReminderText([{ athleteId: '3', name: 'Иван', text: 'Строка.', amountKopecks: 1 }])).toBe('Строка.\nОплатить можно на сайте федерации или у тренера.');
  });

  it('the command takes only families with a linked parent and the edited texts', () => {
    const families = debtorFamilies(c, '2026-10-01');
    expect(buildDebtReminder(individual, families, { '2': 'Свой текст' })).toEqual({ ok: true, type: 'parentReminder.send',
      payload: { recipients: [{ familyId: 2, athleteIds: [3, 4], text: 'Свой текст' }] } });
    expect(buildDebtReminder(individual, families, {})).toMatchObject({ ok: true, payload: { recipients: [{ text: families[0].text }] } });
    expect(buildDebtReminder(baseWithoutParents, families, {})).toMatchObject({ ok: true, payload: { recipients: [{ text: families[0].text }] } });
    expect(buildDebtReminder(individual, [{ ...families[0], parents: 0 }], {})).toEqual({ ok: false, error: 'Никто из выбранных родителей не подключён к боту VK.' });
    expect(buildDebtReminder(individual, families, { '2': 'а'.repeat(1001) })).toEqual({ ok: false, error: 'Текст напоминания — не длиннее 1000 символов.' });
    expect(buildDebtReminder(individual, families, { '2': '   ' })).toEqual({ ok: false, error: 'Введите текст напоминания.' });
  });
});
