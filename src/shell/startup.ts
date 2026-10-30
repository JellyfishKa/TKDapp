import { Platform } from 'react-native';
import { normalizeServerUrl } from '../api';
import { isOtherTabProblem } from '../dbPlatform';
import { describeProblem, OFFLINE_SIGN_IN_MESSAGE } from '../errors';
import { PIN_REQUIRED_FOR_SAVED_SESSION } from '../launch';
import { forgetSessionWithoutPin, getServer, getSession, hasPin, openLocal, readProfile, readSavedFederation } from '../local';
import { startPhase } from '../startPhase';
import { AppData, loadData } from '../sync';
import { asText, Federation } from '../types';

export type Phase = 'loading' | 'connect' | 'login' | 'invite' | 'pin' | 'setupPin' | 'ready' | 'otherTab';

/** Sign-in errors: plain text instead of raw exceptions (the raw text goes to the log). */
export function signInError(error: unknown): string {
  const problem = describeProblem(error, OFFLINE_SIGN_IN_MESSAGE);
  if (problem.offline) console.warn('Sign-in request failed:', problem.technical);
  return problem.message;
}

/** Where the app opens and with what; the fields not decided keep the values the app starts with. */
export type StartState = { phase: Phase; server: string; serverInput: string; savedTheme: Federation | null; data: AppData | null; onlineError: string };
const fresh: Omit<StartState, 'phase'> = { server: '', serverInput: '', savedTheme: null, data: null, onlineError: '' };

/**
 * Opening the app. `launch` (web) is the server of a ?server= link (only this same site), else this site; native: null.
 * No session: after «Выйти из аккаунта» the server address and the federation theme stay, so straight to sign-in.
 */
export async function startState(launch: string | null): Promise<StartState> {
  let server = '';
  try {
    const session = await getSession();
    if (!session) return await signedOutStart(launch);
    server = session.base;
    return { ...fresh, server, ...await sessionStart() };
  } catch (error) {
    console.warn('Opening the app failed:', error);
    return { ...fresh, server, ...openProblem(error) };
  }
}

async function signedOutStart(launch: string | null): Promise<StartState> {
  const savedServer = await getServer();
  if (savedServer) return { ...fresh, phase: 'login', server: savedServer, savedTheme: await savedFederation() };
  if (!launch) return { ...fresh, phase: 'connect' };
  try { return { ...fresh, phase: 'login', server: normalizeServerUrl(launch) }; }
  catch { return { ...fresh, phase: 'connect', serverInput: launch }; }
}

/** The theme is optional. */
async function savedFederation(): Promise<Federation | null> {
  try { await openLocal(); return await readSavedFederation(); } catch { return null; }
}

async function sessionStart(): Promise<Pick<StartState, 'phase'> & Partial<StartState>> {
  await openLocal();
  const profile = await readProfile();
  if (!profile) return { phase: 'login' };
  const start = startPhase(await hasPin(), PIN_REQUIRED_FOR_SAVED_SESSION);
  if (start === 'signedOut') {
    // Web: never resume a session without a PIN; sign in again (the federation colours stay).
    await forgetSessionWithoutPin();
    return { phase: 'login', savedTheme: profile.federation };
  }
  return { phase: start, data: await loadData(profile.federation, profile.staff) };
}

/** Web: the database is held by another tab of the browser — its own screen with «Обновить страницу». */
function openProblem(error: unknown): Pick<StartState, 'phase' | 'onlineError'> {
  if (isOtherTabProblem(error)) return { phase: 'otherTab', onlineError: asText((error as Error).message) };
  return { phase: 'connect', onlineError: signInError(error) };
}

/** What a failed sign-in shows: another tab holds the database, this version is too old (426), or the plain reason. */
export function signInFailure(error: unknown): { message: string; phase?: 'otherTab'; updateRequired?: true } {
  if (isOtherTabProblem(error)) return { message: asText((error as Error).message), phase: 'otherTab' };
  if ((error as { status?: number } | null)?.status === 426) {
    return { updateRequired: true, message: Platform.OS === 'web' ? 'Открыта старая версия приложения. Обновите страницу, чтобы войти.' : 'Обновите приложение, чтобы войти.' };
  }
  return { message: signInError(error) };
}
