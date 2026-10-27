/**
 * PIN lock-out, «Выйти из аккаунта» and «Сменить федерацию» on the real src/local.ts over the SQLCipher fake
 * (coverage-matrix rows A1–A4).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SqliteFake } from './testing/sqliteFake';

const h = vi.hoisted(() => ({ fake: null as unknown as SqliteFake, secure: new Map<string, string>(), bytes: 1 }));
vi.mock('expo-sqlite', async () => {
  const { createSqliteFake } = await import('./testing/sqliteFake');
  h.fake ??= createSqliteFake();
  return h.fake.module;
});
vi.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => h.secure.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { h.secure.set(key, value); },
  deleteItemAsync: async (key: string) => { h.secure.delete(key); },
}));
vi.mock('expo-crypto', () => ({
  getRandomBytes: (size: number) => new Uint8Array(size).fill(h.bytes++),
  randomUUID: () => `salt-${h.bytes++}`,
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: async (_algorithm: string, value: string) => `digest:${value}`,
}));

async function startApp() { vi.resetModules(); return import('./local'); }
const MINUTE = 60_000;

beforeEach(async () => {
  await import('expo-sqlite');
  h.fake.reset(); h.secure.clear(); h.bytes = 1;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-19T12:00:00.000Z'));
});
afterEach(() => { vi.useRealTimers(); });

describe('PIN', () => {
  it('accepts 4–8 digits only', async () => {
    const local = await startApp();
    for (const bad of ['123', '123456789', '12a4', ' 1234', '']) await expect(local.savePin(bad)).rejects.toThrow('от 4 до 8 цифр');
    await local.savePin('2468');
    expect(await local.hasPin()).toBe(true);
    expect(await local.checkPin('2468')).toBe(true);
  });

  it('locks for 1 minute after the 5th wrong PIN, doubling per further failure, capped at 60 minutes', async () => {
    const local = await startApp();
    await local.savePin('2468');
    for (let i = 0; i < 4; i++) expect(await local.checkPin('0000')).toBe(false);
    expect(await local.checkPin('0000')).toBe(false); // 5th failure → 1 minute
    await expect(local.checkPin('2468')).rejects.toThrow('через 1 мин');
    vi.setSystemTime(Date.now() + MINUTE + 1);
    expect(await local.checkPin('0000')).toBe(false); // 6th → 2 minutes
    await expect(local.checkPin('2468')).rejects.toThrow('через 2 мин');
    for (let failures = 7; failures <= 12; failures++) {
      vi.setSystemTime(Date.now() + 61 * MINUTE);
      expect(await local.checkPin('0000')).toBe(false);
    }
    // 12th failure: 2^7 = 128 → capped at 60 minutes.
    await expect(local.checkPin('2468')).rejects.toThrow('через 60 мин');
  });

  it('forgets the failures after a correct PIN', async () => {
    const local = await startApp();
    await local.savePin('2468');
    for (let i = 0; i < 4; i++) await local.checkPin('0000');
    expect(await local.checkPin('2468')).toBe(true);
    expect(await local.checkPin('0000')).toBe(false); // 1st failure again, no lock
    expect(await local.checkPin('2468')).toBe(true);
  });

  it('keeps the lock across an app restart (stored, not in memory)', async () => {
    let local = await startApp();
    await local.savePin('2468');
    for (let i = 0; i < 5; i++) await local.checkPin('0000');
    local = await startApp();
    await expect(local.checkPin('2468')).rejects.toThrow('Слишком много попыток');
  });
});

describe('leaving the account', () => {
  async function signedIn() {
    const local = await startApp();
    await local.saveSession('https://tkd.test', 'access', 'refresh');
    await local.storeCollections({ athletes: [{ id: 1, fullName: 'Спортсмен' }] }, true);
    await local.saveProfile({ name: 'Федерация', primaryColor: '#112233' }, { id: 1, fullName: 'Тренер', role: 'coach', groupIds: [] }, '5');
    await local.savePin('2468');
    return local;
  }

  it('«Выйти из аккаунта» refuses while taps wait in the outbox and loses nothing', async () => {
    const local = await signedIn();
    await local.enqueue({ id: 'tap', type: 'attendance.upsert', payload: { lessonId: 1, athleteId: 1, present: true } });
    await expect(local.signOutAccount()).rejects.toBeInstanceOf(local.UnsentChangesError);
    expect(h.fake.outboxIds()).toEqual(['tap']);
    expect(h.secure.get('tkdapp.session.token')).toBe('access');
    expect(await local.hasPin()).toBe(true);
  });

  it('«Выйти из аккаунта» does not wait for applied changes that only wait for the next snapshot (0.8.2)', async () => {
    const local = await signedIn();
    await local.enqueue({ id: 'applied-tap', type: 'attendance.upsert', payload: { lessonId: 1, athleteId: 1, present: true } });
    await local.putMeta(local.appliedMetaKey('applied-tap'), '1');
    await local.enqueue({ id: 'waiting-tap', type: 'attendance.upsert', payload: { lessonId: 1, athleteId: 2, present: true } });
    await expect(local.signOutAccount()).rejects.toMatchObject({ count: 1 });
    await local.removeOutbox('waiting-tap');
    await local.signOutAccount();
    expect(h.fake.outboxIds()).toEqual([]);
    expect(await local.getSession()).toBeNull();
  });

  it('0.8.7: the device id is created once and kept by «Выйти из аккаунта» and «Сменить федерацию»', async () => {
    const local = await signedIn();
    const [first, again] = await Promise.all([local.deviceId(), local.deviceId()]);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(again).toBe(first);
    expect(h.secure.get('tkdapp.device.id')).toBe(first);
    await local.signOutAccount();
    await local.clearAccount();
    expect(h.secure.get('tkdapp.device.id')).toBe(first);
    // After a restart the stored id is read, not replaced; an invalid stored value is replaced.
    expect(await (await startApp()).deviceId()).toBe(first);
    h.secure.set('tkdapp.device.id', 'bad');
    expect(await (await startApp()).deviceId()).toMatch(/^[0-9a-f]{64}$/);
  });

  it('a refresh token rotated by the server replaces the stored one (0.8.2)', async () => {
    const local = await signedIn();
    await local.saveRefreshToken('refresh-2');
    expect(await local.getSession()).toEqual({ base: 'https://tkd.test', token: 'access', refreshToken: 'refresh-2' });
  });

  it('0.8.3: a token renewal answered after «Выйти» / «Сменить федерацию» does not write the old session back', async () => {
    const local = await signedIn();
    const renewal = local.sessionEpoch(); // read with the session when the renewal started
    await local.signOutAccount();
    await local.saveRefreshToken('refresh-old', renewal);
    await local.saveSession('https://tkd.test', 'access-old', 'refresh-old', renewal);
    expect(await local.getSession()).toBeNull();
    expect(h.secure.has('tkdapp.session.refresh')).toBe(false);
    // The next sign-in writes as usual; a renewal of the new session does too.
    await local.saveSession('https://tkd.test', 'access-new', 'refresh-new');
    await local.saveRefreshToken('refresh-new-2', local.sessionEpoch());
    expect(await local.getSession()).toEqual({ base: 'https://tkd.test', token: 'access-new', refreshToken: 'refresh-new-2' });
    const before = local.sessionEpoch();
    await local.clearAccount();
    await local.saveSession('https://tkd.test', 'access-new', 'refresh-x', before);
    expect([...h.secure.keys()]).toEqual([]);
  });

  it('0.8.3: the applied marks are read in one query', async () => {
    const local = await signedIn();
    await local.putMeta(local.appliedMetaKey('a'), '1');
    await local.putMeta(local.appliedMetaKey('b'), '1');
    await local.putMeta('attendance-applied:1:2', '{}');
    expect([...await local.readAppliedIds()].sort()).toEqual(['a', 'b']);
  });

  it('«Выйти из аккаунта» removes data, session and PIN but keeps the server, the key and the federation theme', async () => {
    const local = await signedIn();
    const key = h.secure.get('tkdapp.sqlcipher.key');
    await local.signOutAccount();
    expect(h.fake.records('athletes')).toEqual([]);
    expect(await local.getSession()).toBeNull();
    expect(await local.hasPin()).toBe(false);
    expect(await local.getServer()).toBe('https://tkd.test');
    expect(h.secure.get('tkdapp.sqlcipher.key')).toBe(key);
    expect(await local.readSavedFederation()).toMatchObject({ name: 'Федерация' });
    expect(await local.readProfile()).toBeNull();
  });

  it('«Сменить федерацию» deletes the database, its key, the server and the PIN; the next start gets a new key', async () => {
    let local = await signedIn();
    const key = h.secure.get('tkdapp.sqlcipher.key');
    await local.clearAccount();
    expect([...h.secure.keys()]).toEqual([]);
    expect(h.fake.records('athletes')).toEqual([]);
    expect(h.fake.meta('federation')).toBeUndefined();
    local = await startApp();
    await local.openLocal();
    expect(h.secure.get('tkdapp.sqlcipher.key')).toBeTruthy();
    expect(h.secure.get('tkdapp.sqlcipher.key')).not.toBe(key);
    expect(await local.readSavedFederation()).toBeNull();
  });

  it('0.8.9 «Оформление» is kept on the device across restarts and «Выйти из аккаунта», and reset by «Сменить федерацию»', async () => {
    let local = await signedIn();
    expect(await local.readAppearance()).toEqual({ theme: 'system', color: 'federation', textSize: 'normal' });
    await local.saveAppearance({ theme: 'dark', color: 'green', textSize: 'large' });
    local = await startApp();
    expect(await local.readAppearance()).toEqual({ theme: 'dark', color: 'green', textSize: 'large' });
    await local.signOutAccount();
    expect(await local.readAppearance()).toEqual({ theme: 'dark', color: 'green', textSize: 'large' });
    await local.clearAccount();
    expect(await (await startApp()).readAppearance()).toEqual({ theme: 'system', color: 'federation', textSize: 'normal' });
  });
});
