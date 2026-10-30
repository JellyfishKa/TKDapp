import { createInvite, fetchWithTimeout, grantClub, grantGroup } from '../api';
import { Role } from '../types';

export { createInvite, grantClub, grantGroup };

/** Staff member as returned by `GET /api/mobile/staff` (release 0.2.0 contract), converted to camelCase. */
export type StaffMember = { id: number; fullName: string; email: string; role: Role; active: boolean; groupIds: number[]; clubIds: number[] };
type RawStaff = { id: number | string; full_name?: string; email?: string; role: Role; active?: boolean; group_ids?: Array<number | string> | null; club_ids?: Array<number | string> | null };
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

// Same conventions as the private `request` helper in ../api.ts (not exported there).
async function request<T>(base: string, path: string, token: string, method: Method, body?: unknown): Promise<T> {
  const response = await fetchWithTimeout(base + path, {
    method,
    headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(json.error || json.message || `Ошибка сервера (${response.status})`) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return json as T;
}

const ids = (values: Array<number | string> | null | undefined): number[] => (values || []).map(Number).filter(Number.isFinite);

export function toStaffMember(raw: RawStaff): StaffMember {
  return { id: Number(raw.id), fullName: raw.full_name || '', email: raw.email || '', role: raw.role, active: raw.active !== false, groupIds: ids(raw.group_ids), clubIds: ids(raw.club_ids) };
}

/** Lists staff with their granted groups and clubs. Older servers without `group_ids`/`club_ids` yield empty lists. */
export async function fetchStaff(base: string, token: string): Promise<StaffMember[]> {
  const rows = await request<RawStaff[] | { data: RawStaff[] }>(base, '/api/mobile/staff', token, 'GET');
  return (Array.isArray(rows) ? rows : rows.data || []).map(toStaffMember);
}
export async function grantStaffGroup(base: string, token: string, staffId: number, groupId: number | string): Promise<void> {
  await request(base, `/api/mobile/staff/${staffId}/groups/${groupId}`, token, 'POST', {});
}
export async function revokeStaffGroup(base: string, token: string, staffId: number, groupId: number | string): Promise<void> {
  await request(base, `/api/mobile/staff/${staffId}/groups/${groupId}`, token, 'DELETE');
}
/** Grants every group of a hall (training point). Idempotent on the server; returns how many groups were newly granted. */
export async function grantStaffPoint(base: string, token: string, staffId: number, pointId: number | string): Promise<number> {
  const result = await request<{ granted?: number }>(base, `/api/mobile/staff/${staffId}/points/${pointId}`, token, 'POST', {});
  return Number(result.granted) || 0;
}
export async function setStaffActive(base: string, token: string, staffId: number, active: boolean): Promise<void> {
  await request(base, `/api/mobile/staff/${staffId}/active`, token, 'PATCH', { active });
}
/**
 * 0.8.x full name / e-mail of a staff member (PATCH /api/mobile/staff/:id, online): the administrator changes both,
 * a club leader the full name of his coaches and his own. Absent keys stay as they are.
 */
export async function updateStaff(base: string, token: string, staffId: number, changes: { fullName?: string; email?: string }): Promise<StaffMember> {
  return toStaffMember(await request<RawStaff>(base, `/api/mobile/staff/${staffId}`, token, 'PATCH', changes));
}
