import type { OrgKind } from './api';
import { isArchived } from './archive';
import { Collections, Entity, Role, asText, entityName, sameId } from './types';

/** Rules of «Настройка клубов и залов» (0.5.1), kept apart from the screen so they can be tested. */
export const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

/** Clubs are edited and archived only by the federation administrator; halls, groups and schedules also by club leaders. */
export function orgRights(role: Role): { clubs: boolean; inside: boolean } {
  return { clubs: role === 'federation_admin', inside: role === 'federation_admin' || role === 'club_leader' };
}
export function canManage(role: Role, kind: OrgKind): boolean {
  const rights = orgRights(role);
  return kind === 'club' ? rights.clubs : rights.inside;
}

export function nameError(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length < 2) return 'Название — не короче 2 букв';
  if (trimmed.length > 255) return 'Название — не длиннее 255 символов';
  return null;
}
export function scheduleError(weekday: number, startsTime: string, duration: string): string | null {
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) return 'Выберите день недели';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(startsTime.trim())) return 'Время начала — часы и минуты через двоеточие, например 18:00';
  const minutes = Number(duration);
  if (!/^\d+$/.test(duration.trim()) || minutes < 1 || minutes > 480) return 'Длительность — от 1 до 480 минут';
  return null;
}

export function plural(count: number, forms: [string, string, string]): string {
  const n = Math.abs(count) % 100; const last = n % 10;
  if (n > 10 && n < 20) return forms[2];
  if (last === 1) return forms[0];
  if (last >= 2 && last <= 4) return forms[1];
  return forms[2];
}

const byName = (a: Entity, b: Entity) => entityName(a).localeCompare(entityName(b), 'ru');
const bySlot = (a: Entity, b: Entity) => Number(a.weekday) - Number(b.weekday) || asText(a.startsTime).localeCompare(asText(b.startsTime));

export function scheduleTitle(row: Entity): string {
  return `${WEEKDAYS[Number(row.weekday)] || '?'}, ${asText(row.startsTime).slice(0, 5)}`;
}

/** Direct children of an organisation object (hall → groups, club → halls, group → schedule slots). */
export function childrenOf(collections: Collections, kind: OrgKind, id: unknown): Entity[] {
  if (kind === 'club') return (collections.points || []).filter(p => sameId(p.clubId, id));
  if (kind === 'point') return (collections.groups || []).filter(g => sameId(g.pointId, id));
  if (kind === 'group') return (collections.schedules || []).filter(s => sameId(s.groupId, id));
  return [];
}

/** Question asked when the server needs `cascade: true`, e.g. «В зале 3 группы — убрать в архив вместе с ними?». */
export function cascadeQuestion(collections: Collections, kind: OrgKind, id: unknown): string {
  const count = childrenOf(collections, kind, id).filter(row => !isArchived(row)).length;
  if (count > 0 && kind === 'club') return `В клубе ${count} ${plural(count, ['зал', 'зала', 'залов'])} — убрать в архив вместе с ними?`;
  if (count > 0 && kind === 'point') return `В зале ${count} ${plural(count, ['группа', 'группы', 'групп'])} — убрать в архив вместе с ними?`;
  if (count > 0 && kind === 'group') return `У группы есть время в расписании (${count}) — убрать в архив вместе с ним?`; // 0.8.5: a slot is «время в расписании»
  return 'Внутри ещё есть действующие залы, группы или расписание — убрать в архив вместе с ними?';
}

export type OrgNode = { kind: OrgKind; row: Entity; archived: boolean; children: OrgNode[] };
/** Club → halls → groups → schedule slots. Archived rows (and everything under them) only when `showArchive`. */
export function orgTree(collections: Collections, showArchive: boolean): OrgNode[] {
  const keep = (row: Entity) => showArchive || !isArchived(row);
  const node = (kind: OrgKind, row: Entity): OrgNode => {
    const next: OrgKind | null = kind === 'club' ? 'point' : kind === 'point' ? 'group' : kind === 'group' ? 'schedule' : null;
    const rows = next ? childrenOf(collections, kind, row.id).filter(keep).sort(next === 'schedule' ? bySlot : byName) : [];
    return { kind, row, archived: isArchived(row), children: next ? rows.map(child => node(next, child)) : [] };
  };
  return (collections.clubs || []).filter(keep).sort(byName).map(club => node('club', club));
}

/** Halls a group can move to: active halls of the same club as its current hall. */
export function hallsForMove(collections: Collections, group: Entity): Entity[] {
  const points = collections.points || [];
  const clubId = points.find(p => sameId(p.id, group.pointId))?.clubId ?? group.clubId;
  return points.filter(p => sameId(p.clubId, clubId) && (!isArchived(p) || sameId(p.id, group.pointId))).sort(byName);
}
