/** Shown when the browser refuses the database file: almost always the app is already open in another tab. */
export const OTHER_TAB_MESSAGE = 'Приложение уже открыто в другой вкладке или окне браузера. Закройте лишние вкладки с приложением и обновите эту страницу.';
export const NO_STORAGE_MESSAGE = 'Браузер не даёт приложению хранить данные (частный режим или старая версия браузера). Откройте приложение в обычном окне свежего Chrome, Edge, Firefox или Safari (на iPhone — iOS 16.4 или новее).';

const text = (error: unknown) => `${(error as { name?: unknown } | null)?.name ?? ''} ${(error as { message?: unknown } | null)?.message ?? String(error)}`;

/**
 * The browser refused the database file because another connection (tab, or the page before a reload) holds it.
 * «Invalid VFS state» is what expo-sqlite's worker answers to every later open after such a failure.
 */
export function isLockError(error: unknown): boolean {
  return /NoModificationAllowed|createSyncAccessHandle|Access Handles cannot be created|InvalidStateError|Invalid VFS state/i.test(text(error));
}

/** Maps the browser's errors from opening the database (OPFS access handles) to a message for the person. */
export function webOpenProblem(error: unknown): unknown {
  if (isLockError(error)) return new Error(OTHER_TAB_MESSAGE);
  if (/AccessHandlePool|NotSupportedError|does not support|UnknownError|getDirectory|SecurityError|storage.*not.*(allowed|available)|OPFS|SharedArrayBuffer|crossOriginIsolated/i.test(text(error))) return new Error(NO_STORAGE_MESSAGE);
  return error;
}

/**
 * A failed open cannot be retried inside the same page (expo-sqlite's worker keeps the broken storage pool), so a lock
 * right after a reload is retried by reloading the page again, after `delays[attempt]` ms. Returns the delay of the
 * next attempt, or null when the attempts are used up (then the «other tab» screen is shown).
 */
export function nextReloadRetry(attempt: number, delays: number[]): number | null {
  return attempt >= 0 && attempt < delays.length ? delays[attempt] : null;
}
