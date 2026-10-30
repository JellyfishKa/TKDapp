/**
 * 0.8.0 faster sync on the REAL src/local.ts + src/sync.ts over the stateful SQLCipher fake: the server leaves out
 * collections whose fingerprint matches the phone's copy; the phone keeps those, replaces the ones it receives in
 * full, and drops a fingerprint as soon as its copy stops being exactly the server's.
 */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ChangesResponse } from './api';
import type { Bootstrap, Command, Staff } from './types';
import type { SqliteFake } from './testing/sqliteFake';

const h = vi.hoisted(() => ({
  fake: null as unknown as SqliteFake,
  secure: new Map<string, string>(),
  uuid: 0,
  haves: [] as Array<Record<string, string>>,
  answer: null as null | ((have: Record<string, string>) => ChangesResponse),
  changesError: null as null | Error,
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
  getRandomBytes: (size: number) => new Uint8Array(size).fill(7),
  randomUUID: () => `00000000-0000-4000-8000-${String(++h.uuid).padStart(12, '0')}`,
}));
vi.mock('./api', () => ({
  changes: async (_base: string, _token: string, _cursor: string, have: Record<string, string> = {}) => {
    h.haves.push({ ...have });
    if (h.changesError) throw h.changesError;
    return h.answer!(have);
  },
  sendCommands: async (_base: string, _token: string, commands: Command[]) => ({ cursor: '9', results: commands.map(command => ({ id: command.id, status: 'applied',
    entity: { id: 77, groupId: 7, startsAt: '2026-10-21T15:30:00.000Z', endsAt: '2026-10-21T17:00:00.000Z', version: 1 } })) }),
  bootstrap: async () => { throw new Error('not used'); },
}));
vi.mock('./schedule/scheduleSync', () => ({ ensureScheduledLessons: async () => 0 }));

import type { AppData } from './sync';

let local: typeof import('./local');
let acceptBootstrap: typeof import('./sync').acceptBootstrap;
let readSyncStats: typeof import('./sync').readSyncStats;
let synchronize: typeof import('./sync').synchronize;

const staff: Staff = { id: 21, fullName: 'Тренер', role: 'coach', groupIds: [7] };
const fp = (char: string) => char.repeat(16);
const lesson = (id: number) => ({ id, group_id: 7, starts_at: `2026-10-${10 + id}T15:30:00.000Z`, version: 1 });
const boot: Bootstrap = {
  federation: { name: 'Федерация' }, staff, cursor: '5',
  collections: { clubs: [{ id: 1, name: 'Клуб' }], groups: [{ id: 7, name: 'Младшие' }], lessons: [lesson(1), lesson(2)] },
  fingerprints: { clubs: fp('a'), groups: fp('b'), lessons: fp('c'), unknownCollection: fp('d') },
};
const ids = (collection: string) => h.fake.records(collection).map(row => String(row.id)).sort();
let app: AppData;

beforeEach(async () => {
  h.fake?.reset(); h.secure.clear(); h.haves = []; h.answer = null; h.changesError = null;
  // A new app process per test: module state (open connection, write queue, sync chain) starts empty.
  vi.resetModules();
  local = await import('./local');
  ({ acceptBootstrap, readSyncStats, synchronize } = await import('./sync'));
  app = await acceptBootstrap(boot);
});

it('stores the bootstrap fingerprints of known collections and sends them as `have`', async () => {
  expect(JSON.parse(h.fake.meta('fingerprints')!)).toEqual({ clubs: fp('a'), groups: fp('b'), lessons: fp('c') });
  h.answer = () => ({ collections: {}, cursor: '6', fingerprints: { clubs: fp('a'), groups: fp('b'), lessons: fp('c') }, unchanged: ['clubs', 'groups', 'lessons'] });
  const next = await synchronize('https://tkd.test', 'token', app);
  expect(h.haves).toEqual([{ clubs: fp('a'), groups: fp('b'), lessons: fp('c') }]);
  // Nothing was sent: everything stays as stored.
  expect(next.collections.clubs?.map(row => row.id)).toEqual([1]);
  expect(next.collections.lessons?.map(row => row.id).sort()).toEqual([1, 2]);
  expect(next.cursor).toBe('6');
});

it('keeps omitted collections and fully replaces the returned ones (a row deleted on the server disappears)', async () => {
  h.answer = () => ({ collections: { lessons: [lesson(2), lesson(3)] }, cursor: '7', fingerprints: { clubs: fp('a'), groups: fp('b'), lessons: fp('e') }, unchanged: ['clubs', 'groups'] });
  const next = await synchronize('https://tkd.test', 'token', app);
  expect(ids('lessons')).toEqual(['2', '3']);
  expect(ids('clubs')).toEqual(['1']);
  expect(next.collections.groups?.map(row => row.name)).toEqual(['Младшие']);
  expect(JSON.parse(h.fake.meta('fingerprints')!)).toEqual({ clubs: fp('a'), groups: fp('b'), lessons: fp('e') });
  // An emptied collection arrives as [] and empties the phone's copy.
  h.answer = () => ({ collections: { groups: [] }, cursor: '8', fingerprints: { clubs: fp('a'), groups: fp('f'), lessons: fp('e') }, unchanged: ['clubs', 'lessons'] });
  await synchronize('https://tkd.test', 'token', next);
  expect(h.haves[1]).toEqual({ clubs: fp('a'), groups: fp('b'), lessons: fp('e') });
  expect(ids('groups')).toEqual([]);
  expect(ids('lessons')).toEqual(['2', '3']);
});

it('a merged command result drops that collection\'s fingerprint, so the next sync fetches it whole', async () => {
  await local.enqueue({ id: 'cmd-1', type: 'lesson.create', entityId: 'local:cmd-1', payload: { groupId: 7, startsAt: '2026-10-21T15:30:00.000Z', endsAt: '2026-10-21T17:00:00.000Z' } });
  h.answer = have => ({ collections: have.lessons ? {} : { lessons: [lesson(1), lesson(2), { ...lesson(77), id: 77 }] }, cursor: '9',
    fingerprints: { clubs: fp('a'), groups: fp('b'), lessons: fp('9') }, unchanged: Object.keys(have) });
  await synchronize('https://tkd.test', 'token', app);
  // The lesson from the command result was merged into the stored lessons → no fingerprint for lessons was sent.
  expect(h.haves[0]).toEqual({ clubs: fp('a'), groups: fp('b') });
  expect(ids('lessons')).toEqual(['1', '2', '77']);
  expect(JSON.parse(h.fake.meta('fingerprints')!).lessons).toBe(fp('9'));
});

it('an older server (no fingerprints) gets an empty `have` next time and its full snapshot replaces everything', async () => {
  h.answer = () => ({ collections: { clubs: [{ id: 1, name: 'Клуб 2' }], groups: [{ id: 7, name: 'Младшие' }], lessons: [lesson(1)] }, cursor: '6' });
  await synchronize('https://tkd.test', 'token', app);
  expect(JSON.parse(h.fake.meta('fingerprints')!)).toEqual({});
  expect(ids('lessons')).toEqual(['1']);
  await synchronize('https://tkd.test', 'token', app);
  expect(h.haves[1]).toEqual({});
});

it('deleted records drop the fingerprint of their collection', async () => {
  await local.deleteRecords([{ collection: 'clubs', id: 1 }]);
  expect(JSON.parse(h.fake.meta('fingerprints')!)).toEqual({ groups: fp('b'), lessons: fp('c') });
  expect(await local.readFingerprints()).toEqual({ groups: fp('b'), lessons: fp('c') });
});

it('a corrupt fingerprint value is ignored (full collections are asked for)', async () => {
  await local.putMeta('fingerprints', '{not json');
  expect(await local.readFingerprints()).toEqual({});
  await local.putMeta('fingerprints', JSON.stringify({ clubs: 'short', groups: fp('b') }));
  expect(await local.readFingerprints()).toEqual({ groups: fp('b') });
});

it('records the last successful sync with its duration, and the last error', async () => {
  h.answer = () => ({ collections: {}, cursor: '6' });
  await synchronize('https://tkd.test', 'token', app);
  const ok = await readSyncStats();
  expect(Date.parse(ok.lastSuccessAt!)).toBeGreaterThan(0);
  expect(ok.durationMs).toBeGreaterThanOrEqual(0);
  h.changesError = Object.assign(new Error('Внутренняя ошибка сервера'), { status: 500 });
  await expect(synchronize('https://tkd.test', 'token', app)).rejects.toThrow();
  const failed = await readSyncStats();
  expect(failed.lastError).toBe('Внутренняя ошибка сервера');
  expect(failed.lastSuccessAt).toBe(ok.lastSuccessAt);
  // A 401 is renewed by the caller and is not remembered as a sync problem.
  h.changesError = Object.assign(new Error('Недействительный токен'), { status: 401 });
  await expect(synchronize('https://tkd.test', 'token', app)).rejects.toThrow();
  expect((await readSyncStats()).lastError).toBe('Внутренняя ошибка сервера');
});
