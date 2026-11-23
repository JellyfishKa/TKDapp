import { entryStatusLabels, formatKopecks, formatRuDate } from './athleteStats';
import { otherSide, type DuplicatePair } from './duplicates';
import type { Route } from '../navigation';
import type { Role } from '../types';
import { mergeSummary, resolutionProblem, type ChargeCollision, type ChargeSide, type DoublePayment, type EntryCollision, type EntrySide, type MergeField, type MergeHistory, type MergePreview, type PaymentResolution, type Side } from './mergeRules';

// 0.9.0 what the «Возможные дубли» screens show: the row on «Спортсмены», the notice on the athlete card and the state of
// the merge button. Pure; the server decides the merge and the money, these only word it.

const WAITING = 'Объединение ждёт проверки администратора.';

/** The row on «Спортсмены»; null when there is nothing to compare. */
export function duplicatesRow(counts: { total: number; review: number }): { title: string; subtitle: string } | null {
  if (counts.total <= 0) return null;
  const subtitle = 'Сравнить и объединить записи одного спортсмена' + (counts.review > 0 ? ` · ждут проверки: ${counts.review}` : '');
  return { title: `Возможные дубли: ${counts.total}`, subtitle };
}

/** The notice on the card of `athleteId` about one of its pairs. */
export function cardNotice(pair: DuplicatePair, athleteId: unknown, role: Role | string): { title: string; detail: string; action: string | null } {
  const other = otherSide(pair, athleteId);
  const title = `Возможный дубль: «${other.name}»${other.website ? ', запись с сайта' : ''}`;
  // A merge waiting for the administrator is checked by the administrator only (the server refuses the others).
  if (pair.review) return { title, detail: WAITING, action: role === 'federation_admin' ? 'Сравнить' : null };
  const detail = 'Та же фамилия, имя и дата рождения.' + (pair.canMerge ? '' : ' Объединить может администратор федерации.');
  return { title, detail, action: pair.canMerge ? 'Сравнить' : null };
}

/** One pair on «Возможные дубли»: both names, then birth date, «с сайта» and the clubs. */
export function pairLines(pair: DuplicatePair): { names: string; detail: string; review: string | null } {
  const side = (index: 0 | 1) => [pair.names[index], pair.website[index] ? 'с сайта' : '', pair.clubs[index] || ''].filter(Boolean).join(' · ');
  return {
    names: `${pair.names[0]} и ${pair.names[1]}`,
    detail: [`Дата рождения ${formatRuDate(pair.birthDate) || 'не указана'}`, side(0), side(1)].join('\n'),
    review: pair.review ? `Ждёт проверки администратора${pair.review.by ? ` · ${pair.review.by}` : ''}` : null,
  };
}

export function historyLine(history: MergeHistory): string {
  return `история: посещений ${history.attendance}, оплат ${history.payments}, аттестаций ${history.grades}, турниров ${history.entries}`;
}

/** A field value as the chip or the plain row shows it. */
export function fieldText(value: string): string {
  return value.trim() || 'не указано';
}

/** The value that stays: the picked one, or the filled one when only one record has it (the server's rule). */
export function fieldValue(field: MergeField, side: Side | undefined): string {
  if (field.choose) return side === 'removed' ? field.removed : field.kept;
  return field.kept.trim() ? field.kept : field.removed;
}

/** Charges of the month in another hall that the covering payment also closes (`absorbed` of the other side). */
export function absorbedLine(double: DoublePayment, covering: Side): string | null {
  const absorbed = covering === 'kept' ? double.absorbed.removed : double.absorbed.kept;
  return absorbed.length ? `Эта оплата закроет и счета другого зала за тот же месяц: ${absorbed.map(charge => charge.label).join(', ')}.` : null;
}

/**
 * What a double payment pays for, in a sentence: the server's «Абонемент · ноябрь 2026» reads «абонемент за ноябрь 2026»
 * («Какая оплата закрывает абонемент за ноябрь 2026»); a hall goes in brackets.
 */
export function doubleSubject(label: string): string {
  const [what = '', period, ...rest] = label.split(' · ');
  const subject = what.charAt(0).toLocaleLowerCase('ru-RU') + what.slice(1);
  return [subject, period ? ` за ${period}` : '', rest.length ? ` (${rest.join(', ')})` : ''].join('');
}

/** An entry chip: its status, and what is deleted with it when it goes. */
export function entrySideLabel(side: EntrySide): string {
  const extra = side.results ? 'есть результаты' : side.disciplines ? 'выбраны дисциплины' : '';
  return [entryStatusLabels[side.status] || side.status, extra].filter(Boolean).join(' · ');
}

/** New servers preserve unique child data; older servers still need the deletion warning. */
export function entryLoss(entry: EntryCollision, keep: Side): string | null {
  if (entry.preservesChildren) {
    if (entry.conflicts?.length) return `Уникальные дисциплины и результаты сохранятся. При различиях будут взяты данные ${keep === 'removed' ? 'второй' : 'первой'} заявки: ${entry.conflicts.join(', ')}. Прежние значения останутся в журнале объединения.`;
    return 'Дисциплины, результаты и строки протокола обеих заявок сохранятся.';
  }
  const lost = keep === 'removed' ? entry.kept : entry.removed;
  if (lost.results) return 'У удаляемой заявки есть результаты — они удалятся вместе с ней.';
  if (lost.disciplines) return 'У удаляемой заявки выбраны дисциплины — они удалятся вместе с ней.';
  return null;
}

/**
 * The administrator merging at once decides a double payment («Какая оплата закрывает…»), and that decision picks the
 * charge that stays: the charge's own chips would be overruled, so they are not shown. A coach still picks (the review keeps it).
 */
export function chargeDecidedByPayment(preview: MergePreview, charge: ChargeCollision): boolean {
  if (!preview.canResolvePayments) return false;
  return preview.doublePayments.some(double => double.key === charge.key
    || (double.key.startsWith('month:') && charge.key.startsWith(`charge:monthly_subscription:${double.key.slice('month:'.length)}:`)));
}

/** One side of a charge collision; a cancelled charge has no choice. */
export function chargeSideLabel(side: ChargeSide): string {
  if (side.cancelled) return 'отменён';
  return `${formatKopecks(side.amountKopecks)} · ${side.paidKopecks > 0 ? `оплачено ${formatKopecks(side.paidKopecks)}` : 'не оплачено'}`;
}

export type MergeScreenView = { canSubmit: boolean; submitLabel: string; paymentMode: 'none' | 'review' | 'resolve'; notice: string | null };

/**
 * The merge button and the line above it. Only the administrator decides a double payment at once ('resolve'); for a coach
 * or a club leader the merge goes to the administrator ('review'). The button waits for the preview: the merge is online only.
 */
export function mergeScreenView(preview: MergePreview | null, state: { loading: boolean; problem: { offline: boolean; message: string } | null; busy: boolean },
  resolutions: Record<string, PaymentResolution>): MergeScreenView {
  const paymentMode = !preview || !preview.doublePayments.length ? 'none' : preview.canResolvePayments ? 'resolve' : 'review';
  const submitLabel = paymentMode === 'review' ? 'Отправить на проверку администратору' : 'Объединить';
  // A merge already waiting for the administrator is not sent a second time (the server refuses it).
  const waiting = Boolean(preview?.review) && !preview?.canResolvePayments;
  const problem = preview && paymentMode === 'resolve' ? resolutionProblem(preview, resolutions) : null;
  const canSubmit = !state.loading && !state.busy && !state.problem && Boolean(preview) && !problem && !waiting;
  const subjects = (preview?.doublePayments || []).map(double => doubleSubject(double.label)).join(', ');
  const notice = state.problem ? state.problem.message
    : waiting ? WAITING
    : paymentMode === 'review' ? `Оплата за ${subjects} есть на обеих записях. Объединение завершит администратор федерации после проверки.`
    : problem;
  return { canSubmit, submitLabel, paymentMode, notice };
}

/** The question before the button acts: a real merge warns there is no undo; sending for review only asks the administrator. */
export function mergeConfirm(preview: MergePreview, view: MergeScreenView): { title: string; message: string; confirmText: string } {
  if (view.paymentMode === 'review') return { title: 'Отправить администратору на проверку?', message: mergeSummary(preview, { final: false }), confirmText: view.submitLabel };
  return { title: 'Объединить записи?', message: mergeSummary(preview), confirmText: 'Объединить' };
}

/**
 * The stack after a finished merge: the merge screen goes, and so does a card of either record of the pair right under it
 * (the removed one is gone, the kept one would be there twice); then the card that stayed opens once. From «Возможные дубли» the list stays.
 */
export function stackAfterMerge(stack: Route[], pairId: string, keptId: string): Route[] {
  const next = stack.length && stack[stack.length - 1].name === 'athleteMerge' ? stack.slice(0, -1) : [...stack];
  const inPair = (id: unknown) => pairId.split(':').includes(String(id));
  // The manual flow adds «С какой записью объединить?» under the merge screen: it goes too, then the card under it.
  if (next[next.length - 1]?.name === 'mergePick' && inPair((next[next.length - 1] as { athleteId: unknown }).athleteId)) next.pop();
  const top = next[next.length - 1];
  if (top?.name === 'athlete' && inPair(top.athleteId)) next.pop();
  return [...next, { name: 'athlete', athleteId: keptId }];
}
