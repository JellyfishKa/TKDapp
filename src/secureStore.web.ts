import { createWebSecretStore } from './platform/webSecretStore';

/**
 * Web replacement for expo-secure-store (which has no web implementation). A browser has no keychain: the refresh
 * token, the server address and the PIN hash are kept in localStorage, the access token only in memory (a reload
 * renews it with the refresh token). Anything a script on the page can run can read localStorage, hence the strict
 * Content-Security-Policy in docs/web-deploy.md.
 */
const store = createWebSecretStore(
  typeof window !== 'undefined' && window.localStorage ? window.localStorage : null,
  ['tkdapp.session.token'],
  'tkdapp.session.refresh',
);

export const getItemAsync = store.getItemAsync;
export const setItemAsync = store.setItemAsync;
export const deleteItemAsync = store.deleteItemAsync;
