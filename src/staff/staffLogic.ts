import { Collections, Entity, Role, asText, entityName, sameId } from '../types';
import { StaffMember } from './staffApi';

export type StaffHall = { point: Entity; groups: Entity[]; wholeHall: boolean };
export type GroupCoach = { staffId: string; name: string; role: Role | ''; active: boolean };

export function roleLabel(role: Role | ''): string {
  return role === 'federation_admin' ? 'Администратор федерации' : role === 'club_leader' ? 'Руководитель клуба' : role === 'coach' ? 'Тренер' : 'Сотрудник';
}

/** Only active coaches and club leaders can receive group/hall access through the REST grants (server rule). */
export function canReceiveGrants(member: StaffMember): boolean {
  return member.active && (member.role === 'coach' || member.role === 'club_leader');
}
/** 0.8.1: any active staff member, administrators and the signed-in person included, can be assigned as a coach (coach.*.set). */
export function canCoach(member: Pick<StaffMember, 'active'>): boolean {
  return member.active;
}
/**
 * 0.8.1: groups a staff member coaches as this phone sees them — the synced staffGrants with the queued assignments
 * applied — so a change shows at once, also offline. Groups the phone does not know stay as the server listed them;
 * switched-off people are not in staffGrants, for them the server list is used.
 */
export function memberGroupIds(member: Pick<StaffMember, 'id' | 'active' | 'groupIds'>, collections: Collections): number[] {
  if (!member.active || !Array.isArray(collections.staffGrants)) return member.groupIds;
  const known = new Set((collections.groups || []).map(group => asText(group.id)));
  const granted = collections.staffGrants.filter(grant => sameId(grant.staffId, member.id)).map(grant => asText(grant.groupId));
  return [...new Set([...granted, ...member.groupIds.map(asText).filter(id => !known.has(id))])].map(Number).filter(Number.isFinite);
}

/** Groups granted to a staff member, grouped by hall; groups unknown to this device are skipped. */
export function staffHalls(member: Pick<StaffMember, 'groupIds'>, collections: Collections): StaffHall[] {
  const groups = (collections.groups || []).filter(group => member.groupIds.some(id => sameId(id, group.id)));
  const halls: StaffHall[] = [];
  for (const point of collections.points || []) {
    const inHall = groups.filter(group => sameId(group.pointId, point.id));
    if (!inHall.length) continue;
    const all = (collections.groups || []).filter(group => sameId(group.pointId, point.id));
    halls.push({ point, groups: inHall, wholeHall: inHall.length === all.length });
  }
  return halls;
}

/**
 * Club leaders see every group of their clubs (club_ids), so «Группы не назначены» is wrong for them:
 * returns «Клуб А, Клуб Б» for a club leader with clubs, '' otherwise. Clubs unknown to this device show their number.
 */
export function leaderClubNames(member: Pick<StaffMember, 'role' | 'clubIds'>, collections: Collections): string {
  if (member.role !== 'club_leader' || !member.clubIds.length) return '';
  return member.clubIds.map(clubId => {
    const club = (collections.clubs || []).find(item => sameId(item.id, clubId));
    return club ? entityName(club) : `клуб № ${clubId}`;
  }).join(', ');
}

/** Coaches of one group: from the server staff list when loaded, otherwise from the synced `staffGrants`. */
export function groupCoaches(groupId: string | number, collections: Collections, staff?: StaffMember[]): GroupCoach[] {
  if (staff) return staff.filter(member => member.groupIds.some(id => sameId(id, groupId)))
    .map(member => ({ staffId: String(member.id), name: member.fullName || member.email, role: member.role, active: member.active }));
  const seen = new Set<string>();
  const coaches: GroupCoach[] = [];
  for (const grant of collections.staffGrants || []) {
    if (!sameId(grant.groupId, groupId) || seen.has(asText(grant.staffId))) continue;
    seen.add(asText(grant.staffId));
    const role = asText(grant.staffRole);
    coaches.push({ staffId: asText(grant.staffId), name: asText(grant.staffName) || `Сотрудник № ${asText(grant.staffId)}`, role: role === 'coach' || role === 'club_leader' || role === 'federation_admin' ? role : '', active: true });
  }
  return coaches;
}

export function groupLabel(group: Entity, collections: Collections): string {
  const point = (collections.points || []).find(item => sameId(item.id, group.pointId));
  return point ? `${entityName(point)} · ${entityName(group)}` : entityName(group);
}

/** Step-by-step text the inviter sends to the new staff member. */
export function inviteShareMessage(input: { base: string; fullName: string; email: string; code: string; expiresInHours: number; role: Role }): string {
  return [
    `${input.fullName}, вас пригласили в приложение TKDapp. Роль: ${roleLabel(input.role).toLocaleLowerCase('ru')}.`,
    '',
    'Что сделать:',
    '1. Установите приложение TKDapp (файл или ссылку даст администратор).',
    `2. Откройте приложение и введите адрес сервера: ${input.base}`,
    '3. Нажмите «Продолжить», затем «У меня есть код приглашения».',
    `4. Вставьте код приглашения (скопируйте целиком):\n${input.code}`,
    '5. Придумайте пароль не короче 10 символов и введите его два раза.',
    '6. Нажмите «Создать учётную запись».',
    `7. Войдите: почта ${input.email} и ваш новый пароль.`,
    '',
    `Код действует ${input.expiresInHours} ч и подходит только один раз. Не пересылайте код другим людям.`,
  ].join('\n');
}

export const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
