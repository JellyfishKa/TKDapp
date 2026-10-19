import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchStaff, grantStaffGroup, grantStaffPoint, revokeStaffGroup, setStaffActive } from './staffApi';

const fetchMock = vi.fn();
const reply = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('staff API', () => {
  it('lists staff with granted groups and clubs in camelCase', async () => {
    fetchMock.mockResolvedValue(reply(200, [{ id: 4, full_name: 'Иван', email: 'i@x.ru', role: 'coach', active: true, group_ids: [1, '2'], club_ids: [3] }]));
    await expect(fetchStaff('https://s.test', 'tok')).resolves.toEqual([{ id: 4, fullName: 'Иван', email: 'i@x.ru', role: 'coach', active: true, groupIds: [1, 2], clubIds: [3] }]);
    expect(fetchMock).toHaveBeenCalledWith('https://s.test/api/mobile/staff', expect.objectContaining({ method: 'GET', headers: expect.objectContaining({ Authorization: 'Bearer tok' }) }));
  });

  it('tolerates an old server without grant lists', async () => {
    fetchMock.mockResolvedValue(reply(200, [{ id: 5, full_name: 'Пётр', email: 'p@x.ru', role: 'club_leader', active: false }]));
    const [member] = await fetchStaff('https://s.test', 'tok');
    expect(member).toMatchObject({ active: false, groupIds: [], clubIds: [] });
  });

  it('grants and revokes a group', async () => {
    fetchMock.mockResolvedValue(reply(200, {}));
    await grantStaffGroup('https://s.test', 'tok', 4, 9);
    await revokeStaffGroup('https://s.test', 'tok', 4, 9);
    expect(fetchMock.mock.calls[0]).toEqual(['https://s.test/api/mobile/staff/4/groups/9', expect.objectContaining({ method: 'POST', body: '{}' })]);
    expect(fetchMock.mock.calls[1]).toEqual(['https://s.test/api/mobile/staff/4/groups/9', expect.objectContaining({ method: 'DELETE', body: undefined })]);
  });

  it('grants a whole hall and returns the granted count', async () => {
    fetchMock.mockResolvedValue(reply(200, { granted: 3 }));
    await expect(grantStaffPoint('https://s.test', 'tok', 4, 7)).resolves.toBe(3);
    expect(fetchMock).toHaveBeenCalledWith('https://s.test/api/mobile/staff/4/points/7', expect.objectContaining({ method: 'POST' }));
  });

  it('changes the active flag with PATCH', async () => {
    fetchMock.mockResolvedValue(reply(200, {}));
    await setStaffActive('https://s.test', 'tok', 4, false);
    expect(fetchMock).toHaveBeenCalledWith('https://s.test/api/mobile/staff/4/active', expect.objectContaining({ method: 'PATCH', body: '{"active":false}' }));
  });

  it('throws the server error message with status', async () => {
    fetchMock.mockResolvedValue(reply(403, { error: 'Нет доступа к группе' }));
    await expect(grantStaffGroup('https://s.test', 'tok', 4, 9)).rejects.toMatchObject({ message: 'Нет доступа к группе', status: 403 });
  });
});
