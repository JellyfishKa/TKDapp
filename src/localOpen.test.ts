/**
 * openDatabase and writeRecords on the real src/local.ts over the SQLCipher fake: the database key is generated
 * once and reused, collection writes are merged or replaced, fingerprints track full replaces, and a failing
 * write triggers ROLLBACK so the phone keeps the last good snapshot.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SqliteFake } from './testing/sqliteFake';

const h = vi.hoisted(() => ({ fake: null as unknown as SqliteFake, secure: new Map<string, string>() }));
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
vi.mock('expo-crypto', () => ({ getRandomBytes: (size: number) => new Uint8Array(size).fill(7), randomUUID: () => 'unused' }));

async function startApp() { vi.resetModules(); return import('./local'); }

beforeEach(async () => {
  await import('expo-sqlite');
  h.fake.reset(); h.secure.clear();
});

describe('opening the database', () => {
  it('generates a 64-hex-character key from random bytes on first open', async () => {
    const local = await startApp();
    await local.openLocal();
    const key = h.secure.get('tkdapp.sqlcipher.key');
    // The crypto mock fills every byte with 7, so each byte encodes as '07'.
    expect(key).toBe('07'.repeat(32));
  });

  it('reuses the stored key on a fresh module import instead of generating a new one', async () => {
    const local = await startApp();
    await local.openLocal();
    // Replace the auto-generated key with a distinct value so a regeneration would be visible.
    const knownKey = 'ab'.repeat(32);
    h.secure.set('tkdapp.sqlcipher.key', knownKey);
    // Re-import simulates an app restart with the data still on disk.
    const local2 = await startApp();
    await local2.openLocal();
    // The stored key must not have been overwritten.
    expect(h.secure.get('tkdapp.sqlcipher.key')).toBe(knownKey);
  });
});

describe('storeCollections — replace behaviour', () => {
  it('replace=false merges new rows with existing ones', async () => {
    const local = await startApp();
    await local.storeCollections({ clubs: [{ id: 1, name: 'A' }] }, true);
    await local.storeCollections({ clubs: [{ id: 2, name: 'B' }] }, false);
    expect(h.fake.records('clubs')).toEqual([{ id: 1, name: 'A' }, { id: 2, name: 'B' }]);
  });

  it('replace=true deletes the collection first and inserts fresh rows', async () => {
    const local = await startApp();
    await local.storeCollections({ clubs: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }] }, false);
    await local.storeCollections({ clubs: [{ id: 3, name: 'C' }] }, true);
    expect(h.fake.records('clubs')).toEqual([{ id: 3, name: 'C' }]);
  });
});

describe('storeCollections — fingerprints', () => {
  it('stores a fingerprint for a replaced collection when a hash is supplied', async () => {
    const local = await startApp();
    await local.storeCollections({ clubs: [{ id: 1 }] }, true, { clubs: 'abcdef1234567890' });
    expect((await local.readFingerprints()).clubs).toBe('abcdef1234567890');
  });

  it('clears the fingerprint when replace=true but no hash is supplied', async () => {
    const local = await startApp();
    await local.storeCollections({ clubs: [{ id: 1 }] }, true, { clubs: 'abcdef1234567890' });
    await local.storeCollections({ clubs: [{ id: 2 }] }, true);
    expect((await local.readFingerprints()).clubs).toBeUndefined();
  });

  it('clears the fingerprint when replace=false (a merge can differ from the server snapshot)', async () => {
    const local = await startApp();
    await local.storeCollections({ clubs: [{ id: 1 }] }, true, { clubs: 'abcdef1234567890' });
    await local.storeCollections({ clubs: [{ id: 2 }] }, false);
    expect((await local.readFingerprints()).clubs).toBeUndefined();
  });

  it('keeps fingerprints for collections not touched by the update', async () => {
    const local = await startApp();
    await local.storeCollections({ clubs: [{ id: 1 }], groups: [{ id: 1 }] }, true, { clubs: 'abcdef1234567890', groups: '1234567890abcdef' });
    // Update only clubs; groups is not in the new payload.
    await local.storeCollections({ clubs: [{ id: 2 }] }, true);
    const fp = await local.readFingerprints();
    expect(fp.clubs).toBeUndefined();              // no hash supplied → cleared
    expect(fp.groups).toBe('1234567890abcdef');    // untouched → kept
  });
});

describe('storeCollections — rollback', () => {
  it('rolls back on a failing write and re-throws, leaving the previous data intact', async () => {
    const local = await startApp();
    await local.storeCollections({ clubs: [{ id: 1, name: 'Original' }] }, true);
    // Make all in-transaction INSERTs fail after the initial setup.
    h.fake.hooks.before = ({ sql, inTransaction }) => {
      if (inTransaction && sql.startsWith('INSERT OR REPLACE INTO records')) throw new Error('disk full');
    };
    await expect(local.storeCollections({ clubs: [{ id: 2, name: 'New' }] }, true)).rejects.toThrow('disk full');
    // ROLLBACK must have restored the previous snapshot.
    expect(h.fake.records('clubs')).toEqual([{ id: 1, name: 'Original' }]);
  });
});
