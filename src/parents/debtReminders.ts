import type { CommandDraft } from '../athletes/athleteForm';
import { featureOn, License } from '../license';
import { monthRoster } from '../monthlyPayments';
import { athletePaymentStatus } from '../paymentStatus';
import { Collections, asText, entityName, sameId } from '../types';
import { moneyKopecks, periodLabel } from '../ui/format';
import { PARENT_BOT_OFF_TEXT, childName, parentLinkCount } from './parentBot';

// 0.9.0 payment reminders (TKDsite services/parentBot/commands.js, parentReminder.send { recipients: [{ familyId,
// athleteIds, text }] }). The app composes the text from the same debt rules as the payments tab; the sender may rewrite
// it. The reminder only tells parents what is owed: it never creates or changes a charge or a payment.

/** One debt of an athlete, worded for the parents. */
export type DebtLine = { athleteId: string; name: string; text: string; amountKopecks: number };
export type DebtorFamily = { familyId: string; parentName: string; parents: number; lines: DebtLine[]; text: string };

export const REMINDER_MAX = 1000;
const RECIPIENTS_MAX = 200;
const ATHLETES_MAX = 10;
const HOW_TO_PAY = 'Оплатить можно на сайте федерации или у тренера.';

const upperFirst = (text: string) => text.charAt(0).toLocaleUpperCase('ru') + text.slice(1);

/** The lines, one per row, then where to pay. */
export function debtReminderText(lines: DebtLine[]): string {
  return [...lines.map(line => line.text), HOW_TO_PAY].join('\n');
}

/**
 * Families with something to pay for the month: the athletes of the payments tab that owe (the month's subscription
 * when its price is known, and every other open bill), grouped by family, by parent name.
 */
export function debtorFamilies(collections: Collections, period: string): DebtorFamily[] {
  const byFamily = new Map<string, DebtLine[]>();
  const athletes = monthRoster(collections, period).map(row => row.athlete)
    .sort((a, b) => entityName(a).localeCompare(entityName(b), 'ru'));
  for (const athlete of athletes) {
    const familyId = asText(athlete.familyId);
    if (!familyId) continue;
    const status = athletePaymentStatus(collections, athlete.id, period);
    if (!status.owes) continue;
    const name = childName(athlete);
    const athleteId = asText(athlete.id);
    const lines: DebtLine[] = [];
    const remaining = status.payment.remaining;
    if ((status.payment.status === 'unpaid' || status.payment.status === 'partial') && remaining !== null && remaining > 0)
      lines.push({ athleteId, name, amountKopecks: remaining, text: `За ${periodLabel(period)} не оплачено ${moneyKopecks(remaining)} (${name}).` });
    for (const debt of status.debts)
      lines.push({ athleteId, name, amountKopecks: debt.amount, text: `${upperFirst(debt.label)}: не оплачено ${moneyKopecks(debt.amount)} (${name}).` });
    if (lines.length) byFamily.set(familyId, [...(byFamily.get(familyId) || []), ...lines]);
  }
  return [...byFamily.entries()].map(([familyId, lines]) => {
    const family = (collections.families || []).find(row => sameId(row.id, familyId));
    return { familyId, parentName: asText(family?.representativeName).trim() || `Семья ${lines[0].name}`,
      parents: parentLinkCount(collections, familyId), lines, text: debtReminderText(lines) };
  }).sort((a, b) => a.parentName.localeCompare(b.parentName, 'ru'));
}

/** parentReminder.send for the chosen families that have a linked parent; `texts` holds the edited text by family id. */
export function buildDebtReminder(license: License | null, families: DebtorFamily[], texts: Record<string, string>): CommandDraft {
  if (!featureOn(license, 'parents')) return { ok: false, error: PARENT_BOT_OFF_TEXT };
  const linked = families.filter(family => family.parents > 0);
  if (!linked.length) return { ok: false, error: 'Никто из выбранных родителей не подключён к боту VK.' };
  if (linked.length > RECIPIENTS_MAX) return { ok: false, error: `Выберите не больше ${RECIPIENTS_MAX} семей.` };
  const recipients = [];
  for (const family of linked) {
    const text = (texts[family.familyId] ?? family.text).trim();
    if (!text) return { ok: false, error: 'Введите текст напоминания.' };
    if (text.length > REMINDER_MAX) return { ok: false, error: `Текст напоминания — не длиннее ${REMINDER_MAX} символов.` };
    const athleteIds = [...new Set(family.lines.map(line => Number(line.athleteId)))].slice(0, ATHLETES_MAX);
    recipients.push({ familyId: Number(family.familyId), athleteIds, text });
  }
  return { ok: true, type: 'parentReminder.send', payload: { recipients } };
}
