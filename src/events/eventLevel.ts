import { Entity, asText } from '../types';
import { DISCIPLINES, DisciplineCode, isDiscipline } from './entryRules';

// Tournament level and festival stage (TKDsite migration 040), sent with event.update / event.create:
// `level` — one of EVENT_LEVELS or null (not set); `festivalDisciplines` — draw-sheet discipline codes that start with
// festival quartets (usually туль).

export const EVENT_LEVELS = ['championship', 'first', 'cup', 'interregional', 'republican', 'national', 'international', 'other'] as const;
export type EventLevel = typeof EVENT_LEVELS[number];
export const EVENT_LEVEL_LABELS: Record<EventLevel, string> = {
  championship: 'Чемпионат', first: 'Первенство', cup: 'Кубок', interregional: 'Межрегиональные', republican: 'Республиканские',
  national: 'Всероссийские', international: 'Международные', other: 'Другое',
};
export const isEventLevel = (value: unknown): value is EventLevel => (EVENT_LEVELS as readonly unknown[]).includes(value);

/** Level of a tournament, null when not set (or unknown to this app). */
export function eventLevelOf(event: Entity | undefined): EventLevel | null {
  const value = event?.level;
  return isEventLevel(value) ? value : null;
}
/** «Первенство»; '' when not set. */
export function eventLevelLabel(event: Entity | undefined): string {
  const level = eventLevelOf(event);
  return level ? EVENT_LEVEL_LABELS[level] : '';
}

/** Festival disciplines of a tournament in the sheet's order (a Postgres array as text «{tul,sparring}» is read too). */
export function festivalDisciplinesOf(event: Entity | undefined): DisciplineCode[] {
  const raw = event?.festivalDisciplines ?? event?.festival_disciplines;
  const list = Array.isArray(raw) ? raw.map(asText) : typeof raw === 'string' ? raw.replace(/^\{|\}$/g, '').split(',').map(item => item.trim()).filter(Boolean) : [];
  return DISCIPLINES.filter(code => list.includes(code) && isDiscipline(code));
}
export const hasFestival = (event: Entity | undefined, discipline: string) => (festivalDisciplinesOf(event) as string[]).includes(discipline);
