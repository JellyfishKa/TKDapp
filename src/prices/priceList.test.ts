import { describe, expect, it } from 'vitest';
import type { CommandDraft } from '../athletes/athleteForm';
import { equipmentChips } from '../equipmentSales';
import { projectPending } from '../offlineQueue';
import type { Collections, Command, Entity } from '../types';
import {
  EMPTY_PRICE_ITEM, OTHER_SECTION, buildClubPriceClear, buildClubPriceNotSold, buildClubPriceSet, buildPriceItemCreate, buildPriceItemDelete, buildPriceItemReorder,
  buildPriceItemUpdate, canEditClubPrices, canEditPriceItems, priceClubs, priceItemProblem, priceSections, resolvePrice, saleItemChoices, subscriptionLines,
} from './priceList';

// 0.8.11 price list (TKDsite migration 041, services/priceList.js). Demo data only.
const c: Collections = {
  clubs: [{ id: 4, name: 'Тигр' }, { id: 3, name: 'Сокол' }, { id: 9, name: 'Барс', archivedAt: '2026-01-01T00:00:00Z' }],
  points: [{ id: 31, clubId: 3, name: 'Зал на Мира' }, { id: 30, clubId: 3, name: 'Зал на Ленина' }, { id: 40, clubId: 4, name: 'Зал на Садовой' }],
  priceItems: [
    { id: 5, name: 'Добок', section: 'Форма и экипировка', amountKopecks: 350000, note: 'размеры 110–190', sortOrder: 1, version: 1 },
    { id: 6, name: 'Шлем', section: 'Форма и экипировка', amountKopecks: 250000, note: null, sortOrder: 2, version: 1 },
    { id: 7, name: 'Турнирный взнос', section: 'Турниры', amountKopecks: 150000, note: null, sortOrder: 3, version: 1 },
    { id: 8, name: 'Аттестация на гуп', section: null, amountKopecks: 100000, note: null, sortOrder: 4, version: 1 },
  ],
  clubPrices: [
    { id: '3:5', clubId: 3, itemId: 5, amountKopecks: 420000, notSold: false, version: 1 },
    { id: '3:6', clubId: 3, itemId: 6, amountKopecks: null, notSold: true, version: 1 },
  ],
  // Athlete 11 trains in group 70 of hall 30 (club 3); athlete 12 has no group and no hall.
  athletes: [{ id: 11, name: 'Иванов Пётр' }, { id: 12, name: 'Петров Иван' }],
  groups: [{ id: 70, name: 'Дети 7–10', pointId: 30 }],
  memberships: [{ id: 1, athleteId: 11, groupId: 70, active: true }],
  prices: [
    { id: 1, code: 'monthly_subscription', amountKopecks: 300000, effectiveFrom: '2026-09-01', pointId: null },
    { id: 2, code: 'monthly_subscription', amountKopecks: 320000, effectiveFrom: '2026-09-01', pointId: 31 },
    { id: 3, code: 'monthly_subscription', amountKopecks: 340000, effectiveFrom: '2026-12-01', pointId: 31 },
    { id: 4, code: 'single_group_lesson', amountKopecks: 50000, effectiveFrom: '2026-09-01', pointId: null },
  ],
};
const item = (id: number): Entity => c.priceItems!.find(row => row.id === id)!;
const form = { name: 'Пояс', section: 'Форма и экипировка', amount: '800', note: '' };
const ids = (collections: Collections, clubId: string, withHidden = false) =>
  priceSections(collections, clubId, { withHidden }).map(s => [s.title, s.lines.map(l => l.item.id)]);
/** A built draft as the outbox keeps it (the entity's version becomes the base version). */
function queued(draft: CommandDraft, id: string): Command {
  if (!draft.ok) throw new Error(draft.error);
  return { id, type: draft.type, payload: draft.payload, ...(draft.entity ? { entityId: draft.entity.id, baseVersion: draft.entity.version } : {}) };
}

describe('price list', () => {
  it('club price, then federation price, then hidden', () => {
    expect(resolvePrice(c, item(5), '3')).toEqual({ source: 'club', amountKopecks: 420000 });
    expect(resolvePrice(c, item(5), '4')).toEqual({ source: 'federation', amountKopecks: 350000 });
    expect(resolvePrice(c, item(6), '3')).toEqual({ source: 'notSold' });
    expect(resolvePrice(c, item(6), '4')).toEqual({ source: 'federation', amountKopecks: 250000 });
  });

  it('sections in item order, «Прочее» last, hidden only for editors', () => {
    expect(ids(c, '3')).toEqual([['Форма и экипировка', [5]], ['Турниры', [7]], ['Прочее', [8]]]);
    expect(priceSections(c, '3', { withHidden: true })[0].lines.map(l => l.item.id)).toEqual([5, 6]);
    expect(priceSections(c, '3', { withHidden: true })[0].lines[1].price).toEqual({ source: 'notSold' });
    // «Прочее» stays last even when its first item comes first in the list.
    const first = { ...c, priceItems: c.priceItems!.map(row => row.id === 8 ? { ...row, sortOrder: 0 } : row) };
    expect(ids(first, '4').map(([title]) => title)).toEqual(['Форма и экипировка', 'Турниры', OTHER_SECTION]);
    // A section whose every item the club does not sell is not shown to coaches.
    const allHidden = { ...c, clubPrices: [...c.clubPrices!, { id: '3:7', clubId: 3, itemId: 7, amountKopecks: null, notSold: true }] };
    expect(ids(allHidden, '3').map(([title]) => title)).toEqual(['Форма и экипировка', 'Прочее']);
  });

  it('sale chips: the athlete\'s club items with the club price, «не продаём» and «Турниры» left out', () => {
    // athlete 11 in group 70 of hall 30 (club 3); a tournament fee is marked in the entry's bill, not sold here
    expect(saleItemChoices(c, 11).map(x => [x.value, x.item, x.amountKopecks]))
      .toEqual([['price:5', 'Добок', 420000], ['price:8', 'Аттестация на гуп', 100000]]);
    expect(saleItemChoices(c, 11)[0].label).toBe('Добок · 4 200 ₽');
  });

  it('sale chips follow the price list order, «Прочее» last', () => {
    const first = { ...c, priceItems: c.priceItems!.map(row => row.id === 8 ? { ...row, sortOrder: 0 } : row) };
    expect(saleItemChoices(first, 11).map(x => x.value)).toEqual(['price:5', 'price:8']);
    // Club 4 sells everything at the federation price.
    const tiger = { ...c, memberships: [{ id: 2, athleteId: 12, groupId: 71, active: true }], groups: [...c.groups!, { id: 71, name: 'Тигрята', pointId: 40 }] };
    expect(saleItemChoices(tiger, 12).map(x => [x.value, x.amountKopecks])).toEqual([['price:5', 350000], ['price:6', 250000], ['price:8', 100000]]);
  });

  it('sale chips: the «Турниры» section is left out whatever its case or spaces; only fees left → fixed chips', () => {
    const spaced = { ...c, priceItems: c.priceItems!.map(row => row.id === 7 ? { ...row, section: '  турниры ' } : row) };
    expect(saleItemChoices(spaced, 11).map(x => x.value)).toEqual(['price:5', 'price:8']);
    const feesOnly = { ...c, priceItems: c.priceItems!.filter(row => row.id === 7) };
    expect(saleItemChoices(feesOnly, 11)).toEqual(equipmentChips.map(l => ({ value: l, label: l, item: l, amountKopecks: null })));
  });

  it('no club, or nothing visible: today\'s fixed chips without an amount', () => {
    const fixed = equipmentChips.map(l => ({ value: l, label: l, item: l, amountKopecks: null }));
    expect(saleItemChoices(c, 12 /* no group, no hall */)).toEqual(fixed);
    const hide = (itemId: number) => ({ id: `3:${itemId}`, clubId: 3, itemId, amountKopecks: null, notSold: true });
    const allHidden = { ...c, clubPrices: [5, 6, 7, 8].map(hide) };
    expect(saleItemChoices(allHidden, 11)[0]).toMatchObject({ item: 'Добок', amountKopecks: null });
    expect(saleItemChoices(allHidden, 11)).toEqual(fixed);
  });

  it('clubs to pick: live ones by name', () => expect(priceClubs(c).map(x => x.id)).toEqual([3, 4]));

  it('subscriptions per club from the hall prices in force today; one line when every hall pays the same', () => {
    // prices: monthly 300000 federation-wide from 2026-09-01; monthly 320000 hall 31 from 2026-09-01;
    //         monthly 340000 hall 31 from 2026-12-01 (future); single_group_lesson 50000 federation-wide
    expect(subscriptionLines(c, '3', '2026-10-30')).toEqual([
      { key: 'monthly_subscription:30', title: 'Абонемент', hall: 'Зал на Ленина', amountKopecks: 300000 },
      { key: 'monthly_subscription:31', title: 'Абонемент', hall: 'Зал на Мира', amountKopecks: 320000 },
      { key: 'single_group_lesson', title: 'Разовое занятие', hall: null, amountKopecks: 50000 },
    ]);
    expect(subscriptionLines(c, '4', '2026-10-30').map(l => [l.title, l.hall, l.amountKopecks]))
      .toEqual([['Абонемент', null, 300000], ['Разовое занятие', null, 50000]]);
    // From 1 December hall 31 pays the future price; before September nothing was in force.
    expect(subscriptionLines(c, '3', '2026-12-01')[1]).toMatchObject({ key: 'monthly_subscription:31', amountKopecks: 340000 });
    expect(subscriptionLines(c, '3', '2026-08-31')).toEqual([]);
    // A zero price is ignored (the federation-wide one counts), so both halls pay the same: one line.
    const zero = { ...c, prices: [...c.prices!.filter(p => p.id !== 2), { id: 5, code: 'monthly_subscription', amountKopecks: 0, effectiveFrom: '2026-10-01', pointId: 30 }] };
    expect(subscriptionLines(zero, '3', '2026-10-30')[0]).toEqual({ key: 'monthly_subscription', title: 'Абонемент', hall: null, amountKopecks: 300000 });
  });

  it('who edits: administrator items and any club; leader own clubs; coach nothing', () => {
    expect([canEditPriceItems('federation_admin'), canEditPriceItems('club_leader'), canEditPriceItems('coach')]).toEqual([true, false, false]);
    expect(canEditClubPrices(c, 'federation_admin', '9')).toBe(true);
    expect(canEditClubPrices(c, 'club_leader', '3')).toBe(true);
    expect(canEditClubPrices(c, 'club_leader', '9')).toBe(false);
    expect(canEditClubPrices({ ...c, clubs: [{ id: 3, name: 'Сокол' }] }, 'club_leader', '4')).toBe(false);
    expect(canEditClubPrices(c, 'coach', '3')).toBe(false);
  });

  it('item form checks mirror the server', () => {
    expect(priceItemProblem(form)).toBeNull();
    expect(priceItemProblem(EMPTY_PRICE_ITEM)).toBe('Укажите название: от 2 до 120 символов.');
    expect(priceItemProblem({ ...form, name: ' Д ' })).toBe('Укажите название: от 2 до 120 символов.');
    expect(priceItemProblem({ ...form, name: 'Д'.repeat(121) })).toBe('Укажите название: от 2 до 120 символов.');
    expect(priceItemProblem({ ...form, name: ` ${'Д'.repeat(60)}   ${'Д'.repeat(59)} ` })).toBeNull();
    expect(priceItemProblem({ ...form, section: 'Р'.repeat(61) })).toBe('Раздел — не длиннее 60 символов.');
    expect(priceItemProblem({ ...form, note: 'П'.repeat(201) })).toBe('Примечание — не длиннее 200 символов.');
    for (const amount of ['0', '-5', 'abc', '', '21474837']) expect(priceItemProblem({ ...form, amount })).toBe('Укажите цену в рублях, например 3500.');
    expect(priceItemProblem({ ...form, amount: '21474836,47' })).toBeNull();
  });

  it('builders', () => {
    expect(buildPriceItemCreate('federation_admin', { name: ' Добок ', section: '', amount: '3 500,50', note: '' }))
      .toEqual({ ok: true, type: 'priceItem.create', payload: { name: 'Добок', section: null, amountKopecks: 350050, note: null } });
    expect(buildPriceItemCreate('club_leader', form)).toEqual({ ok: false, error: 'Прайс федерации меняет администратор федерации.' });
    expect(buildPriceItemCreate('federation_admin', { ...form, amount: '0' })).toEqual({ ok: false, error: 'Укажите цену в рублях, например 3500.' });
    expect(buildPriceItemUpdate('federation_admin', item(7), { name: 'Турнирный  взнос', section: ' Турниры ', amount: '1600', note: 'за один вид' })).toEqual({
      ok: true, type: 'priceItem.update', entity: item(7), payload: { itemId: 7, name: 'Турнирный взнос', section: 'Турниры', amountKopecks: 160000, note: 'за один вид' },
    });
    expect(buildPriceItemDelete('federation_admin', item(8))).toEqual({ ok: true, type: 'priceItem.delete', payload: { itemId: 8 } });
    expect(buildPriceItemDelete('coach', item(8))).toEqual({ ok: false, error: 'Прайс федерации меняет администратор федерации.' });
    const unsent = { id: 'local:x', name: 'Пояс', amountKopecks: 80000 };
    const notSent = { ok: false, error: 'Позиция ещё не отправлена на сервер. Дождитесь отправки и повторите.' };
    expect(buildPriceItemUpdate('federation_admin', unsent, form)).toEqual(notSent);
    expect(buildPriceItemDelete('federation_admin', unsent)).toEqual(notSent);
    expect(buildPriceItemReorder('federation_admin', ['6', 'local:x'])).toEqual(notSent);
    expect(buildClubPriceSet(c, 'club_leader', '3', item(7), '1 600')).toMatchObject({ ok: true, type: 'clubPrice.set', payload: { clubId: 3, itemId: 7, amountKopecks: 160000 } });
    expect(buildClubPriceSet(c, 'club_leader', '3', item(7), '0')).toEqual({ ok: false, error: 'Укажите цену в рублях, например 3500.' });
    expect(buildClubPriceNotSold(c, 'club_leader', '3', item(7))).toMatchObject({ payload: { clubId: 3, itemId: 7, notSold: true } });
    expect(buildClubPriceClear(c, 'club_leader', '3', item(5))).toMatchObject({ type: 'clubPrice.clear', payload: { clubId: 3, itemId: 5 } });
    expect(buildClubPriceSet(c, 'coach', '3', item(7), '1600')).toEqual({ ok: false, error: 'Цены клуба меняет руководитель клуба.' });
    expect(buildClubPriceClear({ ...c, clubs: [{ id: 3, name: 'Сокол' }] }, 'club_leader', '4', item(5))).toEqual({ ok: false, error: 'Цены клуба меняет руководитель клуба.' });
    expect(buildClubPriceNotSold(c, 'federation_admin', '9', item(5))).toMatchObject({ ok: true, payload: { clubId: 9, itemId: 5, notSold: true } });
    expect(buildClubPriceSet(c, 'club_leader', '3', { id: 'local:x', name: 'Пояс' }, '500')).toEqual(notSent);
    expect(buildPriceItemReorder('federation_admin', ['6', '5', '7', '8'])).toMatchObject({ payload: { itemIds: [6, 5, 7, 8] } });
    expect(buildPriceItemReorder('club_leader', ['6', '5'])).toEqual({ ok: false, error: 'Прайс федерации меняет администратор федерации.' });
  });

  it('offline: create, «не продаём», delete and reorder show at once (projectPending)', () => {
    const create = queued(buildPriceItemCreate('federation_admin', form), 'c1');
    const created = projectPending(c, [create]);
    const uniform = priceSections(created, '4', { withHidden: false })[0];
    expect(uniform.lines.map(l => l.item.id)).toEqual([5, 6, 'local:c1']);
    expect(uniform.lines[2]).toMatchObject({ item: { name: 'Пояс', sortOrder: 5, version: 0, pendingSync: true }, price: { source: 'federation', amountKopecks: 80000 } });

    const notSold = projectPending(c, [queued(buildClubPriceNotSold(c, 'club_leader', '3', item(7)), 'n1')]);
    expect(ids(notSold, '3')).toEqual([['Форма и экипировка', [5]], ['Прочее', [8]]]);
    const priced = projectPending(c, [queued(buildClubPriceSet(c, 'club_leader', '3', item(6), '2 700'), 's1')]);
    expect(resolvePrice(priced, item(6), '3')).toEqual({ source: 'club', amountKopecks: 270000 });

    const deleted = projectPending(c, [queued(buildPriceItemDelete('federation_admin', item(5)), 'd1')]);
    expect(deleted.priceItems!.map(row => row.id)).toEqual([6, 7, 8]);
    expect(deleted.clubPrices!.map(row => row.id)).toEqual(['3:6']);

    const reordered = projectPending(c, [queued(buildPriceItemReorder('federation_admin', ['7', '5', '6', '8']), 'r1')]);
    expect(ids(reordered, '3').map(([title]) => title)).toEqual(['Турниры', 'Форма и экипировка', 'Прочее']);
    // The server keeps the versions on a reorder, so a queued edit of an item does not conflict.
    expect(reordered.priceItems!.map(row => row.version)).toEqual([1, 1, 1, 1]);

    const cleared = projectPending(c, [queued(buildClubPriceClear(c, 'club_leader', '3', item(5)), 'x1'), queued(buildClubPriceClear(c, 'club_leader', '3', item(7)), 'x2')]);
    expect(resolvePrice(cleared, item(5), '3')).toEqual({ source: 'federation', amountKopecks: 350000 });
    expect(cleared.clubPrices!.map(row => row.id)).toEqual(['3:6']);

    const updated = projectPending(c, [queued(buildPriceItemUpdate('federation_admin', item(8), { name: 'Аттестация на гуп', section: 'Аттестация', amount: '1200', note: '' }), 'u1')]);
    expect(updated.priceItems!.find(row => row.id === 8)).toMatchObject({ section: 'Аттестация', amountKopecks: 120000, version: 1, pendingSync: true });

    // A price for an item already deleted is refused by the server: nothing shows.
    const gone = projectPending(c, [queued(buildPriceItemDelete('federation_admin', item(7)), 'd2'), queued(buildClubPriceSet(c, 'club_leader', '3', item(7), '1600'), 's2')]);
    expect(gone.clubPrices!.map(row => row.id)).toEqual(['3:5', '3:6']);
  });
});
