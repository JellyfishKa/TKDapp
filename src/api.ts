import { Bootstrap, Command, Collections, Federation, Staff, SyncResponse } from './types';

export function normalizeServerUrl(input: string): string {
  const trimmed = input.trim();
  let candidate = trimmed;
  try {
    const decoded = JSON.parse(trimmed) as { serverUrl?: string; url?: string };
    candidate = decoded.serverUrl || decoded.url || candidate;
  } catch { /* invite may be a plain URL */ }
  const url = new URL(candidate);
  const local = ['localhost', '127.0.0.1', '10.0.2.2'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('Адрес федерации должен использовать HTTPS');
  if (url.username || url.password) throw new Error('Адрес федерации не должен содержать пароль');
  return url.origin + url.pathname.replace(/\/$/, '');
}

async function request<T>(base: string, path: string, token?: string, body?: unknown): Promise<T> {
  const response = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) { const error = new Error(json.error || json.message || `Ошибка сервера (${response.status})`) as Error & { status?: number }; error.status = response.status; throw error; }
  return json as T;
}

export async function login(base: string, email: string, password: string): Promise<{ token: string; refreshToken: string; staff: Staff }> {
  return request(base, '/api/mobile/login', undefined, { email, password });
}
export async function refreshToken(base: string, refresh: string): Promise<{ token: string }> { return request(base, '/api/mobile/refresh', undefined, { refreshToken: refresh }); }
export async function bootstrap(base: string, token: string): Promise<Bootstrap> {
  return request(base, '/api/mobile/bootstrap', token);
}
export async function changes(base: string, token: string, cursor: string): Promise<{ collections: Collections; deleted?: Array<{ collection: string; id: string | number }>; cursor: number | string; federation?: Federation; staff?: Staff }> {
  return request(base, `/api/mobile/changes?cursor=${encodeURIComponent(cursor)}`, token);
}
export async function sendCommands(base: string, token: string, commands: Command[]): Promise<SyncResponse> {
  return request(base, '/api/mobile/commands', token, { commands });
}
export async function inviteGuardian(base: string, token: string, entryId: string | number): Promise<Array<{ status: string; error?: string }>> {
  const response = await request<{ data: Array<{ status: string; error?: string }> }>(base, `/api/mobile/events/entries/${entryId}/invite`, token, {});
  return response.data;
}
export async function guardianLinkCode(base: string, token: string, familyId: string | number): Promise<{ code: string; expiresInSeconds: number }> {
  const response = await request<{ data: { code: string; expiresInSeconds: number } }>(base, `/api/mobile/events/families/${familyId}/vk-link-code`, token, {});
  return response.data;
}
