import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppData } from '../sync';

const h = vi.hoisted(() => ({
  getSession: vi.fn(), synchronize: vi.fn(), loadData: vi.fn(), refreshToken: vi.fn(), saveSession: vi.fn(),
}));
vi.mock('react-native', () => ({ AppState: { currentState: 'active' } }));
vi.mock('../api', () => ({ refreshToken: h.refreshToken }));
vi.mock('../local', () => ({ getSession: h.getSession, saveSession: h.saveSession, sessionEpoch: () => 1 }));
vi.mock('../sync', () => ({
  synchronize: h.synchronize, loadData: h.loadData, syncIdle: async () => {},
  retryableSyncError: () => true, createSyncRetry: vi.fn(),
}));
vi.mock('../errorReporting', () => ({ conflictSummary: vi.fn(), flushErrors: vi.fn(), recordError: vi.fn() }));
vi.mock('../license', () => ({ newLicenseConflicts: () => [] }));
vi.mock('../ui/dialog', () => ({ showAlert: vi.fn() }));

import { runSync } from './useSync';

const current = { federation: {}, staff: {}, conflicts: [], outbox: [], collections: { athletes: [{ id: '12' }, { id: '40' }] }, cursor: '1' } as unknown as AppData;
const next = { ...current, cursor: '2', collections: { athletes: [{ id: '12' }] } };
function dependencies(): Parameters<typeof runSync>[0] {
  return {
    syncLock: { current: false }, syncAgain: { current: false }, silentRefresh: { current: null }, retry: { current: null },
    setData: vi.fn(), setSyncing: vi.fn(), setSyncProblem: vi.fn(), setProblemDetail: vi.fn(),
    setUpdateCheckKey: vi.fn(), setLoginCheckKey: vi.fn(),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.getSession.mockResolvedValue({ base: 'https://example.org', token: 'token', refreshToken: 'refresh' });
  h.synchronize.mockResolvedValue(next);
  h.loadData.mockResolvedValue(current);
  h.refreshToken.mockResolvedValue({ token: 'renewed' });
  h.saveSession.mockResolvedValue(undefined);
});

describe('merge completion refresh', () => {
  it('publishes the fresh snapshot before reporting completion', async () => {
    const deps = dependencies();
    let release!: (value: AppData) => void;
    h.synchronize.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    let complete = false;
    const refresh = runSync(deps, current, false, true).then(() => { complete = true; });
    await vi.waitFor(() => expect(h.synchronize).toHaveBeenCalledOnce());
    expect(complete).toBe(false);
    expect(deps.setData).not.toHaveBeenCalled();
    release(next);
    await refresh;
    expect(deps.setData).toHaveBeenCalledWith(next);
    expect(complete).toBe(true);
    expect(deps.syncLock.current).toBe(false);
  });

  it('rejects a failed snapshot refresh and permits retrying just the refresh', async () => {
    const deps = dependencies();
    const error = new Error('Failed to fetch');
    h.synchronize.mockRejectedValueOnce(error);
    await expect(runSync(deps, current, false, true)).rejects.toBe(error);
    expect(deps.setSyncProblem).toHaveBeenCalledWith(expect.objectContaining({ offline: true }));
    expect(deps.syncLock.current).toBe(false);
    await expect(runSync(deps, current, false, true)).resolves.toBeUndefined();
    expect(h.synchronize).toHaveBeenCalledTimes(2);
    expect(deps.setData).toHaveBeenLastCalledWith(next);
  });

  it('keeps ordinary refresh failure behavior for existing callers', async () => {
    const deps = dependencies();
    h.synchronize.mockRejectedValueOnce(new Error('Failed to fetch'));
    await expect(runSync(deps, current, false)).resolves.toBeUndefined();
    expect(deps.setData).toHaveBeenCalledWith(current);
    expect(deps.setSyncProblem).toHaveBeenCalled();
  });

  it('does not treat a busy sync as a successful fresh snapshot', async () => {
    vi.useFakeTimers();
    try {
      const deps = dependencies();
      deps.syncLock.current = true;
      const refresh = runSync(deps, current, false, true);
      expect(h.synchronize).not.toHaveBeenCalled();
      deps.syncLock.current = false;
      await vi.advanceTimersByTimeAsync(100);
      await refresh;
      expect(h.synchronize).toHaveBeenCalledOnce();
      expect(deps.setData).toHaveBeenCalledWith(next);
    } finally { vi.useRealTimers(); }
  });

  it('renews an expired token and awaits the retried snapshot', async () => {
    const deps = dependencies();
    h.synchronize.mockRejectedValueOnce(Object.assign(new Error('Expired'), { status: 401 }));
    await runSync(deps, current, false, true);
    expect(h.saveSession).toHaveBeenCalledWith('https://example.org', 'renewed', undefined, 1);
    expect(h.synchronize).toHaveBeenLastCalledWith('https://example.org', 'renewed', current, { manual: true });
    expect(deps.setData).toHaveBeenLastCalledWith(next);
  });

  it('reports failed token renewal to the completion screen', async () => {
    const deps = dependencies();
    const error = new Error('Failed to fetch');
    h.synchronize.mockRejectedValueOnce(Object.assign(new Error('Expired'), { status: 401 }));
    h.refreshToken.mockRejectedValueOnce(error);
    await expect(runSync(deps, current, false, true)).rejects.toBe(error);
    expect(deps.syncLock.current).toBe(false);
  });

  it('rejects missing sessions and releases the lock after storage failures', async () => {
    const deps = dependencies();
    h.getSession.mockResolvedValueOnce(null);
    await expect(runSync(deps, current, false, true)).rejects.toThrow('Войдите в аккаунт');
    expect(deps.syncLock.current).toBe(false);
    h.getSession.mockRejectedValueOnce(new Error('storage failed'));
    await expect(runSync(deps, current, false, true)).rejects.toThrow('storage failed');
    expect(deps.syncLock.current).toBe(false);
    expect(h.synchronize).not.toHaveBeenCalled();
  });
});
