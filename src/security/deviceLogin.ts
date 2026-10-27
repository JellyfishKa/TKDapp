// 0.8.7 «Подтвердите вход»: a sign-in from a new phone or browser waits for a second factor (code from the email,
// code from an authenticator app, or approval on an already trusted device). Pure state machine, unit-tested; the
// screen (src/screens/DeviceVerification.tsx) only renders the state and calls the server.

export type LoginMethod = 'email' | 'totp' | 'app';
export type LoginChallenge = { challengeId: string; methods: LoginMethod[]; emailHint: string; expiresInSeconds: number; emailSent: boolean;
  /** Shown on this device while waiting for approval; the trusted device has to pick the same number. */
  matchNumber?: number };
export type VerificationEnd = 'expired' | 'denied';
export type VerificationState = {
  challenge: LoginChallenge;
  method: LoginMethod;
  /** Date.now() when the challenge arrived; it expires `expiresInSeconds` later. */
  startedAt: number;
  /** «Отправить ещё раз» is enabled from this moment (60 s after each letter). */
  resendAt: number;
  /** Waiting for approval on the other device (polling /login/status). */
  waiting: boolean;
  error: string;
  notice: string;
  attemptsLeft: number | null;
  ended: VerificationEnd | null;
};

export const RESEND_SECONDS = 60;
export const POLL_INTERVAL_MS = 3000;
export const EXPIRED_MESSAGE = 'Время подтверждения истекло. Войдите ещё раз.';
export const DENIED_MESSAGE = 'Вход отклонён на другом устройстве. Если это были вы, войдите ещё раз и подтвердите вход кодом из письма.';
export const UPDATE_APP_MESSAGE = 'Обновите приложение, чтобы войти';
export const DEVICE_DISABLED_MESSAGE = 'Устройство отключено';

const METHODS: LoginMethod[] = ['email', 'totp', 'app'];

/** The 202 answer of POST /login, or null for a session (or anything unexpected). */
export function readChallenge(body: unknown): LoginChallenge | null {
  if (!body || typeof body !== 'object') return null;
  const raw = body as Record<string, unknown>;
  if (typeof raw.challengeId !== 'string' || !raw.challengeId) return null;
  const listed = Array.isArray(raw.methods) ? raw.methods.filter((m): m is LoginMethod => METHODS.includes(m as LoginMethod)) : [];
  const expires = Number(raw.expiresInSeconds);
  return {
    challengeId: raw.challengeId,
    methods: listed.length ? METHODS.filter(m => listed.includes(m)) : ['email'],
    emailHint: typeof raw.emailHint === 'string' ? raw.emailHint : '',
    expiresInSeconds: Number.isFinite(expires) && expires > 0 ? expires : 600,
    emailSent: raw.emailSent !== false,
    ...(Number.isInteger(raw.matchNumber) && (raw.matchNumber as number) >= 10 && (raw.matchNumber as number) <= 99 ? { matchNumber: raw.matchNumber as number } : {}),
  };
}

export function startVerification(challenge: LoginChallenge, now: number): VerificationState {
  return {
    challenge, method: challenge.methods.includes('email') ? 'email' : challenge.methods[0],
    startedAt: now, resendAt: now + RESEND_SECONDS * 1000, waiting: false,
    error: '', notice: challenge.emailSent ? '' : 'Письмо с кодом не отправилось. Нажмите «Отправить ещё раз» через минуту или выберите другой способ.',
    attemptsLeft: null, ended: null,
  };
}

export function chooseMethod(state: VerificationState, method: LoginMethod): VerificationState {
  if (!state.challenge.methods.includes(method) || state.ended) return state;
  return { ...state, method, waiting: method === 'app', error: '', notice: '' };
}

export function cancelWaiting(state: VerificationState): VerificationState {
  return { ...state, waiting: false };
}

export function secondsLeft(at: number, now: number): number {
  return Math.max(0, Math.ceil((at - now) / 1000));
}
export function resendSecondsLeft(state: VerificationState, now: number): number { return secondsLeft(state.resendAt, now); }
export function isExpired(state: VerificationState, now: number): boolean {
  return now >= state.startedAt + state.challenge.expiresInSeconds * 1000;
}
/** The challenge ran out on the clock: the screen shows «войдите ещё раз». */
export function expireIfLate(state: VerificationState, now: number): VerificationState {
  return !state.ended && isExpired(state, now) ? end(state, 'expired') : state;
}

function end(state: VerificationState, ended: VerificationEnd): VerificationState {
  return { ...state, ended, waiting: false, error: ended === 'denied' ? DENIED_MESSAGE : EXPIRED_MESSAGE, notice: '' };
}

/** Only digits, at most 6 (spaces and dashes from a copied code are dropped). */
export function cleanCode(input: string): string { return input.replace(/\D/g, '').slice(0, 6); }
export function codeComplete(code: string): boolean { return /^\d{6}$/.test(code); }

type HttpError = { status?: number; message?: string; body?: unknown };
const bodyOf = (error: unknown): Record<string, unknown> => {
  const body = (error as HttpError | null)?.body;
  return body && typeof body === 'object' ? body as Record<string, unknown> : {};
};

/** A refused code (POST /login/verify): wrong code with attempts left, out of attempts / expired, denied. */
export function afterCodeError(state: VerificationState, error: unknown): VerificationState {
  const status = (error as HttpError | null)?.status;
  const body = bodyOf(error);
  if (status === 403) return end(state, 'denied');
  if (status === 410 || status === 404) {
    const ended = end(state, 'expired');
    return body.attemptsLeft === 0 ? { ...ended, error: 'Неверный код. Попытки закончились — войдите ещё раз.', attemptsLeft: 0 } : ended;
  }
  if (status === 400 && typeof body.attemptsLeft === 'number') {
    const left = body.attemptsLeft;
    return { ...state, attemptsLeft: left, notice: '', error: `Неверный код. Осталось попыток: ${left}.` };
  }
  const message = (error as HttpError | null)?.message;
  return { ...state, notice: '', error: message && /[А-Яа-яЁё]/.test(message) ? message : 'Не удалось проверить код. Проверьте интернет и попробуйте ещё раз.' };
}

/** POST /login/resend answered: the next letter is possible `resendInSeconds` later. */
export function afterResend(state: VerificationState, now: number, answer: { resendInSeconds?: unknown; emailSent?: unknown }): VerificationState {
  const wait = typeof answer.resendInSeconds === 'number' && answer.resendInSeconds > 0 ? answer.resendInSeconds : RESEND_SECONDS;
  return { ...state, resendAt: now + wait * 1000, error: '',
    notice: answer.emailSent === false ? 'Письмо не отправилось. Попробуйте ещё раз через минуту или выберите другой способ.' : `Новый код отправлен на ${state.challenge.emailHint || 'почту'}.` };
}

export function afterResendError(state: VerificationState, now: number, error: unknown): VerificationState {
  const status = (error as HttpError | null)?.status;
  const body = bodyOf(error);
  if (status === 403) return end(state, 'denied');
  if (status === 410 || status === 404) return end(state, 'expired');
  if (status === 429) {
    if (body.resendsLeft === 0) return { ...state, resendAt: Number.POSITIVE_INFINITY, notice: '', error: 'Письмо с кодом можно отправить не больше 5 раз. Используйте последний код или войдите ещё раз позже.' };
    const retry = typeof body.retryInSeconds === 'number' ? body.retryInSeconds : RESEND_SECONDS;
    return { ...state, resendAt: now + retry * 1000, notice: '', error: `Отправить код ещё раз можно через ${retry} с.` };
  }
  return { ...state, notice: '', error: 'Не удалось отправить письмо. Проверьте интернет и попробуйте ещё раз.' };
}

/** One poll of /login/status while waiting for approval. 'approved' carries the session (the caller signs in). */
export function afterStatus(state: VerificationState, status: unknown): VerificationState {
  if (status === 'denied') return end(state, 'denied');
  if (status === 'expired' || status === 'used') return end(state, 'expired');
  return state;
}
export function afterStatusError(state: VerificationState, error: unknown): VerificationState {
  const status = (error as HttpError | null)?.status;
  if (status === 403) return end(state, 'denied');
  if (status === 404 || status === 410) return end(state, 'expired');
  // No connection for a moment: keep waiting, the next poll tries again.
  return state;
}

export const METHOD_LABELS: Record<LoginMethod, string> = {
  email: 'Код из письма',
  totp: 'Код из приложения-аутентификатора',
  app: 'Подтвердить на другом устройстве',
};

/** Renew the access token first: an expired one (401), or a session from before 0.8.7 without a device (409). */
export function needsRenewal(error: unknown): boolean {
  const e = error as HttpError | null;
  if (e?.status === 409) return (e.body as { code?: unknown } | undefined)?.code === 'DEVICE_SESSION_REQUIRED';
  return e?.status === 401 && (e.body as { error?: unknown } | undefined)?.error !== DEVICE_DISABLED_MESSAGE;
}


/**
 * Sign-in screen text after «Устройство отключено». Unsent changes are kept on this device (never wiped silently), so
 * the person is told how to get them sent.
 */
export function disabledDeviceText(message: string, unsent: number): string {
  const base = message.replace(/[.\s]+$/, '');
  return unsent > 0
    ? `${base}. На этом устройстве остались неотправленные изменения: ${unsent}. Они сохранены — войдите снова в этот же аккаунт, чтобы отправить их.`
    : `${base}. Войдите снова с почтой и паролем.`;
}
