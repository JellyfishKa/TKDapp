import { Collections, Entity, Role, sameId } from '../types';
import { trainingAthletes } from '../training';
import { athleteStatus } from './athleteStats';
import { PendingAthlete, nameMatches } from './placement';

// 0.9.1 «Спортсмены» (spec 2026-11-12-091 §6): the list with filters that really filter. Group distribution is
// its own screen (DistributionScreen); this file holds the pure rules so they are tested without React Native.

/** Ids are '' for «Все». `unassigned` = «Без группы» (editors only), `inactive` = «Не занимаются» (only them). */
export type ListFilters = { search: string; clubId: string; pointId: string; groupId: string; unassigned: boolean; inactive: boolean };

/**
 * Athletes of the «Спортсмены» list. A chosen group lists only its members (any role). A hall or club lists only
 * athletes whose hall is there: athletes with no hall are in «Без группы», not under every hall. «Без группы» wins
 * over a chosen group; a coach has no «Без группы» (the flag is ignored).
 */
export function listAthletes(collections: Collections, filters: ListFilters, role?: Role): Entity[] {
  const unassigned = filters.unassigned && role !== 'coach';
  const rows = trainingAthletes(collections, filters.search, unassigned ? '' : filters.groupId, unassigned, filters.inactive, role,
    { clubId: filters.clubId, pointId: filters.pointId });
  return filters.inactive ? rows.filter(athlete => athleteStatus(athlete) === 'inactive') : rows;
}

/**
 * Athletes added on this phone and not sent yet, under the same filters as the list: editors only, none under a
 * group or «Не занимаются» (they are in no group yet), a hall / club filter only with their own hall (no hall → not
 * there, as in the list), «Без группы» only without a group, the search matches their name.
 */
export function waitingInList(collections: Collections, pending: readonly PendingAthlete[], filters: ListFilters, role?: Role): PendingAthlete[] {
  if (role === 'coach' || filters.groupId && !filters.unassigned || filters.inactive) return [];
  return pending.filter(item => {
    if (filters.unassigned && item.groupId) return false;
    if (filters.pointId && !sameId(item.pointId, filters.pointId)) return false;
    if (filters.clubId) {
      const hall = item.pointId ? (collections.points || []).find(point => sameId(point.id, item.pointId)) : undefined;
      if (!hall || !sameId(hall.clubId, filters.clubId)) return false;
    }
    return nameMatches({ id: item.commandId, fullName: item.name }, filters.search);
  });
}

/** What the header names: the chosen filter's own words (names of the chosen group / hall / club). */
export type TitleFilters = { search?: string; unassigned?: boolean; inactive?: boolean; groupName?: string; hallName?: string; clubName?: string };

/** «Зал Северный» for a hall named «Северный» or «Зал Северный». */
export function hallTitle(name: string): string {
  return /^зал(\s|$)/i.test(name.trim()) ? name.trim() : `Зал ${name.trim()}`;
}

/** Count header of the list: «Старшие: 3», «Зал Северный: 4», «Найдено: 2», «Без группы: 3», «Не занимаются: 1», «Все: 38». */
export function listTitle(filters: TitleFilters, count: number): string {
  const label = filters.search?.trim() ? 'Найдено'
    : filters.unassigned ? 'Без группы'
    : filters.inactive ? 'Не занимаются'
    : filters.groupName ? filters.groupName
    : filters.hallName ? hallTitle(filters.hallName)
    : filters.clubName || 'Все';
  return `${label}: ${count}`;
}

/** Empty list: nobody at all yet, or which filter to loosen. `inactiveHidden` = athletes «Не занимаются» left out now. */
export function emptyListHint(filters: TitleFilters, hasAthletes: boolean, inactiveHidden: number): { title: string; detail: string } {
  if (!hasAthletes) return { title: 'Спортсменов пока нет', detail: 'Они появятся здесь после добавления спортсменов и обновления данных.' };
  const tips: string[] = [];
  if (filters.search?.trim()) tips.push('Проверьте фамилию в поиске или очистите поиск.');
  if (filters.groupName || filters.hallName || filters.clubName) tips.push('Выберите «Все» в зале и группе.');
  if (filters.unassigned) tips.push('Снимите отметку «Без группы».');
  if (filters.inactive) tips.push('Снимите отметку «Не занимаются».');
  else if (inactiveHidden) tips.push('Тех, кто не занимается, показывает кнопка «Не занимаются».');
  return { title: 'Никого не найдено', detail: tips.join(' ') || 'Измените поиск или фильтры.' };
}
