import type { Route } from '../navigation';
import { asText, Collections, Entity, sameId, Tab } from '../types';
import type { NavItem, UiTheme } from '../ui';

export type SyncStatus = { text: string; dot: string };

/** The status chip of the top bar. Changes the server already applied (waiting only for the next snapshot) are not «unsent». */
export function syncStatus(syncing: boolean, conflicts: number, unsent: number, colors: Pick<UiTheme['colors'], 'info' | 'danger' | 'success'>): SyncStatus {
  if (syncing) return { text: 'Отправляем…', dot: colors.info };
  if (conflicts) return { text: `Требуют решения: ${conflicts}`, dot: colors.danger };
  if (unsent) return { text: `Не отправлено: ${unsent}`, dot: '#C98A12' };
  return { text: 'Всё отправлено', dot: colors.success };
}

/** The bottom tabs; «Ещё» carries the number of changes that need a decision. */
export function navItems(conflicts: number): Array<NavItem<Tab>> {
  return [
    { key: 'today', label: 'Сегодня', icon: 'today' },
    { key: 'athletes', label: 'Спортсмены', icon: 'athletes' },
    { key: 'payments', label: 'Оплаты', icon: 'payments' },
    { key: 'events', label: 'Турниры', icon: 'events' },
    { key: 'more', label: 'Ещё', icon: 'more', badge: conflicts || undefined },
  ];
}

/** «Новый спортсмен» starts from the group selected on the attendance screen and its hall, if any. */
export function addAthleteRoute(collections: Collections, selectedGroup: string): Route {
  const group = selectedGroup ? (collections.groups || []).find(g => sameId(g.id, selectedGroup)) : undefined;
  return group ? { name: 'addAthlete', groupId: asText(group.id), ...(group.pointId == null ? {} : { pointId: asText(group.pointId) }) } : { name: 'addAthlete' };
}

/** Where the entry forms put new records: the club of the selected group's hall, else the first club. */
export function selectedClubId(collections: Collections, group: Entity | undefined): unknown {
  const point = (collections.points || []).find(p => sameId(p.id, group?.pointId));
  return point?.clubId || collections.clubs?.[0]?.id;
}
