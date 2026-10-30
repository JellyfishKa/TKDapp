import type { SQLiteDatabase } from 'expo-sqlite';

// Native (Android / iOS): the local database is encrypted with SQLCipher. Web differences: dbPlatform.web.ts.

/** The database is encrypted with SQLCipher: a key is created, every connection is keyed and the cipher is checked. */
export const encrypted = true;
/** A write transaction runs on its own (keyed) connection, so it never mixes with reads on the main connection. */
export const separateWriteConnection = true;
/** Extra statements for every connection after the key and the busy timeout (none on native). */
export const connectionPragmas = '';
/** After «Выйти из аккаунта» deleted the rows: nothing more on native (the file is encrypted). */
export async function afterAccountWipe(_db: SQLiteDatabase): Promise<void> { /* Nothing to do on native. */ }
/** Opens the database (native: once; web retries while another tab still holds the file). */
export function openWithRetry<T>(open: () => Promise<T>): Promise<T> { return open(); }
/** Turns a failure to open the database into the message shown to the person. */
export function openProblem(error: unknown): unknown { return error; }
/** true when the database is held by another tab of the browser (never on native). */
export function isOtherTabProblem(_error: unknown): boolean { return false; }
