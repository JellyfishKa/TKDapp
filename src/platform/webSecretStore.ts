/** Minimal Storage (localStorage) interface, so tests can pass a fake. */
export type KeyValueStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void };

/**
 * Stand-in for an access token that lives only in memory and is gone after a page reload while a refresh token is
 * still stored: the server answers 401 to it, and the app's usual 401 path renews the token with the refresh token.
 */
export const RELOADED_ACCESS_TOKEN = 'web-reloaded-session';
const PREFIX = 'tkdapp:';

/**
 * Secret store for the web build. `memoryKeys` are never written to storage (access token); every other key goes to
 * `storage` (localStorage) under a prefix. Without storage (private mode with storage blocked) everything stays in
 * memory for this tab.
 */
export function createWebSecretStore(storage: KeyValueStorage | null, memoryKeys: string[], refreshKey: string) {
  const memory = new Map<string, string>();
  const inMemory = (key: string) => memoryKeys.includes(key) || !storage;
  const read = (key: string): string | null => {
    if (inMemory(key)) return memory.get(key) ?? null;
    try { return storage!.getItem(PREFIX + key); } catch { return memory.get(key) ?? null; }
  };
  return {
    async getItemAsync(key: string): Promise<string | null> {
      const value = read(key);
      if (value === null && memoryKeys.includes(key) && read(refreshKey)) return RELOADED_ACCESS_TOKEN;
      return value;
    },
    async setItemAsync(key: string, value: string): Promise<void> {
      if (inMemory(key)) { memory.set(key, value); return; }
      try { storage!.setItem(PREFIX + key, value); } catch { memory.set(key, value); }
    },
    async deleteItemAsync(key: string): Promise<void> {
      memory.delete(key);
      if (!storage) return;
      try { storage.removeItem(PREFIX + key); } catch { /* Nothing stored. */ }
    },
  };
}
