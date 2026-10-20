import { afterEach, describe, expect, it, vi } from 'vitest';
import { STALE_VERSION_MESSAGE, archiveEntity, normalizeServerUrl, parseOrgConflict, restoreEntity, updateGroup, updateSchedule } from './api';

describe('federation server address', () => {
  it('explains an invalid address in Russian', () => {
    expect(() => normalizeServerUrl('thttp')).toThrow('Введите полный адрес сервера');
  });

  it('accepts the HTTPS origin', () => {
    expect(normalizeServerUrl('https://tkdrm.ru/')).toBe('https://tkdrm.ru');
  });
});

describe('organisation edits and archive (0.5.1)', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const reply = (status: number, body: unknown) => {
    const fetch = vi.fn(async () => ({ ok: status < 400, status, json: async () => body }));
    vi.stubGlobal('fetch', fetch);
    return fetch;
  };
  const sent = (fetch: ReturnType<typeof reply>) => {
    const [url, init] = fetch.mock.calls[0] as unknown as [string, { method: string; body?: string }];
    return { url, method: init.method, body: init.body ? JSON.parse(init.body) : undefined };
  };

  it('PATCHes with the row version and archives with cascade / reason', async () => {
    let fetch = reply(200, { id: 5, version: 4 });
    await updateGroup('https://x.ru', 't', 5, { name: 'Младшие', pointId: 11, version: 3 });
    expect(sent(fetch)).toEqual({ url: 'https://x.ru/api/mobile/groups/5', method: 'PATCH', body: { name: 'Младшие', pointId: 11, version: 3 } });
    fetch = reply(200, { id: 7 });
    await updateSchedule('https://x.ru', 't', 7, { weekday: 2, startsTime: '18:30', durationMinutes: 90, version: 1 });
    expect(sent(fetch).body).toEqual({ weekday: 2, startsTime: '18:30', durationMinutes: 90, version: 1 });
    fetch = reply(200, { archived: { points: 1, groups: 3, schedules: 4 }, removedLessons: 6 });
    expect((await archiveEntity('https://x.ru', 't', 'point', 10, { cascade: true, reason: 'закрыт' })).removedLessons).toBe(6);
    expect(sent(fetch)).toEqual({ url: 'https://x.ru/api/mobile/points/10/archive', method: 'POST', body: { cascade: true, reason: 'закрыт' } });
    fetch = reply(200, {});
    await archiveEntity('https://x.ru', 't', 'club', 1);
    expect(sent(fetch).body).toEqual({});
    fetch = reply(200, { id: 3 });
    await restoreEntity('https://x.ru', 't', 'schedule', 3);
    expect(sent(fetch).url).toBe('https://x.ru/api/mobile/schedules/3/restore');
  });

  it('keeps the 409 body on the error for parsing', async () => {
    reply(409, { success: false, error: 'Нужно архивировать вместе с 3 группами', activeChildren: { groups: 3 } });
    const error = await archiveEntity('https://x.ru', 't', 'point', 10).catch(e => e);
    expect(error.status).toBe(409);
    expect(parseOrgConflict(error, 'archive')).toEqual({ kind: 'cascade', message: 'Нужно архивировать вместе с 3 группами' });
  });

  it('parses stale versions and cascade-needed answers', () => {
    const conflict = (body: unknown, message = 'Конфликт') => Object.assign(new Error(message), { status: 409, body });
    expect(parseOrgConflict(conflict({ error: 'Запись изменена', current: { id: 5, version: 4 } }), 'update'))
      .toEqual({ kind: 'stale', message: STALE_VERSION_MESSAGE, current: { id: 5, version: 4 } });
    expect(parseOrgConflict(conflict({ code: 'stale_version' }), 'archive')?.kind).toBe('stale');
    expect(parseOrgConflict(conflict({ error: 'Устаревшая версия' }), 'archive')?.kind).toBe('stale');
    expect(parseOrgConflict(conflict({}), 'update')).toEqual({ kind: 'stale', message: STALE_VERSION_MESSAGE });
    expect(parseOrgConflict(conflict({ error: 'Сначала нужно архивировать вместе с залами: Зал А' }), 'update'))
      .toEqual({ kind: 'cascade', message: 'Сначала нужно архивировать вместе с залами: Зал А' });
    expect(parseOrgConflict(conflict({ code: 'cascade_required' }, 'В клубе 2 зала'), 'archive')).toEqual({ kind: 'cascade', message: 'В клубе 2 зала' });
    expect(parseOrgConflict(conflict({}), 'archive')?.kind).toBe('cascade');
    expect(parseOrgConflict(Object.assign(new Error('x'), { status: 400 }), 'update')).toBeNull();
    expect(parseOrgConflict(null, 'update')).toBeNull();
  });
});
