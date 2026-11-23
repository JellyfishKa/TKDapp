import { Dispatch, MutableRefObject, SetStateAction, useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { refreshToken } from '../api';
import { describeProblem, ProblemInfo } from '../errors';
import { conflictSummary, flushErrors, recordError } from '../errorReporting';
import { newLicenseConflicts } from '../license';
import { getSession, saveSession, sessionEpoch } from '../local';
import { AppData, createSyncRetry, loadData, retryableSyncError, synchronize, syncIdle } from '../sync';
import { Conflict } from '../types';
import { showAlert } from '../ui/dialog';
import { createTrailingDebounce } from '../writeQueue';
import type { Phase } from './startup';

/** The silent sync after taps waits this long after the last tap, so a burst of taps is sent in one sync. */
const SILENT_REFRESH_DELAY_MS = 1800;
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

type Session = { base: string; token: string; refreshToken: string | null };
type SyncDeps = {
  syncLock: MutableRefObject<boolean>;
  /** A silent sync was requested while another sync was running: run one more afterwards. */
  syncAgain: MutableRefObject<boolean>;
  silentRefresh: MutableRefObject<ReturnType<typeof createTrailingDebounce> | null>;
  retry: MutableRefObject<ReturnType<typeof createSyncRetry> | null>;
  setData: Dispatch<SetStateAction<AppData | null>>;
  setSyncing: Dispatch<SetStateAction<boolean>>;
  setSyncProblem: Dispatch<SetStateAction<ProblemInfo | null>>;
  setProblemDetail: Dispatch<SetStateAction<boolean>>;
  setUpdateCheckKey: Dispatch<SetStateAction<number>>;
  setLoginCheckKey: Dispatch<SetStateAction<number>>;
};

/**
 * The app's sync: one at a time, the silent one after taps, the retry after a failure, and what the main screens show
 * about it (`syncing`, the problem banner, the keys that make the update banner and the sign-in requests ask again).
 */
export function useSync(dataRef: MutableRefObject<AppData | null>, phaseRef: MutableRefObject<Phase>, setData: Dispatch<SetStateAction<AppData | null>>) {
  const [syncing, setSyncing] = useState(false);
  /** Why the last manual sync failed (banner on the main screens); the raw text is shown only under «Подробнее». */
  const [syncProblem, setSyncProblem] = useState<ProblemInfo | null>(null);
  const [problemDetail, setProblemDetail] = useState(false);
  /** Bumped on every manual refresh: the update banner asks the server for a new version again. */
  const [updateCheckKey, setUpdateCheckKey] = useState(0);
  /** 0.8.7: bumped after each sync: ask for sign-ins waiting for approval here. */
  const [loginCheckKey, setLoginCheckKey] = useState(0);
  const syncLock = useRef(false);
  const syncAgain = useRef(false);
  const refreshRef = useRef<(current: AppData, silent?: boolean) => Promise<void>>(async () => {});
  const silentRefresh = useRef<ReturnType<typeof createTrailingDebounce> | null>(null);
  if (!silentRefresh.current) silentRefresh.current = createTrailingDebounce(() => syncSilently(dataRef, refreshRef), SILENT_REFRESH_DELAY_MS);
  useEffect(() => () => silentRefresh.current?.cancel(), []);
  /** Sends what waits, silently, when the app shows the main screens. */
  const syncIfReady = useCallback(() => { if (phaseRef.current === 'ready') syncSilently(dataRef, refreshRef); }, []);
  /** 0.8.2: after a failed sync with changes still on the phone, one more silent sync after 30 s, 1, 2, then every 5 min. */
  const retry = useRef<ReturnType<typeof createSyncRetry> | null>(null);
  if (!retry.current) retry.current = createSyncRetry(syncIfReady);
  // `refresh` keeps the deps of the first render: SyncDeps may hold only refs and stable state setters.
  const deps: SyncDeps = { syncLock, syncAgain, silentRefresh, retry, setData, setSyncing, setSyncProblem, setProblemDetail, setUpdateCheckKey, setLoginCheckKey };
  const refresh = useCallback((current: AppData, silent = false) => runSync(deps, current, silent), []);
  const refreshFresh = useCallback(async (current: AppData) => {
    await settleSync(deps);
    await runSync(deps, dataRef.current || current, false, true);
  }, []);
  refreshRef.current = refresh;
  return {
    refresh, refreshFresh, syncIfReady, syncing, syncProblem, setSyncProblem, problemDetail, setProblemDetail, updateCheckKey, loginCheckKey,
    /** Send after a short pause, so a burst of taps goes to the server in one sync. */
    scheduleSilent: () => silentRefresh.current?.schedule(),
    stopRetry: () => retry.current?.stop(),
    /** Stops the post-tap sync and waits for a running one, so nothing writes this account's data back afterwards. */
    settleSync: () => settleSync(deps),
    isSyncing: () => syncLock.current,
  };
}

function syncSilently(dataRef: MutableRefObject<AppData | null>, refreshRef: MutableRefObject<(current: AppData, silent?: boolean) => Promise<void>>) {
  const current = dataRef.current;
  if (current) void refreshRef.current(current, true);
}

async function settleSync(deps: SyncDeps) {
  deps.silentRefresh.current?.cancel(); deps.retry.current?.stop();
  while (deps.syncLock.current) await wait(100);
  await syncIdle();
}

export async function runSync(deps: SyncDeps, current: AppData, silent: boolean, requireFresh = false): Promise<void> {
  if (requireFresh) while (deps.syncLock.current) await wait(100);
  if (deps.syncLock.current) { if (silent) deps.syncAgain.current = true; return; }
  // A manual refresh sends everything now; the pending post-tap refresh is not needed any more.
  if (!silent) { deps.silentRefresh.current?.cancel(); deps.setUpdateCheckKey(n => n + 1); }
  deps.syncLock.current = true;
  // 0.8.3: a failure after a stop() since now (sign-out, background, unmount) must not arm the retry again, and a
  // token renewed after a sign-out is not written back.
  const generation = deps.retry.current?.generation;
  const epoch = sessionEpoch();
  try {
    const session = await getSession();
    if (!session) {
      if (requireFresh) throw new Error('Войдите в аккаунт, чтобы загрузить результат объединения.');
      return;
    }
    deps.setSyncing(true);
    await syncSession(deps, current, silent, session, epoch, generation, requireFresh);
  }
  finally {
    deps.setSyncing(false); deps.syncLock.current = false;
    if (deps.syncAgain.current) { deps.syncAgain.current = false; deps.silentRefresh.current?.schedule(); }
  }
}

/** One sync with the saved token; an expired token (401) is renewed once and the sync repeated with the new one. */
async function syncSession(deps: SyncDeps, current: AppData, silent: boolean, session: Session, epoch: number, generation: number | undefined, requireFresh: boolean) {
  try { synced(deps, current, await synchronize(session.base, session.token, current, { manual: !silent }), session.base, session.token); }
  catch (error) {
    if ((error as Error & { status?: number }).status === 401 && session.refreshToken) {
      try {
        const renewed = await refreshToken(session.base, session.refreshToken, epoch);
        await saveSession(session.base, renewed.token, renewed.refreshToken, epoch);
        synced(deps, current, await synchronize(session.base, renewed.token, current, { manual: !silent }), session.base, renewed.token);
      } catch (refreshError) { noteFailure(refreshError); report(deps, refreshError); await failed(deps, current, refreshError, generation); if (requireFresh) throw refreshError; }
    } else { noteFailure(error); if (!silent) report(deps, error); await failed(deps, current, error, generation); if (requireFresh) throw error; }
  }
}

function report(deps: SyncDeps, error: unknown) {
  const problem = describeProblem(error);
  console.warn('Sync failed:', problem.technical);
  deps.setSyncProblem(problem); deps.setProblemDetail(false);
}

/** Error reports: server-side sync failures (not «no internet», not an expired token). */
function noteFailure(error: unknown) {
  if (!describeProblem(error).offline && (error as { status?: unknown } | null)?.status !== 401) void recordError('sync', error);
}

/**
 * 0.8.2: after a failure the counts follow what did reach the server, and changes still waiting are retried later.
 * 0.8.3: only when the failure may pass by itself (no connection, 5xx); «Доступ отозван» and other 4xx are not repeated.
 */
async function failed(deps: SyncDeps, current: AppData, error: unknown, generation: number | undefined) {
  try {
    const local = await loadData(current.federation, current.staff);
    deps.setData(local);
    if (local.outbox.length && retryableSyncError(error) && AppState.currentState !== 'background') deps.retry.current?.failed(generation);
  } catch (reloadError) { console.warn('Reloading local data failed:', reloadError); }
}

function synced(deps: SyncDeps, current: AppData, next: AppData, base: string, token: string) {
  deps.retry.current?.stop();
  deps.setData(next); deps.setSyncProblem(null);
  announceRefused(current.conflicts, next.conflicts);
  void flushErrors(base, token);
  deps.setLoginCheckKey(n => n + 1);
}

/**
 * Error reports: newly refused commands. 0.8.0: a change the server refused because of the tariff is told at once (it
 * also stays in «Требуют решения»).
 */
function announceRefused(before: Conflict[], after: Conflict[]) {
  const known = new Set(before.map(conflict => conflict.id));
  const refused = after.filter(conflict => !known.has(conflict.id));
  if (refused.length) void recordError('sync', new Error(conflictSummary(refused)));
  const tariff = newLicenseConflicts(before, after);
  if (tariff.length) showAlert('Лимит тарифа', [...new Set(tariff.map(c => c.result.error || 'Сервер не принял изменение из-за ограничений тарифа.'))].join('\n\n'));
}
