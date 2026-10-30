import { Sex } from '../register/profileRules';
import { Entity, asText } from '../types';
import { isEventArchived } from '../archive';
import { categoryLine, venueLine } from './protocolRules';
import { FestivalPlace, Outcome, ResultRow, resultsOpen } from './resultRules';
import { federationDay } from './entryRules';

// «Результаты» after the tournament (0.8.x): once the last day is over (or the tournament is archived) the screen opens
// as a read-only summary — medals, participants, «Спортсмен · дисциплина · итог» by best result. Changing results
// then needs «Изменить результаты» → «Режим исправления» (commands carry correction: true, the server keeps a history).

const dayOf = (value: unknown) => /^\d{4}-\d{2}-\d{2}/.exec(asText(value))?.[0] || '';

/** The tournament is over: archived, or its last day (end date, else start date) is before today in the federation (Moscow). */
export function eventFinished(event: Entity | undefined, now: Date = new Date()): boolean {
  if (!event) return false;
  if (isEventArchived(event)) return true;
  const last = dayOf(event.endsOn ?? event.ends_on) || dayOf(event.startsOn ?? event.starts_on);
  return !!last && federationDay(now) > last;
}

/**
 * waiting — before the first day (list and categories only); marking — during the tournament (fast picker);
 * summary — after it (read-only table); correcting — after it, «Режим исправления» switched on (not for an archived one).
 */
export type ResultsMode = 'waiting' | 'marking' | 'summary' | 'correcting';
export function resultsMode(event: Entity | undefined, correcting: boolean, now: Date = new Date()): ResultsMode {
  if (eventFinished(event, now)) return correcting && !isEventArchived(event) && resultsOpen(event, now) ? 'correcting' : 'summary';
  return resultsOpen(event, now) ? 'marking' : 'waiting';
}
/** «Изменить результаты» is offered after the tournament unless it is archived (an archived one is read-only). */
export const canStartCorrection = (event: Entity | undefined, now: Date = new Date()) => eventFinished(event, now) && !isEventArchived(event) && resultsOpen(event, now);

/** Sort weight of a result: places first, then the deepest round reached, «участие», festival-only places, «не выступал», nothing. */
export function resultRank(outcome: Outcome | null, festivalPlace: FestivalPlace | null = null): number {
  if (outcome === '1' || outcome === '2' || outcome === '3') return Number(outcome);
  if (outcome === '1/4') return 5;
  if (outcome === '1/8') return 9;
  if (outcome === '1/16') return 17;
  if (outcome === '1/32') return 33;
  if (outcome === '1/64') return 65;
  if (outcome === 'participation') return 100;
  if (festivalPlace !== null && outcome === null) return 150 + festivalPlace;
  if (outcome === 'dns') return 200;
  return 300;
}

/** «1 место», «дошёл до 1/8», «участие», «не выступал», with the festival place first when there is one. */
export function summaryText(outcome: Outcome | null, festivalPlace: FestivalPlace | null, sex?: Sex | null): string {
  const female = sex === 'f';
  const main = outcome === null ? '' : outcome === '1' || outcome === '2' || outcome === '3' ? `${outcome} место`
    : outcome === 'participation' ? 'участие' : outcome === 'dns' ? (female ? 'не выступала' : 'не выступал') : `${female ? 'дошла' : 'дошёл'} до ${outcome}`;
  if (festivalPlace === null) return main || 'итог не отмечен';
  if (festivalPlace !== 1) return `фестиваль: ${festivalPlace} место`;
  return `фестиваль: 1 место → ${main || 'основная часть не отмечена'}`;
}

export type SummaryLine = { key: string; entryId: string; athleteId: string; name: string; clubId: string; discipline: string; label: string;
  outcome: Outcome | null; festivalPlace: FestivalPlace | null; text: string; rank: number; category: string; venue: string; pending: boolean };

/** One line per athlete and discipline, best result first (then by name, then by discipline order). */
export function summaryLines(rows: readonly ResultRow[]): SummaryLine[] {
  return rows.flatMap(row => row.lines.map((line, index) => {
    const placements = line.placements?.length ? line.placements : line.placement ? [line.placement] : [];
    const festivalPlace = line.festivalPlace ?? null;
    return {
      key: `${asText(row.entry.id)}:${line.discipline}`, entryId: asText(row.entry.id), athleteId: row.athleteId, name: row.name, clubId: row.clubId,
      discipline: line.discipline, label: line.label, outcome: line.outcome, festivalPlace, text: summaryText(line.outcome, festivalPlace, row.sex),
      rank: resultRank(line.outcome, festivalPlace) * 100 + index, category: placements.map(categoryLine).filter(Boolean).join('; '),
      venue: [...new Set(placements.map(venueLine).filter(Boolean))].join('; '), pending: line.result?.pendingSync === true,
    };
  })).sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, 'ru'));
}

/** Participants of the summary: athletes of the rows with at least one discipline. */
export const participantsCount = (rows: readonly ResultRow[]) => rows.filter(row => row.lines.length > 0).length;

/** A result command of «Режим исправления»: the same command with correction: true (the server writes it to the history). */
export function asCorrection<T extends { ok: boolean }>(draft: T): T {
  return draft.ok ? { ...draft, payload: { ...(draft as unknown as { payload: Record<string, unknown> }).payload, correction: true } } : draft;
}
