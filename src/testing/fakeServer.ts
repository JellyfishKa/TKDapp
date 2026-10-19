import type { Collections, Command, CommandResult, Entity, SyncResponse } from '../types';

/**
 * Minimal model of the backend's POST /api/mobile/commands + GET /api/mobile/changes for attendance, with the same
 * rules as routes/mobile.js:
 * - a command id already answered is answered again from storage (mobile_commands), never executed twice;
 * - attendance.upsert: existing row needs baseVersion === row.version, a new row needs baseVersion 0/absent;
 *   otherwise «conflict» with the server version.
 * Hooks let a test run code at exact points of a sync (e.g. tap while a command is in flight).
 */
export type ServerHooks = {
  /** Before a command is executed (not called for replays). */
  beforeApply?: (command: Command) => Promise<void> | void;
  /** After a command was committed but before the response leaves; throw here to model a lost response. */
  afterApply?: (command: Command) => Promise<void> | void;
  beforeChanges?: () => Promise<void> | void;
};

export function createFakeServer(seed: Collections) {
  const attendance = new Map<string, { lesson_id: number | string; athlete_id: number | string; present: boolean; version: number }>();
  const answered = new Map<string, { payload: string; result: CommandResult }>();
  /** Every command that reached the server, replays included. */
  const received: Command[] = [];
  /** Command ids that were executed (each must appear at most once). */
  const executed: string[] = [];
  let cursor = 1;
  const hooks: ServerHooks = {};

  function execute(command: Command): CommandResult {
    if (command.type !== 'attendance.upsert') return { id: command.id, status: 'applied', entity: { id: command.id, version: 1 }, serverVersion: 1 };
    const { lessonId, athleteId, present } = command.payload;
    if (typeof present !== 'boolean') return { id: command.id, status: 'rejected', error: 'Некорректная отметка' };
    const key = `${lessonId}:${athleteId}`;
    const current = attendance.get(key);
    const base = Number(command.baseVersion);
    if (current && (!Number.isInteger(base) || current.version !== base)) return { id: command.id, status: 'conflict', entity: { id: key, ...current }, serverVersion: current.version };
    if (!current && command.baseVersion != null && base !== 0) return { id: command.id, status: 'conflict', serverVersion: 0 };
    const row = { lesson_id: lessonId as number, athlete_id: athleteId as number, present, version: (current?.version ?? 0) + 1 };
    attendance.set(key, row);
    cursor += 1;
    return { id: command.id, status: 'applied', entity: { id: key, ...row }, serverVersion: row.version };
  }

  return {
    hooks,
    received,
    executed,
    attendance,
    api: {
      async sendCommands(_base: string, _token: string, commands: Command[]): Promise<SyncResponse> {
        const results: CommandResult[] = [];
        for (const command of commands) {
          received.push(command);
          const payload = JSON.stringify({ type: command.type, baseVersion: command.baseVersion, payload: command.payload });
          const prior = answered.get(command.id);
          if (prior) {
            results.push(prior.payload === payload ? prior.result : { id: command.id, status: 'rejected', error: 'Ключ команды уже используется' });
            continue;
          }
          await hooks.beforeApply?.(command);
          const result = execute(command);
          answered.set(command.id, { payload, result });
          executed.push(command.id);
          await hooks.afterApply?.(command);
          results.push(result);
        }
        return { results, cursor: String(cursor) };
      },
      async changes(): Promise<{ collections: Collections; cursor: string; deleted: [] }> {
        await hooks.beforeChanges?.();
        const rows: Entity[] = [...attendance.entries()].map(([id, row]) => ({ id, ...row }));
        return { collections: { ...seed, attendance: rows }, cursor: String(cursor), deleted: [] };
      },
      async bootstrap(): Promise<never> { throw new Error('not used'); },
    },
  };
}
export type FakeServer = ReturnType<typeof createFakeServer>;
