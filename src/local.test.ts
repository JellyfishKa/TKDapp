import { expect, it, vi } from 'vitest';
import type { Command } from './types';
import { supersededAttendanceIds } from './offlineQueue';

const state = vi.hoisted(() => ({
  rows: [] as Array<{ rowid: number; id: string; created_at: string; data: string }>,
  operations: [] as string[],
  args: [] as unknown[][],
  failNextRun: false,
  outboxCount: 0,
  deleted: [] as string[],
  secureValues: new Map<string, string>(),
}));

vi.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => state.secureValues.get(key) ?? 'test-key',
  setItemAsync: async (key: string, value: string) => { state.secureValues.set(key, value); },
  deleteItemAsync: async (key: string) => { state.deleted.push(key); },
}));
vi.mock('expo-crypto', () => ({ getRandomBytes: () => new Uint8Array(32), randomUUID: () => 'unused' }));
vi.mock('expo-sqlite', () => ({
  openDatabaseAsync: async (_name: string, options?: { useNewConnection?: boolean }) => {
    state.operations.push(options?.useNewConnection ? 'open-new' : 'open-main');
    return {
      execAsync: async (sql: string) => { state.operations.push(sql); },
      runAsync: async (sql: string, ...args: unknown[]) => {
        if (state.failNextRun) { state.failNextRun = false; throw new Error('database is locked'); }
        state.operations.push(sql); state.args.push(args);
      },
      closeAsync: async () => { state.operations.push('close'); },
      getFirstAsync: async (sql: string) => sql.includes('COUNT(*)') ? { count: state.outboxCount } : { cipher_version: '4' },
      getAllAsync: async (sql: string) => {
        const rows = [...state.rows];
        if (sql.includes('ORDER BY rowid')) rows.sort((a, b) => a.rowid - b.rowid);
        else rows.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
        return rows.map(({ data }) => ({ data }));
      },
    };
  },
}));

import { enqueue, getServer, getSession, openLocal, putMeta, readOutbox, saveSession, signOutAccount, storeCollections, UnsentChangesError } from './local';
import { activeServer as webServer } from './launch.web';

it('moves only the old federation origin in native sessions and preserves the credentials', async () => {
  state.secureValues.set('tkdapp.session.server', 'https://tkdrm.ru');
  state.secureValues.set('tkdapp.session.token', 'existing-token');
  state.secureValues.set('tkdapp.session.refresh', 'existing-refresh');
  try {
    expect(await getServer()).toBe('https://itftkdrm.ru');
    expect(await getSession()).toEqual({ base: 'https://itftkdrm.ru', token: 'existing-token', refreshToken: 'existing-refresh' });
    await saveSession('https://tkdrm.ru', 'new-token');
    expect(state.secureValues.get('tkdapp.session.server')).toBe('https://itftkdrm.ru');
    await saveSession('https://tkdrm.ru.example.org', 'new-token');
    expect(await getServer()).toBe('https://tkdrm.ru.example.org');
    expect(webServer('https://tkdrm.ru')).toBe('https://tkdrm.ru');
  } finally {
    state.secureValues.clear();
  }
});

it('preserves tap order when commands share a millisecond and UUID order is reversed', async () => {
  const timestamp = '2026-10-03T12:00:00.000Z';
  const first: Command = { id: 'z-first', type: 'attendance.upsert', baseVersion: 0, payload: { lessonId: 4, athleteId: 9, present: true } };
  const last: Command = { id: 'a-last', type: 'attendance.upsert', baseVersion: 0, payload: { lessonId: 4, athleteId: 9, present: false } };
  state.rows = [first, last].map((command, index) => ({ rowid: index + 1, id: command.id, created_at: timestamp, data: JSON.stringify(command) }));
  const commands = await readOutbox();
  expect(commands.map(command => command.id)).toEqual(['z-first', 'a-last']);
  expect(supersededAttendanceIds(commands)).toEqual(['z-first']);
});

it('sets the SQLCipher key on the write connection before beginning the transaction', async () => {
  await openLocal();
  state.operations = [];
  await storeCollections({ clubs: [{ id: 1, name: 'Demo' }] }, true);
  expect(state.operations).toEqual([
    'open-new', "PRAGMA key = 'test-key';", 'PRAGMA busy_timeout = 5000;', 'BEGIN IMMEDIATE',
    'DELETE FROM records WHERE collection = ?',
    'INSERT OR REPLACE INTO records(collection,id,data) VALUES(?,?,?)',
    'COMMIT', 'close',
  ]);
});

it('replaces cached website receipts on full sync and leaves them untouched when a server omits the collection', async () => {
  await openLocal();
  state.args = [];
  await storeCollections({ paymentReceipts: [{ id: 'line:4', athlete_id: 7, total_kopecks: 300000, period_start: '2026-10-01', reconciliation_required: false }] }, true);
  expect(state.args[0]).toEqual(['paymentReceipts']);
  expect(state.args[1].slice(0, 2)).toEqual(['paymentReceipts', 'line:4']);
  expect(JSON.parse(String(state.args[1][2]))).toMatchObject({ athleteId: 7, totalKopecks: 300000, periodStart: '2026-10-01', reconciliationRequired: false });
  state.args = [];
  await storeCollections({ paymentReceipts: [] }, true);
  expect(state.args).toEqual([['paymentReceipts']]);
  state.args = [];
  await storeCollections({ clubs: [] }, true);
  expect(state.args).toEqual([['clubs']]);
});

it('keys the main connection first, sets a busy timeout right after the key and opens it only once', async () => {
  vi.resetModules();
  state.operations = [];
  const fresh = await import('./local');
  await Promise.all([fresh.openLocal(), fresh.openLocal()]);
  expect(state.operations.filter(op => op === 'open-main')).toHaveLength(1);
  expect(state.operations.slice(0, 3)).toEqual(['open-main', "PRAGMA key = 'test-key';", 'PRAGMA busy_timeout = 5000;']);
});

it('serializes outbox inserts behind a running snapshot replacement (no «database is locked»)', async () => {
  await openLocal();
  state.operations = [];
  const snapshot = storeCollections({ clubs: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }] }, true);
  const tap = enqueue({ id: 'tap', type: 'attendance.upsert', payload: { lessonId: 1, athleteId: 2, present: true } });
  const meta = putMeta('cursor', '5');
  await Promise.all([snapshot, tap, meta]);
  const insert = state.operations.indexOf('INSERT INTO outbox(id,data,created_at) VALUES(?,?,?)');
  expect(insert).toBeGreaterThan(state.operations.indexOf('COMMIT'));
  expect(insert).toBeGreaterThan(state.operations.indexOf('close'));
  expect(state.operations.indexOf('INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)')).toBeGreaterThan(insert);
});

it('keeps writing after a failed write', async () => {
  await openLocal();
  state.operations = [];
  state.failNextRun = true;
  await expect(enqueue({ id: 'bad', type: 'x', payload: {} })).rejects.toThrow('database is locked');
  await enqueue({ id: 'good', type: 'x', payload: {} });
  expect(state.operations).toContain('INSERT INTO outbox(id,data,created_at) VALUES(?,?,?)');
});

it('signs out only with an empty outbox, keeping the server address and the federation theme', async () => {
  await openLocal();
  state.outboxCount = 2;
  state.deleted = [];
  await expect(signOutAccount()).rejects.toBeInstanceOf(UnsentChangesError);
  expect(state.deleted).toEqual([]);
  state.outboxCount = 0;
  state.operations = [];
  await signOutAccount();
  expect(state.operations).toEqual(['BEGIN IMMEDIATE', "DELETE FROM records; DELETE FROM outbox; DELETE FROM conflicts; DELETE FROM meta WHERE key <> 'federation';", 'COMMIT']);
  expect(state.deleted).toEqual(expect.arrayContaining(['tkdapp.session.token', 'tkdapp.session.refresh', 'tkdapp.pin.hash', 'tkdapp.pin.salt']));
  expect(state.deleted).not.toContain('tkdapp.session.server');
  expect(state.deleted).not.toContain('tkdapp.sqlcipher.key');
});
