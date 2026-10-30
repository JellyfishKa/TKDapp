/**
 * Web sign-out paths of the real src/local.ts (with dbPlatform switched to a stand-in): the secrets are always
 * forgotten even when the web compaction (VACUUM) fails, extra connection pragmas run, opening goes through the
 * platform's retry, and a session without a PIN is signed out.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SqliteFake } from './testing/sqliteFake';

const h = vi.hoisted(() => ({
  fake: null as unknown as SqliteFake, secure: new Map<string, string>(), bytes: 1,
  wipe: vi.fn(async (_db: unknown) => {}), opens: 0,
}));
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
// The SQLCipher fake needs a key on every connection, so the stand-in keeps encryption on and changes the rest.
vi.mock('./dbPlatform', () => ({
  encrypted: true,
  separateWriteConnection: true,
  connectionPragmas: 'PRAGMA foreign_keys = ON;',
  afterAccountWipe: (db: unknown) => h.wipe(db),
  openWithRetry: (open: () => Promise<unknown>) => { h.opens += 1; return open(); },
  openProblem: (error: unknown) => error,
  isOtherTabProblem: () => false,
}));

async function startApp() { vi.resetModules(); return import('./local'); }
async function signedIn() {
  const local = await startApp();
  await local.saveSession('https://tkd.test', 'access', 'refresh');
  await local.storeCollections({ athletes: [{ id: 1, fullName: 'Спортсмен' }] }, true);
  await local.saveProfile({ name: 'Федерация' }, { id: 1, fullName: 'Тренер', role: 'coach', groupIds: [] }, '5');
  await local.savePin('2468');
  return local;
}

beforeEach(async () => {
  await import('expo-sqlite');
  h.fake.reset(); h.secure.clear(); h.bytes = 1; h.opens = 0;
  h.wipe.mockReset(); h.wipe.mockImplementation(async (_db: unknown) => {});
});

describe('web sign-out', () => {
  it('compacts the database after the rows are deleted', async () => {
    const local = await signedIn();
    await local.signOutAccount();
    expect(h.wipe).toHaveBeenCalledOnce();
    expect(h.fake.records('athletes')).toEqual([]);
  });

  it('a failed VACUUM is logged, and the session and PIN are still forgotten', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const local = await signedIn();
    h.wipe.mockRejectedValue(new Error('database or disk is full'));
    await expect(local.signOutAccount()).resolves.toBeUndefined();
    expect(await local.getSession()).toBeNull();
    expect(h.secure.has('tkdapp.session.refresh')).toBe(false);
    expect(await local.hasPin()).toBe(false);
    expect(h.fake.records('athletes')).toEqual([]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('0.8.7: the device id survives the web wipe (a session without a PIN, «Сменить федерацию»)', async () => {
    const local = await signedIn();
    const id = await local.deviceId();
    await local.forgetSessionWithoutPin();
    await local.clearAccount();
    expect(h.secure.get('tkdapp.device.id')).toBe(id);
  });

  it('unsent changes still refuse the sign-out before anything is deleted', async () => {
    const local = await signedIn();
    await local.enqueue({ id: 'c1', type: 'attendance.mark', payload: {}, createdAt: new Date().toISOString() } as never);
    await expect(local.signOutAccount()).rejects.toBeInstanceOf(local.UnsentChangesError);
    expect(h.wipe).not.toHaveBeenCalled();
    expect(await local.getSession()).not.toBeNull();
  });

  it('0.8.7 «Устройство отключено»: the session and PIN go, unsent changes and the data stay (no silent wipe)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const local = await signedIn();
    await local.enqueue({ id: 'c1', type: 'attendance.mark', payload: {}, createdAt: new Date().toISOString() } as never);
    await local.forgetSessionWithoutPin();
    expect(await local.getSession()).toBeNull();
    expect(await local.hasPin()).toBe(false);
    expect(h.fake.outboxIds()).toEqual(['c1']);
    expect(h.fake.records('athletes')).toHaveLength(1);
    expect(h.wipe).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('opening', () => {
  it('goes through the platform retry once per opening and runs the extra pragmas', async () => {
    const local = await startApp();
    await Promise.all([local.openLocal(), local.openLocal()]);
    expect(h.opens).toBe(1);
    expect(h.fake.log.some(event => event.sql === 'PRAGMA foreign_keys = ON' || event.sql === 'PRAGMA foreign_keys = ON;')).toBe(true);
  });
});

describe('session without a PIN (web start)', () => {
  it('is signed out completely', async () => {
    let local = await signedIn();
    h.secure.delete('tkdapp.pin.hash');
    local = await startApp();
    await local.forgetSessionWithoutPin();
    expect(await local.getSession()).toBeNull();
    expect(await local.readProfile()).toBeNull();
    expect(h.fake.records('athletes')).toEqual([]);
  });

  it('with unsent changes keeps them but still forgets the session', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let local = await signedIn();
    await local.enqueue({ id: 'c1', type: 'attendance.mark', payload: {}, createdAt: new Date().toISOString() } as never);
    h.secure.delete('tkdapp.pin.hash');
    local = await startApp();
    await local.forgetSessionWithoutPin();
    expect(await local.getSession()).toBeNull();
    expect(h.secure.has('tkdapp.session.refresh')).toBe(false);
    expect((await local.readOutbox()).map(command => command.id)).toEqual(['c1']);
    warn.mockRestore();
  });
});
