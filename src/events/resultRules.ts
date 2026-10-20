import { Collections, Command, Entity, Role, asText, entityName, sameId } from '../types';
import { fioOf } from '../register/profileRules';
import { disciplineLabel } from '../ui/format';
import { DISCIPLINES, DISCIPLINE_LABELS, DisciplineCode, EntryCollections, applicationEntries, athleteClubIds, entryDisciplines, isDiscipline, isLocalId } from './entryRules';
import { NO_CLUB } from './sendRules';

// Tournament results (0.7.0): one result per entry and discipline of the application — 1, 2, 3 place or «участие»
// (took part, no medal). Offline commands event.result.set {entryId, discipline, placing|null, note?} and
// event.result.clear {entryId, discipline}; the server (services/eventResults.js) applies the same rules.

/** Picker values: 1/2/3 = place, 0 = «участие» (placing null on the server). */
export const PLACES = [1, 2, 3, 0] as const;
export type Place = typeof PLACES[number];
export const PLACE_LABELS: Record<Place, string> = { 1: '1 место', 2: '2 место', 3: '3 место', 0: 'Участие' };

export type Medals = { gold: number; silver: number; bronze: number; participation: number };
export const NO_MEDALS: Medals = Object.freeze({ gold: 0, silver: 0, bronze: 0, participation: 0 });

const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayOf = (value: unknown) => /^\d{4}-\d{2}-\d{2}/.exec(asText(value))?.[0] || '';
const placingOf = (row: Entity | undefined): number | null => {
  const value = Number(row?.placing);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
};

/** Results are recorded from the tournament's first day on (competitions only). */
export function resultsOpen(event: Entity | undefined, now: Date = new Date()): boolean {
  const start = dayOf(event?.startsOn ?? event?.starts_on);
  return asText(event?.type) === 'competition' && !!start && localDay(now) >= start;
}

/** Result row of one entry and discipline (the oldest row when an older client stored several). */
export function resultOf(collections: Collections, entryId: unknown, discipline: string): Entity | undefined {
  return (collections.performances || []).filter(row => sameId(row.entryId ?? row.entry_id, entryId) && asText(row.discipline) === discipline)
    .sort((a, b) => Number(isLocalId(a.id)) - Number(isLocalId(b.id)) || Number(a.id) - Number(b.id))[0];
}

/** Picker value of a stored result: 1/2/3, 0 for «участие» (no place or a lower place), null when nothing is recorded. */
export function placeOf(row: Entity | undefined): Place | null {
  if (!row) return null;
  const placing = placingOf(row);
  return placing === 1 || placing === 2 || placing === 3 ? placing : 0;
}

export function placeLabel(row: Entity | undefined): string {
  const placing = placingOf(row);
  return placing ? `${placing} место` : 'Участие';
}

export function medalOf(placing: unknown): keyof Medals {
  const value = Number(placing);
  return value === 1 ? 'gold' : value === 2 ? 'silver' : value === 3 ? 'bronze' : 'participation';
}

/** Counts every recorded result once: a medal for 1/2/3, «участие» otherwise. */
export function countMedals(results: readonly Entity[]): Medals {
  const medals = { ...NO_MEDALS };
  for (const row of results) medals[medalOf(row.placing)] += 1;
  return medals;
}

export type ResultLine = { discipline: DisciplineCode; label: string; result?: Entity; place: Place | null };
export type ResultRow = { entry: Entity; name: string; clubId: string; lines: ResultLine[]; results: Entity[]; pending: boolean };

/** Entries of the tournament on the phone (already the staff member's scope) with their disciplines and results, by name. */
export function resultRows(collections: EntryCollections, eventId: unknown): ResultRow[] {
  return applicationEntries(collections, eventId).map(entry => {
    const athleteId = entry.athleteId ?? entry.athlete_id;
    const athlete = (collections.athletes || []).find(row => sameId(row.id, athleteId));
    const registered = entryDisciplines(collections, entry.id).map(item => item.discipline);
    // A result of a discipline that was later removed from the application still shows (and can be cleared).
    const recorded = (collections.performances || []).filter(row => sameId(row.entryId ?? row.entry_id, entry.id) && isDiscipline(row.discipline))
      .map(row => row.discipline as DisciplineCode);
    const codes = DISCIPLINES.filter(code => registered.includes(code) || recorded.includes(code));
    const lines = codes.map(discipline => {
      const result = resultOf(collections, entry.id, discipline);
      return { discipline, label: DISCIPLINE_LABELS[discipline], result, place: placeOf(result) };
    });
    const results = lines.flatMap(line => line.result ? [line.result] : []);
    return {
      entry, name: athlete ? fioOf(athlete) || entityName(athlete) : `Спортсмен № ${asText(athleteId)}`,
      clubId: athleteClubIds(collections, athleteId)[0] || NO_CLUB, lines, results,
      pending: results.some(row => row.pendingSync === true),
    };
  }).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

export function totalMedals(rows: readonly ResultRow[]): Medals {
  return countMedals(rows.flatMap(row => row.results));
}

export type ClubMedals = Medals & { clubId: string; name: string };
/**
 * Per-club medal table («Золото / Серебро / Бронза / Участие») of the rows: the athlete's first club (as in the
 * server's workbook); clubs by gold, silver, bronze, then name; athletes without a club last; clubs without results left out.
 */
export function clubMedalTable(collections: Collections, rows: readonly ResultRow[]): ClubMedals[] {
  const clubs = new Map<string, ClubMedals>();
  for (const row of rows) {
    if (!row.results.length) continue;
    const club = row.clubId === NO_CLUB ? undefined : (collections.clubs || []).find(item => sameId(item.id, row.clubId));
    const line = clubs.get(row.clubId) || { clubId: row.clubId, name: row.clubId === NO_CLUB ? 'Без клуба' : club ? entityName(club) : `Клуб № ${row.clubId}`, ...NO_MEDALS };
    const medals = countMedals(row.results);
    line.gold += medals.gold; line.silver += medals.silver; line.bronze += medals.bronze; line.participation += medals.participation;
    clubs.set(row.clubId, line);
  }
  return [...clubs.values()].sort((a, b) => Number(a.clubId === NO_CLUB) - Number(b.clubId === NO_CLUB)
    || b.gold - a.gold || b.silver - a.silver || b.bronze - a.bronze || a.name.localeCompare(b.name, 'ru'));
}

export function medalLine(medals: Medals): string {
  return `Золото ${medals.gold} · Серебро ${medals.silver} · Бронза ${medals.bronze} · Участие ${medals.participation}`;
}

export type ResultDraft = { ok: true; type: 'event.result.set' | 'event.result.clear'; payload: Record<string, unknown> } | { ok: false; error: string };
/**
 * The command for a tap on the picker: the chosen place (0 = «участие», placing null); a tap on the place already
 * chosen clears the result. Refused before the tournament's first day, for an entry not yet sent to the server and
 * for a discipline the entry is not registered in.
 */
export function buildResultCommand(collections: EntryCollections, entry: Entity, discipline: string, place: Place, context: { role: Role | string; event?: Entity; now?: Date }): ResultDraft {
  if (!resultsOpen(context.event, context.now)) return { ok: false, error: 'Результаты можно записать с первого дня турнира.' };
  if (isLocalId(entry.id)) return { ok: false, error: 'Заявка ещё не отправлена на сервер. Дождитесь отправки и повторите.' };
  if (!isDiscipline(discipline)) return { ok: false, error: 'Неизвестная дисциплина.' };
  const current = resultOf(collections, entry.id, discipline);
  const registered = entryDisciplines(collections, entry.id).some(item => item.discipline === discipline);
  const entryId = entry.id;
  if (current && placeOf(current) === place) return { ok: true, type: 'event.result.clear', payload: { entryId, discipline } };
  if (!registered) return { ok: false, error: 'Спортсмен не заявлен в этой дисциплине.' };
  return { ok: true, type: 'event.result.set', payload: { entryId, discipline, placing: place === 0 ? null : place } };
}

/**
 * Offline projection of event.result.set / event.result.clear into `performances`: the result shows at once on the
 * results screen and in the athlete card; the server's row replaces it after sync.
 */
export function projectResult(collections: Collections, command: Command): Collections {
  const { entryId, discipline } = command.payload;
  if (entryId == null || !isDiscipline(discipline)) return collections;
  const rows = collections.performances || [];
  const same = (row: Entity) => sameId(row.entryId ?? row.entry_id, entryId) && asText(row.discipline) === discipline;
  if (command.type === 'event.result.clear') return { ...collections, performances: rows.filter(row => !same(row)) };
  const existing = resultOf(collections, entryId, discipline);
  const entry = (collections.eventEntries || []).find(row => sameId(row.id, entryId));
  const placing = command.payload.placing == null || command.payload.placing === '' ? null : Number(command.payload.placing);
  const note = 'note' in command.payload ? { resultNote: command.payload.note === '' ? null : command.payload.note ?? null } : {};
  const row: Entity = {
    ...existing, id: existing?.id ?? `local:${command.id}`, entryId, discipline, placing,
    eventId: existing?.eventId ?? entry?.eventId ?? entry?.event_id ?? null, athleteId: existing?.athleteId ?? entry?.athleteId ?? entry?.athlete_id ?? null,
    ...note, version: existing?.version ?? 0, pendingSync: true,
  };
  return { ...collections, performances: existing ? rows.map(item => item === existing ? row : item) : [...rows, row] };
}

export type AthleteResult = { key: string; eventTitle: string; startsOn: string; code: string; discipline: string; place: string; medal: keyof Medals; note: string; pending: boolean };
/** «Результаты турниров» of the athlete card: every recorded result, latest tournament first. */
export function athleteResults(collections: Collections, athleteId: unknown): AthleteResult[] {
  const entries = (collections.eventEntries || []).filter(entry => sameId(entry.athleteId ?? entry.athlete_id, athleteId));
  return entries.flatMap(entry => {
    const eventId = entry.eventId ?? entry.event_id;
    const event = (collections.events || []).find(row => sameId(row.id, eventId));
    return (collections.performances || []).filter(row => sameId(row.entryId ?? row.entry_id, entry.id)).map(row => ({
      key: asText(row.id), eventTitle: event ? entityName(event) : `Турнир № ${asText(eventId)}`,
      startsOn: dayOf(event?.startsOn ?? event?.starts_on), code: asText(row.discipline),
      discipline: isDiscipline(row.discipline) ? DISCIPLINE_LABELS[row.discipline] : disciplineLabel(row.discipline),
      place: placeLabel(row), medal: medalOf(row.placing), note: asText(row.resultNote ?? row.result_note).trim(), pending: row.pendingSync === true,
    }));
  }).sort((a, b) => b.startsOn.localeCompare(a.startsOn) || a.eventTitle.localeCompare(b.eventTitle, 'ru')
    || order(a.code) - order(b.code));
}
const order = (code: string) => { const index = (DISCIPLINES as readonly string[]).indexOf(code); return index < 0 ? DISCIPLINES.length : index; };

export const resultsPath = (eventId: unknown) => `/api/mobile/events/${encodeURIComponent(asText(eventId))}/results.xlsx`;
