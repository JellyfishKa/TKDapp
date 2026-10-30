import { describe, expect, it } from 'vitest';
import { commandLabel } from '../screens/model';
import type { Collections } from '../types';
import { linePending, orderAfterMove, priceListView } from './priceListView';

// 0.8.11 «Прайс» screen view model. Demo data only.
const coachData: Collections = {
  clubs: [{ id: 4, name: 'Тигр' }, { id: 3, name: 'Сокол' }],
  points: [{ id: 30, clubId: 3, name: 'Зал на Ленина' }],
  priceItems: [
    { id: 5, name: 'Добок', section: 'Форма и экипировка', amountKopecks: 350000, sortOrder: 1, version: 1 },
    { id: 6, name: 'Шлем', section: 'Форма и экипировка', amountKopecks: 250000, sortOrder: 2, version: 1 },
    { id: 7, name: 'Турнирный взнос', section: 'Турниры', amountKopecks: 150000, sortOrder: 3, version: 1 },
  ],
  clubPrices: [{ id: '3:6', clubId: 3, itemId: 6, amountKopecks: null, notSold: true, version: 1 }],
  prices: [{ id: 1, code: 'monthly_subscription', amountKopecks: 300000, effectiveFrom: '2026-09-01', pointId: null }],
};
const leaderData: Collections = { ...coachData, clubs: [{ id: 3, name: 'Сокол' }] };
const itemIds = (view: ReturnType<typeof priceListView>) => view.sections.flatMap(s => s.lines.map(l => l.item.id));

describe('«Прайс» view', () => {
  it('a coach of two clubs picks the club; hidden items are not shown; nothing to edit', () => {
    const v = priceListView(coachData, 'coach', '', '2026-10-30');
    expect([v.showPicker, v.clubId, v.canEditItems, v.canEditClub]).toEqual([true, '3', false, false]);
    expect(v.clubs.map(club => club.id)).toEqual([3, 4]);
    expect(itemIds(v)).toEqual([5, 7]);
    expect(v.subscriptions.map(line => [line.title, line.amountKopecks])).toEqual([['Абонемент', 300000]]);
    expect(v.empty).toBe(false);
    expect(priceListView(coachData, 'coach', '4', '2026-10-30').clubId).toBe('4');
    expect(itemIds(priceListView(coachData, 'coach', '4', '2026-10-30'))).toEqual([5, 6, 7]);
    expect(priceListView(coachData, 'coach', '99', '2026-10-30').clubId).toBe('3');
  });

  it('a leader of one club: no picker, edits the club, sees «не продаём» items', () => {
    const v = priceListView(leaderData, 'club_leader', '', '2026-10-30');
    expect([v.showPicker, v.clubId, v.canEditItems, v.canEditClub]).toEqual([false, '3', false, true]);
    expect(itemIds(v)).toEqual([5, 6, 7]);
    expect(v.sections[0].lines[1].price).toEqual({ source: 'notSold' });
  });

  it('the administrator edits items and any club', () => {
    for (const club of ['3', '4']) {
      const v = priceListView(coachData, 'federation_admin', club, '2026-10-30');
      expect([v.showPicker, v.clubId, v.canEditItems, v.canEditClub]).toEqual([true, club, true, true]);
      expect(itemIds(v)).toEqual([5, 6, 7]);
    }
  });

  it('empty when there are no items and no subscription prices', () => {
    expect(priceListView({ ...coachData, priceItems: [], prices: [] }, 'federation_admin', '', '2026-10-30')).toMatchObject({ sections: [], subscriptions: [], empty: true });
    // Subscriptions alone are something to show; so are items alone.
    expect(priceListView({ ...coachData, priceItems: [] }, 'coach', '', '2026-10-30').empty).toBe(false);
    expect(priceListView({ ...coachData, prices: [] }, 'coach', '', '2026-10-30').empty).toBe(false);
    // Everything hidden from a coach is empty for him.
    const allHidden = { ...coachData, prices: [], clubPrices: [5, 6, 7].map(itemId => ({ id: `3:${itemId}`, clubId: 3, itemId, notSold: true })) };
    expect(priceListView(allHidden, 'coach', '3', '2026-10-30').empty).toBe(true);
  });

  it('«Выше» / «Ниже» move an item within its section and give the whole new order', () => {
    const sections = priceListView(coachData, 'federation_admin', '3', '2026-10-30').sections; // [5, 6] [7]
    expect(orderAfterMove(sections, 6, -1)).toEqual([6, 5, 7]);
    expect(orderAfterMove(sections, 5, 1)).toEqual([6, 5, 7]);
    // Not past the edge of its section.
    expect(orderAfterMove(sections, 5, -1)).toBeNull();
    expect(orderAfterMove(sections, 6, 1)).toBeNull();
    expect(orderAfterMove(sections, 7, -1)).toBeNull();
    expect(orderAfterMove(sections, 99, 1)).toBeNull();
  });

  it('a line waits to be sent while its item or its club price is not on the server', () => {
    const item = (id: number) => coachData.priceItems!.find(row => row.id === id)!;
    expect(linePending(coachData, '3', item(6))).toBe(false);
    expect(linePending({ ...coachData, clubPrices: [{ ...coachData.clubPrices![0], pendingSync: true }] }, '3', item(6))).toBe(true);
    expect(linePending({ ...coachData, clubPrices: [{ ...coachData.clubPrices![0], pendingSync: true }] }, '4', item(6))).toBe(false);
    expect(linePending(coachData, '3', { ...item(5), pendingSync: true })).toBe(true);
  });

  it('price list changes have human names in «Требуют решения»', () => {
    expect(['priceItem.create', 'priceItem.update', 'priceItem.delete', 'priceItem.reorder', 'clubPrice.set', 'clubPrice.clear'].map(type => commandLabel(type))).toEqual([
      'Новая позиция прайса', 'Изменение позиции прайса', 'Удаление позиции прайса', 'Порядок прайса', 'Цена клуба', 'Цена клуба как у федерации',
    ]);
  });
});
