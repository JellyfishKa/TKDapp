/** Native: the server comes from the QR code or is typed in («Подключение к федерации»). Web: launch.web.ts. */
export function launchServer(): string | null { return null; }

/** Both domains served the same federation. Move native sessions to its active address. */
export function activeServer(base: string): string {
  return base === 'https://tkdrm.ru' ? 'https://itftkdrm.ru' : base;
}
/** Native: nothing to do when the app returns online (AppState covers the return to the app). */
export function onBrowserOnline(_listener: () => void): () => void { return () => {}; }
/** Native: app data is never evicted. */
export function requestPersistentStorage(): void { /* Nothing to do on native. */ }
/** Native: a session saved before a PIN was chosen goes on to «Придумайте PIN» (unchanged behaviour). */
export const PIN_REQUIRED_FOR_SAVED_SESSION = false;
/** Native: never called (the «other tab» screen exists only on web). */
export function reloadPage(): void { /* Nothing to reload on native. */ }
/** Native: nothing to register. */
export function registerOfflineShell(): void { /* Native apps start without internet anyway. */ }
