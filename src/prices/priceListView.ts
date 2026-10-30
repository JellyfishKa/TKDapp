import { Collections, Entity, Role, asText, sameId } from '../types';
import { PriceSection, SubscriptionLine, canEditClubPrices, canEditPriceItems, priceClubs, priceSections, subscriptionLines } from './priceList';

/** What the «Прайс» screen shows for the picked club (0.8.11). */
export type PriceListView = {
  clubs: Entity[];
  clubId: string;
  showPicker: boolean;
  canEditItems: boolean;
  canEditClub: boolean;
  sections: PriceSection[];
  subscriptions: SubscriptionLine[];
  empty: boolean;
};

/**
 * The picked club when it is one of the clubs, else the first by name. Editors of the club's prices also see what it
 * does not sell (to sell it again); coaches do not.
 */
export function priceListView(collections: Collections, role: Role, pickedClubId: string, today: string): PriceListView {
  const clubs = priceClubs(collections);
  const clubId = asText((clubs.find(club => asText(club.id) === pickedClubId) ?? clubs[0])?.id);
  const canEditClub = clubId !== '' && canEditClubPrices(collections, role, clubId);
  const sections = priceSections(collections, clubId, { withHidden: canEditClub });
  const subscriptions = subscriptionLines(collections, clubId, today);
  return {
    clubs, clubId, showPicker: clubs.length > 1, canEditItems: canEditPriceItems(role), canEditClub,
    sections, subscriptions, empty: !sections.length && !subscriptions.length,
  };
}

/**
 * The whole list in its new order after «Выше» (-1) / «Ниже» (1): the item swaps with its neighbour in the same section,
 * every other item keeps its place as shown. Null when it is already at the edge of its section (or not shown).
 */
export function orderAfterMove(sections: PriceSection[], itemId: Entity['id'], step: -1 | 1): Array<Entity['id']> | null {
  const lines = sections.find(section => section.lines.some(line => sameId(line.item.id, itemId)))?.lines;
  if (!lines) return null;
  const from = lines.findIndex(line => sameId(line.item.id, itemId));
  const to = from + step;
  if (to < 0 || to >= lines.length) return null;
  const order = sections.flatMap(section => section.lines.map(line => line.item.id));
  const at = order.findIndex(id => sameId(id, itemId));
  [order[at], order[at + step]] = [order[at + step], order[at]];
  return order;
}

/** « · ждёт отправки»: the item or the club's own price for it is not on the server yet. */
export function linePending(collections: Collections, clubId: string, item: Entity): boolean {
  return item.pendingSync === true
    || (collections.clubPrices || []).some(row => row.pendingSync === true && sameId(row.clubId, clubId) && sameId(row.itemId, item.id));
}
