import type { CommandDraft } from '../athletes/athleteForm';
import { EVENT_ARCHIVED_TEXT, isEventArchived } from '../archive';
import { Sex, field, sexOf } from '../register/profileRules';
import { Collections, Command, Entity, Role, asText, sameId } from '../types';
import { isLocalId, parseWeightCategory } from './entryRules';
import { canEditEvent } from './federationEvents';

// Weight categories of a tournament (TKDsite migration 040): the масоги categories entries pick from, per sex and age.
// Offline commands event.category.create {eventId, weightCategory, sex, ageFrom, ageTo, name?} / event.category.update
// {categoryId, …} / event.category.delete {categoryId}; the server (services/events.js categoryCommand) has the same rules.

export type CategoryForm = { weightCategory: string; sex: Sex | ''; ageFrom: string; ageTo: string };
export const EMPTY_CATEGORY: CategoryForm = { weightCategory: '', sex: '', ageFrom: '', ageTo: '' };
const SEX_WORDS: Record<Sex, string> = { m: 'Юноши', f: 'Девушки' };

const ageValue = (value: unknown): number | null => {
  const text = asText(value).trim();
  if (!text) return null;
  const number = Number(text);
  return Number.isInteger(number) ? number : null;
};
const sexValue = (value: unknown): Sex | null => value === 'm' || value === 'f' ? value : null;

/** «Юноши 12–13 лет -42 кг» (the server builds the same name). */
export function categoryName(sex: Sex | null, ageFrom: number | null, ageTo: number | null, weight: string): string {
  const ages = ageFrom != null && ageTo != null ? (ageFrom === ageTo ? `${ageFrom} лет` : `${ageFrom}–${ageTo} лет`)
    : ageFrom != null ? `от ${ageFrom} лет` : ageTo != null ? `до ${ageTo} лет` : '';
  return [sex ? SEX_WORDS[sex] : '', ages, weight.trim()].filter(Boolean).join(' ');
}

const categoryOf = (row: Entity) => ({
  sex: sexValue(row.sex), ageFrom: ageValue(row.ageFrom ?? row.age_from), ageTo: ageValue(row.ageTo ?? row.age_to), weight: field(row, 'weightCategory'),
});
export function categoryTitle(row: Entity): string {
  const { sex, ageFrom, ageTo, weight } = categoryOf(row);
  return asText(row.name).trim() || categoryName(sex, ageFrom, ageTo, weight);
}

/** Масоги categories of the tournament: by sex (both, boys, girls), youngest first, lightest first. */
export function eventCategories(collections: Collections, eventId: unknown): Entity[] {
  const sexOrder = (sex: Sex | null) => sex === null ? 0 : sex === 'm' ? 1 : 2;
  return (collections.eventCategories || []).filter(row => sameId(row.eventId ?? row.event_id, eventId) && asText(row.discipline || 'sparring') === 'sparring')
    .sort((a, b) => {
      const x = categoryOf(a), y = categoryOf(b);
      const wx = parseWeightCategory(x.weight), wy = parseWeightCategory(y.weight);
      return sexOrder(x.sex) - sexOrder(y.sex) || (x.ageFrom ?? 0) - (y.ageFrom ?? 0) || (x.ageTo ?? 999) - (y.ageTo ?? 999)
        || Number(wx.over) - Number(wy.over) || (wx.limit ?? Infinity) - (wy.limit ?? Infinity) || x.weight.localeCompare(y.weight, 'ru');
    });
}

export function categoryFormOf(row: Entity): CategoryForm {
  const { sex, ageFrom, ageTo, weight } = categoryOf(row);
  return { weightCategory: weight, sex: sex ?? '', ageFrom: ageFrom == null ? '' : String(ageFrom), ageTo: ageTo == null ? '' : String(ageTo) };
}

/** Age «от» above «до»: the reason the category cannot be saved (null when the range is fine or one side is empty). */
export function ageRangeError(ageFrom: string, ageTo: string): string | null {
  const from = ageFrom.trim(), to = ageTo.trim();
  return from && to && Number(to) < Number(from) ? 'Возраст «от» больше, чем «до»' : null;
}

/** What is wrong with the form (same checks as the server), null when it can be saved. */
export function categoryProblem(form: CategoryForm): string | null {
  const weight = form.weightCategory.trim();
  if (!weight) return 'Укажите весовую категорию, например -42 кг.';
  if (weight.length > 32) return 'Весовая категория слишком длинная.';
  const ages = [form.ageFrom, form.ageTo].map(value => value.trim());
  for (const value of ages) if (value && (!/^\d+$/.test(value) || Number(value) < 3 || Number(value) > 99)) return 'Возраст — целое число лет от 3 до 99.';
  const range = ageRangeError(ages[0], ages[1]);
  if (range) return range;
  return null;
}

/** Who edits the categories: whoever edits the tournament itself (a federation tournament — the administrator). */
export function canEditCategories(role: Role | string, event: Entity | undefined): boolean {
  return !!event && asText(event.type) === 'competition' && canEditEvent(role, event) && !isEventArchived(event);
}

const fields = (form: CategoryForm) => ({
  weightCategory: form.weightCategory.trim().replace(/\s+/g, ' '), sex: form.sex || null,
  ageFrom: form.ageFrom.trim() ? Number(form.ageFrom) : null, ageTo: form.ageTo.trim() ? Number(form.ageTo) : null,
});
/** Why this role may not change the tournament's categories now; null when it may. */
export function categoryRefusal(role: Role | string, event: Entity | undefined): string | null {
  if (!event) return 'Турнир не найден.';
  if (isEventArchived(event)) return EVENT_ARCHIVED_TEXT;
  if (asText(event.type) !== 'competition') return 'Категории есть только у соревнований.';
  if (!canEditEvent(role, event)) return 'Категории турнира федерации меняет администратор федерации.';
  if (isLocalId(event.id)) return 'Турнир ещё не отправлен на сервер. Дождитесь отправки и повторите.';
  return null;
}

export function buildCategoryCreate(collections: Collections, event: Entity | undefined, form: CategoryForm, role: Role | string): CommandDraft {
  const refused = categoryRefusal(role, event) || categoryProblem(form);
  if (refused) return { ok: false, error: refused };
  const payload = fields(form);
  const same = eventCategories(collections, event!.id).some(row => {
    const other = categoryOf(row);
    return other.weight === payload.weightCategory && other.sex === payload.sex && other.ageFrom === payload.ageFrom && other.ageTo === payload.ageTo;
  });
  if (same) return { ok: false, error: 'Такая категория уже есть.' };
  return { ok: true, type: 'event.category.create', payload: { eventId: event!.id, ...payload } };
}
export function buildCategoryUpdate(category: Entity, event: Entity | undefined, form: CategoryForm, role: Role | string): CommandDraft {
  const refused = categoryRefusal(role, event) || categoryProblem(form);
  if (refused) return { ok: false, error: refused };
  if (isLocalId(category.id)) return { ok: false, error: 'Категория ещё не отправлена на сервер. Дождитесь отправки и повторите.' };
  return { ok: true, type: 'event.category.update', payload: { categoryId: category.id, ...fields(form) } };
}
export function buildCategoryDelete(category: Entity, event: Entity | undefined, role: Role | string): CommandDraft {
  const refused = categoryRefusal(role, event);
  if (refused) return { ok: false, error: refused };
  if (isLocalId(category.id)) return { ok: false, error: 'Категория ещё не отправлена на сервер. Дождитесь отправки и повторите.' };
  return { ok: true, type: 'event.category.delete', payload: { categoryId: category.id } };
}

/** Offline projection of event.category.* into `eventCategories`; the snapshot replaces it after sync. */
export function projectCategoryCommand(collections: Collections, command: Command, localId: string): Entity[] {
  const rows = collections.eventCategories || [];
  const p = command.payload;
  if (command.type === 'event.category.delete') return rows.filter(row => !sameId(row.id, p.categoryId));
  const sex = sexValue(p.sex), ageFrom = ageValue(p.ageFrom), ageTo = ageValue(p.ageTo), weight = asText(p.weightCategory).trim();
  if (command.type === 'event.category.create') {
    if (p.eventId == null || !weight || rows.some(row => sameId(row.id, localId))) return rows;
    return [...rows, { id: localId, eventId: p.eventId, discipline: 'sparring', name: asText(p.name).trim() || categoryName(sex, ageFrom, ageTo, weight),
      weightCategory: weight, sex, ageFrom, ageTo, pendingSync: true }];
  }
  if (command.type !== 'event.category.update') return rows;
  return rows.map(row => {
    if (!sameId(row.id, p.categoryId)) return row;
    const current = categoryOf(row);
    const next = { sex: 'sex' in p ? sex : current.sex, ageFrom: 'ageFrom' in p ? ageFrom : current.ageFrom, ageTo: 'ageTo' in p ? ageTo : current.ageTo,
      weight: 'weightCategory' in p ? weight || current.weight : current.weight };
    return { ...row, sex: next.sex, ageFrom: next.ageFrom, ageTo: next.ageTo, weightCategory: next.weight,
      name: categoryName(next.sex, next.ageFrom, next.ageTo, next.weight), pendingSync: true };
  });
}

/**
 * Owner decision (0.8.x): the age of a tournament CATEGORY is by birth year — the tournament's year (its first day)
 * minus the birth year; null when either is unknown. (Admission to масоги uses full years: sparringRules.)
 */
export function ageByBirthYear(birthDate: string, day: string): number | null {
  const birth = /^(\d{4})-\d{2}-\d{2}/.exec(birthDate); const at = /^(\d{4})-\d{2}-\d{2}/.exec(day);
  return birth && at ? Number(at[1]) - Number(birth[1]) : null;
}
/**
 * The category is for this athlete: the same sex (a category for both, or an athlete whose sex is unknown, always
 * fits) and the age by birth year within ageFrom..ageTo (unknown birth date or start: fits).
 */
export function categoryFits(category: Entity, athlete: Entity | undefined, event: Entity | undefined): boolean {
  if (!athlete) return true;
  const { sex, ageFrom, ageTo } = categoryOf(category);
  const athleteSex = sexOf(athlete);
  if (sex && athleteSex && sex !== athleteSex) return false;
  const age = ageByBirthYear(field(athlete, 'birthDate'), asText(event?.startsOn ?? event?.starts_on));
  if (age === null) return true;
  return (ageFrom === null || age >= ageFrom) && (ageTo === null || age <= ageTo);
}
