import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Command } from './types';
import { localIdFor } from './offlineQueue';

const state = vi.hoisted(() => ({
  outbox: [] as Command[],
  meta: new Map<string, string>(),
  sent: [] as Command[],
  conflicts: [] as Array<{ id: string; command: Command; result: { status: string; error?: string } }>,
  rejectParent: false,
  rejectLesson: false,
  attendanceVersion: new Map<string, number>(),
  attendanceAppliedIds: new Map<string, number>(),
  beforeSend: null as null | (() => Promise<void>),
  externalEdit: false,
  stored: [] as unknown[],
  calls: [] as string[],
  scheduleError: null as null | (Error & { status?: number }),
  changesError: null as null | (Error & { status?: number }),
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'new-command-id' }));
vi.mock('./local', () => ({
  readOutbox: async () => [...state.outbox],
  removeOutbox: async (id: string) => { state.outbox = state.outbox.filter(command => command.id !== id); },
  getMeta: async (key: string) => state.meta.get(key) || null,
  putMeta: async (key: string, value: string) => { state.meta.set(key, value); },
  deleteMeta: async (key: string) => { state.meta.delete(key); },
  appliedMetaKey: (id: string) => `applied:${id}`,
  readAppliedIds: async () => new Set([...state.meta.keys()].filter(key => key.startsWith('applied:')).map(key => key.slice('applied:'.length))),
  readCollections: async () => ({}),
  readConflicts: async () => [...state.conflicts],
  readFingerprints: async () => ({}),
  storeCollections: async (collections: unknown) => { state.stored.push(collections); },
  saveProfile: async () => {},
  addConflict: async (conflict: { id: string; command: Command; result: { status: string; error?: string } }) => { state.conflicts.push(conflict); },
  deleteRecords: async () => {},
  enqueue: async (command: Command) => { state.outbox.push(command); },
  requeueConflict: async (id: string, command: Command) => {
    if (!state.conflicts.some(row => row.id === id)) return;
    state.conflicts = state.conflicts.filter(row => row.id !== id);
    state.outbox.push(command);
  },
  removeConflict: async (id: string) => { state.conflicts = state.conflicts.filter(conflict => conflict.id !== id); },
}));
vi.mock('./api', () => ({
  bootstrap: async () => ({}),
  changes: async (_base: string, token: string) => {
    state.calls.push(`changes:${token}`);
    if (state.changesError) throw state.changesError;
    return { collections: {}, cursor: '2' };
  },
  sendCommands: async (_base: string, _token: string, commands: Command[]) => {
    state.sent.push(...commands);
    const command = commands[0];
    if (state.beforeSend) { const callback = state.beforeSend; state.beforeSend = null; await callback(); }
    if (command.type === 'attendance.upsert') {
      const key = `${command.payload.lessonId}:${command.payload.athleteId}`;
      const version = state.attendanceVersion.get(key) || 0;
      const alreadyApplied = state.attendanceAppliedIds.get(command.id);
      if (alreadyApplied !== undefined) return { cursor: '2', results: [{ id: command.id, status: 'applied', serverVersion: alreadyApplied }] };
      if (state.externalEdit) { state.externalEdit = false; state.attendanceVersion.set(key, version + 1); return { cursor: '2', results: [{ id: command.id, status: 'conflict', serverVersion: version + 1 }] }; }
      if (command.baseVersion !== version) return { cursor: '2', results: [{ id: command.id, status: 'conflict', serverVersion: version }] };
      state.attendanceVersion.set(key, version + 1);
      state.attendanceAppliedIds.set(command.id, version + 1);
      return { cursor: '2', results: [{ id: command.id, status: 'applied', serverVersion: version + 1 }] };
    }
    if (state.rejectParent && command.type === 'event.create') return { cursor: '0', results: [{ id: command.id, status: 'rejected', error: 'Нет доступа к клубу' }] };
    if (state.rejectLesson && command.type === 'lesson.create') return { cursor: '0', results: [{ id: command.id, status: 'rejected', error: 'Нет доступа к группе' }] };
    return { cursor: '2', results: [{ id: command.id, status: 'applied', entity: {
      id: command.type === 'event.create' ? 91 : command.type === 'lesson.create' ? 81 : 117,
      ...command.payload,
    } }] };
  },
}));
vi.mock('./schedule/scheduleSync', () => ({
  ensureScheduledLessons: async (base: string, token: string) => {
    state.calls.push(`schedule:${base}:${token}`);
    if (state.scheduleError) throw state.scheduleError;
    return 3;
  },
}));

import { acceptBootstrap, createSyncRetry, loadData, readUnsent, retryableSyncError, retryConflict, synchronize, SYNC_RETRY_DELAYS_MS } from './sync';

beforeEach(() => { state.outbox = []; state.meta.clear(); state.sent = []; state.conflicts = []; state.rejectParent = false; state.rejectLesson = false; state.attendanceVersion.clear(); state.attendanceAppliedIds.clear(); state.beforeSend = null; state.externalEdit = false; state.calls = []; state.scheduleError = null; state.changesError = null; });

const previous = { federation: { name: 'Федерация' }, staff: { id: 1, fullName: 'Тренер', role: 'coach' as const, groupIds: [] }, collections: {}, outbox: [], conflicts: [], cursor: '0' };
const mark = (id: string, athleteId: number, present: boolean): Command => ({ id, type: 'attendance.upsert', baseVersion: 0, payload: { lessonId: 4, athleteId, present } });

it('persists applied membership and trainer records before the outbox disappears', async () => {
  state.stored = [];
  state.outbox = [
    { id: 'membership', type: 'groupMembership.upsert', baseVersion: 0, payload: { groupId: 3, athleteId: 7, active: true } },
    { id: 'conducted', type: 'lesson.conducted', baseVersion: 2, payload: { lessonId: 81, conducted: true } },
  ];
  await synchronize('https://example.test', 'token', previous);
  expect(state.stored).toContainEqual({ memberships: [expect.objectContaining({ athleteId: 7, active: true })] });
  expect(state.stored).toContainEqual({ lessons: [expect.objectContaining({ lessonId: 81, conducted: true })] });
});

it('maps a queued trainer mark after lesson creation using initial server version', async () => {
  state.outbox = [
    { id: 'create-training', type: 'lesson.create', payload: { groupId: 3 } },
    { id: 'mark-training', type: 'lesson.conducted', baseVersion: 0, payload: { lessonId: 'local:create-training', conducted: true } },
  ];
  await synchronize('https://example.test', 'token', previous);
  expect(state.sent[1]).toMatchObject({ type: 'lesson.conducted', entityId: '81', baseVersion: 1, payload: { lessonId: '81' } });
});

it.each([[true, false], [false, true]])('sends only the latest offline attendance state %s -> %s', async (first, last) => {
  state.outbox = [mark('first', 9, first), mark('last', 9, last)];
  await synchronize('https://fed.example', 'token', previous);
  expect(state.sent.map(c => c.id)).toEqual(['last']);
  expect(state.sent[0].payload.present).toBe(last);
  expect(state.outbox).toEqual([]);
  expect(state.conflicts).toEqual([]);
});

it('keeps attendance commands for different athletes independent', async () => {
  state.outbox = [mark('first', 9, true), mark('other', 10, true), mark('last', 9, false)];
  await synchronize('https://fed.example', 'token', previous);
  expect(state.sent.map(c => c.id)).toEqual(['other', 'last']);
});

it('rebases a second toggle queued while the first is in flight using its own applied version', async () => {
  state.outbox = [mark('first', 9, true)];
  state.beforeSend = async () => { state.outbox.push(mark('second', 9, false)); };
  await synchronize('https://fed.example', 'token', previous);
  expect(state.sent.map(c => c.baseVersion)).toEqual([0, 1]);
  expect(state.attendanceVersion.get('4:9')).toBe(2);
  expect(state.conflicts).toEqual([]);
});

it('resumes a queued toggle after a self-applied command and restart', async () => {
  state.outbox = [mark('second', 9, false)];
  state.attendanceVersion.set('4:9', 1);
  state.meta.set('attendance-applied:4:9', JSON.stringify({ baseVersion: 0, serverVersion: 1 }));
  await synchronize('https://fed.example', 'token', previous);
  expect(state.sent[0].baseVersion).toBe(1);
  expect(state.conflicts).toEqual([]);
});

it('replays an in-flight command after a restart before sending its newer toggle', async () => {
  state.outbox = [mark('first', 9, true), mark('second', 9, false)];
  state.attendanceVersion.set('4:9', 1);
  state.meta.set('attendance-sent:first', JSON.stringify({ baseVersion: 0 }));
  state.attendanceAppliedIds.set('first', 1);
  await synchronize('https://fed.example', 'token', previous);
  expect(state.sent.map(c => c.id)).toEqual(['first', 'second']);
  expect(state.sent[1].baseVersion).toBe(1);
  expect(state.conflicts).toEqual([]);
});

it('preserves conflicts caused by another employee', async () => {
  state.outbox = [mark('second', 9, false)];
  state.attendanceVersion.set('4:9', 1);
  state.meta.set('attendance-applied:4:9', JSON.stringify({ baseVersion: 0, serverVersion: 1 }));
  state.externalEdit = true;
  await synchronize('https://fed.example', 'token', previous);
  expect(state.conflicts.map(c => c.id)).toEqual(['second']);
});

it('persists the parent ID and sends a dependent entry with that ID', async () => {
  const parent: Command = { id: 'parent-id', type: 'event.create', payload: { type: 'competition', clubId: 3, title: 'Кубок', startsOn: '2027-03-01', endsOn: '2027-03-02' } };
  const child: Command = { id: 'child-id', type: 'event.entry.create', payload: { eventId: localIdFor(parent.id), athleteId: 17 } };
  state.outbox = [parent, child];
  await synchronize('https://fed.example', 'token', { federation: { name: 'Федерация' }, staff: { id: 1, fullName: 'Тренер', role: 'coach', groupIds: [] }, collections: {}, outbox: [], conflicts: [], cursor: '0' });
  expect(state.sent.map(command => command.type)).toEqual(['event.create', 'event.entry.create']);
  expect(state.sent[1].payload.eventId).toBe('91');
  expect(state.meta.get(`idmap:${localIdFor(parent.id)}`)).toBe('91');
  expect(state.outbox).toEqual([]);
});

it('resumes a dependent entry after the parent was sent before an app restart', async () => {
  const parentId = localIdFor('parent-id');
  state.meta.set(`idmap:${parentId}`, '91');
  state.outbox = [{ id: 'child-id', type: 'event.entry.create', payload: { eventId: parentId, athleteId: 17 } }];
  await synchronize('https://fed.example', 'token', { federation: { name: 'Федерация' }, staff: { id: 1, fullName: 'Тренер', role: 'coach', groupIds: [] }, collections: {}, outbox: [], conflicts: [], cursor: '0' });
  expect(state.sent).toHaveLength(1);
  expect(state.sent[0].payload.eventId).toBe('91');
  expect(state.outbox).toEqual([]);
});

it('keeps a dependent entry queued until a rejected tournament is corrected', async () => {
  const parent: Command = { id: 'parent-id', type: 'event.create', payload: { type: 'competition', clubId: 3, title: 'Кубок', startsOn: '2027-03-01', endsOn: '2027-03-02' } };
  const child: Command = { id: 'child-id', type: 'event.entry.create', payload: { eventId: localIdFor(parent.id), athleteId: 17 } };
  state.outbox = [parent, child];
  state.rejectParent = true;
  await synchronize('https://fed.example', 'token', { federation: { name: 'Федерация' }, staff: { id: 1, fullName: 'Тренер', role: 'coach', groupIds: [] }, collections: {}, outbox: [], conflicts: [], cursor: '0' });
  expect(state.sent.map(command => command.type)).toEqual(['event.create']);
  expect(state.conflicts.map(conflict => conflict.id)).toEqual(['parent-id']);
  expect(state.outbox.map(command => command.id)).toEqual(['child-id']);

  state.rejectParent = false;
  await retryConflict(state.conflicts[0] as Parameters<typeof retryConflict>[0]);
  await synchronize('https://fed.example', 'token', { federation: { name: 'Федерация' }, staff: { id: 1, fullName: 'Тренер', role: 'coach', groupIds: [] }, collections: {}, outbox: [], conflicts: [], cursor: '0' });
  expect(state.sent.map(command => command.type)).toEqual(['event.create', 'event.create', 'event.entry.create']);
  expect(state.sent[2].payload.eventId).toBe('91');
  expect(state.outbox).toEqual([]);
});

const lessonParent: Command = { id: 'lesson-parent', type: 'lesson.create', payload: { groupId: 3, startsAt: '2027-03-01T10:00:00Z', endsAt: '2027-03-01T11:00:00Z' } };
const lessonMark = (id: string, present: boolean): Command => ({ id, type: 'attendance.upsert', baseVersion: 0, payload: { lessonId: localIdFor(lessonParent.id), athleteId: 17, present } });

it('sends a newly created lesson before its coalesced attendance', async () => {
  state.outbox = [lessonParent, lessonMark('first', true), lessonMark('last', false)];
  await synchronize('https://fed.example', 'token', previous);
  expect(state.sent.map(command => command.id)).toEqual(['lesson-parent', 'last']);
  expect(state.sent[1].payload).toMatchObject({ lessonId: '81', present: false });
  expect(state.meta.get(`idmap:${localIdFor(lessonParent.id)}`)).toBe('81');
  expect(state.outbox).toEqual([]);
});

it('resumes attendance after a lesson was sent before app restart', async () => {
  state.meta.set(`idmap:${localIdFor(lessonParent.id)}`, '81');
  state.outbox = [lessonMark('last', true)];
  await synchronize('https://fed.example', 'token', previous);
  expect(state.sent[0].payload.lessonId).toBe('81');
  expect(state.conflicts).toEqual([]);
});

it('keeps attendance queued when lesson creation is rejected, then resolves the retry alias', async () => {
  state.outbox = [lessonParent, lessonMark('last', true)];
  state.rejectLesson = true;
  await synchronize('https://fed.example', 'token', previous);
  expect(state.sent.map(command => command.id)).toEqual(['lesson-parent']);
  expect(state.outbox.map(command => command.id)).toEqual(['last']);
  expect(state.conflicts.map(conflict => conflict.id)).toEqual(['lesson-parent']);

  state.rejectLesson = false;
  await retryConflict(state.conflicts[0] as Parameters<typeof retryConflict>[0]);
  await synchronize('https://fed.example', 'token', previous);
  expect(state.sent.map(command => command.type)).toEqual(['lesson.create', 'lesson.create', 'attendance.upsert']);
  expect(state.sent[2].payload.lessonId).toBe('81');
  expect(state.meta.get(`idmap:${localIdFor(lessonParent.id)}`)).toBe('81');
  expect(state.outbox).toEqual([]);
});

it('reverses an in-flight local lesson mark after the UI switches to the server lesson ID', async () => {
  state.outbox = [lessonParent, lessonMark('first', true)];
  state.beforeSend = async () => {
    state.beforeSend = async () => {
      const view = await loadData(previous.federation, previous.staff);
      expect(view.idMappings?.[localIdFor(lessonParent.id)]).toBe('81');
      expect(view.outbox[0].payload.lessonId).toBe(localIdFor(lessonParent.id));
      state.outbox.push({ id: 'second', type: 'attendance.upsert', baseVersion: 0, payload: { lessonId: 81, athleteId: 17, present: false } });
    };
  };
  await synchronize('https://fed.example', 'token', previous);
  expect(state.sent.map(command => command.id)).toEqual(['lesson-parent', 'first', 'second']);
  expect(state.sent[2].baseVersion).toBe(1);
  expect(state.attendanceVersion.get('81:17')).toBe(2);
  expect(state.conflicts).toEqual([]);
});

it('asks the server to create scheduled lessons before fetching changes', async () => {
  await synchronize('https://fed.example', 'token', previous);
  expect(state.calls).toEqual(['schedule:https://fed.example:token', 'changes:token']);
});

it('never lets a scheduled-lessons failure block the sync', async () => {
  state.scheduleError = Object.assign(new Error('Ошибка сервера (500)'), { status: 500 });
  state.outbox = [{ id: 'membership', type: 'groupMembership.upsert', baseVersion: 0, payload: { groupId: 3, athleteId: 7, active: true } }];
  await expect(synchronize('https://fed.example', 'token', previous)).resolves.toBeDefined();
  expect(state.calls).toEqual(['schedule:https://fed.example:token', 'changes:token']);
  expect(state.outbox).toEqual([]);
});

it('keeps the 401 from changes visible so the caller can refresh the token', async () => {
  state.scheduleError = Object.assign(new Error('Unauthorized'), { status: 401 });
  state.changesError = Object.assign(new Error('Unauthorized'), { status: 401 });
  await expect(synchronize('https://fed.example', 'expired', previous)).rejects.toMatchObject({ status: 401 });
});

describe('scheduled lessons throttle', () => {
  const hour = 60 * 60 * 1000;
  const now = () => 10 * hour;

  it('records the run and skips the silent sync after a tap within the hour', async () => {
    await synchronize('https://fed.example', 'token', previous, { now });
    expect(state.meta.get('schedule-ensured-at')).toBe(String(10 * hour));
    state.calls = [];
    await synchronize('https://fed.example', 'token', previous, { now: () => 10 * hour + 59 * 60 * 1000 });
    expect(state.calls).toEqual(['changes:token']);
  });
  it('runs again once an hour has passed', async () => {
    state.meta.set('schedule-ensured-at', String(9 * hour));
    await synchronize('https://fed.example', 'token', previous, { now });
    expect(state.calls).toEqual(['schedule:https://fed.example:token', 'changes:token']);
    expect(state.meta.get('schedule-ensured-at')).toBe(String(10 * hour));
  });
  it('always runs on a manual refresh', async () => {
    state.meta.set('schedule-ensured-at', String(10 * hour - 60 * 1000));
    await synchronize('https://fed.example', 'token', previous, { now, manual: true });
    expect(state.calls).toEqual(['schedule:https://fed.example:token', 'changes:token']);
  });
  it('does not trust a last-run time from the future (clock changed)', async () => {
    state.meta.set('schedule-ensured-at', String(11 * hour));
    await synchronize('https://fed.example', 'token', previous, { now });
    expect(state.calls[0]).toBe('schedule:https://fed.example:token');
  });
  it('waits an hour after a server error but retries after an auth failure', async () => {
    state.scheduleError = Object.assign(new Error('Не найдено'), { status: 404 });
    await synchronize('https://fed.example', 'token', previous, { now });
    expect(state.meta.get('schedule-ensured-at')).toBe(String(10 * hour));
    state.meta.clear();
    state.scheduleError = Object.assign(new Error('Unauthorized'), { status: 401 });
    await synchronize('https://fed.example', 'token', previous, { now });
    expect(state.meta.has('schedule-ensured-at')).toBe(false);
  });
});

it('skips the schedule request without a token', async () => {
  await synchronize('https://fed.example', '', previous);
  expect(state.calls).toEqual(['changes:']);
});

describe('applied commands wait for the snapshot (0.8.2)', () => {
  const sale: Command = { id: 'sale', type: 'equipment.sale', payload: { athleteId: 7, item: 'Пояс', amountKopecks: 50000, method: 'cash' } };
  const tick = mark('tick', 9, true);
  const offline = () => new Error('Network request timed out');

  it('keeps applied commands projected and never re-sends them when the snapshot fails', async () => {
    state.outbox = [tick, sale];
    state.changesError = offline();
    await expect(synchronize('https://fed.example', 'token', previous)).rejects.toThrow('Network request timed out');
    expect(state.sent.map(command => command.id)).toEqual(['tick', 'sale']);
    expect(state.outbox.map(command => command.id)).toEqual(['tick', 'sale']);
    expect(state.meta.get('applied:tick')).toBe('1');
    expect(state.meta.get('applied:sale')).toBe('1');

    const view = await loadData(previous.federation, previous.staff);
    expect(view.applied).toEqual(['tick', 'sale']);
    expect(view.collections.attendance).toContainEqual(expect.objectContaining({ lessonId: '4', athleteId: 9, present: true }));
    expect(view.collections.charges).toContainEqual(expect.objectContaining({ id: localIdFor('sale'), kind: 'equipment', paidKopecks: 50000 }));
    expect(await readUnsent()).toEqual([]);

    // Still offline: nothing is sent again.
    await expect(synchronize('https://fed.example', 'token', previous)).rejects.toThrow();
    expect(state.sent).toHaveLength(2);

    state.changesError = null;
    const synced = await synchronize('https://fed.example', 'token', previous);
    expect(state.sent).toHaveLength(2);
    expect(state.outbox).toEqual([]);
    expect(state.meta.has('applied:tick')).toBe(false);
    expect(state.meta.has('applied:sale')).toBe(false);
    expect(synced.applied).toBeUndefined();
  });

  it('sends a newer toggle after an applied one without re-sending it', async () => {
    state.outbox = [mark('first', 9, true)];
    state.changesError = offline();
    await expect(synchronize('https://fed.example', 'token', previous)).rejects.toThrow();
    state.outbox.push(mark('second', 9, false));
    expect((await readUnsent()).map(command => command.id)).toEqual(['second']);
    state.changesError = null;
    await synchronize('https://fed.example', 'token', previous);
    expect(state.sent.map(command => [command.id, command.baseVersion])).toEqual([['first', 0], ['second', 1]]);
    expect(state.conflicts).toEqual([]);
    expect(state.outbox).toEqual([]);
  });

  it('still removes commands whose result is stored at once, and keeps a refused one as a conflict', async () => {
    state.outbox = [{ id: 'membership', type: 'groupMembership.upsert', baseVersion: 0, payload: { groupId: 3, athleteId: 7, active: true } }, mark('stale', 9, true)];
    state.attendanceVersion.set('4:9', 3);
    state.changesError = offline();
    await expect(synchronize('https://fed.example', 'token', previous)).rejects.toThrow();
    expect(state.outbox).toEqual([]);
    expect(state.conflicts.map(conflict => conflict.id)).toEqual(['stale']);
    expect(state.meta.has('applied:membership')).toBe(false);
  });

  it('a stored bootstrap clears applied commands too', async () => {
    state.outbox = [sale, mark('waiting', 10, true)];
    state.meta.set('applied:sale', '1');
    await acceptBootstrap({ federation: previous.federation, staff: previous.staff, collections: {}, cursor: '5' });
    expect(state.outbox.map(command => command.id)).toEqual(['waiting']);
    expect(state.meta.has('applied:sale')).toBe(false);
  });
});

describe('sync retry after a failure (0.8.2)', () => {
  it('waits 30 s, 1, 2, then 5 minutes, and starts over after stop()', () => {
    vi.useFakeTimers();
    try {
      const run = vi.fn();
      const retry = createSyncRetry(run);
      const expectRunAfter = (ms: number) => {
        retry.failed();
        vi.advanceTimersByTime(ms - 1);
        expect(run).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(run).toHaveBeenCalledTimes(1);
        run.mockClear();
      };
      expect(SYNC_RETRY_DELAYS_MS).toEqual([30_000, 60_000, 120_000, 300_000]);
      expectRunAfter(30_000);
      expectRunAfter(60_000);
      expectRunAfter(120_000);
      expectRunAfter(300_000);
      expectRunAfter(300_000);
      retry.failed();
      expect(retry.scheduled).toBe(true);
      retry.stop();
      expect(retry.scheduled).toBe(false);
      vi.advanceTimersByTime(10 * 60_000);
      expect(run).not.toHaveBeenCalled();
      expectRunAfter(30_000);
    } finally { vi.useRealTimers(); }
  });

  it('a new failure replaces the planned try instead of adding another', () => {
    vi.useFakeTimers();
    try {
      const run = vi.fn();
      const retry = createSyncRetry(run, [1000, 2000]);
      retry.failed();
      retry.failed();
      vi.advanceTimersByTime(5000);
      expect(run).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it('0.8.3: a sync that fails after stop() (sign-out, unmount) does not arm the timer again', () => {
    vi.useFakeTimers();
    try {
      const run = vi.fn();
      const retry = createSyncRetry(run, [1000]);
      const started = retry.generation;
      retry.stop();
      retry.failed(started);
      expect(retry.scheduled).toBe(false);
      vi.advanceTimersByTime(5000);
      expect(run).not.toHaveBeenCalled();
      // A sync started after the stop() still retries.
      retry.failed(retry.generation);
      expect(retry.scheduled).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it('0.8.3: retries only failures that may pass by themselves', () => {
    const withStatus = (status: number) => Object.assign(new Error('x'), { status });
    expect(retryableSyncError(new TypeError('Network request failed'))).toBe(true);
    expect(retryableSyncError(new Error('Network request timed out'))).toBe(true);
    expect(retryableSyncError(withStatus(200))).toBe(true); // a Wi-Fi login page
    for (const status of [408, 429, 500, 502, 503]) expect(retryableSyncError(withStatus(status))).toBe(true);
    for (const status of [400, 401, 403, 404, 409, 422]) expect(retryableSyncError(withStatus(status))).toBe(false);
  });
});
