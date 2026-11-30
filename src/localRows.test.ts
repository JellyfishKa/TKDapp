/**
 * Outbox, conflicts and meta rows on the real src/local.ts over the SQLCipher fake: what is written is read back, a
 * removal removes only its own row, and every removal waits for a running snapshot write instead of failing with
 * «database is locked».
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SqliteFake } from './testing/sqliteFake';
import type { Command, Conflict } from './types';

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
const command = (id: string): Command => ({ id, type: 'attendance.upsert', baseVersion: 0, payload: { lessonId: 4, athleteId: 9, present: true } });
const conflict = (id: string, error = `Конфликт ${id}`): Conflict => ({ id, command: command(`cmd-${id}`), result: { id: `cmd-${id}`, status: 'conflict', error } });

beforeEach(async () => {
  await import('expo-sqlite');
  h.fake.reset(); h.secure.clear();
});

describe('outbox rows', () => {
  it('reads commands back in the order they were queued and removes one by id', async () => {
    const local = await startApp();
    expect(await local.readOutbox()).toEqual([]);
    for (const id of ['z', 'a', 'm']) await local.enqueue(command(id));
    expect(await local.readOutbox()).toEqual([command('z'), command('a'), command('m')]);
    await local.removeOutbox('a');
    expect(await local.readOutbox()).toEqual([command('z'), command('m')]);
    await local.removeOutbox('missing');
    expect(h.fake.outboxIds()).toEqual(['z', 'm']);
  });
});

describe('conflict rows', () => {
  it('rolls back a failed retry and queues only one of two concurrent decisions', async () => {
    const local = await startApp();
    await local.addConflict(conflict('c'));
    await local.enqueue(command('already-queued'));
    await expect(local.requeueConflict('c', command('already-queued'))).rejects.toThrow(/UNIQUE/);
    expect(await local.readConflicts()).toEqual([conflict('c')]);
    await Promise.all(['first', 'second'].map(id => local.requeueConflict('c', command(id))));
    expect(await local.readConflicts()).toEqual([]);
    expect((await local.readOutbox()).map(row => row.id)).toEqual(['already-queued', 'first']);
  });

  it('reads conflicts back, replaces one with the same id and removes one by id', async () => {
    const local = await startApp();
    expect(await local.readConflicts()).toEqual([]);
    await local.addConflict(conflict('1'));
    await local.addConflict(conflict('2'));
    await local.addConflict(conflict('1', 'Новый'));
    expect(await local.readConflicts()).toEqual([conflict('1', 'Новый'), conflict('2')]);
    await local.removeConflict('1');
    expect(await local.readConflicts()).toEqual([conflict('2')]);
  });
});

describe('meta rows', () => {
  it('stores, replaces and deletes one key, leaving the others', async () => {
    const local = await startApp();
    await local.putMeta('a', '1');
    await local.putMeta('b', '2');
    await local.putMeta('a', '3');
    expect([await local.getMeta('a'), await local.getMeta('b')]).toEqual(['3', '2']);
    await local.deleteMeta('a');
    expect([await local.getMeta('a'), await local.getMeta('b')]).toEqual([null, '2']);
  });
});

describe('write lock', () => {
  it('removals made while a snapshot is being written wait for it instead of failing with «database is locked»', async () => {
    const local = await startApp();
    await local.enqueue(command('c1'));
    await local.addConflict(conflict('k1'));
    await local.putMeta('flag', 'on');
    h.fake.setBusyMode('fail');
    let removals: Promise<unknown> | null = null;
    // The removals start while the snapshot transaction holds the write lock.
    h.fake.hooks.before = async ({ sql, inTransaction }) => {
      if (removals || !inTransaction || !sql.startsWith('INSERT OR REPLACE INTO records')) return;
      removals = Promise.all([local.removeOutbox('c1'), local.removeConflict('k1'), local.deleteMeta('flag')]);
      for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
    };
    await local.storeCollections({ clubs: [{ id: 1, name: 'Demo' }] }, true);
    expect(removals).not.toBeNull();
    await removals;
    expect(h.fake.outboxIds()).toEqual([]);
    expect(await local.readConflicts()).toEqual([]);
    expect(h.fake.meta('flag')).toBeUndefined();
    expect((await local.readCollections()).clubs).toEqual([{ id: 1, name: 'Demo' }]);
  });
});
