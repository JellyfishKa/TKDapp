import * as Crypto from 'expo-crypto';
import * as SecureStore from './secureStore';
import * as SQLite from 'expo-sqlite';
import { COLLECTION_NAMES, CollectionName, Collections, Command, Conflict, Entity, Federation, Staff } from './types';
import { createSerialQueue } from './writeQueue';
import { afterAccountWipe, connectionPragmas, encrypted, openProblem, openWithRetry, separateWriteConnection } from './dbPlatform';
import { newDeviceId, validDeviceId } from './security/deviceInfo';
import { Appearance, parseAppearance } from './ui/appearance';
import { activeServer } from './launch';

const KEY = 'tkdapp.sqlcipher.key';
const TOKEN = 'tkdapp.session.token';
const REFRESH = 'tkdapp.session.refresh';
const SERVER = 'tkdapp.session.server';
const PIN_SALT = 'tkdapp.pin.salt';
const PIN_HASH = 'tkdapp.pin.hash';
const PIN_FAIL = 'tkdapp.pin.failures';
const PIN_LOCK = 'tkdapp.pin.lockUntil';
/** 0.8.7: this install's device id. Never deleted by «Выйти из аккаунта» or «Сменить федерацию» (see deviceId()). */
const DEVICE_ID = 'tkdapp.device.id';
/** 0.8.9 «Оформление» of this device. Kept by «Выйти из аккаунта», deleted by «Сменить федерацию». */
const APPEARANCE = 'tkdapp.appearance';
/** How long a connection waits for another connection's lock before failing with «database is locked». */
export const BUSY_TIMEOUT_MS = 5000;
let database: SQLite.SQLiteDatabase | null = null;
let opening: Promise<SQLite.SQLiteDatabase> | null = null;
/**
 * Every local write goes through this queue, so an outbox insert from a tap never runs while a sync replaces the
 * snapshot on the second connection (that used to fail with «database is locked» and lose the tap).
 * Writers must not call another locked writer from inside the queue (it would wait for itself).
 */
const writeLocked = createSerialQueue();

/** Keys a connection: SQLCipher's key must be the very first statement, the busy timeout comes right after it. Web: no key. */
async function keyConnection(db: SQLite.SQLiteDatabase, key: string): Promise<void> {
  if (encrypted) await db.execAsync(`PRAGMA key = '${key}';`);
  await db.execAsync(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`);
  if (connectionPragmas) await db.execAsync(connectionPragmas);
}

export async function getSession(): Promise<{ base: string; token: string; refreshToken: string | null } | null> {
  const [base, token, refreshToken] = await Promise.all([getServer(), SecureStore.getItemAsync(TOKEN), SecureStore.getItemAsync(REFRESH)]);
  return base && token ? { base, token, refreshToken } : null;
}
/** Server address; kept after «Выйти из аккаунта», removed only by «Сменить федерацию». */
export async function getServer(): Promise<string | null> {
  const base = await SecureStore.getItemAsync(SERVER);
  return base === null ? null : activeServer(base);
}
/**
 * 0.8.3: bumped when the session is deleted («Выйти из аккаунта», «Сменить федерацию»). A token renewal reads it
 * (`sessionEpoch()`) before it reads the session and passes it on: an answer that arrives after the session was
 * deleted is not written back (it would bring the previous user's server, token or refresh token back).
 */
let epoch = 0;
export function sessionEpoch(): number { return epoch; }
const stale = (since?: number) => since !== undefined && since !== epoch;
/** `since`: the sessionEpoch() of a renewal; omitted on sign-in (always written). */
export async function saveSession(base: string, token: string, refreshToken?: string, since?: number): Promise<void> {
  if (stale(since)) return;
  await SecureStore.setItemAsync(SERVER, activeServer(base));
  if (stale(since)) return;
  await SecureStore.setItemAsync(TOKEN, token);
  if (refreshToken && !stale(since)) await SecureStore.setItemAsync(REFRESH, refreshToken);
}
/** 0.8.2: keeps the refresh token a rotating server sent with a renewed access token (the old one stops working). */
export async function saveRefreshToken(refreshToken: string, since?: number): Promise<void> {
  if (!stale(since)) await SecureStore.setItemAsync(REFRESH, refreshToken);
}
/**
 * 0.8.7: the id the server knows this phone / browser by (only its sha256 is stored there). Created on first use
 * (32 random bytes, hex) and kept on sign-out and «Сменить федерацию», so the device stays trusted; a new one appears
 * only when the app data is deleted. Concurrent first calls share one creation.
 */
let deviceIdLoading: Promise<string> | null = null;
export function deviceId(): Promise<string> {
  if (!deviceIdLoading) {
    deviceIdLoading = (async () => {
      const stored = await SecureStore.getItemAsync(DEVICE_ID);
      if (validDeviceId(stored)) return stored;
      const created = newDeviceId(Crypto.getRandomBytes);
      await SecureStore.setItemAsync(DEVICE_ID, created);
      return created;
    })();
    deviceIdLoading.catch(() => { deviceIdLoading = null; });
  }
  return deviceIdLoading;
}
/** 0.8.9: theme, colour set and text size chosen on this device (the defaults when nothing valid is stored). */
export async function readAppearance(): Promise<Appearance> { return parseAppearance(await SecureStore.getItemAsync(APPEARANCE)); }
export async function saveAppearance(appearance: Appearance): Promise<void> { await SecureStore.setItemAsync(APPEARANCE, JSON.stringify(appearance)); }

export async function hasPin(): Promise<boolean> { return !!(await SecureStore.getItemAsync(PIN_HASH)); }
async function pinDigest(pin: string, salt: string): Promise<string> { return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `${salt}:${pin}`); }
export async function savePin(pin: string): Promise<void> {
  if (!/^\d{4,8}$/.test(pin)) throw new Error('PIN должен содержать от 4 до 8 цифр');
  const salt = Crypto.randomUUID();
  await SecureStore.setItemAsync(PIN_SALT, salt);
  await SecureStore.setItemAsync(PIN_HASH, await pinDigest(pin, salt));
}
export async function checkPin(pin: string): Promise<boolean> {
  const [salt, hash, failuresValue, lockValue] = await Promise.all([SecureStore.getItemAsync(PIN_SALT), SecureStore.getItemAsync(PIN_HASH), SecureStore.getItemAsync(PIN_FAIL), SecureStore.getItemAsync(PIN_LOCK)]);
  const lockedUntil = Number(lockValue || 0);
  if (lockedUntil > Date.now()) throw new Error(`Слишком много попыток. Повторите через ${Math.ceil((lockedUntil - Date.now()) / 60000)} мин.`);
  const matched = !!salt && !!hash && (await pinDigest(pin, salt)) === hash;
  if (matched) { await Promise.all([SecureStore.deleteItemAsync(PIN_FAIL), SecureStore.deleteItemAsync(PIN_LOCK)]); return true; }
  const failures = Number(failuresValue || 0) + 1;
  await SecureStore.setItemAsync(PIN_FAIL, String(failures));
  if (failures >= 5) await SecureStore.setItemAsync(PIN_LOCK, String(Date.now() + Math.min(60, 2 ** (failures - 5)) * 60000));
  return false;
}
export async function openLocal(): Promise<SQLite.SQLiteDatabase> {
  if (database) return database;
  // Concurrent first calls share one opening instead of each creating a main connection.
  if (!opening) opening = openWithRetry(openDatabase).catch(error => { throw openProblem(error); }).finally(() => { opening = null; });
  return opening;
}
async function openDatabase(): Promise<SQLite.SQLiteDatabase> {
  const key = await loadOrCreateKey();
  const db = await SQLite.openDatabaseAsync('tkdapp.db');
  await keyConnection(db, key);
  await requireCipher(db);
  await createSchema(db);
  database = db;
  return db;
}
/** Reads or generates the SQLCipher key; returns '' on web (no encryption). */
async function loadOrCreateKey(): Promise<string> {
  return encrypted ? await resolveKey() : '';
}
/** Returns the stored key, or generates, stores and returns a new one. */
async function resolveKey(): Promise<string> {
  const stored = await SecureStore.getItemAsync(KEY);
  if (stored) return stored;
  return generateAndSaveKey();
}
async function generateAndSaveKey(): Promise<string> {
  const key = Array.from(Crypto.getRandomBytes(32), byte => byte.toString(16).padStart(2, '0')).join('');
  await SecureStore.setItemAsync(KEY, key);
  return key;
}
/** Checks that SQLCipher is available (native only); throws a user-facing error if not. */
async function requireCipher(db: SQLite.SQLiteDatabase): Promise<void> {
  if (encrypted) await assertCipherVersion(db);
}
async function assertCipherVersion(db: SQLite.SQLiteDatabase): Promise<void> {
  const cipher = await db.getFirstAsync<{ cipher_version: string }>('PRAGMA cipher_version');
  if (!cipher?.cipher_version) { await db.closeAsync(); throw new Error('SQLCipher недоступен. Установите Android-сборку приложения, а не Expo Go.'); }
}
/** Creates the app tables if they do not exist yet (idempotent). */
async function createSchema(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.execAsync('PRAGMA foreign_keys = ON; CREATE TABLE IF NOT EXISTS records (collection TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(collection,id)); CREATE TABLE IF NOT EXISTS outbox (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS conflicts (id TEXT PRIMARY KEY, data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);');
}
export async function getMeta(key: string): Promise<string | null> {
  const row = await (await openLocal()).getFirstAsync<{ value: string }>('SELECT value FROM meta WHERE key = ?', key);
  return row?.value ?? null;
}
/** One statement with fixed text parameters, written under the write lock. */
async function writeStatement(sql: string, ...params: string[]): Promise<void> {
  const db = await openLocal();
  await writeLocked(() => db.runAsync(sql, ...params));
}
/** The JSON `data` column of every row the query returns, in the query's order. */
async function readDataRows<T>(sql: string): Promise<T[]> {
  const rows = await (await openLocal()).getAllAsync<{ data: string }>(sql);
  return rows.map(row => JSON.parse(row.data) as T);
}
export async function putMeta(key: string, value: string): Promise<void> {
  await writeStatement('INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)', key, value);
}
export async function deleteMeta(key: string): Promise<void> {
  await writeStatement('DELETE FROM meta WHERE key = ?', key);
}
/**
 * 0.8.0 faster sync: per-collection fingerprints of the server's snapshot (meta 'fingerprints'). A fingerprint is kept
 * only while the stored collection is exactly the server's copy it describes: a full replace with the server's
 * fingerprint sets it; any other write to that collection (merged command results, deleted rows, a replace without a
 * fingerprint) drops it, so the next sync asks for the whole collection again. The sync sends the kept ones and the
 * server leaves those collections out while they are unchanged.
 */
const FINGERPRINTS_KEY = 'fingerprints';
const FINGERPRINT = /^[0-9a-f]{16}$/;
export type Fingerprints = Partial<Record<CollectionName, string>>;
function parseFingerprints(value: string | null | undefined): Fingerprints {
  if (!value) return {};
  try {
    const raw = JSON.parse(value) as Record<string, unknown> | null;
    const result: Fingerprints = {};
    for (const name of COLLECTION_NAMES) { const hash = raw?.[name]; if (typeof hash === 'string' && FINGERPRINT.test(hash)) result[name] = hash; }
    return result;
  } catch { return {}; }
}
export async function readFingerprints(): Promise<Fingerprints> { return parseFingerprints(await getMeta(FINGERPRINTS_KEY)); }
export async function storeCollections(collections: Collections, replace = false, fingerprints?: Record<string, string>): Promise<void> {
  const main = await openLocal();
  await writeLocked(() => writeCollections(collections, replace, fingerprints, main));
}
async function writeCollections(collections: Collections, replace: boolean, fingerprints: Record<string, string> | undefined, main: SQLite.SQLiteDatabase): Promise<void> {
  // Web: one connection (dbPlatform.web.ts); every write goes through writeLocked, so nothing else writes meanwhile.
  if (!separateWriteConnection) return writeRecords(main, collections, replace, fingerprints);
  const key = await SecureStore.getItemAsync(KEY);
  if (!key) throw new Error('Ключ локальной базы недоступен');
  // Expo's exclusive transaction opens another connection, which has no SQLCipher key.
  const tx = await SQLite.openDatabaseAsync('tkdapp.db', { useNewConnection: true });
  try {
    await keyConnection(tx, key);
    await writeRecords(tx, collections, replace, fingerprints);
  } finally { await tx.closeAsync(); }
}
async function writeRecords(tx: SQLite.SQLiteDatabase, collections: Collections, replace: boolean, fingerprints?: Record<string, string>): Promise<void> {
  await tx.execAsync('BEGIN IMMEDIATE');
  try {
    await insertRows(tx, collections, replace);
    await updateFingerprints(tx, collections, replace, fingerprints);
    await tx.execAsync('COMMIT');
  } catch (error) {
    await safeRollback(tx);
    throw error;
  }
}
/** Rolls back the transaction, swallowing any error from the ROLLBACK itself. */
async function safeRollback(tx: SQLite.SQLiteDatabase): Promise<void> {
  try { await tx.execAsync('ROLLBACK'); } catch { /* Preserve the failing write. */ }
}
/** Inserts or replaces rows for every collection present in `collections`. */
async function insertRows(tx: SQLite.SQLiteDatabase, collections: Collections, replace: boolean): Promise<void> {
  for (const name of COLLECTION_NAMES) {
    const rows = collections[name];
    if (rows) await writeCollectionRows(tx, name, rows, replace);
  }
}
async function writeCollectionRows(tx: SQLite.SQLiteDatabase, name: CollectionName, rows: Entity[], replace: boolean): Promise<void> {
  if (replace) await tx.runAsync('DELETE FROM records WHERE collection = ?', name);
  for (const raw of rows) {
    const row = normalizeRow(name, raw);
    await tx.runAsync('INSERT OR REPLACE INTO records(collection,id,data) VALUES(?,?,?)', name, String(row.id), JSON.stringify(row));
  }
}
/**
 * Updates per-collection fingerprints in the same transaction as the rows: a fingerprint never outlives the copy
 * it describes (0.8.0).
 */
async function updateFingerprints(tx: SQLite.SQLiteDatabase, collections: Collections, replace: boolean, fingerprints: Record<string, string> | undefined): Promise<void> {
  const metaRow = await tx.getFirstAsync<{ value: string }>('SELECT value FROM meta WHERE key = ?', FINGERPRINTS_KEY);
  const current = parseFingerprints(metaRow?.value);
  const next = nextFingerprints(current, collections, replace, fingerprints);
  if (JSON.stringify(next) !== JSON.stringify(current)) await tx.runAsync('INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)', FINGERPRINTS_KEY, JSON.stringify(next));
}
function nextFingerprints(current: Fingerprints, collections: Collections, replace: boolean, fingerprints: Record<string, string> | undefined): Fingerprints {
  const next: Fingerprints = { ...current };
  for (const name of COLLECTION_NAMES) {
    if (!collections[name]) continue;
    const hash = replace ? fingerprints?.[name] : undefined;
    if (typeof hash === 'string' && FINGERPRINT.test(hash)) next[name] = hash; else delete next[name];
  }
  return next;
}
export function normalizeRow(name: CollectionName, raw: Entity): Entity {
  const row: Entity = { ...raw };
  for (const [key, value] of Object.entries(raw)) {
    const camel = key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
    if (!(camel in row)) row[camel] = value;
  }
  if (row.id === undefined) {
    if (name === 'memberships') row.id = `${row.groupId}:${row.athleteId}`;
    else if (name === 'attendance') row.id = `${row.lessonId}:${row.athleteId}`;
    else throw new Error(`Запись ${name} без идентификатора`);
  }
  return row;
}
export async function deleteRecords(deleted: Array<{ collection: string; id: string | number }>): Promise<void> {
  const db = await openLocal();
  await writeLocked(async () => {
    // Fingerprints first: if the app stops halfway, the next sync fetches these collections in full.
    const current = parseFingerprints((await db.getFirstAsync<{ value: string }>('SELECT value FROM meta WHERE key = ?', FINGERPRINTS_KEY))?.value);
    const next: Fingerprints = { ...current };
    for (const row of deleted) delete next[row.collection as CollectionName];
    if (JSON.stringify(next) !== JSON.stringify(current)) await db.runAsync('INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)', FINGERPRINTS_KEY, JSON.stringify(next));
    for (const row of deleted) await db.runAsync('DELETE FROM records WHERE collection = ? AND id = ?', row.collection, String(row.id));
  });
}
export async function readCollections(): Promise<Collections> {
  const rows = await (await openLocal()).getAllAsync<{ collection: CollectionName; data: string }>('SELECT collection,data FROM records');
  const collections: Collections = {};
  for (const name of COLLECTION_NAMES) collections[name] = [];
  for (const row of rows) collections[row.collection]?.push(JSON.parse(row.data) as Entity);
  return collections;
}
export async function enqueue(command: Command): Promise<void> {
  const db = await openLocal();
  await writeLocked(() => db.runAsync('INSERT INTO outbox(id,data,created_at) VALUES(?,?,?)', command.id, JSON.stringify(command), new Date().toISOString()));
}
export async function readOutbox(): Promise<Command[]> {
  return readDataRows<Command>('SELECT data FROM outbox ORDER BY rowid');
}
/**
 * 0.8.2: meta key marking an outbox command the server already applied; it stays in the outbox (and on screen) until
 * the next stored snapshot holds its result (src/sync.ts). Such commands are not «unsent».
 */
export function appliedMetaKey(commandId: string): string { return `applied:${commandId}`; }
/** 0.8.3: ids of every command marked applied, in one query (not one meta read per outbox row on every reload). */
export async function readAppliedIds(): Promise<Set<string>> {
  const rows = await (await openLocal()).getAllAsync<{ key: string }>("SELECT key FROM meta WHERE key LIKE 'applied:%'");
  return new Set(rows.map(row => row.key.slice(appliedMetaKey('').length)));
}
export async function removeOutbox(id: string): Promise<void> {
  await writeStatement('DELETE FROM outbox WHERE id = ?', id);
}
export async function addConflict(conflict: Conflict): Promise<void> {
  const db = await openLocal();
  await writeLocked(() => db.runAsync('INSERT OR REPLACE INTO conflicts(id,data) VALUES(?,?)', conflict.id, JSON.stringify(conflict)));
}
export async function readConflicts(): Promise<Conflict[]> {
  return readDataRows<Conflict>('SELECT data FROM conflicts');
}
/** One local decision queues at most one retry, even across double taps or a restart. */
export async function requeueConflict(id: string, command: Command): Promise<void> {
  const db = await openLocal();
  await writeLocked(async () => {
    await db.execAsync('BEGIN IMMEDIATE');
    try {
      const removed = await db.runAsync('DELETE FROM conflicts WHERE id = ?', id);
      if (removed.changes) {
        await db.runAsync('INSERT INTO outbox(id,data,created_at) VALUES(?,?,?)', command.id, JSON.stringify(command), new Date().toISOString());
      }
      await db.execAsync('COMMIT');
    } catch (error) {
      await safeRollback(db);
      throw error;
    }
  });
}
export async function removeConflict(id: string): Promise<void> {
  await writeStatement('DELETE FROM conflicts WHERE id = ?', id);
}
export async function saveProfile(federation: Federation, staff: Staff, cursor: number | string): Promise<void> {
  const db = await openLocal();
  await writeLocked(async () => {
    for (const [key, value] of [['federation', JSON.stringify(federation)], ['staff', JSON.stringify(staff)], ['cursor', String(cursor)]])
      await db.runAsync('INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)', key, value);
  });
}
export async function readProfile(): Promise<{ federation: Federation; staff: Staff; cursor: string } | null> {
  const [federation, staff, cursor] = await Promise.all([getMeta('federation'), getMeta('staff'), getMeta('cursor')]);
  return federation && staff ? { federation: JSON.parse(federation), staff: JSON.parse(staff), cursor: cursor || '0' } : null;
}
/** Federation name and colours saved on the phone (kept by «Выйти из аккаунта» for the sign-in screen). */
export async function readSavedFederation(): Promise<Federation | null> {
  const value = await getMeta('federation');
  if (!value) return null;
  try { return JSON.parse(value) as Federation; } catch { return null; }
}
export class UnsentChangesError extends Error {
  constructor(public readonly count: number) { super(`Не отправлено изменений: ${count}`); }
}
/**
 * «Выйти из аккаунта»: forgets the token, the refresh token and the PIN and removes this user's data from the
 * phone, but keeps the server address, the database key and the federation theme. Refuses with
 * UnsentChangesError while the outbox has unsent changes, so nothing unsent is lost. Refused changes («Требуют решения»)
 * are dropped: the caller warns about them first.
 */
export async function signOutAccount(): Promise<void> {
  const db = await openLocal();
  await writeLocked(async () => {
    // Applied commands waiting only for the next snapshot are already on the server: they do not block signing out.
    const waiting = await db.getFirstAsync<{ count: number }>("SELECT COUNT(*) AS count FROM outbox WHERE NOT EXISTS (SELECT 1 FROM meta WHERE meta.key = 'applied:' || outbox.id)");
    const count = Number(waiting?.count ?? 0);
    if (count > 0) throw new UnsentChangesError(count);
    // Data before secrets: if the app stops halfway, the next start finds no profile and asks to sign in again.
    await db.execAsync('BEGIN IMMEDIATE');
    try {
      await db.execAsync("DELETE FROM records; DELETE FROM outbox; DELETE FROM conflicts; DELETE FROM meta WHERE key <> 'federation';");
      await db.execAsync('COMMIT');
    } catch (error) {
      try { await db.execAsync('ROLLBACK'); } catch { /* Preserve the failing write. */ }
      throw error;
    }
    // Web: VACUUM. The rows are already deleted: a failure here must neither keep the secrets below nor fail the sign-out.
    try { await afterAccountWipe(db); } catch (error) { console.warn('Compacting the database after sign-out failed:', error); }
  });
  epoch += 1;
  await Promise.all([TOKEN, REFRESH, PIN_SALT, PIN_HASH, PIN_FAIL, PIN_LOCK].map(key => SecureStore.deleteItemAsync(key)));
}
/**
 * Web: a saved session without a PIN (the page was reloaded before a PIN was chosen, or the PIN was lost) is never
 * resumed — anyone at the computer would be inside without a PIN. It is signed out like «Выйти из аккаунта»; if that
 * is refused (changes wait to be sent), at least the session and PIN secrets are forgotten, so a sign-in is needed.
 */
export async function forgetSessionWithoutPin(): Promise<void> {
  try { await signOutAccount(); return; }
  catch (error) { console.warn('Signing out a session without a PIN failed:', error); }
  epoch += 1;
  await Promise.all([TOKEN, REFRESH, PIN_SALT, PIN_HASH, PIN_FAIL, PIN_LOCK].map(key => SecureStore.deleteItemAsync(key)));
}
/** «Сменить федерацию»: deletes the database, its key, the server address, the session, the PIN and «Оформление». */
export async function clearAccount(): Promise<void> {
  epoch += 1;
  await writeLocked(async () => {
    if (opening) await opening.catch(() => null);
    if (database) { await database.closeAsync(); database = null; }
    await SQLite.deleteDatabaseAsync('tkdapp.db');
  });
  await Promise.all([KEY, TOKEN, REFRESH, SERVER, PIN_SALT, PIN_HASH, PIN_FAIL, PIN_LOCK, APPEARANCE].map(key => SecureStore.deleteItemAsync(key)));
}
