import { Collections, Command, Entity, Role, Staff, asText, entityName, sameId } from '../types';
import { Sex, fioOf, sexFromPatronymic, sexOf } from '../register/profileRules';
import { disciplineLabel } from '../ui/format';
import { DISCIPLINES, DISCIPLINE_LABELS, DisciplineCode, EntryCollections, applicationEntries, athleteClubIds, entryDisciplines, federationDay, isDiscipline, isLocalId } from './entryRules';
import { NO_CLUB } from './sendRules';
import { protocolPlacementsOf } from './protocolRules';
import { EVENT_ARCHIVED_TEXT, isEventArchived } from '../archive';
import { eventLevelLabel, hasFestival } from './eventLevel';

// Tournament results (0.7.0): one result per entry and discipline of the application — 1, 2, 3 place or «участие»
// (took part, no medal). Offline commands event.result.set {entryId, discipline, placing|null, note?} and
// event.result.clear {entryId, discipline}; the server (services/eventResults.js) applies the same rules.
// 0.8.4: `stage` — the round the athlete was knocked out in (1/64 … 1/4) or 'dns' («не выступал»); a place clears it.

/** Rounds of «Выбыл в:», largest first; 1/64 sits under «ещё». */
export const STAGES = ['1/4', '1/8', '1/16', '1/32', '1/64'] as const;
export type Stage = typeof STAGES[number];
export const MAIN_STAGES: readonly Stage[] = ['1/4', '1/8', '1/16', '1/32'];
export const isStage = (value: unknown): value is Stage => (STAGES as readonly unknown[]).includes(value);
/** Picker values: a place, the round of elimination, «участие» (no stage) and «не выступал» (stage 'dns'). */
export type Outcome = '1' | '2' | '3' | Stage | 'participation' | 'dns';
export const MEDAL_OUTCOMES = ['1', '2', '3'] as const;
export const MEDAL_ICONS: Record<'1' | '2' | '3', string> = { 1: '🥇', 2: '🥈', 3: '🥉' };

export type Medals = { gold: number; silver: number; bronze: number; participation: number };
export const NO_MEDALS: Medals = Object.freeze({ gold: 0, silver: 0, bronze: 0, participation: 0 });

const dayOf = (value: unknown) => /^\d{4}-\d{2}-\d{2}/.exec(asText(value))?.[0] || '';
const placingOf = (row: Entity | undefined): number | null => {
  const value = Number(row?.placing);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
};

/** Results are recorded from the tournament's first day on (competitions only); the day is the federation's (Moscow), as on the server. */
export function resultsOpen(event: Entity | undefined, now: Date = new Date()): boolean {
  const start = dayOf(event?.startsOn ?? event?.starts_on);
  return asText(event?.type) === 'competition' && !!start && federationDay(now) >= start;
}

/** «Сила удара» is a strike, not a bracket: no «Выбыл в 1/4…» for it (a place, «участие» and «не выступал» only). */
export const offersStages = (discipline: string): boolean => discipline !== 'power' && discipline !== 'team_power';

/** The hint «Места записываются в «Результатах» после начала» is for the days before the start only. */
export const placesHintVisible = (event: Entity | undefined, now: Date = new Date()): boolean => !resultsOpen(event, now);

/** Result row of one entry and discipline (the oldest row when an older client stored several). */
export function resultOf(collections: Collections, entryId: unknown, discipline: string): Entity | undefined {
  return (collections.performances || []).filter(row => sameId(row.entryId ?? row.entry_id, entryId) && asText(row.discipline) === discipline)
    .sort((a, b) => Number(isLocalId(a.id)) - Number(isLocalId(b.id)) || Number(a.id) - Number(b.id))[0];
}

// ---- festival stage (TKDsite migration 040) ----
// A discipline with a festival stage is recorded in two steps: «Фестиваль (четвёрка)» place 1/2/3 (two athletes can
// share 3; every participant gets a festival medal), and only the 1st place goes on to «Основная часть», where the
// outcomes above apply. Stored on the same result row: `festivalPlace` and `mainRecorded` (false = no main outcome).
export const FESTIVAL_PLACES = [1, 2, 3] as const;
export type FestivalPlace = typeof FESTIVAL_PLACES[number];
export type FestivalMedals = { gold: number; silver: number; bronze: number };
export const NO_FESTIVAL_MEDALS: FestivalMedals = Object.freeze({ gold: 0, silver: 0, bronze: 0 });

/** Festival place of a stored result, null without one. */
export function festivalPlaceOf(row: Entity | undefined): FestivalPlace | null {
  const raw = row?.festivalPlace ?? row?.festival_place;
  const value = Number(raw);
  return raw != null && raw !== '' && (FESTIVAL_PLACES as readonly number[]).includes(value) ? value as FestivalPlace : null;
}
/** false when the result has no main-part outcome (festival 2/3, or festival 1 not marked yet). */
export function hasMainOutcome(row: Entity | undefined): boolean {
  if (!row) return false;
  // A row with main-part data (a place or a stage) is a main result whatever its flag says (as on the server).
  if ((row.placing != null && row.placing !== '') || (row.stage != null && row.stage !== '')) return true;
  return (row.mainRecorded ?? row.main_recorded) !== false && festivalPlaceOf(row) !== 2 && festivalPlaceOf(row) !== 3;
}
/** Festival medals of the results (counted apart from the championship medals). */
export function countFestivalMedals(results: readonly Entity[]): FestivalMedals {
  const medals = { ...NO_FESTIVAL_MEDALS };
  for (const row of results) {
    const place = festivalPlaceOf(row);
    if (place) medals[place === 1 ? 'gold' : place === 2 ? 'silver' : 'bronze'] += 1;
  }
  return medals;
}
export const festivalTotal = (medals: FestivalMedals) => medals.gold + medals.silver + medals.bronze;
export function festivalMedalLine(medals: FestivalMedals): string {
  return `Фестиваль: золото ${medals.gold} · серебро ${medals.silver} · бронза ${medals.bronze}`;
}

/** Picker value of a stored result: a place 1/2/3, the stage, «участие» (no place or a lower place), null when nothing is recorded. */
export function outcomeOf(row: Entity | undefined): Outcome | null {
  if (!row) return null;
  // Migration 040: a festival result without a main-part outcome has no outcome of the main picker.
  if (!hasMainOutcome(row)) return null;
  const placing = placingOf(row);
  if (placing === 1 || placing === 2 || placing === 3) return String(placing) as Outcome;
  const stage = asText(row.stage);
  return stage === 'dns' || isStage(stage) ? stage : 'participation';
}

/** The outcome as a sentence: «3 место», «Выбыл в 1/8», «Участие», «Не выступал» (feminine forms for 'f'). */
export function outcomeLabel(outcome: Outcome, sex?: Sex | null): string {
  const female = sex === 'f';
  if (outcome === '1' || outcome === '2' || outcome === '3') return `${outcome} место`;
  if (outcome === 'participation') return 'Участие';
  if (outcome === 'dns') return female ? 'Не выступала' : 'Не выступал';
  return `${female ? 'Выбыла' : 'Выбыл'} в ${outcome}`;
}

export function placeLabel(row: Entity | undefined, sex?: Sex | null): string {
  // Migration 040: «Фестиваль: 2 место», «Фестиваль: 1 место · Основная часть: 3 место».
  const festival = festivalPlaceOf(row);
  if (festival !== null) {
    const main = outcomeOf(row);
    return `Фестиваль: ${festival} место${main ? ` · Основная часть: ${outcomeLabel(main, sex)}` : ''}`;
  }
  return outcomeLabel(outcomeOf(row) ?? 'participation', sex);
}

/** Server payload of an outcome: a place clears the stage; «участие» = no place and no stage. */
export function outcomePayload(outcome: Outcome): { placing: 1 | 2 | 3 | null; stage: Stage | 'dns' | null } {
  if (outcome === '1' || outcome === '2' || outcome === '3') return { placing: Number(outcome) as 1 | 2 | 3, stage: null };
  return { placing: null, stage: outcome === 'participation' ? null : outcome };
}

export function medalOf(placing: unknown): keyof Medals {
  const value = Number(placing);
  return value === 1 ? 'gold' : value === 2 ? 'silver' : value === 3 ? 'bronze' : 'participation';
}

/**
 * Counts every recorded result once: a medal for 1/2/3, «участие» otherwise; «не выступал» is not counted. Migration 040:
 * festival 2/3 counts as «участие», festival 1 waiting for its main part is not counted; festival medals: countFestivalMedals.
 */
export function countMedals(results: readonly Entity[]): Medals {
  const medals = { ...NO_MEDALS };
  for (const row of results) {
    if (hasMainOutcome(row)) { if (outcomeOf(row) !== 'dns') medals[medalOf(row.placing)] += 1; }
    // Owner decision (0.8.x): festival 2nd / 3rd place is «участие» of the championship too; festival 1 waiting counts nowhere.
    else if (festivalPlaceOf(row) === 2 || festivalPlaceOf(row) === 3) medals.participation += 1;
  }
  return medals;
}

export type ResultLine = { discipline: DisciplineCode; label: string; result?: Entity; outcome: Outcome | null;
  /** Migration 040: the tournament has a festival stage in this discipline (or the result has a festival place). */
  festival?: boolean;
  festivalPlace?: FestivalPlace | null;
  /** The line has its final result: an outcome, or a festival place 2/3 (they do not go on to the main part). */
  done?: boolean;
  /** 0.8.4: the athlete's category from the organizer's protocol (`protocolPlacements`), when uploaded. */
  placement?: Entity;
  /** Every protocol category of the discipline (a preliminary group and the final are separate categories). */
  placements?: Entity[] };
export type ResultRow = { entry: Entity; athleteId: string; name: string; sex: Sex | null; clubId: string; lines: ResultLine[]; results: Entity[]; pending: boolean;
  /** Lines with an outcome; `done` = every line has one (rows without disciplines are never «to mark»). */
  marked: number; done: boolean };

/**
 * Entries of «Результатов»: the same as «Участники» on the tournament card (verified, and paid when the tournament takes
 * payment) plus any entry that already has a recorded place or outcome, so a recorded result never disappears.
 */
export function resultEntries(collections: EntryCollections, eventId: unknown): Entity[] {
  const event = (collections.events || []).find(row => sameId(row.id, eventId));
  const charges = collections.charges || [];
  const recorded = new Set((collections.performances || []).map(row => asText(row.entryId ?? row.entry_id)));
  return applicationEntries(collections, eventId).filter(entry => {
    if (recorded.has(asText(entry.id))) return true;
    if (asText(entry.status) !== 'verified') return false;
    if (event?.paymentRequired !== true) return true;
    const open = charges.filter(charge => sameId(charge.eventEntryId ?? charge.event_entry_id, entry.id) && asText(charge.status) === 'open');
    return open.length > 0 && open.every(charge => Number(charge.paidKopecks ?? charge.paid_kopecks ?? 0) >= Number(charge.amountKopecks ?? charge.amount_kopecks ?? 0));
  });
}

/** Entries of the tournament on the phone (already the staff member's scope) with their disciplines and results, by name. */
export function resultRows(collections: EntryCollections, eventId: unknown): ResultRow[] {
  const event = (collections.events || []).find(row => sameId(row.id, eventId));
  return resultEntries(collections, eventId).map(entry => {
    const athleteId = entry.athleteId ?? entry.athlete_id;
    const athlete = (collections.athletes || []).find(row => sameId(row.id, athleteId));
    const registered = entryDisciplines(collections, entry.id).map(item => item.discipline);
    // A result of a discipline that was later removed from the application still shows (and can be cleared).
    const recorded = (collections.performances || []).filter(row => sameId(row.entryId ?? row.entry_id, entry.id) && isDiscipline(row.discipline))
      .map(row => row.discipline as DisciplineCode);
    const codes = DISCIPLINES.filter(code => registered.includes(code) || recorded.includes(code));
    const lines = codes.map(discipline => {
      const result = resultOf(collections, entry.id, discipline);
      const placements = protocolPlacementsOf(collections, entry.id, discipline);
      const festivalPlace = festivalPlaceOf(result);
      const outcome = outcomeOf(result);
      return { discipline, label: DISCIPLINE_LABELS[discipline], result, outcome, placement: placements[0], placements,
        festival: hasFestival(event, discipline) || festivalPlace !== null, festivalPlace,
        done: outcome !== null || festivalPlace === 2 || festivalPlace === 3 };
    });
    const results = lines.flatMap(line => line.result ? [line.result] : []);
    return {
      entry, athleteId: asText(athleteId), name: athlete ? fioOf(athlete) || entityName(athlete) : `Спортсмен № ${asText(athleteId)}`,
      sex: athlete ? sexOf(athlete) ?? sexFromPatronymic(asText(athlete.patronymic)) : null,
      clubId: athleteClubIds(collections, athleteId)[0] || NO_CLUB, lines, results,
      pending: results.some(row => row.pendingSync === true),
      marked: lines.filter(line => line.done).length, done: lines.length > 0 && lines.every(line => line.done),
    };
  }).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

/**
 * Athletes of the coach's groups («Мои спортсмены»): the groups granted to the staff member (profile `groupIds` and
 * `staffGrants`, as entryCandidates does) with an active membership.
 */
export function myAthleteIds(collections: Collections, staff: Pick<Staff, 'groupIds'> & { id?: unknown }): Set<string> {
  const groups = new Set([
    ...(staff.groupIds || []).map(asText),
    ...(collections.staffGrants || []).filter(grant => staff.id != null && sameId(grant.staffId ?? grant.staff_id, staff.id) && (grant.groupId ?? grant.group_id) != null)
      .map(grant => asText(grant.groupId ?? grant.group_id)),
  ]);
  const ids = new Set<string>();
  for (const membership of collections.memberships || []) {
    if (membership.active !== false && groups.has(asText(membership.groupId ?? membership.group_id))) {
      ids.add(asText(membership.athleteId ?? membership.athlete_id));
    }
  }
  return ids;
}

export type ResultsScope = 'mine' | 'all';
/** «Мои / Все»: only the coach's athletes for 'mine'. */
export function scopeRows(rows: readonly ResultRow[], scope: ResultsScope, mine: ReadonlySet<string>): ResultRow[] {
  return scope === 'all' ? [...rows] : rows.filter(row => mine.has(row.athleteId));
}

/**
 * Marking order: athletes still to mark first, then by name. `doneOf` lets the screen keep the order it opened
 * with, so a card does not jump away from under the finger right after a tap.
 */
export function sortForMarking(rows: readonly ResultRow[], doneOf: (row: ResultRow) => boolean = row => row.done): ResultRow[] {
  const todo = (row: ResultRow) => row.lines.length > 0 && !doneOf(row);
  return [...rows].sort((a, b) => Number(todo(b)) - Number(todo(a)) || a.name.localeCompare(b.name, 'ru'));
}

/** «Отмечено 5 из 15»: athletes with every discipline marked, of those with disciplines. */
export function markingProgress(rows: readonly ResultRow[]): { marked: number; total: number; text: string } {
  const counted = rows.filter(row => row.lines.length > 0);
  const marked = counted.filter(row => row.done).length;
  return { marked, total: counted.length, text: `Отмечено ${marked} из ${counted.length}` };
}

export function totalMedals(rows: readonly ResultRow[]): Medals {
  return countMedals(rows.flatMap(row => row.results));
}

export type ClubMedals = Medals & { clubId: string; name: string; festival: FestivalMedals };
/**
 * Per-club medal table («Золото / Серебро / Бронза / Участие») of the rows: the athlete's first club (as in the
 * server's workbook); clubs by gold, silver, bronze, then name; athletes without a club last; clubs without results left out.
 */
export function clubMedalTable(collections: Collections, rows: readonly ResultRow[]): ClubMedals[] {
  const clubs = new Map<string, ClubMedals>();
  for (const row of rows) {
    if (!row.results.length) continue;
    const club = row.clubId === NO_CLUB ? undefined : (collections.clubs || []).find(item => sameId(item.id, row.clubId));
    const line = clubs.get(row.clubId) || { clubId: row.clubId, name: row.clubId === NO_CLUB ? 'Без клуба' : club ? entityName(club) : `Клуб № ${row.clubId}`, ...NO_MEDALS, festival: { ...NO_FESTIVAL_MEDALS } };
    const medals = countMedals(row.results);
    line.gold += medals.gold; line.silver += medals.silver; line.bronze += medals.bronze; line.participation += medals.participation;
    const festival = countFestivalMedals(row.results);
    line.festival = { gold: line.festival.gold + festival.gold, silver: line.festival.silver + festival.silver, bronze: line.festival.bronze + festival.bronze };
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
 * The command for a tap on the picker: the chosen outcome (placing + stage); a tap on the outcome already chosen
 * clears the result. Refused before the tournament's first day, for an entry not yet sent to the server and
 * for a discipline the entry is not registered in.
 */
export function buildResultCommand(collections: EntryCollections, entry: Entity, discipline: string, outcome: Outcome, context: { role: Role | string; event?: Entity; now?: Date }): ResultDraft {
  if (!resultsOpen(context.event, context.now)) return { ok: false, error: 'Результаты можно записать с первого дня турнира.' };
  // 0.8.5: an archived tournament is read-only (the server closes its results).
  if (isEventArchived(context.event)) return { ok: false, error: EVENT_ARCHIVED_TEXT };
  if (isLocalId(entry.id)) return { ok: false, error: 'Заявка ещё не отправлена на сервер. Дождитесь отправки и повторите.' };
  if (!isDiscipline(discipline)) return { ok: false, error: 'Неизвестная дисциплина.' };
  if (!offersStages(discipline) && isStage(outcome)) return { ok: false, error: 'Для силы удара этап выбывания не отмечается: отметьте место или «участие».' };
  const current = resultOf(collections, entry.id, discipline);
  const registered = entryDisciplines(collections, entry.id).some(item => item.discipline === discipline);
  const entryId = entry.id;
  // Migration 040: the main part of a festival discipline belongs to the festival winner; un-picking it keeps the festival place.
  const festival = festivalPlaceOf(current);
  if (festival === 2 || festival === 3) return { ok: false, error: 'В фестивале 2–3 место: в основную часть спортсмен не выходил.' };
  if (festival === 1) {
    if (outcomeOf(current) === outcome) return { ok: true, type: 'event.result.set', payload: { entryId, discipline, festivalPlace: 1, main: false, placing: null, stage: null } };
    if (!registered) return { ok: false, error: 'Спортсмен не заявлен в этой дисциплине.' };
    return { ok: true, type: 'event.result.set', payload: { entryId, discipline, festivalPlace: 1, ...outcomePayload(outcome) } };
  }
  if (current && outcomeOf(current) === outcome) return { ok: true, type: 'event.result.clear', payload: { entryId, discipline } };
  if (!registered) return { ok: false, error: 'Спортсмен не заявлен в этой дисциплине.' };
  return { ok: true, type: 'event.result.set', payload: { entryId, discipline, ...outcomePayload(outcome) } };
}

/**
 * Migration 040 «Фестиваль (четвёрка)»: a tap on festival place 1/2/3. 2 and 3 end the athlete's tournament in the
 * discipline (no main part); 1 waits for the main-part outcome (main: false). A tap on the place already chosen clears
 * the whole result. Same refusals as buildResultCommand, plus a discipline without a festival stage.
 */
export function buildFestivalCommand(collections: EntryCollections, entry: Entity, discipline: string, place: FestivalPlace, context: { role: Role | string; event?: Entity; now?: Date }): ResultDraft {
  if (!resultsOpen(context.event, context.now)) return { ok: false, error: 'Результаты можно записать с первого дня турнира.' };
  if (isEventArchived(context.event)) return { ok: false, error: EVENT_ARCHIVED_TEXT };
  if (isLocalId(entry.id)) return { ok: false, error: 'Заявка ещё не отправлена на сервер. Дождитесь отправки и повторите.' };
  if (!isDiscipline(discipline)) return { ok: false, error: 'Неизвестная дисциплина.' };
  if (!(FESTIVAL_PLACES as readonly number[]).includes(place)) return { ok: false, error: 'Место в фестивале — 1, 2 или 3.' };
  const current = resultOf(collections, entry.id, discipline);
  const entryId = entry.id;
  if (current && festivalPlaceOf(current) === place) return { ok: true, type: 'event.result.clear', payload: { entryId, discipline } };
  if (!hasFestival(context.event, discipline)) return { ok: false, error: 'В этой дисциплине турнира нет фестиваля.' };
  if (!entryDisciplines(collections, entry.id).some(item => item.discipline === discipline)) return { ok: false, error: 'Спортсмен не заявлен в этой дисциплине.' };
  return { ok: true, type: 'event.result.set', payload: { entryId, discipline, festivalPlace: place, main: false, placing: null, stage: null } };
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
  // Migration 040 (as the server): an absent festivalPlace keeps the stored one; festival 2/3 or main: false = no main outcome.
  const sent = command.payload.festivalPlace;
  const festivalPlace = sent === undefined ? festivalPlaceOf(existing) : sent === null || sent === '' ? null : Number(sent);
  const mainRecorded = command.payload.main !== false && festivalPlace !== 2 && festivalPlace !== 3;
  const placing = !mainRecorded || command.payload.placing == null || command.payload.placing === '' ? null : Number(command.payload.placing);
  // A place clears the stage (as on the server); an unknown stage shows as «участие».
  const stage = mainRecorded && placing === null && (command.payload.stage === 'dns' || isStage(command.payload.stage)) ? command.payload.stage : null;
  const note = 'note' in command.payload ? { resultNote: command.payload.note === '' ? null : command.payload.note ?? null } : {};
  const row: Entity = {
    ...existing, id: existing?.id ?? `local:${command.id}`, entryId, discipline, placing, stage, festivalPlace, mainRecorded,
    eventId: existing?.eventId ?? entry?.eventId ?? entry?.event_id ?? null, athleteId: existing?.athleteId ?? entry?.athleteId ?? entry?.athlete_id ?? null,
    ...note, version: existing?.version ?? 0, pendingSync: true,
  };
  return { ...collections, performances: existing ? rows.map(item => item === existing ? row : item) : [...rows, row] };
}

export type AthleteResult = { key: string; eventTitle: string; startsOn: string; code: string; discipline: string; place: string; medal: keyof Medals; note: string; pending: boolean;
  /** Migration 040: level of the tournament («Первенство»; '' when not set) and the festival place (counted apart). */
  level?: string; festivalPlace?: FestivalPlace | null };
/** «Результаты турниров» of the athlete card: every recorded result, latest tournament first. */
export function athleteResults(collections: Collections, athleteId: unknown): AthleteResult[] {
  const athlete = (collections.athletes || []).find(row => sameId(row.id, athleteId));
  const sex = athlete ? sexOf(athlete) ?? sexFromPatronymic(asText(athlete.patronymic)) : null;
  const entries = (collections.eventEntries || []).filter(entry => sameId(entry.athleteId ?? entry.athlete_id, athleteId));
  return entries.flatMap(entry => {
    const eventId = entry.eventId ?? entry.event_id;
    const event = (collections.events || []).find(row => sameId(row.id, eventId));
    return (collections.performances || []).filter(row => sameId(row.entryId ?? row.entry_id, entry.id)).map(row => ({
      key: asText(row.id), eventTitle: event ? entityName(event) : `Турнир № ${asText(eventId)}`,
      startsOn: dayOf(event?.startsOn ?? event?.starts_on), code: asText(row.discipline),
      discipline: isDiscipline(row.discipline) ? DISCIPLINE_LABELS[row.discipline] : disciplineLabel(row.discipline),
      place: placeLabel(row, sex), medal: medalOf(row.placing), note: asText(row.resultNote ?? row.result_note).trim(), pending: row.pendingSync === true,
      level: eventLevelLabel(event), festivalPlace: festivalPlaceOf(row),
    }));
  }).sort((a, b) => b.startsOn.localeCompare(a.startsOn) || a.eventTitle.localeCompare(b.eventTitle, 'ru')
    || order(a.code) - order(b.code));
}
const order = (code: string) => { const index = (DISCIPLINES as readonly string[]).indexOf(code); return index < 0 ? DISCIPLINES.length : index; };

export const resultsPath = (eventId: unknown) => `/api/mobile/events/${encodeURIComponent(asText(eventId))}/results.xlsx`;
