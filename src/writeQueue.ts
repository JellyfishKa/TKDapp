/**
 * Runs async tasks strictly one after another (a promise-chain mutex). A failed task rejects only its own caller;
 * the next task still runs. Tasks must not enqueue into the same queue and await it (that would deadlock).
 */
export function createSerialQueue(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task);
    tail = run.catch(() => undefined);
    return run;
  };
}

type Timers = { set: (callback: () => void, ms: number) => unknown; clear: (handle: unknown) => void };
const realTimers: Timers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Trailing debounce: every `schedule()` restarts the wait, so a burst of calls runs `action` once, `delayMs` after
 * the last call. `flush()` runs a scheduled action now; `cancel()` drops it.
 */
export function createTrailingDebounce(action: () => void, delayMs: number, timers: Timers = realTimers) {
  let handle: unknown = null;
  const cancel = () => { if (handle !== null) { timers.clear(handle); handle = null; } };
  return {
    schedule() { cancel(); handle = timers.set(() => { handle = null; action(); }, delayMs); },
    flush() { if (handle === null) return; cancel(); action(); },
    cancel,
    get pending() { return handle !== null; },
  };
}
