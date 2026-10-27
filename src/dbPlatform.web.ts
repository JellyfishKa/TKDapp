import type { SQLiteDatabase } from 'expo-sqlite';
import { isLockError, nextReloadRetry, OTHER_TAB_MESSAGE, webOpenProblem } from './platform/webDatabase';

/**
 * Web: expo-sqlite runs SQLite (WebAssembly) in a worker with the database file in the browser's private storage
 * (OPFS). There is no SQLCipher on web, so there is no key; the data is protected by the browser profile, by the PIN
 * screen, and by wiping the database on «Выйти из аккаунта».
 */
export const encrypted = false;
/** One connection: the browser's storage pool gives a file to one connection at a time, and writes are serialised anyway. */
export const separateWriteConnection = false;
/** Deleted rows are overwritten with zeros in the file (shared computers: no children's data left in free pages). */
export const connectionPragmas = 'PRAGMA secure_delete = ON;';
/** After the rows are deleted, VACUUM rewrites the file so nothing deleted is left in it. */
export async function afterAccountWipe(db: SQLiteDatabase): Promise<void> { await db.execAsync('VACUUM'); }

/** Reload attempts while the file is still locked (right after a reload the previous page may still hold it): ~2 s in all. */
const RELOAD_DELAYS = [200, 300, 500, 700, 900];
const ATTEMPT_KEY = 'tkdapp.openRetry';
function session(): Storage | null { try { return window.sessionStorage; } catch { return null; } }
/**
 * Opens the database. When the file is locked, the page is reloaded (up to 5 times, with growing pauses) instead of
 * failing at once; the promise then never settles (the page goes away). After the last attempt the error stays, and
 * the app shows «Приложение открыто в другой вкладке» with «Обновить страницу».
 */
export async function openWithRetry<T>(open: () => Promise<T>): Promise<T> {
  const store = session();
  try {
    const db = await open();
    store?.removeItem(ATTEMPT_KEY);
    return db;
  } catch (error) {
    const attempt = Number(store?.getItem(ATTEMPT_KEY) || 0);
    const delay = store && isLockError(error) ? nextReloadRetry(attempt, RELOAD_DELAYS) : null;
    if (delay === null) { store?.removeItem(ATTEMPT_KEY); throw error; }
    store!.setItem(ATTEMPT_KEY, String(attempt + 1));
    setTimeout(() => window.location.reload(), delay);
    return new Promise<T>(() => { /* The page reloads. */ });
  }
}
export function openProblem(error: unknown): unknown { return webOpenProblem(error); }
export function isOtherTabProblem(error: unknown): boolean { return (error as { message?: unknown } | null)?.message === OTHER_TAB_MESSAGE; }
