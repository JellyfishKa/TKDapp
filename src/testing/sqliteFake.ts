/**
 * Stateful in-memory stand-in for expo-sqlite + SQLCipher, for deterministic tests of src/local.ts.
 *
 * Models what matters for the offline outbox:
 * - one shared "file" per database name, several connections onto it (`useNewConnection`);
 * - SQLCipher: every statement on a connection fails until `PRAGMA key` ran on that connection;
 * - `BEGIN IMMEDIATE` takes the single write lock; other connections that try to write meanwhile either wait
 *   for the lock (busy timeout long enough) or fail at once with «database is locked» (`busyMode: 'fail'`,
 *   i.e. the snapshot replacement outlasted the busy timeout — what slow phones hit in the field);
 * - snapshot isolation (WAL): readers see only committed data; a transaction sees its own writes;
 * - `crash()`: the process dies — open transactions are lost, connections are dead, the file survives.
 *
 * Only the SQL that src/local.ts issues is understood; anything else throws, so a changed statement in
 * local.ts fails loudly instead of being silently ignored.
 */

type OutboxRow = { rowid: number; id: string; data: string; created_at: string };
type Store = {
  records: Map<string, { collection: string; id: string; data: string }>;
  outbox: Map<string, OutboxRow>;
  meta: Map<string, string>;
  conflicts: Map<string, string>;
  nextRowid: number;
};
export type StatementEvent = { connection: number; sql: string; inTransaction: boolean };
export type BusyMode = 'wait' | 'fail';

const emptyStore = (): Store => ({ records: new Map(), outbox: new Map(), meta: new Map(), conflicts: new Map(), nextRowid: 1 });
const cloneStore = (store: Store): Store => ({
  records: new Map(store.records), outbox: new Map(store.outbox), meta: new Map(store.meta), conflicts: new Map(store.conflicts), nextRowid: store.nextRowid,
});
const normalize = (sql: string) => sql.replace(/\s+/g, ' ').trim();
const recordKey = (collection: string, id: string) => `${collection}\u0000${id}`;

export function createSqliteFake(options: { busyMode?: BusyMode } = {}) {
  let disk = emptyStore();
  let busyMode: BusyMode = options.busyMode ?? 'wait';
  let lock: { owner: number; released: Promise<void>; release: () => void } | null = null;
  let generation = 0;
  let nextConnection = 1;
  const log: Array<StatementEvent & { error?: string }> = [];
  const hooks: { before: null | ((event: StatementEvent) => Promise<void> | void) } = { before: null };

  /** Lets other pending async work run between statements, like a native call would. */
  const yieldTurns = async (turns = 3) => { for (let i = 0; i < turns; i++) await Promise.resolve(); };

  async function acquire(connection: number): Promise<void> {
    while (lock && lock.owner !== connection) {
      if (busyMode === 'fail') throw new Error('database is locked');
      await lock.released;
    }
    if (!lock) {
      let release!: () => void;
      const released = new Promise<void>(resolve => { release = resolve; });
      lock = { owner: connection, released, release };
    }
  }
  function releaseLock(connection: number) {
    if (lock?.owner === connection) { const { release } = lock; lock = null; release(); }
  }

  function open() {
    const id = nextConnection++;
    const born = generation;
    let keyed = false;
    let closed = false;
    let tx: Store | null = null;

    const alive = () => {
      if (closed || born !== generation) throw new Error('connection is closed (app was killed)');
    };
    const view = () => tx ?? disk;

    async function step(sql: string): Promise<void> {
      alive();
      const event = { connection: id, sql, inTransaction: tx !== null };
      log.push(event);
      if (hooks.before) await hooks.before(event);
      await yieldTurns();
      alive();
      if (!keyed && !sql.startsWith('PRAGMA key')) throw new Error('file is not a database (SQLCipher key missing on this connection)');
    }

    /** Runs a write either inside this connection's transaction or as its own autocommit transaction. */
    async function write(mutate: (store: Store) => void): Promise<void> {
      if (tx) { mutate(tx); return; }
      await acquire(id);
      try { const next = cloneStore(disk); mutate(next); disk = next; } finally { releaseLock(id); }
    }

    function applyWrite(sql: string, args: unknown[]): (store: Store) => void {
      const text = (index: number) => String(args[index]);
      switch (sql) {
        case 'INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)': return store => { store.meta.set(text(0), text(1)); };
        case 'DELETE FROM meta WHERE key = ?': return store => { store.meta.delete(text(0)); };
        case 'DELETE FROM records WHERE collection = ?':
          return store => { for (const [key, row] of store.records) if (row.collection === text(0)) store.records.delete(key); };
        case 'INSERT OR REPLACE INTO records(collection,id,data) VALUES(?,?,?)':
          return store => { store.records.set(recordKey(text(0), text(1)), { collection: text(0), id: text(1), data: text(2) }); };
        case 'DELETE FROM records WHERE collection = ? AND id = ?': return store => { store.records.delete(recordKey(text(0), text(1))); };
        case 'INSERT INTO outbox(id,data,created_at) VALUES(?,?,?)':
          return store => {
            if (store.outbox.has(text(0))) throw new Error('UNIQUE constraint failed: outbox.id');
            store.outbox.set(text(0), { rowid: store.nextRowid++, id: text(0), data: text(1), created_at: text(2) });
          };
        case 'DELETE FROM outbox WHERE id = ?': return store => { store.outbox.delete(text(0)); };
        case 'INSERT OR REPLACE INTO conflicts(id,data) VALUES(?,?)': return store => { store.conflicts.set(text(0), text(1)); };
        case 'DELETE FROM conflicts WHERE id = ?': return store => { store.conflicts.delete(text(0)); };
        default: throw new Error(`sqliteFake: unsupported write: ${sql}`);
      }
    }

    async function execOne(sql: string): Promise<void> {
      if (sql.startsWith('PRAGMA key')) { await step(sql); keyed = true; return; }
      await step(sql);
      if (sql.startsWith('PRAGMA busy_timeout') || sql.startsWith('PRAGMA foreign_keys') || sql.startsWith('CREATE TABLE IF NOT EXISTS')) return;
      if (sql === 'BEGIN IMMEDIATE') {
        if (tx) throw new Error('cannot start a transaction within a transaction');
        await acquire(id); tx = cloneStore(disk); return;
      }
      if (sql === 'COMMIT') { if (!tx) throw new Error('cannot commit - no transaction is active'); disk = tx; tx = null; releaseLock(id); return; }
      if (sql === 'ROLLBACK') { if (!tx) throw new Error('cannot rollback - no transaction is active'); tx = null; releaseLock(id); return; }
      if (sql === 'DELETE FROM records') return write(store => store.records.clear());
      if (sql === 'DELETE FROM outbox') return write(store => store.outbox.clear());
      if (sql === 'DELETE FROM conflicts') return write(store => store.conflicts.clear());
      if (sql === "DELETE FROM meta WHERE key <> 'federation'") return write(store => { for (const key of [...store.meta.keys()]) if (key !== 'federation') store.meta.delete(key); });
      throw new Error(`sqliteFake: unsupported exec: ${sql}`);
    }

    return {
      id,
      async execAsync(source: string): Promise<void> {
        for (const sql of source.split(';').map(normalize).filter(Boolean)) await execOne(sql);
      },
      async runAsync(source: string, ...args: unknown[]): Promise<{ changes: number }> {
        const sql = normalize(source);
        await step(sql);
        let changes = 1;
        await write(store => {
          if (sql === 'DELETE FROM conflicts WHERE id = ?' && !store.conflicts.has(String(args[0]))) changes = 0;
          applyWrite(sql, args)(store);
        });
        return { changes };
      },
      async getFirstAsync<T>(source: string, ...args: unknown[]): Promise<T | null> {
        const sql = normalize(source);
        await step(sql);
        if (sql === 'PRAGMA cipher_version') return { cipher_version: '4.6.1 community' } as T;
        if (sql === 'SELECT value FROM meta WHERE key = ?') { const value = view().meta.get(String(args[0])); return (value === undefined ? null : { value }) as T | null; }
        if (sql === 'SELECT COUNT(*) AS count FROM outbox') return { count: view().outbox.size } as T;
        if (sql === "SELECT COUNT(*) AS count FROM outbox WHERE NOT EXISTS (SELECT 1 FROM meta WHERE meta.key = 'applied:' || outbox.id)") {
          const store = view();
          return { count: [...store.outbox.keys()].filter(id => !store.meta.has(`applied:${id}`)).length } as T;
        }
        throw new Error(`sqliteFake: unsupported getFirst: ${sql}`);
      },
      async getAllAsync<T>(source: string): Promise<T[]> {
        const sql = normalize(source);
        await step(sql);
        const store = view();
        if (sql === 'SELECT collection,data FROM records') return [...store.records.values()].map(({ collection, data }) => ({ collection, data })) as T[];
        if (sql === 'SELECT data FROM outbox ORDER BY rowid') return [...store.outbox.values()].sort((a, b) => a.rowid - b.rowid).map(({ data }) => ({ data })) as T[];
        if (sql === 'SELECT data FROM conflicts') return [...store.conflicts.values()].map(data => ({ data })) as T[];
        if (sql === "SELECT key FROM meta WHERE key LIKE 'applied:%'") return [...store.meta.keys()].filter(key => key.startsWith('applied:')).map(key => ({ key })) as T[];
        throw new Error(`sqliteFake: unsupported getAll: ${sql}`);
      },
      async closeAsync(): Promise<void> {
        if (closed) return;
        closed = true;
        if (tx) { tx = null; releaseLock(id); }
      },
    };
  }

  return {
    /** What `vi.mock('expo-sqlite', ...)` should return. */
    module: {
      openDatabaseAsync: async (_name: string, _options?: { useNewConnection?: boolean }) => open(),
      deleteDatabaseAsync: async (_name: string) => { disk = emptyStore(); },
    },
    hooks,
    log,
    setBusyMode(mode: BusyMode) { busyMode = mode; },
    /** The process is killed: uncommitted transactions vanish, every open connection dies, the file stays. */
    crash() {
      generation += 1;
      if (lock) { const { release } = lock; lock = null; release(); }
    },
    /** Fresh, empty file (between tests). */
    reset() { generation += 1; lock = null; disk = emptyStore(); log.length = 0; hooks.before = null; busyMode = options.busyMode ?? 'wait'; },
    get lockHeld() { return lock !== null; },
    outboxIds(): string[] { return [...disk.outbox.values()].sort((a, b) => a.rowid - b.rowid).map(row => row.id); },
    records(collection: string): Array<Record<string, unknown>> {
      return [...disk.records.values()].filter(row => row.collection === collection).map(row => JSON.parse(row.data) as Record<string, unknown>);
    },
    meta(key: string): string | undefined { return disk.meta.get(key); },
    /** A raw main-connection writer that bypasses src/local.ts (to prove the lock model bites). */
    rawConnection: open,
  };
}
export type SqliteFake = ReturnType<typeof createSqliteFake>;
