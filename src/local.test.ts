import { expect, it, vi } from 'vitest';
import type { Command } from './types';
import { supersededAttendanceIds } from './offlineQueue';

const state = vi.hoisted(() => ({
  rows: [] as Array<{ rowid: number; id: string; created_at: string; data: string }>,
  operations: [] as string[],
}));

vi.mock('expo-secure-store', () => ({ getItemAsync: async () => 'test-key' }));
vi.mock('expo-crypto', () => ({ getRandomBytes: () => new Uint8Array(32), randomUUID: () => 'unused' }));
vi.mock('expo-sqlite', () => ({
  openDatabaseAsync: async (_name: string, options?: { useNewConnection?: boolean }) => {
    state.operations.push(options?.useNewConnection ? 'open-new' : 'open-main');
    return {
      execAsync: async (sql: string) => { state.operations.push(sql); },
      runAsync: async (sql: string) => { state.operations.push(sql); },
      closeAsync: async () => { state.operations.push('close'); },
      getFirstAsync: async () => ({ cipher_version: '4' }),
      getAllAsync: async (sql: string) => {
        const rows = [...state.rows];
        if (sql.includes('ORDER BY rowid')) rows.sort((a, b) => a.rowid - b.rowid);
        else rows.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
        return rows.map(({ data }) => ({ data }));
      },
    };
  },
}));

import { openLocal, readOutbox, storeCollections } from './local';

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
    'open-new', "PRAGMA key = 'test-key';", 'BEGIN IMMEDIATE',
    'DELETE FROM records WHERE collection = ?',
    'INSERT OR REPLACE INTO records(collection,id,data) VALUES(?,?,?)',
    'COMMIT', 'close',
  ]);
});
