import type { CommandDraft } from '../athletes/athleteForm';
import { live } from '../archive';
import { equipmentChips } from '../equipmentSales';
import { athleteClubIds, isLocalId } from '../events/entryRules';
import { ownClubIds } from '../events/federationEvents';
import { parseRubles } from '../monthlyPayments';
import { Collections, Command, Entity, Role, asText, entityName, sameId } from '../types';
import { moneyKopecks, serviceLabels } from '../ui/format';

// 0.8.11 price list (TKDsite migration 041, services/priceList.js): the federation's items (`priceItems`) and each club's
// own price or «не продаём» (`clubPrices`, id '<clubId>:<itemId>'). Information only — nothing here bills anyone.
// Offline commands priceItem.create {name, section, amountKopecks, note} / priceItem.update {itemId, …} (base version) /
// priceItem.delete {itemId} / priceItem.reorder {itemIds}, and clubPrice.set {clubId, itemId, amountKopecks | notSold: true}
// / clubPrice.clear {clubId, itemId}; the server has the same limits and decides.

export type ResolvedPrice = { source: 'club' | 'federation'; amountKopecks: number } | { source: 'notSold' };
export type PriceLine = { item: Entity; price: ResolvedPrice };
export type PriceSection = { title: string; lines: PriceLine[] };
/** A read-only subscription price of the club; `hall` is null when every hall of the club pays the same. */
export type SubscriptionLine = { key: string; title: string; hall: string | null; amountKopecks: number };
/** A quick-pick chip of «Продажа экипировки»: `item` fills the item field, `amountKopecks` (when known) the amount. */
export type SaleChoice = { value: string; label: string; item: string; amountKopecks: number | null };
export type PriceItemForm = {name: string; section: string; amount: string; note: string };
export const EMPTY_PRICE_ITEM: PriceItemForm = { name: '', section: '', amount: '', note: '' };

export const OTHER_SECTION = 'Прочее';
export const SUBSCRIPTIONS_SECTION = 'Абонементы';
export const PRICE_NAME_MAX = 120;
export const PRICE_SECTION_MAX = 60;
export const PRICE_NOTE_MAX = 200;
const PRICE_MAX_KOPECKS = 2147483647;
const REORDER_MAX = 500;
/** Subscription codes of the site's prices, in the order of serviceLabels. */
const SUBSCRIPTION_CODES = ['monthly_subscription', 'annual_membership', 'single_group_lesson', 'individual_lesson'] as const;

const ITEMS_REFUSED = 'Прайс федерации меняет администратор федерации.';
const CLUB_REFUSED = 'Цены клуба меняет руководитель клуба.';
const NOT_SENT = 'Позиция ещё не отправлена на сервер. Дождитесь отправки и повторите.';
const AMOUNT_PROBLEM = 'Укажите цену в рублях, например 3500.';

const cleanText = (text: string) => text.trim().replace(/\s+/g, ' ');
/** Kopecks 1..2147483647, otherwise null. */
const kopecks = (value: unknown): number | null => {
  const amount = Number(value);
  return value != null && value !== '' && Number.isSafeInteger(amount) && amount >= 1 && amount <= PRICE_MAX_KOPECKS ? amount : null;
};
const rubles = (text: string): number | null => kopecks(parseRubles(text));
const blank = (value: unknown) => value == null || value === '';
const byName = (a: Entity, b: Entity) => entityName(a).localeCompare(entityName(b), 'ru') || asText(a.id).localeCompare(asText(b.id), undefined, { numeric: true });
const byListOrder = (a: Entity, b: Entity) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0) || asText(a.id).localeCompare(asText(b.id), undefined, { numeric: true });
const sectionOf = (item: Entity) => asText(item.section).trim() || OTHER_SECTION;

/** Clubs to pick from: those not archived, by name. */
export function priceClubs(collections: Collections): Entity[] {
  return [...live(collections.clubs)].sort(byName);
}

/** The club's own price, else «не продаём», else the federation's price. */
export function resolvePrice(collections: Collections, item: Entity, clubId: string): ResolvedPrice {
  const own = (collections.clubPrices || []).find(row => sameId(row.clubId, clubId) && sameId(row.itemId, item.id));
  if (own?.notSold === true) return { source: 'notSold' };
  const amount = kopecks(own?.amountKopecks);
  return amount !== null ? { source: 'club', amountKopecks: amount } : { source: 'federation', amountKopecks: Number(item.amountKopecks) };
}

/**
 * The club's price list: sections in the order of their first item, items in list order, items without a section in
 * «Прочее» (always last). `withHidden: false` (coaches) leaves out what the club does not sell, and sections left empty.
 */
export function priceSections(collections: Collections, clubId: string, options: { withHidden: boolean }): PriceSection[] {
  const sections = new Map<string, PriceLine[]>();
  for (const item of [...(collections.priceItems || [])].sort(byListOrder)) {
    const lines = sections.get(sectionOf(item)) || [];
    sections.set(sectionOf(item), lines);
    const price = resolvePrice(collections, item, clubId);
    if (options.withHidden || price.source !== 'notSold') lines.push({ item, price });
  }
  const titles = [...sections.keys()].filter(title => title !== OTHER_SECTION).concat(sections.has(OTHER_SECTION) ? [OTHER_SECTION] : []);
  return titles.map(title => ({ title, lines: sections.get(title)! })).filter(section => section.lines.length > 0);
}

/** Owner, 2026-11-08: a tournament fee is marked in the entry's bill, so «Турниры» is not offered on the sale screen. */
const isTournamentSection = (title: string) => title.trim().toLocaleLowerCase('ru') === 'турниры';
/**
 * Chips of the sale screen from the price list of the athlete's club (the first of athleteClubIds): the items it sells
 * outside «Турниры», in the order of the price list screen, each with the club's price. Without a club, or when nothing
 * is left, today's fixed chips without an amount. Information only: the sale itself (buildEquipmentSale) is unchanged.
 */
export function saleItemChoices(collections: Collections, athleteId: unknown): SaleChoice[] {
  const clubId = athleteClubIds(collections, athleteId)[0];
  const choices = clubId === undefined ? [] : priceSections(collections, clubId, { withHidden: false })
    .filter(section => !isTournamentSection(section.title)).flatMap(section => section.lines)
    .flatMap(({ item, price }): SaleChoice[] => price.source === 'notSold' ? []
      : [{ value: `price:${asText(item.id)}`, label: `${entityName(item)} · ${moneyKopecks(price.amountKopecks)}`, item: entityName(item), amountKopecks: price.amountKopecks }]);
  return choices.length ? choices : equipmentChips.map(label => ({ value: label, label, item: label, amountKopecks: null }));
}

const effectiveFrom = (price: Entity) => asText(price.effectiveFrom).slice(0, 10);
const latestFirst = (a: Entity, b: Entity) => effectiveFrom(b).localeCompare(effectiveFrom(a)) || Number(b.id) - Number(a.id);
/**
 * Subscription prices of the club for «Абонементы» (display only; billing is monthlyPayments' and the server's): per
 * code, per live hall of the club the hall's own price in force on `today` (the latest that took effect), else the
 * federation-wide one; prices of 0 are ignored. When every hall pays the same, one line without a hall.
 */
export function subscriptionLines(collections: Collections, clubId: string, today: string): SubscriptionLine[] {
  const halls = live(collections.points).filter(point => sameId(point.clubId, clubId)).sort(byName);
  const lines: SubscriptionLine[] = [];
  for (const code of SUBSCRIPTION_CODES) {
    const prices = (collections.prices || []).filter(price => asText(price.code ?? price.serviceKind) === code && effectiveFrom(price) <= today
      && kopecks(price.amountKopecks) !== null).sort(latestFirst);
    const federation = prices.find(price => blank(price.pointId));
    const perHall = halls.length
      ? halls.map(hall => ({ hall: hall as Entity | null, price: prices.find(price => sameId(price.pointId, hall.id)) ?? federation }))
      : [{ hall: null, price: federation }];
    const priced = perHall.filter((line): line is { hall: Entity | null; price: Entity } => line.price !== undefined);
    if (!priced.length) continue;
    const title = serviceLabels[code];
    if (priced.length === perHall.length && priced.every(line => Number(line.price.amountKopecks) === Number(priced[0].price.amountKopecks))) {
      lines.push({ key: code, title, hall: null, amountKopecks: Number(priced[0].price.amountKopecks) });
    } else {
      for (const line of priced) lines.push({ key: `${code}:${asText(line.hall?.id)}`, title, hall: line.hall ? entityName(line.hall) : null, amountKopecks: Number(line.price.amountKopecks) });
    }
  }
  return lines;
}

/** The federation's items are changed by the federation administrator only. */
export function canEditPriceItems(role: Role | string): boolean {
  return role === 'federation_admin';
}
/** A club's own prices: the administrator for any club, a club leader for the clubs he leads, a coach never. */
export function canEditClubPrices(collections: Collections, role: Role | string, clubId: string): boolean {
  if (role === 'federation_admin') return true;
  return role === 'club_leader' && ownClubIds(collections, { role }).includes(asText(clubId));
}

/** What is wrong with the item form (same checks as the server), null when it can be saved. */
export function priceItemProblem(form: PriceItemForm): string | null {
  const name = cleanText(form.name);
  if (name.length < 2 || name.length > PRICE_NAME_MAX) return `Укажите название: от 2 до ${PRICE_NAME_MAX} символов.`;
  if (cleanText(form.section).length > PRICE_SECTION_MAX) return `Раздел — не длиннее ${PRICE_SECTION_MAX} символов.`;
  if (cleanText(form.note).length > PRICE_NOTE_MAX) return `Примечание — не длиннее ${PRICE_NOTE_MAX} символов.`;
  if (rubles(form.amount) === null) return AMOUNT_PROBLEM;
  return null;
}
const itemFields = (form: PriceItemForm) => ({
  name: cleanText(form.name), section: cleanText(form.section) || null, amountKopecks: rubles(form.amount), note: cleanText(form.note) || null,
});

export function buildPriceItemCreate(role: Role | string, form: PriceItemForm): CommandDraft {
  const refused = (canEditPriceItems(role) ? null : ITEMS_REFUSED) || priceItemProblem(form);
  if (refused) return { ok: false, error: refused };
  return { ok: true, type: 'priceItem.create', payload: itemFields(form) };
}
/** The draft carries the item, so the queued command is sent with its version (a stale one is a conflict). */
export function buildPriceItemUpdate(role: Role | string, item: Entity, form: PriceItemForm): CommandDraft {
  const refused = (canEditPriceItems(role) ? null : ITEMS_REFUSED) || (isLocalId(item.id) ? NOT_SENT : null) || priceItemProblem(form);
  if (refused) return { ok: false, error: refused };
  return { ok: true, type: 'priceItem.update', payload: { itemId: Number(item.id), ...itemFields(form) }, entity: item };
}
export function buildPriceItemDelete(role: Role | string, item: Entity): CommandDraft {
  const refused = (canEditPriceItems(role) ? null : ITEMS_REFUSED) || (isLocalId(item.id) ? NOT_SENT : null);
  if (refused) return { ok: false, error: refused };
  return { ok: true, type: 'priceItem.delete', payload: { itemId: Number(item.id) } };
}
/** The whole list in its new order (the server numbers it 1..n). */
export function buildPriceItemReorder(role: Role | string, itemIds: Array<string | number>): CommandDraft {
  if (!canEditPriceItems(role)) return { ok: false, error: ITEMS_REFUSED };
  if (itemIds.some(isLocalId)) return { ok: false, error: NOT_SENT };
  const ids = itemIds.map(Number);
  if (!ids.length || ids.length > REORDER_MAX || !ids.every(id => Number.isSafeInteger(id) && id > 0) || new Set(ids).size !== ids.length) {
    return { ok: false, error: 'Некорректный порядок.' };
  }
  return { ok: true, type: 'priceItem.reorder', payload: { itemIds: ids } };
}

function clubRefusal(collections: Collections, role: Role | string, clubId: string, item: Entity): string | null {
  if (!canEditClubPrices(collections, role, clubId)) return CLUB_REFUSED;
  return isLocalId(item.id) ? NOT_SENT : null;
}
const clubItem = (clubId: string, item: Entity) => ({ clubId: Number(clubId), itemId: Number(item.id) });

/** The club's own price instead of the federation's. */
export function buildClubPriceSet(collections: Collections, role: Role | string, clubId: string, item: Entity, amount: string): CommandDraft {
  const amountKopecks = rubles(amount);
  const refused = clubRefusal(collections, role, clubId, item) || (amountKopecks === null ? AMOUNT_PROBLEM : null);
  if (refused) return { ok: false, error: refused };
  return { ok: true, type: 'clubPrice.set', payload: { ...clubItem(clubId, item), amountKopecks } };
}
/** «Не продаём»: the item is hidden from the club's coaches. */
export function buildClubPriceNotSold(collections: Collections, role: Role | string, clubId: string, item: Entity): CommandDraft {
  const refused = clubRefusal(collections, role, clubId, item);
  if (refused) return { ok: false, error: refused };
  return { ok: true, type: 'clubPrice.set', payload: { ...clubItem(clubId, item), notSold: true } };
}
/** Back to the federation's price. */
export function buildClubPriceClear(collections: Collections, role: Role | string, clubId: string, item: Entity): CommandDraft {
  const refused = clubRefusal(collections, role, clubId, item);
  if (refused) return { ok: false, error: refused };
  return { ok: true, type: 'clubPrice.clear', payload: clubItem(clubId, item) };
}

const ITEM_KEYS = ['name', 'section', 'amountKopecks', 'note'] as const;
/**
 * Offline projection of priceItem.* / clubPrice.* (`localId` names an item created on this phone); the snapshot replaces
 * it after sync. As the server: a new item goes to the end; a reorder changes the order only (versions stay); a deleted
 * item takes its club prices with it; a club price for a missing item is not set; clearing a missing one changes nothing.
 */
export function projectPriceCommand(collections: Collections, command: Command, localId: string): Pick<Collections, 'priceItems' | 'clubPrices'> {
  const items = collections.priceItems || [];
  const clubPrices = collections.clubPrices || [];
  const p = command.payload || {};
  if (command.type === 'priceItem.create') {
    if (!asText(p.name).trim() || items.some(row => sameId(row.id, localId))) return { priceItems: items, clubPrices };
    const sortOrder = items.reduce((max, row) => Math.max(max, Number(row.sortOrder) || 0), 0) + 1;
    return { priceItems: [...items, { id: localId, name: p.name, section: p.section ?? null, amountKopecks: p.amountKopecks, note: p.note ?? null,
      sortOrder, version: 0, pendingSync: true }], clubPrices };
  }
  if (command.type === 'priceItem.update') {
    const changes = Object.fromEntries(ITEM_KEYS.filter(key => key in p).map(key => [key, p[key] ?? null]));
    return { priceItems: items.map(row => sameId(row.id, p.itemId ?? command.entityId) ? { ...row, ...changes, pendingSync: true } : row), clubPrices };
  }
  if (command.type === 'priceItem.delete') {
    return { priceItems: items.filter(row => !sameId(row.id, p.itemId)), clubPrices: clubPrices.filter(row => !sameId(row.itemId, p.itemId)) };
  }
  if (command.type === 'priceItem.reorder') {
    const order = Array.isArray(p.itemIds) ? p.itemIds.map(asText) : [];
    return { priceItems: items.map(row => order.includes(asText(row.id)) ? { ...row, sortOrder: order.indexOf(asText(row.id)) + 1 } : row), clubPrices };
  }
  const matches = (row: Entity) => sameId(row.clubId, p.clubId) && sameId(row.itemId, p.itemId);
  if (command.type === 'clubPrice.clear') return { priceItems: items, clubPrices: clubPrices.filter(row => !matches(row)) };
  if (command.type !== 'clubPrice.set' || !items.some(row => sameId(row.id, p.itemId))) return { priceItems: items, clubPrices };
  const existing = clubPrices.find(matches);
  const notSold = p.notSold === true;
  const row: Entity = { ...existing, id: existing?.id ?? `${asText(p.clubId)}:${asText(p.itemId)}`, clubId: p.clubId, itemId: p.itemId,
    amountKopecks: notSold ? null : p.amountKopecks, notSold, version: existing?.version ?? 0, pendingSync: true };
  return { priceItems: items, clubPrices: existing ? clubPrices.map(other => other === existing ? row : other) : [...clubPrices, row] };
}
