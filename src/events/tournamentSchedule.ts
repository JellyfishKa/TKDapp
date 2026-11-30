import { fioOf } from '../register/profileRules';
import { asText, Collections, Entity, entityName } from '../types';
import { categoryTitle } from './categoryRules';
import { applicationEntries, athleteClubIds, DISCIPLINE_LABELS, entryDisciplines, isDiscipline } from './entryRules';
import { categoryLine } from './protocolRules';

export type TournamentSlot = { id: string; label: string; category: string; day: string; mat: string; time: string };
export type TournamentAthlete = { id: string; name: string; qualifier?: string; slots: TournamentSlot[] };

const normalize = (value: string) => value.trim().toLocaleLowerCase('ru').replace(/ё/g, 'е');
const matNumber = (value: unknown) => asText(value).trim().replace(/^(?:доянг\s*)?(?:№\s*)?(\d+)$/i, '$1');
export const orderScheduleValues = (a: string, b: string) => a.localeCompare(b, 'ru', { numeric: true });

/** Read only entries visible in this event's synced application. Distinguish athletes by id, including namesakes. */
export function tournamentSchedule(collections: Collections, eventId: Entity['id']): TournamentAthlete[] {
  const profiles = new Map((collections.athletes || []).map(a => [asText(a.id), a]));
  const categories = new Map((collections.eventCategories || []).map(c => [asText(c.id), categoryTitle(c)]));
  const placements = new Map<string, Entity[]>();
  for (const row of collections.protocolPlacements || []) {
    const owner = row.eventId ?? row.event_id;
    if (owner != null && asText(owner) !== asText(eventId)) continue;
    const key = asText(row.entryId ?? row.entry_id);
    const group = placements.get(key) || [];
    group.push(row);
    placements.set(key, group);
  }
  const athletes = new Map<string, TournamentAthlete>();
  for (const entry of applicationEntries(collections, eventId)) {
    const id = asText(entry.athleteId ?? entry.athlete_id);
    if (!id) continue;
    const profile = profiles.get(id);
    const athlete = athletes.get(id) || { id, name: profile ? fioOf(profile) || entityName(profile) : `Спортсмен № ${id}`, slots: [] };
    const registered = entryDisciplines(collections, entry.id);
    const placed = new Set<string>();
    const fromProtocol = placements.get(asText(entry.id)) || [];
    const knownSlots = new Map<string, TournamentSlot>();
    for (const row of fromProtocol) {
      const code = asText(row.discipline);
      placed.add(code);
      const slot = {
        id: 'protocol:' + row.id, label: isDiscipline(code) ? DISCIPLINE_LABELS[code] : 'Дисциплина не указана',
        category: categoryLine(row), day: asText(row.day).trim(), mat: matNumber(row.mat),
        time: asText(row.startTime ?? row.start_time).trim(),
      };
      knownSlots.set(asText(row.id), slot);
      athlete.slots.push(slot);
    }
    for (const result of collections.performances || []) {
      const code = result.discipline;
      if (asText(result.entryId ?? result.entry_id) !== asText(entry.id) || !isDiscipline(code)) continue;
      placed.add(code);
      const item = registered.find(d => d.discipline === code);
      const entryCategory = categories.get(asText(item?.categoryId)) || item?.weightCategory || '';
      const category = asText(result.category).trim();
      const mat = matNumber(result.dojang);
      // Result recording also writes generic discipline/weight labels. They do not identify an extra heat.
      const generic = !category || [DISCIPLINE_LABELS[code], entryCategory, item?.weightCategory || ''].some(value => normalize(value) === normalize(category));
      const matches = fromProtocol.filter(row => {
        const existingMat = knownSlots.get(asText(row.id))!.mat;
        return row.discipline === code && (!mat || !existingMat || mat === existingMat) &&
          (generic || [asText(row.categoryTitle ?? row.category_title), categoryLine(row)].some(value => normalize(value) === normalize(category)));
      });
      if (matches.length === 1) {
        const slot = knownSlots.get(asText(matches[0].id))!;
        if (!slot.mat) slot.mat = mat;
        continue;
      }
      if (matches.length && !mat) continue;
      if (matches.length && matches.every(row => knownSlots.get(asText(row.id))!.mat === mat)) continue;
      athlete.slots.push({ id: 'result:' + result.id, label: DISCIPLINE_LABELS[code], category: generic ? entryCategory : category, day: '', mat, time: '' });
    }
    for (const item of registered) {
      if (placed.has(item.discipline)) continue;
      placed.add(item.discipline);
      athlete.slots.push({ id: `entry:${entry.id}:${item.discipline}`, label: DISCIPLINE_LABELS[item.discipline],
        category: categories.get(asText(item.categoryId)) || item.weightCategory, day: '', mat: '', time: '' });
    }
    athletes.set(id, athlete);
  }
  const rows = [...athletes.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru') || orderScheduleValues(a.id, b.id));
  const duplicateNames = new Map<string, TournamentAthlete[]>();
  for (const row of rows) {
    const key = normalize(row.name);
    const group = duplicateNames.get(key) || [];
    group.push(row);
    duplicateNames.set(key, group);
  }
  for (const group of duplicateNames.values()) {
    if (group.length < 2) continue;
    for (const row of group) {
      const profile = profiles.get(row.id);
      const year = asText(profile?.birthDate ?? profile?.birth_date).match(/^\d{4}/)?.[0];
      const clubIds = athleteClubIds(collections, row.id);
      const clubs = (collections.clubs || []).filter(c => clubIds.includes(asText(c.id))).map(entityName);
      row.qualifier = [year && `${year} г. р.`, ...clubs].filter(Boolean).join(' · ');
    }
    const qualifiers = group.map(row => row.qualifier);
    group.forEach((row, i) => {
      if (!row.qualifier || qualifiers.some((text, j) => j !== i && text === row.qualifier))
        row.qualifier = [row.qualifier, `№ ${row.id}`].filter(Boolean).join(' · ');
    });
  }
  return rows;
}

export function findTournamentAthletes(athletes: TournamentAthlete[], query: string, day: string, mat: string): TournamentAthlete[] {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  return athletes.flatMap(athlete => {
    const name = normalize(athlete.name);
    if (!terms.every(term => name.includes(term))) return [];
    if (!day && !mat) return [athlete];
    const slots = athlete.slots.filter(slot => (!day || slot.day === day) && (!mat || slot.mat === mat));
    return slots.length ? [{ ...athlete, slots }] : [];
  });
}
