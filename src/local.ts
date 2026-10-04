import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import { COLLECTION_NAMES, CollectionName, Collections, Command, Conflict, Entity, Federation, Staff } from './types';

const KEY = 'tkdapp.sqlcipher.key';
const TOKEN = 'tkdapp.session.token';
const REFRESH = 'tkdapp.session.refresh';
const SERVER = 'tkdapp.session.server';
const PIN_SALT = 'tkdapp.pin.salt';
const PIN_HASH = 'tkdapp.pin.hash';
const PIN_FAIL = 'tkdapp.pin.failures';
const PIN_LOCK = 'tkdapp.pin.lockUntil';
let database: SQLite.SQLiteDatabase | null = null;

export async function getSession(): Promise<{ base: string; token: string; refreshToken: string | null } | null> {
  const [base, token, refreshToken] = await Promise.all([SecureStore.getItemAsync(SERVER), SecureStore.getItemAsync(TOKEN), SecureStore.getItemAsync(REFRESH)]);
  return base && token ? { base, token, refreshToken } : null;
}
export async function saveSession(base: string, token: string, refreshToken?: string): Promise<void> {
  await SecureStore.setItemAsync(SERVER, base);
  await SecureStore.setItemAsync(TOKEN, token);
  if (refreshToken) await SecureStore.setItemAsync(REFRESH, refreshToken);
}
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
  let key = await SecureStore.getItemAsync(KEY);
  if (!key) {
    key = Array.from(Crypto.getRandomBytes(32), byte => byte.toString(16).padStart(2, '0')).join('');
    await SecureStore.setItemAsync(KEY, key);
  }
  const db = await SQLite.openDatabaseAsync('tkdapp.db');
  await db.execAsync(`PRAGMA key = '${key}';`);
  const cipher = await db.getFirstAsync<{ cipher_version: string }>('PRAGMA cipher_version');
  if (!cipher?.cipher_version) { await db.closeAsync(); throw new Error('SQLCipher недоступен. Установите Android-сборку приложения, а не Expo Go.'); }
  await db.execAsync('PRAGMA foreign_keys = ON; CREATE TABLE IF NOT EXISTS records (collection TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(collection,id)); CREATE TABLE IF NOT EXISTS outbox (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS conflicts (id TEXT PRIMARY KEY, data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);');
  database = db;
  return db;
}
export async function getMeta(key: string): Promise<string | null> {
  const row = await (await openLocal()).getFirstAsync<{ value: string }>('SELECT value FROM meta WHERE key = ?', key);
  return row?.value ?? null;
}
export async function putMeta(key: string, value: string): Promise<void> { await (await openLocal()).runAsync('INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)', key, value); }
export async function deleteMeta(key: string): Promise<void> { await (await openLocal()).runAsync('DELETE FROM meta WHERE key = ?', key); }
export async function storeCollections(collections: Collections, replace = false): Promise<void> {
  await openLocal();
  const key = await SecureStore.getItemAsync(KEY);
  if (!key) throw new Error('Ключ локальной базы недоступен');
  // Expo's exclusive transaction opens another connection, which has no SQLCipher key.
  const tx = await SQLite.openDatabaseAsync('tkdapp.db', { useNewConnection: true });
  try {
    await tx.execAsync(`PRAGMA key = '${key}';`);
    await tx.execAsync('BEGIN IMMEDIATE');
    try {
      for (const name of COLLECTION_NAMES) {
        const rows = collections[name];
        if (!rows) continue;
        if (replace) await tx.runAsync('DELETE FROM records WHERE collection = ?', name);
        for (const raw of rows) {
          const row = normalizeRow(name, raw);
          await tx.runAsync('INSERT OR REPLACE INTO records(collection,id,data) VALUES(?,?,?)', name, String(row.id), JSON.stringify(row));
        }
      }
      await tx.execAsync('COMMIT');
    } catch (error) {
      try { await tx.execAsync('ROLLBACK'); } catch { /* Preserve the failing write. */ }
      throw error;
    }
  } finally { await tx.closeAsync(); }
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
  for (const row of deleted) await db.runAsync('DELETE FROM records WHERE collection = ? AND id = ?', row.collection, String(row.id));
}
export async function readCollections(): Promise<Collections> {
  const rows = await (await openLocal()).getAllAsync<{ collection: CollectionName; data: string }>('SELECT collection,data FROM records');
  const collections: Collections = {};
  for (const name of COLLECTION_NAMES) collections[name] = [];
  for (const row of rows) collections[row.collection]?.push(JSON.parse(row.data) as Entity);
  return collections;
}
export async function enqueue(command: Command): Promise<void> { await (await openLocal()).runAsync('INSERT INTO outbox(id,data,created_at) VALUES(?,?,?)', command.id, JSON.stringify(command), new Date().toISOString()); }
export async function readOutbox(): Promise<Command[]> {
  const rows = await (await openLocal()).getAllAsync<{ data: string }>('SELECT data FROM outbox ORDER BY rowid');
  return rows.map(row => JSON.parse(row.data) as Command);
}
export async function removeOutbox(id: string): Promise<void> { await (await openLocal()).runAsync('DELETE FROM outbox WHERE id = ?', id); }
export async function addConflict(conflict: Conflict): Promise<void> { await (await openLocal()).runAsync('INSERT OR REPLACE INTO conflicts(id,data) VALUES(?,?)', conflict.id, JSON.stringify(conflict)); }
export async function readConflicts(): Promise<Conflict[]> {
  const rows = await (await openLocal()).getAllAsync<{ data: string }>('SELECT data FROM conflicts');
  return rows.map(row => JSON.parse(row.data) as Conflict);
}
export async function removeConflict(id: string): Promise<void> { await (await openLocal()).runAsync('DELETE FROM conflicts WHERE id = ?', id); }
export async function saveProfile(federation: Federation, staff: Staff, cursor: number | string): Promise<void> {
  await putMeta('federation', JSON.stringify(federation)); await putMeta('staff', JSON.stringify(staff)); await putMeta('cursor', String(cursor));
}
export async function readProfile(): Promise<{ federation: Federation; staff: Staff; cursor: string } | null> {
  const [federation, staff, cursor] = await Promise.all([getMeta('federation'), getMeta('staff'), getMeta('cursor')]);
  return federation && staff ? { federation: JSON.parse(federation), staff: JSON.parse(staff), cursor: cursor || '0' } : null;
}
export async function clearAccount(): Promise<void> {
  if (database) { await database.closeAsync(); database = null; }
  await SQLite.deleteDatabaseAsync('tkdapp.db');
  await Promise.all([KEY, TOKEN, REFRESH, SERVER, PIN_SALT, PIN_HASH, PIN_FAIL, PIN_LOCK].map(key => SecureStore.deleteItemAsync(key)));
}
