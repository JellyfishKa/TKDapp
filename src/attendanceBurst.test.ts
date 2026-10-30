/**
 * «Attendance taps lost during sync» — deterministic reproductions on the REAL src/local.ts, src/sync.ts and
 * src/writeQueue.ts over a stateful SQLCipher fake (src/testing/sqliteFake.ts) and a backend model with command-id
 * idempotency (src/testing/fakeServer.ts). No timers, no device: every interleaving is forced by hooks.
 *
 * `appModel` mirrors src/shell/actions.ts queueChange() (optimistic outbox → queueCommand → loadData → debounced
 * silent sync) and src/shell/useSync.ts runSync() (one sync at a time; a silent sync asked for meanwhile runs once
 * more afterwards), because the app shell cannot be rendered under vitest. Keep it in step with those when they change.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppData } from './sync';
import type { Collections, Command, Entity, Staff } from './types';
import type { SqliteFake } from './testing/sqliteFake';
import { createFakeServer, type FakeServer } from './testing/fakeServer';

const h = vi.hoisted(() => ({
  fake: null as unknown as SqliteFake,
  server: null as unknown as FakeServer,
  secure: new Map<string, string>(),
  uuid: 0,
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
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: async (_algorithm: string, value: string) => `digest:${value}`,
}));
vi.mock('./api', () => ({
  sendCommands: (...args: Parameters<FakeServer['api']['sendCommands']>) => h.server.api.sendCommands(...args),
  changes: () => h.server.api.changes(),
  bootstrap: () => h.server.api.bootstrap(),
}));
vi.mock('./schedule/scheduleSync', () => ({ ensureScheduledLessons: async () => 0 }));

const BASE = 'https://tkd.test';
const LESSON = 4;
const ATHLETES = Array.from({ length: 12 }, (_, index) => index + 1);
const staff: Staff = { id: 21, fullName: 'Тренер Тест', role: 'coach', groupIds: [7] };
const seed: Collections = {
  groups: [{ id: 7, name: 'Младшие', pointId: 3 }],
  lessons: [{ id: LESSON, groupId: 7, startsAt: '2026-10-19T15:30:00.000Z', endsAt: '2026-10-19T17:00:00.000Z', kind: 'group', version: 1 }],
  athletes: ATHLETES.map(id => ({ id, fullName: `Спортсмен ${id}`, status: 'active', version: 1 })),
  memberships: ATHLETES.map(id => ({ id: `7:${id}`, groupId: 7, athleteId: id, active: true, version: 1 })),
};

const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0));
function gate() {
  let open!: () => void;
  const opened = new Promise<void>(resolve => { open = resolve; });
  return { opened, open };
}

/** A new app process: module state (open connection, write queue, sync chain) starts empty; the database file stays. */
async function startApp() {
  vi.resetModules();
  const local = await import('./local');
  const sync = await import('./sync');
  const { createTrailingDebounce } = await import('./writeQueue');
  return { local, sync, createTrailingDebounce };
}
type App = Awaited<ReturnType<typeof startApp>>;

function appModel(app: App, initial: AppData) {
  const state = { data: initial, lock: false, again: false, running: Promise.resolve() as Promise<void>, syncResults: [] as AppData[], errors: [] as unknown[] };
  const timer: { callback: null | (() => void) } = { callback: null };
  const debounce = app.createTrailingDebounce(() => { state.running = refresh(true); }, 1800, {
    set: callback => { timer.callback = callback; return callback; },
    clear: () => { timer.callback = null; },
  });
  async function refresh(silent: boolean): Promise<void> {
    if (state.lock) { if (silent) state.again = true; return; }
    state.lock = true;
    try {
      const next = await app.sync.synchronize(BASE, 'token', state.data, { manual: !silent });
      state.syncResults.push(next); state.data = next;
    } catch (error) { state.errors.push(error); }
    finally { state.lock = false; if (state.again) { state.again = false; debounce.schedule(); } }
  }
  /** AttendanceScreen: add('attendance.upsert', …, attendanceVersionFor(athlete) || { id: 'new', version: 0 }). */
  async function tap(athleteId: number, present: boolean): Promise<Command> {
    const row = (state.data.collections.attendance || []).find(item => String(item.athleteId) === String(athleteId) && String(item.lessonId) === String(LESSON));
    const command = app.sync.newCommand('attendance.upsert', { lessonId: LESSON, athleteId, present }, row?.id ?? 'new', row?.version ?? 0);
    state.data = { ...state.data, outbox: [...state.data.outbox, command] };
    await app.sync.queueCommand(command);
    state.data = await app.sync.loadData(state.data.federation, state.data.staff);
    debounce.schedule();
    return command;
  }
  /** Fires the debounced silent sync until nothing is pending or running. */
  async function drain(): Promise<void> {
    for (let round = 0; round < 30; round++) {
      await state.running; await settle();
      if (timer.callback) { const callback = timer.callback; timer.callback = null; callback(); continue; }
      if (!state.lock) return;
    }
    throw new Error('sync did not settle');
  }
  return { state, tap, drain, refresh };
}

const present = (data: AppData) => (data.collections.attendance || []).filter((row: Entity) => String(row.lessonId) === String(LESSON) && row.present === true)
  .map(row => Number(row.athleteId)).sort((a, b) => a - b);

async function signedIn() {
  const app = await startApp();
  const data = await app.sync.acceptBootstrap({ federation: { name: 'Федерация' }, staff, collections: seed, cursor: '1' });
  return { app, data };
}

beforeEach(async () => {
  await import('expo-sqlite');
  h.fake.reset();
  h.secure.clear();
  h.uuid = 0;
  h.server = createFakeServer(seed);
});

describe('attendance burst while a sync runs', () => {
  it('sends every tap exactly once although taps land mid-send, before the snapshot fetch and while the snapshot replacement holds the write lock', async () => {
    const { app, data } = await signedIn();
    // A write that has to wait for the snapshot transaction fails at once, as on a slow phone past the busy timeout.
    h.fake.setBusyMode('fail');
    const model = appModel(app, data);
    const taps: Promise<Command>[] = [];
    const burst = (ids: number[]) => { for (const id of ids) taps.push(model.tap(id, true)); };
    const injected = { send: false, changes: false, commit: false };
    h.server.hooks.beforeApply = async () => { if (!injected.send) { injected.send = true; burst([5, 6, 7, 8]); await settle(); } };
    h.server.hooks.beforeChanges = async () => { if (!injected.changes) { injected.changes = true; burst([9, 10]); await settle(); } };
    h.fake.hooks.before = async ({ sql, inTransaction }) => {
      if (sql === 'COMMIT' && inTransaction && injected.changes && !injected.commit) { injected.commit = true; burst([11, 12]); await settle(); }
    };

    burst([1, 2, 3, 4]);
    await Promise.all(taps.slice(0, 4));
    await model.drain();
    const commands = await Promise.all(taps);

    expect(injected).toEqual({ send: true, changes: true, commit: true });
    expect(model.state.errors).toEqual([]);
    expect(commands).toHaveLength(12);
    // Exactly once on the server, never resent, one row per athlete.
    expect([...h.server.executed].sort()).toEqual(commands.map(command => command.id).sort());
    expect(new Set(h.server.received.map(command => command.id)).size).toBe(h.server.received.length);
    expect([...h.server.attendance.values()].map(row => [Number(row.athlete_id), row.present, row.version]).sort((a, b) => Number(a[0]) - Number(b[0])))
      .toEqual(ATHLETES.map(id => [id, true, 1]));
    expect(h.fake.outboxIds()).toEqual([]);
    expect(await app.local.readConflicts()).toEqual([]);
    // The phone shows all twelve marks, none of them still pending.
    const fresh = await app.sync.loadData(data.federation, data.staff);
    expect(present(fresh)).toEqual(ATHLETES);
    expect((fresh.collections.attendance || []).filter(row => row.pendingSync)).toEqual([]);
    expect(present(model.state.data)).toEqual(ATHLETES);
  });

  it('keeps taps made during the snapshot replacement visible in the result of that same sync (no flicker)', async () => {
    const { app, data } = await signedIn();
    const model = appModel(app, data);
    const late: Promise<Command>[] = [];
    let armed = false;
    h.server.hooks.beforeChanges = () => { armed = late.length === 0; };
    h.fake.hooks.before = async ({ sql, inTransaction }) => {
      if (armed && inTransaction && sql === 'COMMIT') { armed = false; late.push(model.tap(11, true), model.tap(12, true)); await settle(); }
    };
    await model.tap(1, true);
    await model.refresh(true);
    await Promise.all(late);
    // The sync that replaced the snapshot finished after the two taps were queued: its result must show them.
    const result = model.state.syncResults[0];
    expect(present(result)).toEqual([1, 11, 12]);
    expect(result.outbox.map(command => command.payload.athleteId)).toEqual([11, 12]);
    await model.drain();
    expect(present(await app.sync.loadData(data.federation, data.staff))).toEqual([1, 11, 12]);
    expect(h.fake.outboxIds()).toEqual([]);
  });

  it('ends on the last tap when one athlete is toggled three times while the first toggle is in flight', async () => {
    const { app, data } = await signedIn();
    const model = appModel(app, data);
    const inFlight = gate(); const release = gate();
    h.server.hooks.beforeApply = async command => {
      if (command.payload.athleteId === 1 && command.payload.present === true && !h.server.executed.length) { inFlight.open(); await release.opened; }
    };
    await model.tap(1, true);
    const firstSync = model.refresh(true);
    await inFlight.opened;
    await model.tap(1, false);
    await model.tap(1, true);
    await model.tap(1, false);
    release.open();
    await firstSync;
    await model.drain();

    expect(model.state.errors).toEqual([]);
    expect(await app.local.readConflicts()).toEqual([]);
    expect(h.server.attendance.get(`${LESSON}:1`)).toMatchObject({ present: false });
    expect(h.fake.outboxIds()).toEqual([]);
    expect(present(await app.sync.loadData(data.federation, data.staff))).toEqual([]);
    // The two middle toggles were superseded on the phone and never sent.
    expect(h.server.executed).toHaveLength(2);
  });
});

describe('app killed around the outbox', () => {
  it('keeps a tap that was saved but not sent when the app is killed, and sends it once after restart', async () => {
    let { app } = await signedIn();
    const command = app.sync.newCommand('attendance.upsert', { lessonId: LESSON, athleteId: 3, present: true }, 'new', 0);
    await app.sync.queueCommand(command);
    h.fake.crash();

    app = await startApp();
    expect(h.fake.outboxIds()).toEqual([command.id]);
    const profile = await app.local.readProfile();
    expect(profile).not.toBeNull();
    let data = await app.sync.loadData(profile!.federation, profile!.staff);
    expect(present(data)).toEqual([3]);
    data = await app.sync.synchronize(BASE, 'token', data);

    expect(h.server.received.map(item => item.id)).toEqual([command.id]);
    expect(h.fake.outboxIds()).toEqual([]);
    expect(present(data)).toEqual([3]);
  });

  it('resends a command whose response was lost, and the server answers the replay without a second row', async () => {
    let { app, data } = await signedIn();
    const command = app.sync.newCommand('attendance.upsert', { lessonId: LESSON, athleteId: 5, present: true }, 'new', 0);
    await app.sync.queueCommand(command);
    h.server.hooks.afterApply = () => { h.server.hooks.afterApply = undefined; throw new Error('Network request failed'); };
    await expect(app.sync.synchronize(BASE, 'token', data)).rejects.toThrow('Network request failed');
    expect(h.fake.outboxIds()).toEqual([command.id]);
    h.fake.crash();

    app = await startApp();
    data = await app.sync.loadData(data.federation, data.staff);
    data = await app.sync.synchronize(BASE, 'token', data);

    expect(h.server.received.map(item => item.id)).toEqual([command.id, command.id]);
    expect(h.server.executed).toEqual([command.id]);
    expect(h.server.attendance.get(`${LESSON}:5`)).toMatchObject({ present: true, version: 1 });
    expect(h.fake.outboxIds()).toEqual([]);
    expect(await app.local.readConflicts()).toEqual([]);
    expect(present(data)).toEqual([5]);
  });

  it('replays the lost-response command with its original version before a newer toggle queued before the kill', async () => {
    let { app, data } = await signedIn();
    const first = app.sync.newCommand('attendance.upsert', { lessonId: LESSON, athleteId: 6, present: true }, 'new', 0);
    await app.sync.queueCommand(first);
    h.server.hooks.afterApply = () => { h.server.hooks.afterApply = undefined; throw new Error('Network request failed'); };
    await expect(app.sync.synchronize(BASE, 'token', data)).rejects.toThrow('Network request failed');
    const second = app.sync.newCommand('attendance.upsert', { lessonId: LESSON, athleteId: 6, present: false }, 'new', 0);
    await app.sync.queueCommand(second);
    h.fake.crash();

    app = await startApp();
    data = await app.sync.synchronize(BASE, 'token', await app.sync.loadData(data.federation, data.staff));

    expect(h.server.executed).toEqual([first.id, second.id]);
    expect(h.server.attendance.get(`${LESSON}:6`)).toMatchObject({ present: false, version: 2 });
    expect(await app.local.readConflicts()).toEqual([]);
    expect(h.fake.outboxIds()).toEqual([]);
  });

  it('keeps the previous snapshot and the outbox when the app is killed in the middle of the snapshot replacement', async () => {
    let { app, data } = await signedIn();
    const command = app.sync.newCommand('attendance.upsert', { lessonId: LESSON, athleteId: 2, present: true }, 'new', 0);
    await app.sync.queueCommand(command);
    let killed = false;
    h.server.hooks.beforeChanges = () => {
      h.fake.hooks.before = ({ sql, inTransaction }) => {
        if (!killed && inTransaction && sql.startsWith('INSERT OR REPLACE INTO records')) { killed = true; h.fake.crash(); }
      };
    };
    await expect(app.sync.synchronize(BASE, 'token', data)).rejects.toThrow(/killed/);
    expect(killed).toBe(true);
    h.fake.hooks.before = null;
    h.server.hooks.beforeChanges = undefined;

    app = await startApp();
    // The command reached the server before the kill; the half-written snapshot never became visible.
    // 0.8.2: the applied command stays in the outbox (marked applied) until a snapshot is stored, so the tick still shows.
    expect(h.fake.outboxIds()).toEqual([command.id]);
    expect(h.fake.meta(`applied:${command.id}`)).toBe('1');
    expect(h.fake.records('lessons')).toHaveLength(1);
    expect(h.fake.records('athletes')).toHaveLength(ATHLETES.length);
    expect(h.fake.records('attendance')).toEqual([]);
    expect(present(await app.sync.loadData(data.federation, data.staff))).toEqual([2]);
    data = await app.sync.synchronize(BASE, 'token', await app.sync.loadData(data.federation, data.staff));
    expect(present(data)).toEqual([2]);
    expect(h.server.executed).toEqual([command.id]);
    expect(h.fake.outboxIds()).toEqual([]);
    expect(h.fake.meta(`applied:${command.id}`)).toBeUndefined();
  });
});

describe('the lock model itself', () => {
  it('fails a write that bypasses the write queue with «database is locked» while the snapshot transaction holds the lock', async () => {
    const { app } = await signedIn();
    h.fake.setBusyMode('fail');
    const raw = h.fake.rawConnection();
    await raw.execAsync("PRAGMA key = 'x';");
    let bypass: Promise<unknown> | null = null;
    h.fake.hooks.before = async ({ sql, inTransaction }) => {
      if (inTransaction && sql === 'COMMIT' && !bypass) { bypass = raw.runAsync('INSERT INTO outbox(id,data,created_at) VALUES(?,?,?)', 'raw', '{}', 'now').catch((error: Error) => error.message); await settle(); }
    };
    await app.local.storeCollections({ clubs: [{ id: 1, name: 'Клуб' }] }, true);
    expect(await bypass).toBe('database is locked');
    // Through src/local.ts the same insert waits for the lock instead.
    let queued: Promise<void> | null = null;
    h.fake.hooks.before = async ({ sql, inTransaction }) => {
      if (inTransaction && sql === 'COMMIT' && !queued) { queued = app.local.enqueue({ id: 'queued', type: 'attendance.upsert', payload: {} }); await settle(); }
    };
    await app.local.storeCollections({ clubs: [{ id: 1, name: 'Клуб' }] }, true);
    await queued;
    expect(h.fake.outboxIds()).toEqual(['queued']);
  });

  it('refuses statements on a write connection that was not keyed first (SQLCipher)', async () => {
    await signedIn();
    const raw = h.fake.rawConnection();
    await expect(raw.execAsync('BEGIN IMMEDIATE')).rejects.toThrow(/key missing/);
  });
});
