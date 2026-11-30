import * as Crypto from 'expo-crypto';
import { bootstrap, changes, sendCommands } from './api';
import { addConflict, appliedMetaKey, deleteMeta, deleteRecords, enqueue, getMeta, putMeta, readCollections, readConflicts, readAppliedIds, readFingerprints, readOutbox, requeueConflict, removeConflict, removeOutbox, saveProfile, storeCollections } from './local';
import { describeProblem } from './errors';
import { attendanceKey, localIdFor, projectPending, resolveReferences, supersededAttendanceIds } from './offlineQueue';
import { ensureScheduledLessons } from './schedule/scheduleSync';
import { Bootstrap, Collections, Command, Conflict, Federation, Staff } from './types';
import { License, normalizeLicense } from './license';

/**
 * `license` (0.8.0): the tariff of the last snapshot (absent for an older server: nothing limited).
 * `applied` (0.8.2): ids of outbox commands the server already applied that wait for the next snapshot (not unsent).
 */
export type AppData = { federation: Federation; staff: Staff; collections: Collections; outbox: Command[]; conflicts: Conflict[]; cursor: string; idMappings?: Record<string, string>; license?: License; applied?: string[] };
/** Meta key of the cached license; written on every bootstrap / changes answer that carries one. */
export const LICENSE_META_KEY = 'license';
async function storeLicense(raw: unknown): Promise<void> {
  const license = normalizeLicense(raw);
  if (license) await putMeta(LICENSE_META_KEY, JSON.stringify(license));
}
async function readLicense(): Promise<License | null> {
  try { return normalizeLicense(JSON.parse((await getMeta(LICENSE_META_KEY)) || 'null')); } catch { return null; }
}
/**
 * 0.8.2: a command the server applied stays in the outbox, marked with meta `applied:<id>`, until a stored snapshot
 * holds its result: until then it keeps showing through projectPending (a tick, money taken) and is never sent again.
 * Commands whose result is stored at once (created events and lessons, entries, memberships, lesson marks, days off)
 * still leave the outbox right away.
 */
async function appliedIds(outbox: Command[]): Promise<Set<string>> {
  const marked = await readAppliedIds();
  return new Set(outbox.filter(command => marked.has(command.id)).map(command => command.id));
}
/** The outbox without the applied commands: what still has to be sent. */
export async function readUnsent(): Promise<Command[]> {
  const outbox = await readOutbox();
  const applied = await appliedIds(outbox);
  return outbox.filter(command => !applied.has(command.id));
}
/** Drops the applied commands once the stored snapshot holds their results. */
async function clearApplied(): Promise<void> {
  for (const id of await appliedIds(await readOutbox())) {
    await removeOutbox(id);
    await deleteMeta(appliedMetaKey(id));
  }
}
export function newCommand(type: string, payload: Record<string, unknown>, entityId?: string | number, baseVersion?: number): Command {
  return { id: Crypto.randomUUID(), type, payload, ...(entityId === undefined ? {} : { entityId }), ...(baseVersion === undefined ? {} : { baseVersion }) };
}
export async function loadData(federation: Federation, staff: Staff): Promise<AppData> {
  const [collections, outbox, conflicts, cursor, license] = await Promise.all([readCollections(), readOutbox(), readConflicts(), getMeta('cursor'), readLicense()]);
  const locals = new Set<string>();
  for (const command of outbox) {
    if (command.type === 'event.create' || command.type === 'lesson.create') locals.add(localIdFor(command.id));
    for (const reference of [command.payload.eventId, command.payload.lessonId])
      if (typeof reference === 'string' && reference.startsWith('local:')) locals.add(reference);
  }
  const mappings = new Map(await Promise.all([...locals].map(async local => [local, await getMeta(`idmap:${local}`)] as const)));
  const applied = await appliedIds(outbox);
  return { federation, staff, collections: projectPending(collections, outbox, local => mappings.get(local) || null, staff), outbox, conflicts, cursor: cursor || '0', idMappings: Object.fromEntries([...mappings].filter((entry): entry is [string, string] => entry[1] !== null)), ...(license ? { license } : {}), ...(applied.size ? { applied: [...applied] } : {}) };
}
export async function acceptBootstrap(data: Bootstrap): Promise<AppData> {
  await storeCollections(data.collections, true, data.fingerprints);
  await storeLicense(data.license);
  await saveProfile(data.federation, data.staff, data.cursor);
  await clearApplied();
  return loadData(data.federation, data.staff);
}
export async function queueCommand(command: Command): Promise<void> { await enqueue(command); }
/** Meta key with the time (ms) of the last answered «create scheduled lessons» request. */
export const SCHEDULE_META_KEY = 'schedule-ensured-at';
export const SCHEDULE_INTERVAL_MS = 60 * 60 * 1000;
export type SyncOptions = {
  /** Manual refresh (pull-to-refresh, «Отправить сейчас»): always asks the server for scheduled lessons. */
  manual?: boolean;
  now?: () => number;
};

/**
 * Asks the server to create lessons from the weekly schedule at most once per hour, or always on a manual refresh,
 * so the silent sync after every tap does not repeat the request. Never throws: it must not block the sync.
 */
async function ensureScheduleThrottled(base: string, token: string, options: SyncOptions): Promise<void> {
  if (!token) return;
  const now = (options.now || Date.now)();
  const last = Number(await getMeta(SCHEDULE_META_KEY).catch(() => null));
  if (!options.manual && Number.isFinite(last) && last > 0 && last <= now && now - last < SCHEDULE_INTERVAL_MS) return;
  try {
    await ensureScheduledLessons(base, token);
    await putMeta(SCHEDULE_META_KEY, String(now));
  } catch (error) {
    // The server answered (e.g. an older server without this endpoint): wait an hour. Auth and network problems retry next time.
    const status = (error as Error & { status?: number }).status;
    if (typeof status === 'number' && status !== 401) { try { await putMeta(SCHEDULE_META_KEY, String(now)); } catch { /* ignore */ } }
  }
}

/** 0.8.0 «О приложении»: when the last sync succeeded, how long it took, and the last sync error. */
export const SYNC_STATS_KEY = 'sync-stats';
export type SyncStats = { lastSuccessAt?: string; durationMs?: number; lastErrorAt?: string; lastError?: string };
export async function readSyncStats(): Promise<SyncStats> {
  try { const value = await getMeta(SYNC_STATS_KEY); return value ? JSON.parse(value) as SyncStats : {}; } catch { return {}; }
}
/** Never throws: statistics must not fail a sync. */
async function recordSyncStats(update: SyncStats): Promise<void> {
  try { await putMeta(SYNC_STATS_KEY, JSON.stringify({ ...(await readSyncStats()), ...update })); } catch { /* ignore */ }
}

let syncTail: Promise<unknown> = Promise.resolve();
export function synchronize(base: string, token: string, previous: AppData, options: SyncOptions = {}): Promise<AppData> {
  const next = syncTail.then(async () => {
    const started = Date.now();
    try {
      const result = await runSynchronization(base, token, previous, options);
      const durationMs = Date.now() - started;
      console.info(`Sync finished in ${durationMs} ms`);
      await recordSyncStats({ lastSuccessAt: new Date().toISOString(), durationMs });
      return result;
    } catch (error) {
      // An expired token is renewed and retried by the caller; it is not a sync problem.
      if ((error as { status?: unknown } | null)?.status !== 401)
        await recordSyncStats({ lastErrorAt: new Date().toISOString(), lastError: describeProblem(error).message });
      throw error;
    }
  });
  syncTail = next.catch(() => {});
  return next;
}
/** Resolves once every started synchronization has finished (used before signing out). */
export function syncIdle(): Promise<void> { return syncTail.then(() => undefined); }
async function runSynchronization(base: string, token: string, previous: AppData, options: SyncOptions): Promise<AppData> {
  let pending = await readUnsent();
  while (pending.length) {
    const localLessons = [...new Set(pending.map(command => command.payload.lessonId).filter((value): value is string => typeof value === 'string' && value.startsWith('local:')))];
    const lessonMappings = new Map(await Promise.all(localLessons.map(async local => [local, await getMeta(`idmap:${local}`)] as const)));
    const lookupLesson = (local: string) => lessonMappings.get(local) || null;
    const sentVersions = new Map<string, number | undefined>();
    for (const command of pending) {
      if (attendanceKey(command) === null) continue;
      const sentRaw = await getMeta(`attendance-sent:${command.id}`);
      if (sentRaw) {
        try { sentVersions.set(command.id, JSON.parse(sentRaw).baseVersion); } catch { /* Send again with the original version. */ }
      }
    }
    const superseded = supersededAttendanceIds(pending, new Set(sentVersions.keys()), lookupLesson);
    for (const id of superseded) await removeOutbox(id);
    pending = pending.filter(command => !superseded.includes(command.id));
    let progressed = false;
    for (const command of pending) {
      const references = [command.payload.eventId, command.payload.lessonId].filter((value): value is string => typeof value === 'string' && value.startsWith('local:'));
      const mappings = new Map(await Promise.all(references.map(async local => [local, await getMeta(`idmap:${local}`)] as const)));
      const resolved = resolveReferences(command, local => mappings.get(local) || null);
      if (!resolved) continue;
      const key = attendanceKey(command, lookupLesson);
      const appliedRaw = key === null ? null : await getMeta(`attendance-applied:${key}`);
      let applied: { baseVersion: number; serverVersion: number } | null = null;
      if (appliedRaw) {
        try { applied = JSON.parse(appliedRaw); } catch { /* Ignore invalid local metadata. */ }
      }
      const selfVersion = !sentVersions.has(command.id) && applied && typeof command.baseVersion === 'number'
        && Number.isInteger(applied.baseVersion) && Number.isInteger(applied.serverVersion)
        && command.baseVersion >= applied.baseVersion && command.baseVersion < applied.serverVersion
        ? applied.serverVersion : null;
      const outgoing = sentVersions.has(command.id)
        ? { ...resolved, baseVersion: sentVersions.get(command.id) }
        : selfVersion === null ? resolved : { ...resolved, baseVersion: selfVersion };
      if (key !== null && !sentVersions.has(command.id)) await putMeta(`attendance-sent:${command.id}`, JSON.stringify({ baseVersion: outgoing.baseVersion }));
      const response = await sendCommands(base, token, [outgoing]);
      const result = response.results.find(item => item.id === command.id);
      if (!result) throw new Error('Сервер не подтвердил отправленное действие');
      if (result.status === 'applied') {
        let stored = true;
        if (key !== null) {
          const serverVersion = result.serverVersion ?? result.entity?.version;
          if (typeof serverVersion === 'number' && typeof command.baseVersion === 'number') {
            const baseVersion = applied && applied.serverVersion === outgoing.baseVersion ? applied.baseVersion : command.baseVersion;
            await putMeta(`attendance-applied:${key}`, JSON.stringify({ baseVersion, serverVersion }));
          }
        }
        if (result.entity && (command.type === 'event.create' || command.type === 'lesson.create')) {
          await putMeta(`idmap:${localIdFor(command.id)}`, String(result.entity.id));
          if (command.type === 'lesson.create') lessonMappings.set(localIdFor(command.id), String(result.entity.id));
          if (typeof command.entityId === 'string' && command.entityId.startsWith('local:'))
            await putMeta(`idmap:${command.entityId}`, String(result.entity.id));
          if (command.type === 'lesson.create' && typeof command.entityId === 'string' && command.entityId.startsWith('local:'))
            lessonMappings.set(command.entityId, String(result.entity.id));
          await storeCollections(command.type === 'event.create' ? { events: [result.entity] } : { lessons: [result.entity] });
        } else if (result.entity && command.type === 'event.entry.create') {
          await storeCollections({ eventEntries: [result.entity] });
        } else if (result.entity && command.type === 'groupMembership.upsert') {
          await storeCollections({ memberships: [result.entity] });
        } else if (result.entity && (command.type === 'lesson.conducted' || command.type === 'lesson.cancel' || command.type === 'lesson.restore')) {
          await storeCollections({ lessons: [result.entity] });
        } else if (result.entity && command.type.startsWith('dayoff.')) {
          await storeCollections({ daysOff: [result.entity] });
        } else stored = false;
        // A result not stored here shows only through the outbox until the snapshot below is stored (clearApplied).
        if (stored) await removeOutbox(command.id); else await putMeta(appliedMetaKey(command.id), '1');
      } else {
        await addConflict({ id: command.id, command, result });
        await removeOutbox(command.id);
      }
      progressed = true;
    }
    if (!progressed) break;
    pending = await readUnsent();
  }
  // Let the server create this fortnight's lessons from the weekly schedule, so they arrive with the snapshot below.
  // Best effort: older servers, auth or network problems must never block the sync itself (changes() reports those).
  await ensureScheduleThrottled(base, token, options);
  const cursor = (await getMeta('cursor')) || '0';
  // 0.8.0: the server leaves out collections whose fingerprint matches the phone's copy (those stay as stored);
  // every collection it does send is complete and replaces the stored one, as before. Older servers send everything.
  const delta = await changes(base, token, cursor, await readFingerprints());
  await storeCollections(delta.collections, true, delta.fingerprints);
  if (delta.deleted?.length) await deleteRecords(delta.deleted);
  await storeLicense(delta.license);
  const federation = delta.federation || previous.federation;
  const staff = delta.staff || previous.staff;
  await saveProfile(federation, staff, delta.cursor);
  await clearApplied();
  return loadData(federation, staff);
}
export async function discardConflict(id: string): Promise<void> { await removeConflict(id); }
export async function retryConflict(conflict: Conflict): Promise<void> {
  const { command, result } = conflict;
  const entityId = command.type === 'event.create' || command.type === 'lesson.create' ? command.entityId || localIdFor(command.id) : command.entityId;
  await requeueConflict(conflict.id, newCommand(command.type, command.payload, entityId, result.serverVersion));
}
/** 0.8.2: pauses before the next try after a failed sync while changes wait on the phone (the last one repeats). */
export const SYNC_RETRY_DELAYS_MS = [30_000, 60_000, 120_000, 300_000];
/**
 * 0.8.3: only a failure that may pass by itself is retried: no answer (no connection, time limit), a 2xx page that is
 * not JSON (Wi-Fi login page), 408 / 429 and 5xx. Other 4xx («Доступ отозван», a refused session) would only repeat.
 */
export function retryableSyncError(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status !== 'number') return true;
  return status < 300 || status === 408 || status === 429 || status >= 500;
}
/**
 * Retry timer for the app: `failed()` plans one more try after the next pause (30 s, 1, 2, then every 5 min);
 * `stop()` (success, app in background, signing out, unmount) cancels it and starts the pauses from the beginning again.
 * 0.8.3: `failed(generation)` with the `generation` read when the sync started is ignored after a `stop()` since then,
 * so a sync that was still running at sign-out or unmount cannot arm the timer again.
 */
export function createSyncRetry(run: () => void, delays = SYNC_RETRY_DELAYS_MS) {
  let attempt = 0;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => { if (timer !== null) clearTimeout(timer); timer = null; };
  return {
    failed(since?: number) {
      if (since !== undefined && since !== generation) return;
      cancel();
      const delay = delays[Math.min(attempt, delays.length - 1)];
      attempt += 1;
      timer = setTimeout(() => { timer = null; run(); }, delay);
    },
    stop() { cancel(); attempt = 0; generation += 1; },
    get generation() { return generation; },
    get scheduled() { return timer !== null; },
  };
}
export { bootstrap };
