import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Collections } from '../types';
import { ensureScheduledLessons, lessonsForDay, localDateKey, scheduleWindow, upcomingLessons } from './scheduleSync';

const fetchMock = vi.fn();
const reply = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('lessons from schedule', () => {
  it('uses local dates for the window today-7 … today+14, across month ends', () => {
    expect(scheduleWindow(new Date(2026, 9, 3, 23, 30))).toEqual({ from: '2026-09-26', to: '2026-10-17' });
    expect(localDateKey(new Date(2026, 0, 5, 0, 10))).toBe('2026-01-05');
  });

  it('posts the window and returns the created count', async () => {
    fetchMock.mockResolvedValue(reply(200, { created: 4 }));
    await expect(ensureScheduledLessons('https://s.test', 'tok', new Date(2026, 9, 19, 10))).resolves.toBe(4);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://s.test/api/mobile/lessons/from-schedule');
    expect(init).toMatchObject({ method: 'POST', headers: expect.objectContaining({ Authorization: 'Bearer tok' }) });
    expect(JSON.parse(init.body)).toEqual({ from: '2026-10-12', to: '2026-11-02' });
  });

  it('returns 0 on an old server without the endpoint', async () => {
    fetchMock.mockResolvedValue(reply(404, { error: 'Not found' }));
    await expect(ensureScheduledLessons('https://s.test', 'tok')).resolves.toBe(0);
  });

  it('throws other server errors', async () => {
    fetchMock.mockResolvedValue(reply(403, { error: 'Нет доступа' }));
    await expect(ensureScheduledLessons('https://s.test', 'tok')).rejects.toMatchObject({ message: 'Нет доступа', status: 403 });
  });
});

describe('lessons for the Today screen', () => {
  const at = (day: number, hour: number) => new Date(2026, 9, day, hour).toISOString();
  const collections: Collections = { lessons: [
    { id: 3, groupId: 1, startsAt: at(19, 19), endsAt: at(19, 20) },
    { id: 1, groupId: 1, startsAt: at(19, 9), endsAt: at(19, 10) },
    { id: 2, groupId: 2, startsAt: at(20, 9), endsAt: at(20, 10) },
    { id: 4, groupId: 2, startsAt: at(18, 9), endsAt: at(18, 10) },
  ] };

  it('lists the lessons of one local day in order', () => {
    expect(lessonsForDay(collections, new Date(2026, 9, 19)).map(l => l.id)).toEqual([1, 3]);
    expect(lessonsForDay(collections, '2026-10-20').map(l => l.id)).toEqual([2]);
  });

  it('lists not yet finished lessons, including one in progress, with a limit', () => {
    expect(upcomingLessons(collections, new Date(2026, 9, 19, 9, 30), 2).map(l => l.id)).toEqual([1, 3]);
    expect(upcomingLessons(collections, new Date(2026, 9, 19, 12)).map(l => l.id)).toEqual([3, 2]);
  });
});
