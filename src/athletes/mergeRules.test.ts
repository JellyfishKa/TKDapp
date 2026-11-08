import { describe, expect, it } from 'vitest';
import { initialChoices, initialResolutions, MERGE_NO_ANSWER, MERGE_OFFLINE, mergeLoadProblem, mergeOutcome, mergeRequest, mergeSendProblem, mergeSummary, resolutionProblem } from './mergeRules';
import { PREVIEW, PREVIEW2 } from './mergeFixtures';

describe('merge rules (0.9.0)', () => {
  it('nothing to click when the preselection is right', () => {
    expect(initialChoices(PREVIEW)).toEqual({ fields: { patronymic: 'kept' }, charges: { 'charge:monthly_subscription:2026-10-01:30': 'kept',
      'charge:monthly_subscription:2026-11-01:30': 'removed' }, entries: { '50': 'kept' } });
  });
  it('a pair under review starts from the stored choices', () => {
    const stored = { fields: { patronymic: 'removed' as const }, charges: {}, entries: { '50': 'removed' as const } };
    expect(initialChoices({ ...PREVIEW, review: { mergeId: '78', requestedBy: null, requestedAt: null, choices: stored } })).toEqual(stored);
  });
  it('request carries versions; payments only for the administrator', () => {
    expect(mergeRequest(PREVIEW, initialChoices(PREVIEW))).toEqual({ keptId: '12', removedId: '40', versions: { '12': 3, '40': 1 },
      fields: { patronymic: 'kept' }, charges: expect.any(Object), entries: { '50': 'kept' } });
    expect(mergeRequest(PREVIEW, initialChoices(PREVIEW), initialResolutions(PREVIEW2))).not.toHaveProperty('payments');
    expect(mergeRequest(PREVIEW2, initialChoices(PREVIEW2), { 'month:2026-10-01': { covering: 'kept', other: { moveToChargeId: '101' } } }).payments)
      .toEqual({ 'month:2026-10-01': { covering: 'kept', other: { moveToChargeId: '101' } } });
  });
  it('double payment decisions are checked', () => {
    expect(resolutionProblem(PREVIEW2, {})).toBe('Решите, как поступить с двойной оплатой.');
    expect(resolutionProblem(PREVIEW2, { 'month:2026-10-01': { covering: 'kept', other: { moveToChargeId: '' } } })).toBe('Выберите месяц, на который перенести оплату.');
    expect(resolutionProblem(PREVIEW2, initialResolutions(PREVIEW2))).toBeNull();
    expect(resolutionProblem(PREVIEW, {})).toBeNull();
  });
  it('confirm text and outcome', () => {
    expect(mergeSummary(PREVIEW)).toBe('Останется: Семенов Петр.\nБудет удалена: Семёнов Пётр Ильич (с сайта).\nПерейдёт: посещений 4, оплат 1, аттестаций 1, турниров 1.\nОтменить объединение будет нельзя.');
    expect(mergeOutcome({ status: 'merged', keptId: '12', mergeId: '77' })).toBe('Записи объединены.');
    expect(mergeOutcome({ status: 'review', mergeId: '78' })).toBe('Оплата за один и тот же месяц или турнир есть на обеих записях. Объединение отправлено администратору федерации на проверку.');
  });
  it('no connection → the online-only text; a server refusal → its own text', () => {
    expect(mergeLoadProblem(new TypeError('Network request failed'))).toEqual({ offline: true, message: MERGE_OFFLINE });
    expect(mergeLoadProblem(Object.assign(new Error('Нет доступа к спортсмену'), { status: 403 }))).toEqual({ offline: false, message: 'Нет доступа к спортсмену' });
  });
  it('sending: no answer in time may still have merged — check and repeat (the repeat is safe); no connection → the online-only text', () => {
    expect(MERGE_NO_ANSWER).toBe('Нет ответа сервера. Проверьте, объединились ли записи, и повторите — повтор безопасен.');
    expect(mergeSendProblem(new Error('Network request timed out'))).toBe(MERGE_NO_ANSWER);
    expect(mergeSendProblem(new TypeError('Network request failed'))).toBe(MERGE_OFFLINE);
    expect(mergeSendProblem(Object.assign(new Error('Данные изменились: откройте объединение заново'), { status: 409 }))).toBe('Данные изменились: откройте объединение заново');
  });
});
