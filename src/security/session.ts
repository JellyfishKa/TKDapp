import { refreshToken } from '../api';
import { getSession, saveSession, sessionEpoch } from '../local';
import { needsRenewal } from './deviceLogin';

/**
 * Calls the server with the stored session for the «Безопасность» screen and the sign-in prompt; renews the token
 * once when needed (the renewal of a session from before 0.8.7 makes it a device session, so the device routes
 * accept it). «Устройство отключено» is handled by api.ts (App signs out).
 */
export async function callWithSession<T>(call: (base: string, token: string) => Promise<T>): Promise<T> {
  const epoch = sessionEpoch();
  const session = await getSession();
  if (!session) throw new Error('Войдите в приложение снова');
  try { return await call(session.base, session.token); }
  catch (error) {
    if (!needsRenewal(error) || !session.refreshToken) throw error;
    const renewed = await refreshToken(session.base, session.refreshToken, epoch);
    await saveSession(session.base, renewed.token, undefined, epoch);
    return call(session.base, renewed.token);
  }
}
