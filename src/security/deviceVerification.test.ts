/**
 * 0.8.7 device verification on the app side: device name / id, the «Подтвердите вход» state machine, the approval
 * prompt logic, the QR code and the API calls (sign-in answers, refresh with the device id, «Устройство отключено»).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserName, deviceName, devicePlatform, newDeviceId, validDeviceId } from './deviceInfo';
import {
  afterCodeError, afterResend, afterResendError, afterStatus, afterStatusError, cancelWaiting, chooseMethod, cleanCode, codeComplete,
  DENIED_MESSAGE, EXPIRED_MESSAGE, expireIfLate, readChallenge, resendSecondsLeft, startVerification,
} from './deviceLogin';
import { nextLoginRequest, readLoginRequests, requestText, LoginRequest } from './loginRequests';
import { qrMatrix } from './qrMatrix';
import { disabledDeviceText, needsRenewal } from './deviceLogin';
import { requestDetails } from './loginRequests';
import { changePassword, configureDeviceDisabled, configureDeviceIdentity, decideLoginRequest, listLoginRequests, login, logout, refreshToken, totpEnable, verifyLogin } from '../api';

const T0 = Date.parse('2026-10-27T12:00:00Z');
const challenge = readChallenge({ challengeId: 'c-1', methods: ['email', 'totp', 'app'], emailHint: 's***@bk.ru', expiresInSeconds: 600, emailSent: true })!;
const httpError = (status: number, body: Record<string, unknown> = {}) => Object.assign(new Error(String(body.error || 'x')), { status, body });

describe('device identity', () => {
  it('names the platform and the device the way the server stores them', () => {
    expect(devicePlatform('web')).toBe('web');
    expect(devicePlatform('ios')).toBe('ios');
    expect(devicePlatform('android')).toBe('android');
    expect(deviceName({ os: 'android', release: '14' })).toBe('Android 14');
    expect(deviceName({ os: 'android' })).toBe('Android');
    expect(deviceName({ os: 'ios' })).toBe('iPhone');
    expect(deviceName({ os: 'ios', isPad: true })).toBe('iPad');
    expect(deviceName({ os: 'web', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36' })).toBe('Chrome, Windows');
  });

  it('recognises common browsers and systems, falls back to «Браузер»', () => {
    expect(browserName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')).toBe('Safari, iPhone');
    expect(browserName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36 Edg/141.0')).toBe('Edge, Windows');
    expect(browserName('Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0')).toBe('Firefox, Linux');
    expect(browserName('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 YaBrowser/25.2 Mobile Safari/537.36')).toBe('Яндекс Браузер, Android');
    expect(browserName('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15')).toBe('Safari, macOS');
    expect(browserName('')).toBe('Браузер');
  });

  it('a device id is 32 random bytes in hex; only valid ids are kept', () => {
    const id = newDeviceId(size => new Uint8Array(size).fill(171));
    expect(id).toBe('ab'.repeat(32));
    expect(validDeviceId(id)).toBe(true);
    expect(validDeviceId('short')).toBe(false);
    expect(validDeviceId(null)).toBe(false);
    expect(validDeviceId('x'.repeat(129))).toBe(false);
  });
});

describe('«Подтвердите вход» state machine', () => {
  it('reads the 202 answer; a session is not a challenge', () => {
    expect(challenge).toEqual({ challengeId: 'c-1', methods: ['email', 'totp', 'app'], emailHint: 's***@bk.ru', expiresInSeconds: 600, emailSent: true });
    expect(readChallenge({ token: 'a', refreshToken: 'b', staff: {} })).toBeNull();
    expect(readChallenge(null)).toBeNull();
    expect(readChallenge({ challengeId: 'c', methods: ['sms', 'app'] })).toMatchObject({ methods: ['app'], expiresInSeconds: 600 });
    expect(readChallenge({ challengeId: 'c' })).toMatchObject({ methods: ['email'] });
  });

  it('starts on the email code; «Отправить ещё раз» is enabled after 60 s', () => {
    const state = startVerification(challenge, T0);
    expect(state.method).toBe('email');
    expect(resendSecondsLeft(state, T0)).toBe(60);
    expect(resendSecondsLeft(state, T0 + 59_500)).toBe(1);
    expect(resendSecondsLeft(state, T0 + 60_000)).toBe(0);
    expect(startVerification({ ...challenge, emailSent: false }, T0).notice).toMatch('не отправилось');
  });

  it('switches methods; only offered ones; «app» waits for approval and can be cancelled', () => {
    let state = startVerification({ ...challenge, methods: ['email'] }, T0);
    expect(chooseMethod(state, 'totp')).toBe(state);
    state = chooseMethod(startVerification(challenge, T0), 'app');
    expect(state).toMatchObject({ method: 'app', waiting: true });
    expect(cancelWaiting(state).waiting).toBe(false);
    expect(chooseMethod(state, 'totp')).toMatchObject({ method: 'totp', waiting: false });
  });

  it('codes: digits only, 6 of them', () => {
    expect(cleanCode('12 34-56 7')).toBe('123456');
    expect(codeComplete('12345')).toBe(false);
    expect(codeComplete('123456')).toBe(true);
  });

  it('wrong code shows the attempts left; out of attempts, expired and denied end the attempt', () => {
    const state = startVerification(challenge, T0);
    expect(afterCodeError(state, httpError(400, { error: 'Неверный код', attemptsLeft: 3 }))).toMatchObject({ attemptsLeft: 3, error: 'Неверный код. Осталось попыток: 3.', ended: null });
    expect(afterCodeError(state, httpError(410, { attemptsLeft: 0 }))).toMatchObject({ ended: 'expired', error: 'Неверный код. Попытки закончились — войдите ещё раз.' });
    expect(afterCodeError(state, httpError(410, { error: 'Время подтверждения истекло, войдите ещё раз' }))).toMatchObject({ ended: 'expired', error: EXPIRED_MESSAGE });
    expect(afterCodeError(state, httpError(403))).toMatchObject({ ended: 'denied', error: DENIED_MESSAGE });
    expect(afterCodeError(state, new TypeError('Network request failed')).error).toMatch('Проверьте интернет');
  });

  it('runs out on the clock after expiresInSeconds', () => {
    const state = startVerification(challenge, T0);
    expect(expireIfLate(state, T0 + 599_000)).toBe(state);
    expect(expireIfLate(state, T0 + 600_000)).toMatchObject({ ended: 'expired', waiting: false });
  });

  it('resend: next one 60 s later; 429 tells when; 5 letters is the limit', () => {
    const state = startVerification(challenge, T0);
    const sent = afterResend(state, T0 + 61_000, { resendInSeconds: 60, emailSent: true });
    expect(resendSecondsLeft(sent, T0 + 61_000)).toBe(60);
    expect(sent.notice).toBe('Новый код отправлен на s***@bk.ru.');
    expect(afterResend(state, T0, { emailSent: false }).notice).toMatch('не отправилось');
    const early = afterResendError(state, T0, httpError(429, { retryInSeconds: 17 }));
    expect(early.error).toBe('Отправить код ещё раз можно через 17 с.');
    expect(resendSecondsLeft(early, T0)).toBe(17);
    const limit = afterResendError(state, T0, httpError(429, { resendsLeft: 0 }));
    expect(resendSecondsLeft(limit, T0 + 3_600_000)).toBeGreaterThan(0);
    expect(afterResendError(state, T0, httpError(410)).ended).toBe('expired');
  });

  it('polling: pending keeps waiting, denied / expired / used end it, a lost connection keeps waiting', () => {
    const waiting = chooseMethod(startVerification(challenge, T0), 'app');
    expect(afterStatus(waiting, 'pending')).toBe(waiting);
    expect(afterStatus(waiting, 'denied')).toMatchObject({ ended: 'denied', waiting: false });
    expect(afterStatus(waiting, 'expired').ended).toBe('expired');
    expect(afterStatus(waiting, 'used').ended).toBe('expired');
    expect(afterStatusError(waiting, new TypeError('Network request failed'))).toBe(waiting);
    expect(afterStatusError(waiting, httpError(404)).ended).toBe('expired');
  });
});

describe('sign-in approval prompt on a trusted device', () => {
  const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
  const requests: LoginRequest[] = readLoginRequests([
    { id: 'a', deviceName: 'Chrome, Windows', platform: 'web', ip: '1.2.3.4', createdAt: at(-5), expiresAt: at(5) },
    { id: 'b', deviceName: 'Android 14', platform: 'android', ip: null, createdAt: at(-1), expiresAt: at(9) },
    { id: 'old', deviceName: 'Safari, iPhone', platform: 'web', createdAt: at(-20), expiresAt: at(-10) },
    { bad: true }, null,
  ]);

  it('reads rows, shows the newest open one, one at a time, never a dismissed or expired one', () => {
    expect(requests.map(r => r.id)).toEqual(['a', 'b', 'old']);
    expect(nextLoginRequest(requests, new Set(), null, T0)?.id).toBe('b');
    expect(nextLoginRequest(requests, new Set(), 'b', T0)).toBeNull();
    expect(nextLoginRequest(requests, new Set(['b']), null, T0)?.id).toBe('a');
    expect(nextLoginRequest(requests, new Set(['a', 'b']), null, T0)).toBeNull();
    expect(readLoginRequests({})).toEqual([]);
  });

  it('says which device and when', () => {
    const local = new Date(requests[0].createdAt);
    const hhmm = `${String(local.getHours()).padStart(2, '0')}:${String(local.getMinutes()).padStart(2, '0')}`;
    expect(requestText(requests[0])).toBe(`Вход в ваш аккаунт с нового устройства: Chrome, Windows · ${hhmm}. Это вы?`);
  });

  it('a 409 «device session required» and an expired token are renewed first; «Устройство отключено» is not', () => {
    expect(needsRenewal(httpError(409, { code: 'DEVICE_SESSION_REQUIRED' }))).toBe(true);
    expect(needsRenewal(httpError(409, { error: 'conflict' }))).toBe(false);
    expect(needsRenewal(httpError(401, { error: 'Недействительный или истёкший токен' }))).toBe(true);
    expect(needsRenewal(httpError(401, { error: 'Устройство отключено' }))).toBe(false);
  });
});

describe('QR code of the authenticator link', () => {
  it('is a square matrix with the three finder patterns', () => {
    const matrix = qrMatrix('otpauth://totp/%D0%A4%D0%B5%D0%B4%D0%B5%D1%80%D0%B0%D1%86%D0%B8%D1%8F%3Aa%40b.ru?secret=JBSWY3DPEHPK3PXP&issuer=TKD&algorithm=SHA1&digits=6&period=30');
    const size = matrix.length;
    expect(size).toBeGreaterThanOrEqual(21);
    expect((size - 17) % 4).toBe(0);
    expect(matrix.every(row => row.length === size)).toBe(true);
    for (const [r, c] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
      expect(matrix[r][c]).toBe(true);
      expect(matrix[r + 1][c + 1]).toBe(false);
      expect(matrix[r + 3][c + 3]).toBe(true);
    }
  });
});

describe('device verification API', () => {
  afterEach(() => { vi.unstubAllGlobals(); configureDeviceIdentity(null); configureDeviceDisabled(null); });
  const reply = (status: number, body: unknown) => {
    const fetch = vi.fn(async (_url: string, _init?: { body?: string }) => ({ ok: status < 400, status, json: async () => body }));
    vi.stubGlobal('fetch', fetch);
    return fetch;
  };
  const bodyOf = (fetch: ReturnType<typeof reply>, call = 0) => JSON.parse(String(fetch.mock.calls[call][1]?.body));
  const device = { deviceId: 'd'.repeat(64), platform: 'web' as const, deviceName: 'Chrome, Windows' };

  it('sign-in sends the device; 200 is a session, 202 a challenge', async () => {
    let fetch = reply(200, { token: 't', refreshToken: 'r', staff: { id: 1 } });
    expect(await login('https://x.ru', 'a@b.ru', 'pw', device)).toMatchObject({ kind: 'session', session: { token: 't' } });
    expect(bodyOf(fetch)).toEqual({ email: 'a@b.ru', password: 'pw', ...device });
    fetch = reply(202, { challengeId: 'c-9', methods: ['email', 'app'], emailHint: 'a***@b.ru', expiresInSeconds: 600, emailSent: true });
    expect(await login('https://x.ru', 'a@b.ru', 'pw', device)).toEqual({ kind: 'challenge',
      challenge: { challengeId: 'c-9', methods: ['email', 'app'], emailHint: 'a***@b.ru', expiresInSeconds: 600, emailSent: true } });
  });

  it('426 «Обновите приложение» and a wrong code keep their status and body', async () => {
    reply(426, { error: 'Обновите приложение, чтобы войти' });
    await expect(login('https://x.ru', 'a@b.ru', 'pw', device)).rejects.toMatchObject({ status: 426, message: 'Обновите приложение, чтобы войти' });
    const fetch = reply(400, { error: 'Неверный код', attemptsLeft: 4 });
    await expect(verifyLogin('https://x.ru', 'c-1', device.deviceId, 'email', '123456')).rejects.toMatchObject({ status: 400, body: { attemptsLeft: 4 } });
    expect(bodyOf(fetch)).toEqual({ challengeId: 'c-1', deviceId: device.deviceId, method: 'email', code: '123456' });
  });

  it('refresh sends the device id, platform and name (sessions from before 0.8.7 become trusted devices)', async () => {
    configureDeviceIdentity(async () => device);
    const fetch = reply(200, { token: 'a2' });
    await refreshToken('https://x.ru', 'refresh-legacy');
    expect(bodyOf(fetch)).toEqual({ refreshToken: 'refresh-legacy', ...device });
  });

  it('«Устройство отключено» calls the sign-out handler; other 401s do not', async () => {
    const disabled = vi.fn();
    configureDeviceDisabled(disabled);
    reply(401, { error: 'Недействительный или истёкший токен' });
    await expect(listLoginRequests('https://x.ru', 't')).rejects.toMatchObject({ status: 401 });
    expect(disabled).not.toHaveBeenCalled();
    reply(401, { error: 'Устройство отключено' });
    await expect(listLoginRequests('https://x.ru', 't')).rejects.toMatchObject({ status: 401 });
    expect(disabled).toHaveBeenCalledWith('Устройство отключено');
  });

  it('logout posts the refresh token', async () => {
    const fetch = reply(200, { revoked: 1 });
    await logout('https://x.ru', 'r-1');
    expect(fetch.mock.calls[0][0]).toBe('https://x.ru/api/mobile/logout');
    expect(bodyOf(fetch)).toEqual({ refreshToken: 'r-1' });
  });
});

describe('security review fixes (app side)', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const reply = (status: number, body: unknown) => {
    const fetch = vi.fn(async (_url: string, _init?: { body?: string }) => ({ ok: status < 400, status, json: async () => body }));
    vi.stubGlobal('fetch', fetch);
    return fetch;
  };
  const bodyOf = (fetch: ReturnType<typeof reply>) => JSON.parse(String(fetch.mock.calls[0][1]?.body));

  it('M-6: the new device shows the number to pick; the prompt shows the server-side type, IP and three numbers', () => {
    expect(readChallenge({ challengeId: 'c', methods: ['email', 'app'], matchNumber: 47 })?.matchNumber).toBe(47);
    expect(readChallenge({ challengeId: 'c', matchNumber: 7 })).not.toHaveProperty('matchNumber');
    const [request] = readLoginRequests([{ id: 'r', deviceName: 'Chrome, Windows', platform: 'web', platformLabel: 'браузер', ip: '1.2.3.4',
      createdAt: '2026-10-27T12:00:00Z', expiresAt: '2026-10-27T12:10:00Z', matchOptions: [12, 47, 83] }]);
    expect(request.matchOptions).toEqual([12, 47, 83]);
    expect(requestDetails(request)).toBe('Тип: браузер · IP-адрес: 1.2.3.4');
    // Anything but three valid numbers means the plain «Да, это я» (older server).
    expect(readLoginRequests([{ id: 'r', matchOptions: [12, 'x', 999] }])[0].matchOptions).toEqual([]);
  });

  it('M-6 / M-3 / L-8: the approval sends the picked number; the authenticator needs the password; password change', async () => {
    let fetch = reply(200, { status: 'approved' });
    await decideLoginRequest('https://x.ru', 't', 'r-1', 'approve', 47);
    expect(bodyOf(fetch)).toEqual({ decision: 'approve', matchNumber: 47 });
    fetch = reply(200, { status: 'denied' });
    await decideLoginRequest('https://x.ru', 't', 'r-1', 'deny');
    expect(bodyOf(fetch)).toEqual({ decision: 'deny' });
    fetch = reply(200, { enabled: true });
    await totpEnable('https://x.ru', 't', '123456', 'my-password');
    expect(bodyOf(fetch)).toEqual({ code: '123456', password: 'my-password' });
    fetch = reply(200, { changed: true, revoked: 2 });
    expect(await changePassword('https://x.ru', 't', 'old-password', 'a-new-long-password')).toEqual({ changed: true, revoked: 2 });
    expect(fetch.mock.calls[0][0]).toBe('https://x.ru/api/mobile/password');
    expect(bodyOf(fetch)).toEqual({ current: 'old-password', next: 'a-new-long-password' });
  });

  it('H-1: after «Устройство отключено» the person is told that unsent changes were kept', () => {
    expect(disabledDeviceText('Устройство отключено', 0)).toBe('Устройство отключено. Войдите снова с почтой и паролем.');
    expect(disabledDeviceText('Устройство отключено', 3)).toBe('Устройство отключено. На этом устройстве остались неотправленные изменения: 3. Они сохранены — войдите снова в этот же аккаунт, чтобы отправить их.');
  });
});
