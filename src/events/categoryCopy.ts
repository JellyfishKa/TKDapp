import type { CommandDraft } from '../athletes/athleteForm';
import { field } from '../register/profileRules';
import { Collections, Entity, Role, asText, sameId } from '../types';
import { categoryFormOf, categoryRefusal, categoryTitle, eventCategories } from './categoryRules';
import { isLocalId } from './entryRules';

// 0.8.11: «Скопировать категории с другого турнира» — the масоги categories of an earlier competition become
// event.category.create commands for this one. The server answers an identical category as applied without a new row;
// here such a category is counted as «уже были» and not sent (the offline projection counts a queued copy too).

export type SkippedCategory = { title: string; reason: string };
const OTHER_DISCIPLINE = 'не масоги';
export type CopyPlan ={ ok: true; drafts: CommandDraft[]; existing: number; skipped: SkippedCategory[] } | { ok: false; error: string };

const UNIT = '(?:\\s*(?:лет|года|год))?';
const AGE_PATTERNS: Array<[RegExp, (a: number, b: number) => [number | null, number | null]]> = [
  [new RegExp(`^(\\d+)\\s*[-–—]\\s*(\\d+)${UNIT}$`, 'iu'), (a, b) => [a, b]],
  [new RegExp(`^до\\s*(\\d+)${UNIT}$`, 'iu'), a => [null, a]],
  [new RegExp(`^(\\d+)\\s*\\+${UNIT}$`, 'iu'), a => [a, null]],
  [new RegExp(`^от\\s*(\\d+)${UNIT}$`, 'iu'), a => [a, null]],
  [new RegExp(`^(\\d+)${UNIT}$`, 'iu'), a => [a, a]],
];

/**
 * The ages of a website category's free text: «12-13», «12–13 лет», «до 11», «18+», «от 16 лет», «12 лет»; empty — any
 * age. Anything else (birth years «2012–2013 г.р.», «юниоры», ages outside 3..99, «от» above «до») → null.
 */
export function parseAgeText(text: string): { ageFrom: number | null; ageTo: number | null } | null {
  const value = text.trim().replace(/\s+/g, ' ');
  if (!value) return { ageFrom: null, ageTo: null };
  for (const [pattern, ages] of AGE_PATTERNS) {
    const match = pattern.exec(value);
    if (!match) continue;
    const [ageFrom, ageTo] = ages(Number(match[1]), Number(match[2]));
    const valid = (age: number | null) => age === null || (age >= 3 && age <= 99);
    if (!valid(ageFrom) || !valid(ageTo) || (ageFrom !== null && ageTo !== null && ageTo < ageFrom)) return null;
    return { ageFrom, ageTo };
  }
  return null;
}

const eventIdOf = (row: Entity) => row.eventId ?? row.event_id;
const startsOn = (event: Entity) => asText(event.startsOn ?? event.starts_on);

/** Competitions to copy from: other, already sent ones with at least one category of any discipline; newest first. */
export function copySources(collections: Collections, eventId: unknown): Array<{ event: Entity; count: number }> {
  const counts = new Map<string, number>();
  for (const row of collections.eventCategories || []) counts.set(asText(eventIdOf(row)), (counts.get(asText(eventIdOf(row))) || 0) + 1);
  return (collections.events || [])
    .filter(event => asText(event.type) === 'competition' && !sameId(event.id, eventId) && !isLocalId(event.id) && counts.has(asText(event.id)))
    .sort((a, b) => startsOn(b).localeCompare(startsOn(a)) || Number(b.id) - Number(a.id))
    .map(event => ({ event, count: counts.get(asText(event.id))! }));
}

const idOrder = (row: Entity) => Number.isFinite(Number(row.id)) ? Number(row.id) : Number.MAX_SAFE_INTEGER;

/**
 * The commands that copy the source's масоги categories into `target`. Ages come from the row's columns when it has
 * any (app rows), otherwise from its free text (website rows). Rows that cannot become a category are listed in
 * `skipped`; the categories the target already has (also queued ones) are counted once each in `existing`.
 */
export function planCategoryCopy(collections: Collections, sourceEventId: unknown, target: Entity | undefined, role: Role | string): CopyPlan {
  const refused = categoryRefusal(role, target);
  if (refused) return { ok: false, error: refused };
  if (sameId(sourceEventId, target!.id)) return { ok: false, error: 'Выберите другой турнир.' };
  const keyOf = (weight: string, sex: string, ageFrom: string, ageTo: string) => [weight.replace(/\s+/g, ' '), sex, ageFrom, ageTo].join('|');
  const present = new Set(eventCategories(collections, target!.id).map(row => {
    const form = categoryFormOf(row);
    return keyOf(form.weightCategory, form.sex, form.ageFrom, form.ageTo);
  }));
  // Every category once: the first row of a key is sent or counted as «уже были», the next ones are duplicates.
  const seen = new Set<string>();
  const drafts: CommandDraft[] = []; const skipped: SkippedCategory[] = []; let existing = 0;
  const rows = (collections.eventCategories || []).filter(row => sameId(eventIdOf(row), sourceEventId)).sort((a, b) => idOrder(a) - idOrder(b));
  for (const row of rows) {
    const skip = (reason: string) => skipped.push({ title: categoryTitle(row), reason });
    const form = categoryFormOf(row);
    const weight = form.weightCategory.replace(/\s+/g, ' ');
    if (asText(row.discipline || 'sparring') !== 'sparring') { skip(OTHER_DISCIPLINE); continue; }
    if (!weight) { skip('нет весовой категории'); continue; }
    if (weight.length > 32) { skip('слишком длинная весовая категория'); continue; }
    const ageText = field(row, 'ageCategory');
    const structured = !!(form.sex || form.ageFrom || form.ageTo);
    const ages = structured
      ? { ageFrom: form.ageFrom ? Number(form.ageFrom) : null, ageTo: form.ageTo ? Number(form.ageTo) : null } : parseAgeText(ageText);
    if (!ages) { skip(`возраст не распознан: «${ageText}»`); continue; }
    const key = keyOf(weight, form.sex, asText(ages.ageFrom), asText(ages.ageTo));
    if (seen.has(key)) { skip('повторяет другую категорию'); continue; }
    seen.add(key);
    if (present.has(key)) { existing += 1; continue; }
    // The name of an app row matches its columns. A website row has no sex column, so its «Юноши…» may not match
    // what is copied — the server names such a category from the fields.
    const name = structured ? asText(row.name).trim() : '';
    drafts.push({ ok: true, type: 'event.category.create', payload: {
      eventId: target!.id, weightCategory: weight, sex: form.sex || null, ageFrom: ages.ageFrom, ageTo: ages.ageTo,
      ...(name.length >= 1 && name.length <= 255 ? { name } : {}),
    } });
  }
  return { ok: true, drafts, existing, skipped };
}

/** Before copying (the question) «Будет добавлено: 2. Уже есть: 1. Пропущено: 3.»; after it «Добавлено: 2. Уже были: 1. Пропущено: 3.» */
export function copySummary(plan: { drafts: unknown[]; existing: number; skipped: SkippedCategory[] }, when: 'planned' | 'done' = 'done'): string {
  const [added, existing] = when === 'planned' ? ['Будет добавлено', 'Уже есть'] : ['Добавлено', 'Уже были'];
  return `${added}: ${plan.drafts.length}. ${existing}: ${plan.existing}. Пропущено: ${plan.skipped.length}.`;
}

/** The skipped rows for the user: «Юниоры -60» — возраст не распознан: «юниоры», one per line; туль and the like in one last line. */
export function skippedLines(skipped: SkippedCategory[]): string {
  const others = skipped.filter(row => row.reason === OTHER_DISCIPLINE).length;
  return [
    ...skipped.filter(row => row.reason !== OTHER_DISCIPLINE).map(row => `«${row.title}» — ${row.reason}`),
    ...(others ? [`Других дисциплин (не масоги): ${others}`] : []),
  ].join('\n');
}
