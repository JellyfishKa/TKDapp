import { afterEach, describe, expect, it, vi } from 'vitest';
import { REQUEST_TIMEOUT_MS, STALE_VERSION_MESSAGE, UNEXPECTED_ANSWER_MESSAGE, archiveEntity, changes, configureRefreshTokenStore, fetchMergePreview, fetchMergeReview, fetchWithTimeout, normalizeServerUrl, parseOrgConflict, refreshToken, resolveMergeReview, restoreEntity, sendCommands, submitMerge, updateGroup, updateSchedule } from './api';
import { describeProblem } from './errors';

describe('federation server address', () => {
  it('explains an invalid address in Russian', () => {
    expect(() => normalizeServerUrl('thttp')).toThrow('Введите полный адрес сервера');
  });

  it('accepts the HTTPS origin, bare domains and /app QR links', () => {
    expect(normalizeServerUrl('https://tkdrm.ru/')).toBe('https://tkdrm.ru');
    expect(normalizeServerUrl('itftkdrm.ru')).toBe('https://itftkdrm.ru');
    expect(normalizeServerUrl('https://itftkdrm.ru/app/')).toBe('https://itftkdrm.ru');
    expect(normalizeServerUrl('https://itftkdrm.ru/app/?server=https%3A%2F%2Fitftkdrm.ru')).toBe('https://itftkdrm.ru');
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

describe('request limits and unexpected answers (0.8.1)', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('gives up on a stalled request like a lost connection, aborting the fetch', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    vi.stubGlobal('fetch', vi.fn((_url: string, init: { signal?: AbortSignal }) => { signal = init.signal; return new Promise(() => {}); }));
    const pending = sendCommands('https://x.ru', 't', []);
    const outcome = pending.then(() => null, (error: unknown) => error);
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    const error = await outcome as Error & { status?: number };
    expect(error).toBeInstanceOf(Error);
    expect(error.status).toBeUndefined();
    expect(describeProblem(error).offline).toBe(true);
    expect(signal?.aborted).toBe(true);
  });

  it('gives the snapshot more time than a single command', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    let settled = false;
    const pending = changes('https://x.ru', 't', '0').finally(() => { settled = true; }).catch(() => {});
    await vi.advanceTimersByTimeAsync(60_000);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(settled).toBe(true);
    await pending;
  });

  it('a fast answer clears the timer', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200 })));
    await fetchWithTimeout('https://x.ru/a');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('refuses a 2xx page that is not JSON (Wi-Fi login page) instead of passing it as an empty answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } })));
    const error = await sendCommands('https://x.ru', 't', []).catch((e: unknown) => e) as Error & { status?: number };
    expect(error.message).toBe(UNEXPECTED_ANSWER_MESSAGE);
    expect(error.status).toBe(200);
    expect(describeProblem(error)).toMatchObject({ offline: false, message: UNEXPECTED_ANSWER_MESSAGE });
  });

  it('keeps 204 No Content and an HTML error page working as before', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 204, json: async () => { throw new SyntaxError('Unexpected end of JSON input'); } })));
    await expect(sendCommands('https://x.ru', 't', [])).resolves.toEqual({});
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 502, json: async () => { throw new SyntaxError('Unexpected token <'); } })));
    await expect(sendCommands('https://x.ru', 't', [])).rejects.toMatchObject({ status: 502, message: 'Ошибка сервера (502)' });
  });
});

describe('refresh token rotation (0.8.2)', () => {
  afterEach(() => { vi.unstubAllGlobals(); configureRefreshTokenStore(null); });
  const answer = (body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => body })));

  it('stores the new refresh token before handing back the renewed access token', async () => {
    const kept: string[] = [];
    configureRefreshTokenStore(async value => { kept.push(value); });
    answer({ token: 'access-2', refreshToken: 'refresh-2' });
    await expect(refreshToken('https://x.ru', 'refresh-1')).resolves.toEqual({ token: 'access-2', refreshToken: 'refresh-2' });
    expect(kept).toEqual(['refresh-2']);
  });

  it('0.8.3: hands the session epoch of the caller to the store (it skips a renewal of a cleared session)', async () => {
    const kept: Array<[string, number | undefined]> = [];
    configureRefreshTokenStore(async (value, epoch) => { kept.push([value, epoch]); });
    answer({ token: 'access-2', refreshToken: 'refresh-2' });
    await refreshToken('https://x.ru', 'refresh-1', 7);
    expect(kept).toEqual([['refresh-2', 7]]);
  });

  it('an older server answering only { token } keeps the stored refresh token', async () => {
    const kept: string[] = [];
    configureRefreshTokenStore(async value => { kept.push(value); });
    answer({ token: 'access-2' });
    await expect(refreshToken('https://x.ru', 'refresh-1')).resolves.toEqual({ token: 'access-2' });
    answer({ token: 'access-3', refreshToken: null });
    await expect(refreshToken('https://x.ru', 'refresh-1')).resolves.toEqual({ token: 'access-3' });
    expect(kept).toEqual([]);
  });

  it('parallel renewals with the same refresh token share one request (a rotated token is accepted once)', async () => {
    const kept: string[] = [];
    configureRefreshTokenStore(async value => { kept.push(value); });
    let release: (() => void) | null = null;
    const fetchMock = vi.fn(() => new Promise(resolve => { release = () => resolve({ ok: true, status: 200, json: async () => ({ token: 'access-2', refreshToken: 'refresh-2' }) }); }));
    vi.stubGlobal('fetch', fetchMock);
    const first = refreshToken('https://x.ru', 'refresh-1', 3);
    const second = refreshToken('https://x.ru', 'refresh-1', 3);
    await vi.waitFor(() => expect(release).not.toBeNull());
    release!();
    await expect(Promise.all([first, second])).resolves.toEqual([{ token: 'access-2', refreshToken: 'refresh-2' }, { token: 'access-2', refreshToken: 'refresh-2' }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(kept).toEqual(['refresh-2']);
    // Settled: the next renewal is a new request; a different refresh token never waits for another one.
    answer({ token: 'access-3' });
    await refreshToken('https://x.ru', 'refresh-1');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('a failed shared renewal fails every caller and is not cached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => ({ error: 'Сессия истекла' }) })));
    const calls = [refreshToken('https://x.ru', 'refresh-x'), refreshToken('https://x.ru', 'refresh-x')];
    for (const call of calls) await expect(call).rejects.toMatchObject({ status: 401 });
    expect(fetch).toHaveBeenCalledTimes(1);
    answer({ token: 'access-4' });
    await expect(refreshToken('https://x.ru', 'refresh-x')).resolves.toEqual({ token: 'access-4' });
  });

  it('a failed save does not lose the renewed access token', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    configureRefreshTokenStore(async () => { throw new Error('keystore unavailable'); });
    answer({ token: 'access-2', refreshToken: 'refresh-2' });
    await expect(refreshToken('https://x.ru', 'refresh-1')).resolves.toMatchObject({ token: 'access-2' });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('athlete merge routes (0.9.0)', () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (body: unknown) => { const mock = vi.fn(async () => ({ ok: true, status: 200, json: async () => body })); vi.stubGlobal('fetch', mock); return mock; };

  it('reads the preview of a pair with the token', async () => {
    const mock = answer({ pairId: '12:40' });
    await expect(fetchMergePreview('https://x', 't', '12', '40')).resolves.toEqual({ pairId: '12:40', fields: [], familyFields: [] });
    expect(mock).toHaveBeenCalledWith('https://x/api/mobile/athlete-merge/preview?a=12&b=40', expect.objectContaining({ method: 'GET', headers: expect.objectContaining({ Authorization: 'Bearer t' }) }));
  });
  it('submits the merge as JSON', async () => {
    const mock = answer({ status: 'merged', keptId: '12', mergeId: '77' });
    const body = { keptId: '12', removedId: '40', versions: { '12': 3, '40': 1 }, fields: {}, charges: {}, entries: {} };
    await expect(submitMerge('https://x', 't', body)).resolves.toEqual({ status: 'merged', keptId: '12', mergeId: '77' });
    expect(mock).toHaveBeenCalledWith('https://x/api/mobile/athlete-merge', expect.objectContaining({ method: 'POST', body: JSON.stringify(body) }));
  });
  it('reads and resolves a review of the administrator', async () => {
    const mock = answer({ ok: 1 });
    await fetchMergeReview('https://x', 't', '78');
    expect(mock).toHaveBeenLastCalledWith('https://x/api/mobile/athlete-merge/reviews/78', expect.objectContaining({ method: 'GET' }));
    const payments = { 'month:2026-10-01': { covering: 'kept' as const, other: 'overpayment' as const } };
    await resolveMergeReview('https://x', 't', '78', payments);
    expect(mock).toHaveBeenLastCalledWith('https://x/api/mobile/athlete-merge/reviews/78', expect.objectContaining({ method: 'POST', body: JSON.stringify({ payments }) }));
    const entryTokens = { '50': 'current-token' };
    await resolveMergeReview('https://x', 't', '78', payments, entryTokens);
    expect(mock).toHaveBeenLastCalledWith('https://x/api/mobile/athlete-merge/reviews/78', expect.objectContaining({ method: 'POST', body: JSON.stringify({ payments, entryTokens }) }));
  });
});

describe('athlete merge timeouts (0.9.0)', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const calls: Array<[string, () => Promise<unknown>]> = [
    ['fetchMergePreview', () => fetchMergePreview('https://x', 't', '12', '40')],
    ['submitMerge', () => submitMerge('https://x', 't', { keptId: '12', removedId: '40', versions: {}, fields: {}, charges: {}, entries: {} })],
    ['fetchMergeReview', () => fetchMergeReview('https://x', 't', '78')],
    ['resolveMergeReview', () => resolveMergeReview('https://x', 't', '78', {})],
  ];
  it.each(calls)('%s waits the slow limit: a merge is one long transaction', async (_name, call) => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    let settled = false;
    const pending = call().finally(() => { settled = true; }).catch(() => {});
    await vi.advanceTimersByTimeAsync(60_000);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(settled).toBe(true);
    await pending;
  });
});
