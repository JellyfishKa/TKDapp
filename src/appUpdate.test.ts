import { describe, expect, it, vi } from 'vitest';
import { buildAppVersion, checkForUpdate, RECHECK_THROTTLE_MS, shouldRecheck, compareVersion, fetchAppVersion, installedVersion, isSafeDownloadUrl, parseAppVersion, refreshedUpdate, remindLater, REMIND_LATER_MS, saveAppVersion, UpdateStorage } from './appUpdate';

const release = { latestVersion: '0.3.0', latestVersionCode: 6, minVersionCode: 0, downloadUrl: 'https://drive.google.com/file/d/abc/view', notes: 'Новое' };
const installed = { versionName: '0.2.0', versionCode: 5 };
const ok = (body: unknown) => vi.fn(async () => ({ ok: true, json: async () => body }) as Response) as unknown as typeof fetch;
const memory = (): UpdateStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, get: async k => data.get(k) ?? null, put: async (k, v) => { data.set(k, v); } };
};

describe('app update check', () => {
  it('keeps a confirmed minimum through a failed recheck and accepts an explicit server rollback', () => {
    const installed = { versionName: '0.9.6', versionCode: 31 };
    const blocked = { installed, status: 'required' as const, info: { ...release, latestVersionCode: 32, minVersionCode: 32 } };
    const offline = { installed, status: 'none' as const, info: null };
    const optional = { installed, status: 'optional' as const, info: { ...blocked.info, minVersionCode: 26 } };
    expect(refreshedUpdate(blocked, offline)).toBe(blocked);
    expect(refreshedUpdate(blocked, optional)).toBe(optional);
    expect(refreshedUpdate(null, offline)).toBe(offline);
  });
  it('reads the installed build from app.json', () => {
    const v = installedVersion();
    expect(v.versionName).toMatch(/^\d+\.\d+\.\d+(?:\.\d+)?$/);
    expect(v.versionCode).toBeGreaterThan(0);
  });

  it('classifies none / optional / required by versionCode', () => {
    expect(compareVersion(installed, null)).toBe('none');
    expect(compareVersion(installed, { ...release, latestVersionCode: 5 })).toBe('none');
    expect(compareVersion(installed, { ...release, latestVersionCode: 4 })).toBe('none');
    expect(compareVersion(installed, release)).toBe('optional');
    expect(compareVersion(installed, { ...release, minVersionCode: 5 })).toBe('optional');
    expect(compareVersion(installed, { ...release, minVersionCode: 6 })).toBe('required');
  });

  it('accepts only https links to Drive / the federation site', () => {
    expect(isSafeDownloadUrl('https://drive.google.com/file/d/abc/view')).toBe(true);
    expect(isSafeDownloadUrl('https://docs.google.com/uc?id=1')).toBe(true);
    expect(isSafeDownloadUrl('https://itftkdrm.ru:8443/app.apk')).toBe(false);
    expect(isSafeDownloadUrl('https://itftkdrm.ru.example.org/app.apk')).toBe(false);
    expect(isSafeDownloadUrl('http://drive.google.com/x')).toBe(false);
    expect(isSafeDownloadUrl('https://drive.google.com.evil.com/x')).toBe(false);
    expect(isSafeDownloadUrl('https://u:p@drive.google.com/x')).toBe(false);
    expect(isSafeDownloadUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeDownloadUrl(null)).toBe(false);
  });

  it('rejects an unpublished or malformed server answer', () => {
    expect(parseAppVersion({ latestVersion: null, latestVersionCode: 0, minVersionCode: 0, downloadUrl: null, notes: '' })).toBeNull();
    expect(parseAppVersion({ ...release, downloadUrl: 'https://evil.example.com/a.apk' })).toBeNull();
    expect(parseAppVersion({ ...release, latestVersionCode: '6' })).toBeNull();
    expect(parseAppVersion('x')).toBeNull();
    expect(parseAppVersion({ ...release, minVersionCode: release.latestVersionCode + 1 })).toBeNull();
    expect(parseAppVersion(release)).toEqual(release);
  });

  it('never throws: offline, bad status, bad JSON and timeout all mean no update', async () => {
    expect(await fetchAppVersion('https://tkdrm.ru', vi.fn(async () => { throw new Error('offline'); }) as unknown as typeof fetch)).toBeNull();
    expect(await fetchAppVersion('https://tkdrm.ru', vi.fn(async () => ({ ok: false, json: async () => release }) as Response) as unknown as typeof fetch)).toBeNull();
    expect(await fetchAppVersion('https://tkdrm.ru', vi.fn(async () => ({ ok: true, json: async () => { throw new Error('bad'); } }) as unknown as Response) as unknown as typeof fetch)).toBeNull();
    const hang = vi.fn(() => new Promise<Response>(() => undefined)) as unknown as typeof fetch;
    expect(await fetchAppVersion('https://tkdrm.ru', hang, 20)).toBeNull();
  });

  it('asks the federation address without a doubled slash', async () => {
    const fetchImpl = ok(release);
    expect(await fetchAppVersion('https://tkdrm.ru/', fetchImpl)).toEqual(release);
    expect((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe('https://tkdrm.ru/api/mobile/app-version');
  });

  it('remembers «Позже» for 24 hours for that release only; a required update ignores it', async () => {
    const storage = memory();
    const now = 1_000_000;
    expect((await checkForUpdate({ base: 'https://x.ru', storage, installed, fetchImpl: ok(release), now })).status).toBe('optional');
    await remindLater(storage, 6, now);
    expect((await checkForUpdate({ base: 'https://x.ru', storage, installed, fetchImpl: ok(release), now: now + REMIND_LATER_MS - 1 })).status).toBe('none');
    expect((await checkForUpdate({ base: 'https://x.ru', storage, installed, fetchImpl: ok(release), now: now + REMIND_LATER_MS })).status).toBe('optional');
    expect((await checkForUpdate({ base: 'https://x.ru', storage, installed, fetchImpl: ok({ ...release, latestVersionCode: 7 }), now: now + 1000 })).status).toBe('optional');
    expect((await checkForUpdate({ base: 'https://x.ru', storage, installed, fetchImpl: ok({ ...release, minVersionCode: 6 }), now: now + 1000 })).status).toBe('required');
  });

  it('survives a broken storage', async () => {
    const broken: UpdateStorage = { get: async () => { throw new Error('db'); }, put: async () => { throw new Error('db'); } };
    await expect(remindLater(broken, 6)).resolves.toBeUndefined();
    expect((await checkForUpdate({ base: 'https://x.ru', storage: broken, installed, fetchImpl: ok(release) })).status).toBe('optional');
  });
});

describe('administrator form', () => {
  const form = { latestVersion: '0.3.0', latestVersionCode: '6', minVersionCode: '', downloadUrl: ' https://drive.google.com/file/d/abc/view ', notes: ' Новое ' };
  it('builds the payload with trimmed values and default minimum 0', () => {
    expect(buildAppVersion(form)).toEqual({ ok: true, payload: release });
  });
  it('accepts a four-part release on the federation host and compares it with an older version code', async () => {
    const direct = { ...release, latestVersion: '0.9.4.1', latestVersionCode: 29, downloadUrl: 'https://itftkdrm.ru/app/releases/TKDapp-0.9.4.1.apk' };
    expect(buildAppVersion({ ...form, latestVersion: direct.latestVersion, latestVersionCode: '29', downloadUrl: direct.downloadUrl })).toEqual({ ok: true, payload: direct });
    const info = await fetchAppVersion('https://itftkdrm.ru', ok(direct));
    expect(compareVersion({ versionName: '0.9.4', versionCode: 28 }, info)).toBe('optional');
  });
  it('explains what is wrong', () => {
    for (const patch of [{ latestVersion: 'abc' }, { latestVersionCode: '0' }, { latestVersionCode: '6.5' }, { minVersionCode: '7' }, { minVersionCode: 'x' }, { downloadUrl: 'https://example.com/a' }, { notes: 'x'.repeat(2001) }]) {
      const result = buildAppVersion({ ...form, ...patch });
      expect(result.ok).toBe(false);
    }
  });
  it('saves with the bearer token and surfaces the server error', async () => {
    const fetchImpl = ok(release);
    expect(await saveAppVersion('https://x.ru', 'tok', release, fetchImpl)).toEqual(release);
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://x.ru/api/mobile/app-version');
    expect(init.method).toBe('PUT');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    const denied = vi.fn(async () => ({ ok: false, status: 403, json: async () => ({ error: 'Недостаточно прав' }) }) as Response) as unknown as typeof fetch;
    await expect(saveAppVersion('https://x.ru', 'tok', release, denied)).rejects.toThrow('Недостаточно прав');
  });
});

describe('re-check on resume (0.6.0)', () => {
  const t0 = 1_800_000_000_000;
  it('always checks on launch and after a manual refresh', () => {
    expect(shouldRecheck('launch', t0, t0)).toBe(true);
    expect(shouldRecheck('manual', t0, t0 + 1000)).toBe(true);
    expect(shouldRecheck('resume', null, t0)).toBe(true);
  });
  it('checks on return to the foreground at most once per 30 minutes', () => {
    expect(RECHECK_THROTTLE_MS).toBe(30 * 60 * 1000);
    expect(shouldRecheck('resume', t0, t0 + 60_000)).toBe(false);
    expect(shouldRecheck('resume', t0, t0 + RECHECK_THROTTLE_MS - 1)).toBe(false);
    expect(shouldRecheck('resume', t0, t0 + RECHECK_THROTTLE_MS)).toBe(true);
    expect(shouldRecheck('resume', t0, t0 + 5_000, 1_000)).toBe(true);
  });
  it('checks again when the phone clock went backwards', () => {
    expect(shouldRecheck('resume', t0, t0 - 1)).toBe(true);
  });
});
