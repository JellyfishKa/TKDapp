import { describe, expect, it } from 'vitest';
import { duplicatePairs, type DuplicatePair } from './duplicates';
import { c, PREVIEW, PREVIEW2 } from './mergeFixtures';
import { initialResolutions, MERGE_OFFLINE, mergeSummary } from './mergeRules';
import { formatKopecks } from './athleteStats';
import type { Route } from '../navigation';
import { absorbedLine, cardNotice, chargeDecidedByPayment, chargeSideLabel, doubleSubject, duplicatesRow, entryLoss, entrySideLabel, fieldText, fieldValue, historyLine, mergeConfirm, mergeScreenView, pairLines, stackAfterMerge } from './mergeView';

// The fixture `pair(id)` is the raw snapshot row; the view takes the parsed DuplicatePair of the same id.
const pair = (id: string): DuplicatePair => {
  const found = duplicatePairs(c).find(item => item.id === id);
  if (!found) throw new Error(`no fixture pair ${id}`);
  return found;
};
const READY = { loading: false, problem: null, busy: false };

describe('merge view (0.9.0)', () => {
  it('row on «Спортсмены»: hidden at zero, counts reviews', () => {
    expect(duplicatesRow({ total: 0, review: 0 })).toBeNull();
    expect(duplicatesRow({ total: 2, review: 1 })).toEqual({ title: 'Возможные дубли: 2', subtitle: 'Сравнить и объединить записи одного спортсмена · ждут проверки: 1' });
    expect(duplicatesRow({ total: 1, review: 0 })).toEqual({ title: 'Возможные дубли: 1', subtitle: 'Сравнить и объединить записи одного спортсмена' });
  });
  it('card notice names the other record; without the right to merge there is no button', () => {
    expect(cardNotice(pair('12:40'), '12', 'club_leader')).toEqual({ title: 'Возможный дубль: «Семёнов Пётр Ильич», запись с сайта', detail: 'Та же фамилия, имя и дата рождения.', action: 'Сравнить' });
    expect(cardNotice({ ...pair('12:40'), canMerge: false }, '40', 'coach'))
      .toEqual({ title: 'Возможный дубль: «Семенов Петр»', detail: 'Та же фамилия, имя и дата рождения. Объединить может администратор федерации.', action: null });
  });
  it('card notice of a pair under review: the administrator checks it, the others only see it waits', () => {
    expect(cardNotice(pair('15:44'), '15', 'federation_admin')).toEqual({ title: 'Возможный дубль: «Иванов Иван Сергеевич»', detail: 'Объединение ждёт проверки администратора.', action: 'Сравнить' });
    expect(cardNotice(pair('15:44'), '15', 'coach')).toEqual({ title: 'Возможный дубль: «Иванов Иван Сергеевич»', detail: 'Объединение ждёт проверки администратора.', action: null });
    expect(cardNotice(pair('15:44'), '44', 'club_leader').action).toBeNull();
  });
  it('merge button: disabled offline and while loading; review mode for a coach with a double payment; resolve mode needs decisions', () => {
    expect(mergeScreenView(null, { loading: false, problem: { offline: true, message: MERGE_OFFLINE }, busy: false }, {}))
      .toEqual({ canSubmit: false, submitLabel: 'Объединить', paymentMode: 'none', notice: MERGE_OFFLINE });
    expect(mergeScreenView({ ...PREVIEW2, canResolvePayments: false }, READY, {})).toMatchObject({ canSubmit: true, paymentMode: 'review', submitLabel: 'Отправить на проверку администратору' });
    expect(mergeScreenView(PREVIEW2, READY, {}).canSubmit).toBe(false);
    expect(mergeScreenView(PREVIEW2, READY, initialResolutions(PREVIEW2)).canSubmit).toBe(true);
  });
  it('loading, busy and a plain merge', () => {
    expect(mergeScreenView(null, { loading: true, problem: null, busy: false }, {}).canSubmit).toBe(false);
    expect(mergeScreenView(PREVIEW, { loading: false, problem: null, busy: true }, {}).canSubmit).toBe(false);
    expect(mergeScreenView(PREVIEW, READY, {})).toEqual({ canSubmit: true, submitLabel: 'Объединить', paymentMode: 'none', notice: null });
  });
  it('review mode explains who finishes the merge', () => {
    expect(mergeScreenView({ ...PREVIEW2, canResolvePayments: false }, READY, {}).notice)
      .toBe('Оплата за абонемент за октябрь 2026 есть на обеих записях. Объединение завершит администратор федерации после проверки.');
  });
  it('a double payment in plain words: «абонемент за ноябрь 2026», a tournament or another charge', () => {
    expect(doubleSubject('Абонемент · ноябрь 2026')).toBe('абонемент за ноябрь 2026');
    expect(doubleSubject('Турнир')).toBe('турнир');
    expect(doubleSubject('Индивидуальное занятие · ноябрь 2026 · Зал на Ленина')).toBe('индивидуальное занятие за ноябрь 2026 (Зал на Ленина)');
  });
  it('entry chips: the status of each entry and what goes with the one that is deleted', () => {
    const [entry] = PREVIEW.entries;
    expect(entrySideLabel(entry.kept)).toBe('Участие подтверждено');
    expect(entrySideLabel({ ...entry.removed, status: 'invited', results: true, disciplines: true })).toBe('Приглашён · есть результаты');
    expect(entrySideLabel({ ...entry.removed, disciplines: true })).toBe('Участие подтверждено · выбраны дисциплины');
    expect(entrySideLabel({ id: '1', status: 'something_new' })).toBe('something_new');
    const scored = { ...entry, removed: { ...entry.removed, results: true } };
    expect(entryLoss(scored, 'kept')).toBe('У удаляемой заявки есть результаты — они удалятся вместе с ней.');
    expect(entryLoss(scored, 'removed')).toBeNull();
    expect(entryLoss({ ...entry, kept: { ...entry.kept, disciplines: true } }, 'removed')).toBe('У удаляемой заявки выбраны дисциплины — они удалятся вместе с ней.');
    expect(entryLoss(entry, 'kept')).toBeNull();
  });
  it('shows preserved data and choices for conflicting values on a newer server', () => {
    const entry = { ...PREVIEW.entries[0], preservesChildren: true };
    expect(entryLoss(entry, 'kept')).toBe('Дисциплины, результаты и строки протокола обеих заявок сохранятся.');
    expect(entryLoss({ ...entry, conflicts: ['Результат: tul'] }, 'removed'))
      .toContain('второй заявки: Результат: tul');
    expect(entryLoss({ ...entry, conflicts: ['Результат: tul'] }, 'removed')).toContain('журнале объединения');
  });
  it('a direct administrator merge: a charge of a double payment is decided by «Какая оплата закрывает…», not by its own chips', () => {
    const october = PREVIEW2.charges[0];                                  // charge:monthly_subscription:2026-10-01:30, October double-paid
    const november = PREVIEW2.charges[1];
    expect(chargeDecidedByPayment(PREVIEW2, october)).toBe(true);
    expect(chargeDecidedByPayment(PREVIEW2, november)).toBe(false);
    expect(chargeDecidedByPayment({ ...PREVIEW2, canResolvePayments: false }, october)).toBe(false); // a coach still picks; the administrator decides later
    const event = { ...october, key: 'event:50:event' };
    expect(chargeDecidedByPayment({ ...PREVIEW2, doublePayments: [{ ...PREVIEW2.doublePayments[0], key: 'event:50:event' }] }, event)).toBe(true);
  });
  it('pair lines, history and charge sides', () => {
    expect(pairLines(pair('12:40'))).toEqual({ names: 'Семенов Петр и Семёнов Пётр Ильич', detail: 'Дата рождения 03.04.2015\nСеменов Петр · Сокол\nСемёнов Пётр Ильич · с сайта', review: null });
    expect(pairLines(pair('15:44')).review).toBe('Ждёт проверки администратора · Тренер Иванова');
    expect(historyLine(PREVIEW.kept.history)).toBe('история: посещений 10, оплат 2, аттестаций 0, турниров 1');
    const [october] = PREVIEW.charges;
    expect(chargeSideLabel(october.kept)).toBe(`${formatKopecks(300000)} · оплачено ${formatKopecks(300000)}`);
    expect(chargeSideLabel(october.removed)).toBe(`${formatKopecks(300000)} · не оплачено`);
    expect(chargeSideLabel({ ...october.removed, cancelled: true })).toBe('отменён');
    expect(fieldText('  ')).toBe('не указано');
  });
  it('the value that stays and the other-hall charges a payment closes', () => {
    const [patronymic] = PREVIEW.fields;
    expect(fieldValue(patronymic, 'kept')).toBe('');
    expect(fieldValue(patronymic, 'removed')).toBe('Ильич');
    expect(fieldValue({ ...patronymic, choose: false }, undefined)).toBe('Ильич');
    const [double] = PREVIEW2.doublePayments;
    expect(absorbedLine(double, 'kept')).toBeNull();
    const withHall = { ...double, absorbed: { kept: [], removed: [{ chargeId: '205', label: 'Абонемент · октябрь 2026 · зал Центр' }] } };
    expect(absorbedLine(withHall, 'kept')).toBe('Эта оплата закроет и счета другого зала за тот же месяц: Абонемент · октябрь 2026 · зал Центр.');
    expect(absorbedLine(withHall, 'removed')).toBeNull();
  });
  it('the confirmation: a real merge warns there is no undo; sending for review reads like sending to the administrator', () => {
    expect(mergeConfirm(PREVIEW, mergeScreenView(PREVIEW, READY, {}))).toEqual({ title: 'Объединить записи?', message: mergeSummary(PREVIEW), confirmText: 'Объединить' });
    const coach = { ...PREVIEW2, canResolvePayments: false };
    const review = mergeConfirm(coach, mergeScreenView(coach, READY, {}));
    expect(review).toEqual({ title: 'Отправить администратору на проверку?', confirmText: 'Отправить на проверку администратору',
      message: 'Останется: Семенов Петр.\nБудет удалена: Семёнов Пётр Ильич (с сайта).\nПерейдёт: посещений 4, оплат 1, аттестаций 1, турниров 1.\nОбъединение завершит администратор федерации после проверки.' });
    expect(review.message).not.toContain('Отменить объединение будет нельзя.');
  });
  it('after a merge: the removed or the kept card under the merge screen is replaced by one kept card; from the list the list stays', () => {
    const merge: Route = { name: 'athleteMerge', pairId: '12:40' };
    const kept: Route = { name: 'athlete', athleteId: '12' };
    expect(stackAfterMerge([{ name: 'athlete', athleteId: 40 }, merge], '12:40', '12')).toEqual([kept]);
    expect(stackAfterMerge([{ name: 'athlete', athleteId: '12' }, merge], '12:40', '12')).toEqual([kept]);
    expect(stackAfterMerge([{ name: 'duplicates' }, merge], '12:40', '12')).toEqual([{ name: 'duplicates' }, kept]);
    expect(stackAfterMerge([{ name: 'athlete', athleteId: '7' }, merge], '12:40', '12')).toEqual([{ name: 'athlete', athleteId: '7' }, kept]);
    // manual flow: card, picker, merge screen — both go; the picker of the kept record goes too
    expect(stackAfterMerge([{ name: 'athlete', athleteId: 40 }, { name: 'mergePick', athleteId: 40 }, merge], '12:40', '12')).toEqual([kept]);
    expect(stackAfterMerge([{ name: 'athlete', athleteId: '12' }, { name: 'mergePick', athleteId: '12' }, merge], '12:40', '12')).toEqual([kept]);
    expect(stackAfterMerge([{ name: 'duplicates' }, { name: 'mergePick', athleteId: 12 }, merge], '12:40', '12')).toEqual([{ name: 'duplicates' }, kept]);
  });
  it('a pair already under review cannot be sent again by a coach', () => {
    const waiting = { ...PREVIEW2, canResolvePayments: false, review: { mergeId: '78', requestedBy: 'Тренер Иванова', requestedAt: null, choices: { fields: {}, charges: {}, entries: {} } } };
    expect(mergeScreenView(waiting, READY, {})).toMatchObject({ canSubmit: false, notice: 'Объединение ждёт проверки администратора.' });
  });
});
