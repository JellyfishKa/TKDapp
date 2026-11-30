import appConfig from '../app.json';

// In-app update check (no app store): the federation administrator publishes the newest APK and
// sets the version numbers; the app asks `GET /api/mobile/app-version` and compares versionCodes. Pure logic with
// injectable fetch / storage / clock, no native modules, so it is unit-tested and can never break sync: every
// network or parsing problem simply means «no update».

export type AppVersionInfo = { latestVersion: string; latestVersionCode: number; minVersionCode: number; downloadUrl: string; notes: string };
export type InstalledVersion = { versionName: string; versionCode: number };
export type UpdateStatus = 'none' | 'optional' | 'required';
export type UpdateCheck = { status: UpdateStatus; info: AppVersionInfo | null; installed: InstalledVersion };
/** Key-value storage; the banner passes getMeta/putMeta from local.ts. */
export type UpdateStorage = { get: (key: string) => Promise<string | null>; put: (key: string, value: string) => Promise<void> };

export const UPDATE_TIMEOUT_MS = 5000;
export const REMIND_LATER_MS = 24 * 60 * 60 * 1000;
export const REMIND_KEY = 'app_update_remind';
export const ALLOWED_DOWNLOAD_HOSTS = ['drive.google.com', 'docs.google.com', 'tkdrm.ru', 'itftkdrm.ru'];

/** Version of the installed build. app.json is baked into the JS bundle at build time, so it always matches the APK. */
export function installedVersion(): InstalledVersion {
  const expo = (appConfig as { expo: { version: string; android?: { versionCode?: number } } }).expo;
  return { versionName: expo.version, versionCode: expo.android?.versionCode ?? 0 };
}

/** https link to an allowed host only: the app opens it in the browser / Drive, so never trust the server blindly. */
export function isSafeDownloadUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && ALLOWED_DOWNLOAD_HOSTS.includes(url.hostname.toLowerCase());
  } catch { return false; }
}

const isCode = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Server JSON → AppVersionInfo, or null when it is not a usable release (nothing published, malformed, unsafe link). */
export function parseAppVersion(raw: unknown): AppVersionInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!isCode(r.latestVersionCode) || r.latestVersionCode < 1 || !isCode(r.minVersionCode)) return null;
  if (r.minVersionCode > r.latestVersionCode) return null;
  if (!isSafeDownloadUrl(r.downloadUrl) || typeof r.latestVersion !== 'string' || !r.latestVersion.trim()) return null;
  return { latestVersion: r.latestVersion.trim(), latestVersionCode: r.latestVersionCode, minVersionCode: r.minVersionCode, downloadUrl: r.downloadUrl, notes: typeof r.notes === 'string' ? r.notes.trim() : '' };
}

export function compareVersion(installed: InstalledVersion, info: AppVersionInfo | null): UpdateStatus {
  if (!info) return 'none';
  if (installed.versionCode < info.minVersionCode) return 'required';
  return installed.versionCode < info.latestVersionCode ? 'optional' : 'none';
}

// A failed recheck cannot revoke a minimum version already received for this federation.
export function refreshedUpdate(previous: UpdateCheck | null, next: UpdateCheck): UpdateCheck {
  return !next.info && previous?.status === 'required' ? previous : next;
}

/** Fetch the published release. Never throws: timeout, offline, bad status or bad JSON → null. */
export async function fetchAppVersion(base: string, fetchImpl: typeof fetch = fetch, timeoutMs = UPDATE_TIMEOUT_MS): Promise<AppVersionInfo | null> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const attempt = (async () => {
      const response = await fetchImpl(`${base.replace(/\/$/, '')}/api/mobile/app-version`, { headers: { Accept: 'application/json' }, signal: controller.signal });
      if (!response.ok) return null;
      return parseAppVersion(await response.json());
    })();
    const timeout = new Promise<null>(resolve => { timer = setTimeout(() => { controller.abort(); resolve(null); }, timeoutMs); });
    return await Promise.race([attempt, timeout]);
  } catch { return null; }
  finally { if (timer) clearTimeout(timer); }
}

/** «Напомнить позже» is remembered per release for 24 h: a newer release asks again at once. */
export async function isSnoozed(storage: UpdateStorage, versionCode: number, now = Date.now()): Promise<boolean> {
  try {
    const [code, until] = (await storage.get(REMIND_KEY) || '').split(':').map(Number);
    return code === versionCode && Number.isFinite(until) && now < until;
  } catch { return false; }
}
export async function remindLater(storage: UpdateStorage, versionCode: number, now = Date.now()): Promise<void> {
  try { await storage.put(REMIND_KEY, `${versionCode}:${now + REMIND_LATER_MS}`); } catch { /* the banner just returns next launch */ }
}

type CheckOptions = { base: string; storage: UpdateStorage; installed?: InstalledVersion; fetchImpl?: typeof fetch; now?: number; timeoutMs?: number };

/** One-shot check for the banner. A snoozed optional update reports 'none'; a required one is never snoozed. */
export async function checkForUpdate({ base, storage, installed = installedVersion(), fetchImpl, now = Date.now(), timeoutMs }: CheckOptions): Promise<UpdateCheck> {
  try {
    const info = await fetchAppVersion(base, fetchImpl, timeoutMs);
    const status = compareVersion(installed, info);
    if (status === 'optional' && info && await isSnoozed(storage, info.latestVersionCode, now)) return { status: 'none', info, installed };
    return { status, info, installed };
  } catch { return { status: 'none', info: null, installed }; }
}

/** Back in the foreground the app asks again at most this often (0.6.0). */
export const RECHECK_THROTTLE_MS = 30 * 60 * 1000;
export type RecheckReason = 'launch' | 'resume' | 'manual';

/**
 * Whether the banner asks `/app-version` again: on launch and after a manual refresh always, on return to the
 * foreground only when the last check is 30 min old (or the clock went backwards).
 */
export function shouldRecheck(reason: RecheckReason, lastCheckAt: number | null, now = Date.now(), throttleMs = RECHECK_THROTTLE_MS): boolean {
  if (reason !== 'resume' || lastCheckAt === null) return true;
  return now - lastCheckAt >= throttleMs || now < lastCheckAt;
}

// ---- Administrator form («Ещё → Обновление приложения») ----

export type AppVersionForm = { latestVersion: string; latestVersionCode: string; minVersionCode: string; downloadUrl: string; notes: string };
export type AppVersionBuild = { ok: true; payload: AppVersionInfo } | { ok: false; error: string };

/** Form values → the PUT body, with the same limits the server checks. */
export function buildAppVersion(form: AppVersionForm): AppVersionBuild {
  const latestVersion = form.latestVersion.trim();
  if (!/^\d{1,3}(\.\d{1,3}){1,3}$/.test(latestVersion)) return { ok: false, error: 'Версия — цифры через точку, например 0.3.0.' };
  const latestText = form.latestVersionCode.trim();
  const latestVersionCode = /^\d+$/.test(latestText) ? Number(latestText) : NaN;
  if (!Number.isSafeInteger(latestVersionCode) || latestVersionCode < 1 || latestVersionCode > 2147483647) return { ok: false, error: 'Код версии — целое число больше нуля (versionCode сборки).' };
  const minText = form.minVersionCode.trim();
  const minVersionCode = minText ? (/^\d+$/.test(minText) ? Number(minText) : NaN) : 0;
  if (!Number.isSafeInteger(minVersionCode) || minVersionCode > 2147483647) return { ok: false, error: 'Минимальный код — целое число или пусто.' };
  if (minVersionCode > latestVersionCode) return { ok: false, error: 'Минимальный код не может быть больше кода новой версии.' };
  const downloadUrl = form.downloadUrl.trim();
  if (!isSafeDownloadUrl(downloadUrl)) return { ok: false, error: 'Укажите HTTPS-ссылку на APK с сайта федерации или Google Диска.' };
  const notes = form.notes.trim();
  if (notes.length > 2000) return { ok: false, error: 'Описание не длиннее 2000 символов.' };
  return { ok: true, payload: { latestVersion, latestVersionCode, minVersionCode, downloadUrl, notes } };
}

/** Admin save (federation_admin only on the server). Throws Error with a readable message. */
export async function saveAppVersion(base: string, token: string, payload: AppVersionInfo, fetchImpl: typeof fetch = fetch): Promise<AppVersionInfo> {
  const response = await fetchImpl(`${base.replace(/\/$/, '')}/api/mobile/app-version`, {
    method: 'PUT',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(json.error || json.message || `Ошибка сервера (${response.status})`);
  const parsed = parseAppVersion(json);
  if (!parsed) throw new Error('Сервер вернул некорректный ответ');
  return parsed;
}
