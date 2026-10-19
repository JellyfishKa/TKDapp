import { describe, expect, it, vi } from 'vitest';
import { createSerialQueue, createTrailingDebounce } from './writeQueue';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

describe('serial write queue', () => {
  it('runs tasks one at a time in call order, even when an earlier task is slower', async () => {
    const run = createSerialQueue();
    const log: string[] = [];
    let release!: () => void;
    const slow = run(async () => { log.push('snapshot:start'); await new Promise<void>(resolve => { release = resolve; }); log.push('snapshot:end'); });
    const tap = run(async () => { log.push('tap'); return 'queued'; });
    await tick();
    expect(log).toEqual(['snapshot:start']);
    release();
    await expect(tap).resolves.toBe('queued');
    await slow;
    expect(log).toEqual(['snapshot:start', 'snapshot:end', 'tap']);
  });

  it('rejects only the failing task and keeps running the next ones', async () => {
    const run = createSerialQueue();
    const failed = run(async () => { throw new Error('database is locked'); });
    const next = run(async () => 'ok');
    await expect(failed).rejects.toThrow('database is locked');
    await expect(next).resolves.toBe('ok');
  });
});

describe('trailing debounce for the silent refresh after taps', () => {
  it('coalesces a burst of taps into one refresh after the last tap', () => {
    vi.useFakeTimers();
    try {
      const action = vi.fn();
      const debounce = createTrailingDebounce(action, 1500);
      debounce.schedule();
      vi.advanceTimersByTime(1000);
      debounce.schedule();
      vi.advanceTimersByTime(1000);
      debounce.schedule();
      expect(action).not.toHaveBeenCalled();
      expect(debounce.pending).toBe(true);
      vi.advanceTimersByTime(1499);
      expect(action).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(action).toHaveBeenCalledTimes(1);
      expect(debounce.pending).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it('cancel drops a scheduled refresh; flush runs it now, once', () => {
    vi.useFakeTimers();
    try {
      const action = vi.fn();
      const debounce = createTrailingDebounce(action, 1500);
      debounce.schedule();
      debounce.cancel();
      vi.advanceTimersByTime(5000);
      expect(action).not.toHaveBeenCalled();
      debounce.schedule();
      debounce.flush();
      expect(action).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(5000);
      expect(action).toHaveBeenCalledTimes(1);
      debounce.flush();
      expect(action).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });
});
