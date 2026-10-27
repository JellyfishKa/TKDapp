// 0.8.7 device verification: how this install / browser introduces itself to the server at sign-in and refresh.
// Pure helpers (no React Native imports), unit-tested; App passes Platform values in.

export type DevicePlatform = 'android' | 'ios' | 'web';

/** Platform name the server accepts: 'web' in a browser, 'ios' on an iPhone / iPad, 'android' otherwise. */
export function devicePlatform(os: string): DevicePlatform {
  return os === 'web' ? 'web' : os === 'ios' ? 'ios' : 'android';
}

const BROWSERS: Array<[RegExp, string]> = [
  [/YaBrowser\//, 'Яндекс Браузер'],
  [/Edg(e|A|iOS)?\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];
const SYSTEMS: Array<[RegExp, string]> = [
  [/Windows/, 'Windows'],
  [/Android/, 'Android'],
  [/iPhone/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/CrOS/, 'ChromeOS'],
  [/Linux/, 'Linux'],
];

/** «Chrome, Windows», «Safari, iPhone»; «Браузер» when nothing is recognised. */
export function browserName(userAgent: string): string {
  const browser = BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1];
  const system = SYSTEMS.find(([pattern]) => pattern.test(userAgent))?.[1];
  return [browser, system].filter(Boolean).join(', ') || 'Браузер';
}

/**
 * Name shown in «Безопасность» and in the approval prompt on the other device: «Android 14», «iPhone», «iPad»,
 * «Chrome, Windows». `release` is the Android version (Platform.constants.Release), not the API level.
 */
export function deviceName(input: { os: string; release?: string | number | null; isPad?: boolean; userAgent?: string | null }): string {
  if (input.os === 'web') return browserName(input.userAgent || '');
  if (input.os === 'ios') return input.isPad ? 'iPad' : 'iPhone';
  const release = input.release === null || input.release === undefined ? '' : String(input.release).trim();
  return release ? `Android ${release}`.slice(0, 100) : 'Android';
}

/** 32 random bytes as 64 hex characters: the device id kept in the secure store. */
export function newDeviceId(randomBytes: (size: number) => Uint8Array): string {
  return Array.from(randomBytes(32), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** The server accepts 16–128 characters of [A-Za-z0-9_-]; anything else in the store is replaced. */
export function validDeviceId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(value);
}

export type DeviceIdentity = { deviceId: string; platform: DevicePlatform; deviceName: string };
