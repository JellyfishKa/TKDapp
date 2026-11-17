import { webLaunchServer } from './platform/webLaunch';

/** Web: the server from a `?server=` link, else the site the app is opened from (see platform/webLaunch.ts). */
export function launchServer(): string | null {
  try {
    const launch = webLaunchServer(window.location.href);
    if (launch.cleanHref) window.history.replaceState(window.history.state, '', launch.cleanHref);
    return launch.server;
  } catch { return null; }
}
/** Web: the connection is back (the browser's «online» event): send what waits. */
export function onBrowserOnline(listener: () => void): () => void {
  window.addEventListener('online', listener);
  return () => window.removeEventListener('online', listener);
}
/**
 * Web: asks the browser not to evict the app's storage (database with changes not yet sent) under storage pressure or,
 * in Safari, after days without a visit. Installed home-screen apps usually get it; a refusal changes nothing.
 */
export function requestPersistentStorage(): void {
  try { void navigator.storage?.persist?.().catch(() => false); } catch { /* Not supported. */ }
}
/** Web: a saved session without a PIN is signed out at start (shared computers), see local.forgetSessionWithoutPin. */
export const PIN_REQUIRED_FOR_SAVED_SESSION = true;
export function reloadPage(): void { window.location.reload(); }
/**
 * Web: the app-shell service worker (public/sw.js), so the installed app opens without internet. Not in development
 * (`expo start --web`), where it would keep serving old bundles.
 */
export function registerOfflineShell(): void {
  if (__DEV__ || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register(new URL('sw.js', document.baseURI).href).catch(error => console.warn('Offline start is not available:', error));
}
/** Browser sessions stay on their own origin. */
export function activeServer(base: string): string { return base; }
