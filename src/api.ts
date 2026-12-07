import { Bootstrap, Command, Collections, Entity, Federation, Staff, SyncResponse } from './types';
import type { DeviceIdentity } from './security/deviceInfo';
import { DEVICE_DISABLED_MESSAGE, LoginChallenge, LoginMethod, readChallenge } from './security/deviceLogin';
import { LoginRequest, readLoginRequests } from './security/loginRequests';
import { parseMergePreview } from './athletes/mergeRules';
import type { MergePreview, MergeRequest, MergeResult, PaymentResolution } from './athletes/mergeRules';

export function normalizeServerUrl(input: string): string {
  const trimmed = input.trim();
  let candidate = trimmed;
  try {
    const decoded = JSON.parse(trimmed) as { serverUrl?: string; url?: string };
    candidate = decoded.serverUrl || decoded.url || candidate;
  } catch { /* invite may be a plain URL */ }
  // Auto-prepend scheme when the user types a bare domain like "itftkdrm.ru" or "localhost:3919".
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    if (/^(localhost|127\.0\.0\.1|10\.0\.2\.2)(:\d+)?(\/.*)?$/i.test(candidate)) candidate = `http://${candidate}`;
    else if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/.*)?$/i.test(candidate)) candidate = `https://${candidate}`;
  }
  let url: URL;
  try { url = new URL(candidate); }
  catch { throw new Error('Введите полный адрес сервера, например https://itftkdrm.ru'); }
  // If a QR code points to the web app URL (e.g. https://site.ru/app/?server=...), unwrap it cleanly.
  const embedded = url.searchParams.get('server');
  if (embedded && embedded !== input) return normalizeServerUrl(embedded);
  const local = ['localhost', '127.0.0.1', '10.0.2.2'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('Адрес федерации должен использовать HTTPS');
  if (url.username || url.password) throw new Error('Адрес федерации не должен содержать пароль');
  const cleanPath = url.pathname.replace(/\/+$/, '').replace(/\/app$/i, '');
  return url.origin + cleanPath;
}

/** Default limit of one request; 45s gives slow mobile/VPN routes time to finish TLS + response. */
export const REQUEST_TIMEOUT_MS = 45_000;
export const SLOW_REQUEST_TIMEOUT_MS = 120_000;
const TRANSIENT_GATEWAY_STATUSES = new Set([502, 503, 504]);
const RETRY_DELAY_MS = 600;
/**
 * fetch with a time limit. React Native's fetch never gives up by itself, so a request stalled on a weak mobile
 * network kept the sync (and the app's sync lock) waiting until the app was restarted. Without an HTTP answer in
 * time it rejects like a lost connection («Network request timed out», no `status`).
 */
export async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { reject(new Error('Network request timed out')); controller?.abort(); }, timeoutMs);
  });
  try { return await Promise.race([fetch(url, controller ? { ...init, signal: controller.signal } : init), timeout]); }
  finally { clearTimeout(timer); }
}
export const UNEXPECTED_ANSWER_MESSAGE = 'Сервер ответил не так, как ожидалось. Проверьте интернет: возможно, сеть Wi-Fi просит войти на своей странице.';

async function request<T>(base: string, path: string, token?: string, body?: unknown, method?: 'GET' | 'POST' | 'PATCH' | 'DELETE', timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
  const effectiveMethod = method || (body === undefined ? 'GET' : 'POST');
  const init: RequestInit = {
    method: effectiveMethod,
    cache: 'no-store',
    headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
  let response = await fetchWithTimeout(base + path, init, timeoutMs);
  // Safe single retry for idempotent GETs on transient VPN / proxy gateway errors (502/503/504).
  if (effectiveMethod === 'GET' && TRANSIENT_GATEWAY_STATUSES.has(response.status)) {
    await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
    response = await fetchWithTimeout(base + path, init, timeoutMs);
  }
  const parsed = await response.json().then(value => ({ value }), () => null);
  const json = parsed?.value ?? {};
  if (!response.ok) {
    const error = new Error(json.error || json.message || `Ошибка сервера (${response.status})`) as Error & { status?: number; body?: unknown }; error.status = response.status; error.body = json;
    // 0.8.7: this device was switched off (from another device, by the administrator, or a copied session): sign out here.
    if (response.status === 401 && json.error === DEVICE_DISABLED_MESSAGE) deviceDisabled?.(DEVICE_DISABLED_MESSAGE);
    throw error;
  }
  // A 2xx page that is not JSON (a Wi-Fi login page, a proxy) must not pass for an empty answer: the sync would read
  // `undefined` collections / results and fail with a misleading «no connection».
  if (!parsed && response.status !== 204) { const error = new Error(UNEXPECTED_ANSWER_MESSAGE) as Error & { status?: number }; error.status = response.status; throw error; }
  return json as T;
}
export async function updateFederationTheme(base: string, token: string, name: string, logoUrl: string, primaryColor: string, secondaryColor: string): Promise<Federation> {
  const result = await request<{ name: string; logo_url: string | null; primary_color: string; secondary_color: string }>(base, '/api/mobile/federation/theme', token, { name, logoUrl, primaryColor, secondaryColor }, 'PATCH');
  return { name: result.name, logoUrl: result.logo_url, primaryColor: result.primary_color, secondaryColor: result.secondary_color };
}

/** 0.8.7: called on every «Устройство отключено» answer (App signs out on this device with that message). */
let deviceDisabled: ((message: string) => void) | null = null;
export function configureDeviceDisabled(handler: ((message: string) => void) | null): void { deviceDisabled = handler; }
/** 0.8.7: this install's deviceId / platform / name, sent with every refresh (App sets it). */
let deviceIdentity: (() => Promise<DeviceIdentity | null>) | null = null;
export function configureDeviceIdentity(provider: (() => Promise<DeviceIdentity | null>) | null): void { deviceIdentity = provider; }
async function identity(): Promise<Partial<DeviceIdentity>> {
  try { return (await deviceIdentity?.()) || {}; } catch (error) { console.warn('Reading the device id failed:', error); return {}; }
}

export type SignedIn = { token: string; refreshToken: string; staff: Staff; device?: { id: string; platform: string; name: string } };
/** 0.8.7: a trusted device gets the session at once; a new one gets a challenge (202) for the second factor. */
export type LoginAnswer = { kind: 'session'; session: SignedIn } | { kind: 'challenge'; challenge: LoginChallenge };
export async function login(base: string, email: string, password: string, device: DeviceIdentity): Promise<LoginAnswer> {
  const answer = await request<unknown>(base, '/api/mobile/login', undefined, { email, password, ...device });
  const challenge = readChallenge(answer);
  return challenge ? { kind: 'challenge', challenge } : { kind: 'session', session: answer as SignedIn };
}
/** The second factor: the email or authenticator code. 400 {attemptsLeft}, 410 expired, 403 denied. */
export async function verifyLogin(base: string, challengeId: string, deviceId: string, method: Exclude<LoginMethod, 'app'>, code: string): Promise<SignedIn> {
  return request(base, '/api/mobile/login/verify', undefined, { challengeId, deviceId, method, code });
}
/** Polled every 3 s while the other device decides: {status} or {status: 'approved', ...session}. */
export async function loginStatus(base: string, challengeId: string, deviceId: string): Promise<{ status: string } & Partial<SignedIn>> {
  return request(base, '/api/mobile/login/status', undefined, { challengeId, deviceId });
}
export async function resendLoginCode(base: string, challengeId: string, deviceId: string): Promise<{ emailSent?: boolean; resendInSeconds?: number; resendsLeft?: number }> {
  return request(base, '/api/mobile/login/resend', undefined, { challengeId, deviceId });
}
/** «Выйти из аккаунта»: ends this device's session on the server too (best effort: the caller ignores failures). */
export async function logout(base: string, refresh: string): Promise<void> {
  await request(base, '/api/mobile/logout', undefined, { refreshToken: refresh });
}

export type DeviceRow = { id: string; name: string; platform: string; createdAt: string; lastSeenAt: string; trusted: boolean; current: boolean; revoked: boolean };
export async function listDevices(base: string, token: string): Promise<DeviceRow[]> {
  return request(base, '/api/mobile/devices', token);
}
export async function revokeDevice(base: string, token: string, id: string): Promise<{ revoked: boolean; current: boolean }> {
  return request(base, `/api/mobile/devices/${encodeURIComponent(id)}/revoke`, token, {});
}
export async function revokeOtherDevices(base: string, token: string): Promise<{ revoked: number }> {
  return request(base, '/api/mobile/devices/revoke-others', token, {});
}
export async function listLoginRequests(base: string, token: string): Promise<LoginRequest[]> {
  return readLoginRequests(await request<unknown>(base, '/api/mobile/login-requests', token));
}
/** Approval carries the number picked from the three (the one shown on the new device); a wrong one denies (400). */
export async function decideLoginRequest(base: string, token: string, id: string, decision: 'approve' | 'deny', matchNumber?: number): Promise<{ status: string }> {
  return request(base, `/api/mobile/login-requests/${encodeURIComponent(id)}`, token, { decision, ...(matchNumber === undefined ? {} : { matchNumber }) });
}
/** «Сменить пароль»: the other devices are signed out; 400 «Неверный текущий пароль», 429 after 5 wrong ones. */
export async function changePassword(base: string, token: string, current: string, next: string): Promise<{ changed: boolean; revoked: number }> {
  return request(base, '/api/mobile/password', token, { current, next });
}
export async function totpStatus(base: string, token: string): Promise<{ enabled: boolean; enabledAt: string | null }> {
  return request(base, '/api/mobile/totp', token);
}
export async function totpSetup(base: string, token: string): Promise<{ secret: string; otpauthUrl: string }> {
  return request(base, '/api/mobile/totp/setup', token, {});
}
/** The current password is required too (a borrowed unlocked phone cannot bind someone else's authenticator). */
export async function totpEnable(base: string, token: string, code: string, password: string): Promise<{ enabled: boolean }> {
  return request(base, '/api/mobile/totp/enable', token, { code, password });
}
export async function totpDisableEmailCode(base: string, token: string): Promise<{ emailSent?: boolean; emailHint?: string }> {
  return request(base, '/api/mobile/totp/disable/email-code', token, {});
}
export async function totpDisable(base: string, token: string, code: string, method: 'totp' | 'email'): Promise<{ enabled: boolean }> {
  return request(base, '/api/mobile/totp/disable', token, { code, method });
}
export async function acceptInvite(base: string, token: string, password: string): Promise<{ staffId: number }> {
  return request(base, '/api/mobile/invites/accept', undefined, { token, password });
}
export async function createClub(base: string, token: string, name: string): Promise<{ id: number }> {
  return request(base, '/api/mobile/clubs', token, { name });
}
export async function createPoint(base: string, token: string, clubId: string | number, name: string, address: string): Promise<{ id: number }> {
  return request(base, '/api/mobile/points', token, { clubId, name, address });
}
export async function createGroup(base: string, token: string, pointId: string | number, name: string): Promise<{ id: number }> {
  return request(base, '/api/mobile/groups', token, { pointId, name });
}
export async function createSchedule(base: string, token: string, groupId: string | number, weekday: number, startsTime: string, durationMinutes: number): Promise<void> {
  return request(base, '/api/mobile/schedules', token, { groupId, weekday, startsTime, durationMinutes });
}
export type OrgKind = 'club' | 'point' | 'group' | 'schedule';
const ORG_PATHS: Record<OrgKind, string> = { club: 'clubs', point: 'points', group: 'groups', schedule: 'schedules' };
const orgPath = (kind: OrgKind, id: string | number, tail = '') => `/api/mobile/${ORG_PATHS[kind]}/${encodeURIComponent(String(id))}${tail}`;
/** Edits (0.5.1) carry the row's `version`; a stale one is answered with 409 and the current row. */
export async function updateClub(base: string, token: string, id: string | number, patch: { name: string; version: number }): Promise<Entity> {
  return request(base, orgPath('club', id), token, patch, 'PATCH');
}
export async function updatePoint(base: string, token: string, id: string | number, patch: { name: string; address: string; version: number }): Promise<Entity> {
  return request(base, orgPath('point', id), token, patch, 'PATCH');
}
export async function updateGroup(base: string, token: string, id: string | number, patch: { name: string; pointId?: string | number; version: number }): Promise<Entity> {
  return request(base, orgPath('group', id), token, patch, 'PATCH');
}
export async function updateSchedule(base: string, token: string, id: string | number, patch: { weekday: number; startsTime: string; durationMinutes: number; version: number }): Promise<Entity> {
  return request(base, orgPath('schedule', id), token, patch, 'PATCH');
}
export type ArchiveResult = { archived?: { clubs?: number; points?: number; groups?: number; schedules?: number }; removedLessons?: number };
/** «В архив»: without `cascade` the server refuses (409) while the object still has active children. */
export async function archiveEntity(base: string, token: string, kind: OrgKind, id: string | number, options: { cascade?: boolean; reason?: string } = {}): Promise<ArchiveResult> {
  return request(base, orgPath(kind, id, '/archive'), token, { ...(options.cascade ? { cascade: true } : {}), ...(options.reason ? { reason: options.reason } : {}) });
}
/** «Вернуть из архива»: restores only the object itself, never its children. */
export async function restoreEntity(base: string, token: string, kind: OrgKind, id: string | number): Promise<Entity> {
  return request(base, orgPath(kind, id, '/restore'), token, {});
}

export const STALE_VERSION_MESSAGE = 'Кто-то изменил это раньше вас — обновите данные';
export type OrgConflict = { kind: 'stale'; message: string; current?: Entity } | { kind: 'cascade'; message: string };
/**
 * Reads a 409 from the organisation endpoints: a stale `version` or «нужно архивировать вместе с …» (archive without
 * cascade, server message shown as is). Body markers win, then the wording, then the attempted action decides.
 */
export function parseOrgConflict(error: unknown, action: 'update' | 'archive'): OrgConflict | null {
  const e = error as { status?: number; message?: string; body?: unknown } | null;
  if (!e || e.status !== 409) return null;
  const body = (e.body && typeof e.body === 'object' ? e.body : {}) as Record<string, unknown>;
  const message = String(body.error || body.message || e.message || '').trim();
  const code = String(body.code || '').toLowerCase();
  const current = [body.current, body.row].find(value => !!value && typeof value === 'object' && 'id' in (value as object)) as Entity | undefined;
  const stale = code.includes('version') || code.includes('stale') || !!current || /верси/i.test(message);
  const cascade = code.includes('cascade') || body.cascadeRequired === true || body.needsCascade === true || body.activeChildren != null || /вместе с/i.test(message);
  if (cascade && !(code.includes('version') || code.includes('stale'))) return { kind: 'cascade', message: message || 'Сначала уберите в архив то, что внутри' };
  if (stale || action === 'update') return { kind: 'stale', message: STALE_VERSION_MESSAGE, ...(current ? { current } : {}) };
  return { kind: 'cascade', message: message || 'Сначала уберите в архив то, что внутри' };
}

export type StaffSummary = { id: number; full_name: string; email: string; role: 'coach' | 'club_leader' | 'federation_admin'; active: boolean };
export async function listStaff(base: string, token: string): Promise<StaffSummary[]> {
  return request(base, '/api/mobile/staff', token);
}
export async function createInvite(base: string, token: string, fullName: string, email: string, role: StaffSummary['role']): Promise<{ token: string; expiresInHours: number }> {
  return request(base, '/api/mobile/invites', token, { fullName, email, role });
}
export async function grantClub(base: string, token: string, staffId: number, clubId: string | number): Promise<void> {
  return request(base, `/api/mobile/staff/${staffId}/clubs/${clubId}`, token, {});
}
export async function grantGroup(base: string, token: string, staffId: number, groupId: string | number): Promise<void> {
  return request(base, `/api/mobile/staff/${staffId}/groups/${groupId}`, token, {});
}
export async function createEventCharge(base: string, token: string, entryId: number, kind: 'event' | 'camp' | 'travel' | 'lodging', amountKopecks: number, requestKey: string, dueAt?: string): Promise<{ data: Entity }> {
  return request(base, `/api/mobile/events/entries/${entryId}/charges`, token, { kind, amountKopecks, requestKey, ...(dueAt ? { dueAt } : {}) });
}
/** Where a rotated refresh token is kept (App sets the secure store), so every caller of refreshToken() persists it. */
let keepRefreshToken: ((refreshToken: string, epoch?: number) => Promise<void>) | null = null;
export function configureRefreshTokenStore(store: ((refreshToken: string, epoch?: number) => Promise<void>) | null): void { keepRefreshToken = store; }
/**
 * Renews the access token. 0.8.2 servers rotate the refresh token too (`{ token, refreshToken }`): the new one is
 * stored before this returns, otherwise the phone would be signed out when the original one expires (180 days).
 * Older servers answer only `{ token }` and the stored refresh token stays.
 * 0.8.3 `epoch`: the session epoch read with the session (local.sessionEpoch); the store skips it after a sign-out.
 */
/**
 * Single flight: callers renewing with the same refresh token at the same time (sync, an export, a guest search) share
 * one request: no duplicate renewals, and still correct if the server starts accepting each refresh token only once.
 */
const refreshing = new Map<string, Promise<{ token: string; refreshToken?: string }>>();
export function refreshToken(base: string, refresh: string, epoch?: number): Promise<{ token: string; refreshToken?: string }> {
  const key = JSON.stringify([base, refresh]);
  const running = refreshing.get(key);
  if (running) return running;
  const call = renewToken(base, refresh, epoch).finally(() => { refreshing.delete(key); });
  refreshing.set(key, call);
  return call;
}
async function renewToken(base: string, refresh: string, epoch?: number): Promise<{ token: string; refreshToken?: string }> {
  // 0.8.7: the device id turns a session from before 0.8.7 into a trusted device of this install.
  const answer = await request<{ token: string; refreshToken?: unknown }>(base, '/api/mobile/refresh', undefined, { refreshToken: refresh, ...(await identity()) });
  const rotated = typeof answer.refreshToken === 'string' && answer.refreshToken ? answer.refreshToken : undefined;
  if (rotated && keepRefreshToken) {
    // The renewed access token still works for this call; the failure is only logged.
    try { await keepRefreshToken(rotated, epoch); } catch (error) { console.warn('Saving the new refresh token failed:', error); }
  }
  return { token: answer.token, ...(rotated ? { refreshToken: rotated } : {}) };
}
/** `have=` asks a 0.8.0 server for collection fingerprints (older servers ignore it). */
export async function bootstrap(base: string, token: string): Promise<Bootstrap> {
  return request(base, '/api/mobile/bootstrap?have=', token, undefined, 'GET', SLOW_REQUEST_TIMEOUT_MS);
}
export type ChangesResponse = { collections: Collections; deleted?: Array<{ collection: string; id: string | number }>; cursor: number | string; federation?: Federation; staff?: Staff; license?: unknown;
  /** 0.8.0: fingerprints of every collection and the names left out because the phone's copy is current. */
  fingerprints?: Record<string, string>; unchanged?: string[] };
/** `have`: fingerprints of the collections stored on the phone (`name:hash,…`); always sent, empty on the first sync. */
export async function changes(base: string, token: string, cursor: string, have: Record<string, string> = {}): Promise<ChangesResponse> {
  const list = Object.entries(have).map(([name, hash]) => `${name}:${hash}`).join(',');
  return request(base, `/api/mobile/changes?cursor=${encodeURIComponent(cursor)}&have=${encodeURIComponent(list)}`, token, undefined, 'GET', SLOW_REQUEST_TIMEOUT_MS);
}
/** 0.8.0 error report (already scrubbed of personal data by src/errorReporting.ts). */
export type ClientErrorReport = { id: string; kind: 'crash' | 'error' | 'unhandled' | 'sync'; message: string; stack?: string; screen?: string;
  appVersion?: string; platform?: string; osVersion?: string; occurredAt: string; count?: number };
export async function sendClientError(base: string, token: string, report: ClientErrorReport): Promise<{ stored: boolean }> {
  return request(base, '/api/mobile/client-errors', token, report);
}
export type ClientErrorGroup = { message: string; kind: string; reports: number; occurrences: number; staff: number; versions: string[]; screens: string[];
  platforms: string[]; first_at: string; last_at: string; stack: string | null };
/** «Ошибки приложения» (federation administrator): the last 100 reports grouped by message. */
export async function listClientErrors(base: string, token: string): Promise<ClientErrorGroup[]> {
  return (await request<{ groups: ClientErrorGroup[] }>(base, '/api/mobile/client-errors', token)).groups;
}
export async function sendCommands(base: string, token: string, commands: Command[]): Promise<SyncResponse> {
  return request(base, '/api/mobile/commands', token, { commands });
}
/** «Проверка заявки» on the server (0.4.0): the draw sheet's rules for the entries the signed-in staff member may see. */
export async function drawSheetCheck(base: string, token: string, eventId: string | number): Promise<unknown> {
  return request(base, `/api/mobile/events/${encodeURIComponent(String(eventId))}/draw-sheet/check`, token);
}
/** «Общая заявка федерации» (0.6.0): per-club breakdown `{ total, clubs: [...] }`; 404 on an older server. */
export async function applicationSummary(base: string, token: string, eventId: string | number): Promise<unknown> {
  return request(base, `/api/mobile/events/${encodeURIComponent(String(eventId))}/application-summary`, token);
}
/** Organizer's own draw-sheet template (0.5.0): the server answers with the mapping report (found / missing columns). */
export async function uploadDrawSheetTemplate(base: string, token: string, eventId: string | number, file: { filename: string; base64: string }): Promise<unknown> {
  return request(base, `/api/mobile/events/${encodeURIComponent(String(eventId))}/draw-sheet/template`, token, file, 'POST', SLOW_REQUEST_TIMEOUT_MS);
}
/** Back to the federation's built-in draw sheet (the uploaded template stays on the server for audit). */
export async function deleteDrawSheetTemplate(base: string, token: string, eventId: string | number): Promise<unknown> {
  return request(base, `/api/mobile/events/${encodeURIComponent(String(eventId))}/draw-sheet/template`, token, undefined, 'DELETE');
}
/** Organizer's protocol (0.8.4): the HTML protocol from the organizer's program; the server matches it with the application. */
export async function uploadProtocol(base: string, token: string, eventId: string | number, file: { filename: string; base64: string }): Promise<unknown> {
  return request(base, `/api/mobile/events/${encodeURIComponent(String(eventId))}/protocol`, token, file, 'POST', SLOW_REQUEST_TIMEOUT_MS);
}
export async function deleteProtocol(base: string, token: string, eventId: string | number): Promise<unknown> {
  return request(base, `/api/mobile/events/${encodeURIComponent(String(eventId))}/protocol`, token, undefined, 'DELETE');
}
/** «Проверка протокола»: `{ protocol, placements, problems }` (read through normalizeProtocolCheck). */
export async function protocolCheck(base: string, token: string, eventId: string | number): Promise<unknown> {
  return request(base, `/api/mobile/events/${encodeURIComponent(String(eventId))}/protocol/check`, token, undefined, 'GET', SLOW_REQUEST_TIMEOUT_MS);
}
/** 0.9.0 merging two athlete records (routes/athleteMerge.js): online only, no offline queue. */
export async function fetchMergePreview(base: string, token: string, a: string, b: string): Promise<MergePreview> {
  return parseMergePreview(await request(base, `/api/mobile/athlete-merge/preview?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`, token, undefined, 'GET', SLOW_REQUEST_TIMEOUT_MS));
}
export async function submitMerge(base: string, token: string, body: MergeRequest): Promise<MergeResult> {
  return request(base, '/api/mobile/athlete-merge', token, body, 'POST', SLOW_REQUEST_TIMEOUT_MS);
}
/** The administrator's view of a merge that waits for the decision on a double payment. */
export async function fetchMergeReview(base: string, token: string, mergeId: string): Promise<MergePreview> {
  return parseMergePreview(await request(base, `/api/mobile/athlete-merge/reviews/${encodeURIComponent(mergeId)}`, token, undefined, 'GET', SLOW_REQUEST_TIMEOUT_MS));
}
export async function resolveMergeReview(base: string, token: string, mergeId: string, payments: Record<string, PaymentResolution>, entryTokens?: Record<string, string>, familyScopeToken?: string): Promise<MergeResult> {
  return request(base, `/api/mobile/athlete-merge/reviews/${encodeURIComponent(mergeId)}`, token, { payments, ...(familyScopeToken ? { familyScopeToken } : {}), ...(entryTokens ? { entryTokens } : {}) }, 'POST', SLOW_REQUEST_TIMEOUT_MS);
}
