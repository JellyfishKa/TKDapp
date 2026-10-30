import { describe, expect, it } from 'vitest';
import type { CommandDraft } from '../athletes/athleteForm';
import { projectPending } from '../offlineQueue';
import type { Collections, Command } from '../types';
import { copySources, copySummary, parseAgeText, planCategoryCopy, skippedLines } from './categoryCopy';

// Copying the weight categories of another competition (0.8.11). Demo data only.
const event7 = { id: 7, type: 'competition', clubId: null, title: 'Первенство области', startsOn: '2026-11-01' };
const c: Collections = {
  events: [
    { id: 1, type: 'competition', title: 'Кубок 2025', startsOn: '2025-03-01' },
    { id: 2, type: 'competition', title: 'Первенство города', startsOn: '2026-04-01' },
    { id: 3, type: 'camp', title: 'Сборы', startsOn: '2026-06-01' },
    { id: 4, type: 'competition', title: 'Турнир без категорий', startsOn: '2026-05-01' },
    { id: 'local:e1', type: 'competition', title: 'Ещё не отправлен', startsOn: '2026-07-01' },
    event7,
  ],
  eventCategories: [
    // Website rows (event 1): free-text age, any discipline, no sex; listed out of id order on purpose.
    { id: 14, event_id: 1, discipline: 'sparring', name: 'Дубль', age_category: '12–13 лет', weight_category: '-42  кг' },
    { id: 11, eventId: 1, discipline: 'sparring', name: 'Юноши 12-13 -42', ageCategory: '12-13', weightCategory: '-42 кг' },
    { id: 12, eventId: 1, discipline: 'sparring', name: 'Юниоры -60', ageCategory: 'юниоры', weightCategory: '-60 кг' },
    { id: 13, eventId: 1, discipline: 'tul', name: 'Туль 1 дан', ageCategory: '', weightCategory: null },
    // App rows (event 2).
    { id: 21, eventId: 2, discipline: 'sparring', name: 'Юноши 12–13 лет -42 кг', weightCategory: '-42 кг', sex: 'm', ageFrom: 12, ageTo: 13 },
    { id: 22, eventId: 2, discipline: 'sparring', name: 'Девушки 12–13 лет -42 кг', weightCategory: '-42 кг', sex: 'f', ageFrom: 12, ageTo: 13 },
    { id: 23, eventId: 2, discipline: 'sparring', name: 'от 16 лет +65 кг', weightCategory: '+65 кг', sex: null, ageFrom: 16, ageTo: null },
    { id: 31, eventId: 3, discipline: 'sparring', weightCategory: '-30 кг' },
    { id: 41, eventId: 'local:e1', discipline: 'sparring', weightCategory: '-30 кг' },
    // The target already has one of event 2's categories.
    { id: 71, eventId: 7, discipline: 'sparring', name: 'Юноши 12–13 лет -42 кг', weightCategory: '-42 кг', sex: 'm', ageFrom: 12, ageTo: 13 },
  ],
};
const payloads = (plan: ReturnType<typeof planCategoryCopy>) => plan.ok ? plan.drafts.map(draft => draft.ok && draft.payload) : plan.error;
const commandsOf = (plan: ReturnType<typeof planCategoryCopy>): Command[] => (plan.ok ? plan.drafts : [])
  .flatMap((draft: CommandDraft, index) => draft.ok ? [{ id: `copy-${index}`, type: draft.type, payload: draft.payload }] : []);

describe('copying weight categories from another competition', () => {
  it('age text: plain ranges only', () => {
    expect(parseAgeText('')).toEqual({ ageFrom: null, ageTo: null });
    expect(parseAgeText('12-13')).toEqual({ ageFrom: 12, ageTo: 13 });
    expect(parseAgeText('12–13 лет')).toEqual({ ageFrom: 12, ageTo: 13 });
    expect(parseAgeText(' 12 — 13 года ')).toEqual({ ageFrom: 12, ageTo: 13 });
    expect(parseAgeText('до 11')).toEqual({ ageFrom: null, ageTo: 11 });
    expect(parseAgeText('18+')).toEqual({ ageFrom: 18, ageTo: null });
    expect(parseAgeText('от 16 лет')).toEqual({ ageFrom: 16, ageTo: null });
    expect(parseAgeText('12 лет')).toEqual({ ageFrom: 12, ageTo: 12 });
    expect(parseAgeText('3 год')).toEqual({ ageFrom: 3, ageTo: 3 });
    for (const text of ['2012–2013 г.р.', '2012-2013', '2012', 'юниоры', '14-12', '2-5', '12-13 лет и старше', 'до 100']) expect(parseAgeText(text)).toBeNull();
  });
  it('sources: other competitions with categories, newest first', () => {
    // events 1 (2025-03-01, website rows), 2 (2026-04-01, app rows), 3 camp, 4 competition without categories, a local one, 7 target
    expect(copySources(c, 7).map(source => [source.event.id, source.count])).toEqual([[2, 3], [1, 4]]);
    // The same first day: the higher id first; the target itself is never offered.
    const sameDay = { ...c, events: [...c.events!, { id: 9, type: 'competition', startsOn: '2025-03-01' }],
      eventCategories: [...c.eventCategories!, { id: 91, eventId: 9, discipline: 'tul', name: 'Туль' }] };
    expect(copySources(sameDay, 2).map(source => source.event.id)).toEqual([7, 9, 1]);
  });
  it('website rows: ages from the text, sex empty, unreadable / other discipline / duplicate rows listed', () => {
    const plan = planCategoryCopy(c, 1, event7, 'federation_admin');
    // No name: «Юноши…» of a website row (no sex column) may contradict the copied fields; the server names it.
    expect(payloads(plan)).toEqual([
      { eventId: 7, weightCategory: '-42 кг', sex: null, ageFrom: 12, ageTo: 13 }]);
    expect(plan.ok && plan.skipped).toEqual([
      { title: 'Юниоры -60', reason: 'возраст не распознан: «юниоры»' },
      { title: 'Туль 1 дан', reason: 'не масоги' },
      { title: 'Дубль', reason: 'повторяет другую категорию' }]);
    expect(plan.ok && plan.existing).toBe(0);
  });
  it('birth-year texts, no weight, too long weight are listed; a too long name is left to the server', () => {
    const more: Collections = { ...c, events: [...c.events!, { id: 5, type: 'competition', startsOn: '2024-01-01' }], eventCategories: [...c.eventCategories!,
      { id: 51, eventId: 5, discipline: 'sparring', name: 'Без веса', weightCategory: '' },
      { id: 52, eventId: 5, discipline: 'sparring', name: 'Длинная', weightCategory: 'x'.repeat(33) },
      { id: 53, eventId: 5, discipline: 'sparring', name: 'Год рождения', ageCategory: '2012–2013 г.р.', weightCategory: '-42 кг' },
      { id: 54, eventId: 5, discipline: 'sparring', name: 'y'.repeat(256), ageCategory: 'до 11', weightCategory: '-30 кг' },
      { id: 55, eventId: 5, name: ' ', ageCategory: '10-11', weightCategory: '-36 кг', sex: 'f' },
    ] };
    const plan = planCategoryCopy(more, 5, event7, 'federation_admin');
    expect(payloads(plan)).toEqual([
      { eventId: 7, weightCategory: '-30 кг', sex: null, ageFrom: null, ageTo: 11 },
      // Columns set (sex): the free text is not read.
      { eventId: 7, weightCategory: '-36 кг', sex: 'f', ageFrom: null, ageTo: null }]);
    expect(plan.ok && plan.skipped).toEqual([
      { title: 'Без веса', reason: 'нет весовой категории' },
      { title: 'Длинная', reason: 'слишком длинная весовая категория' },
      { title: 'Год рождения', reason: 'возраст не распознан: «2012–2013 г.р.»' }]);
  });
  it('website rows of both sexes with the same text become one category, not one named «Юноши…»', () => {
    const both: Collections = { ...c, events: [...c.events!, { id: 6, type: 'competition', startsOn: '2024-02-01' }], eventCategories: [...c.eventCategories!,
      { id: 61, eventId: 6, discipline: 'sparring', name: 'Юноши 12-13 лет -42 кг', ageCategory: '12-13 лет', weightCategory: '-42 кг' },
      { id: 62, eventId: 6, discipline: 'sparring', name: 'Девушки 12-13 лет -42 кг', ageCategory: '12-13 лет', weightCategory: '-42 кг' }] };
    const plan = planCategoryCopy(both, 6, event7, 'federation_admin');
    expect(payloads(plan)).toEqual([{ eventId: 7, weightCategory: '-42 кг', sex: null, ageFrom: 12, ageTo: 13 }]);
    expect(plan.ok && plan.skipped).toEqual([{ title: 'Девушки 12-13 лет -42 кг', reason: 'повторяет другую категорию' }]);
  });
  it('app rows: those the tournament has are counted, not sent; the others keep their name', () => {
    const plan = planCategoryCopy(c, 2, event7, 'federation_admin');
    expect(payloads(plan)).toEqual([
      { eventId: 7, weightCategory: '-42 кг', sex: 'f', ageFrom: 12, ageTo: 13, name: 'Девушки 12–13 лет -42 кг' },
      { eventId: 7, weightCategory: '+65 кг', sex: null, ageFrom: 16, ageTo: null, name: 'от 16 лет +65 кг' }]);
    expect(plan).toMatchObject({ ok: true, existing: 1, skipped: [] });
  });
  it('copying again, even while the first copy waits to be sent, adds nothing', () => {
    for (const source of [1, 2]) {
      const first = planCategoryCopy(c, source, event7, 'federation_admin');
      expect(first.ok && first.drafts.length).toBeGreaterThan(0);
      const queued = projectPending(c, commandsOf(first));
      const again = planCategoryCopy(queued, source, event7, 'federation_admin');
      expect(again).toMatchObject({ ok: true, drafts: [] });
      // Event 1: «Юноши 12-13 -42» and its duplicate «Дубль» are one queued category — counted once, «Дубль» stays a duplicate.
      expect(again.ok && again.existing).toBe(source === 2 ? 3 : 1);
      expect(again.ok && again.skipped).toEqual(first.ok && first.skipped);
    }
  });
  it('refusals: a leader on a federation tournament; the same tournament as the source', () => {
    expect(planCategoryCopy(c, 2, event7, 'club_leader')).toEqual({ ok: false, error: 'Категории турнира федерации меняет администратор федерации.' });
    expect(planCategoryCopy(c, 7, event7, 'federation_admin')).toEqual({ ok: false, error: 'Выберите другой турнир.' });
    expect(planCategoryCopy(c, 2, undefined, 'federation_admin')).toEqual({ ok: false, error: 'Турнир не найден.' });
  });
  it('summary text: in the question before copying and in the notice after', () => {
    const a = { title: 'a', reason: 'не масоги' };
    expect(copySummary({ drafts: [1], existing: 0, skipped: [a, a, a] })).toBe('Добавлено: 1. Уже были: 0. Пропущено: 3.');
    expect(copySummary({ drafts: [1, 2], existing: 1, skipped: [a] }, 'planned')).toBe('Будет добавлено: 2. Уже есть: 1. Пропущено: 1.');
  });
  it('skipped list: other disciplines in one line, other reasons row by row', () => {
    const tul = (title: string) => ({ title, reason: 'не масоги' });
    expect(skippedLines([tul('Туль 1 дан'), { title: 'Юниоры -60', reason: 'возраст не распознан: «юниоры»' }, tul('Туль 2 дан'), tul('Спецтехника'),
      { title: 'Дубль', reason: 'повторяет другую категорию' }]))
      .toBe('«Юниоры -60» — возраст не распознан: «юниоры»\n«Дубль» — повторяет другую категорию\nДругих дисциплин (не масоги): 3');
    expect(skippedLines([tul('Туль')])).toBe('Других дисциплин (не масоги): 1');
    expect(skippedLines([])).toBe('');
  });
});
