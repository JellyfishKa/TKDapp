// 0.8.7: on a trusted device the app asks GET /login-requests (on start, on return to the app, after each sync) and
// shows one prompt «Вход в ваш аккаунт с нового устройства: … Это вы?» at a time. Pure helpers, unit-tested.

export type LoginRequest = {
  id: string; deviceName: string; platform: string;
  /** The server's own description of the platform («браузер», «приложение на Android»): the name is chosen by the device. */
  platformLabel: string;
  ip: string | null; createdAt: string; expiresAt: string;
  /** Number matching: the new device shows one of these; approving means picking it. Empty from an older server. */
  matchOptions: number[];
};

/** Server rows → requests; malformed rows are skipped. */
export function readLoginRequests(raw: unknown): LoginRequest[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap(row => {
    if (!row || typeof row !== 'object') return [];
    const r = row as Record<string, unknown>;
    if (typeof r.id !== 'string' || !r.id) return [];
    const options = Array.isArray(r.matchOptions) ? r.matchOptions.filter((n): n is number => Number.isInteger(n) && n >= 10 && n <= 99) : [];
    return [{ id: r.id, deviceName: typeof r.deviceName === 'string' && r.deviceName ? r.deviceName : 'Новое устройство',
      platform: typeof r.platform === 'string' ? r.platform : '',
      platformLabel: typeof r.platformLabel === 'string' ? r.platformLabel : '',
      ip: typeof r.ip === 'string' ? r.ip : null,
      createdAt: typeof r.createdAt === 'string' ? r.createdAt : '', expiresAt: typeof r.expiresAt === 'string' ? r.expiresAt : '',
      matchOptions: options.length === 3 ? options : [] }];
  });
}

/**
 * Which request to show: none while one is on screen (one prompt at a time), never one the person already answered
 * or closed (`dismissed`), never an expired one; the newest first.
 */
export function nextLoginRequest(requests: LoginRequest[], dismissed: ReadonlySet<string>, showing: string | null, now: number): LoginRequest | null {
  if (showing) return null;
  const open = requests.filter(r => !dismissed.has(r.id) && !(r.expiresAt && Date.parse(r.expiresAt) <= now));
  open.sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
  return open[0] || null;
}

/** «15:02» in the device's local time (the person compares it with the clock on the other device). */
export function requestTime(createdAt: string): string {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return '';
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function requestText(request: LoginRequest): string {
  const time = requestTime(request.createdAt);
  return `Вход в ваш аккаунт с нового устройства: ${request.deviceName}${time ? ` · ${time}` : ''}. Это вы?`;
}

/** «Тип: браузер · IP-адрес: 1.2.3.4» — what the server itself knows about the new device. */
export function requestDetails(request: LoginRequest): string {
  return [request.platformLabel ? `Тип: ${request.platformLabel}` : '', request.ip ? `IP-адрес: ${request.ip}` : ''].filter(Boolean).join(' · ');
}

export const DENIED_ADVICE = 'Вход отклонён. Если вы не входили, смените пароль: возможно, его кто-то знает. Сообщите руководителю.';
export const MATCH_HINT = 'Если это вы, нажмите число, которое показано на новом устройстве.';
