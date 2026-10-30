import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  os: 'android',
  session: null as null | { base: string; token: string; refreshToken: string | null },
  savedServer: null as string | null,
  savedFederation: null as unknown,
  profile: null as null | { federation: unknown; staff: unknown; cursor: string },
  pin: false,
  pinRequired: false,
  otherTab: false,
  fail: {} as Record<string, Error | undefined>,
  forgotten: 0,
}));
const step = async <T>(name: string, value: T): Promise<T> => { if (h.fail[name]) throw h.fail[name]; return value; };
vi.mock('react-native', () => ({ Platform: { get OS() { return h.os; } } }));
vi.mock('../dbPlatform', () => ({ isOtherTabProblem: () => h.otherTab }));
vi.mock('../launch', () => ({ get PIN_REQUIRED_FOR_SAVED_SESSION() { return h.pinRequired; } }));
vi.mock('../local', () => ({
  getSession: () => step('getSession', h.session),
  getServer: () => step('getServer', h.savedServer),
  openLocal: () => step('openLocal', undefined),
  readSavedFederation: () => step('readSavedFederation', h.savedFederation),
  readProfile: () => step('readProfile', h.profile),
  hasPin: () => step('hasPin', h.pin),
  forgetSessionWithoutPin: () => { h.forgotten += 1; return step('forget', undefined); },
}));
vi.mock('../sync', () => ({ loadData: (federation: unknown, staff: unknown) => step('loadData', { federation, staff }) }));

import { signInFailure, startState } from './startup';

const federation = { name: 'Федерация' };
const staff = { id: 1, fullName: 'Тренер', role: 'coach' };
const fresh = { server: '', serverInput: '', savedTheme: null, data: null, onlineError: '' };

beforeEach(() => {
  Object.assign(h, { os: 'android', session: null, savedServer: null, savedFederation: null, profile: null, pin: false, pinRequired: false, otherTab: false, fail: {}, forgotten: 0 });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('opening the app without a session', () => {
  it('asks for the server the first time', async () => {
    expect(await startState(null)).toEqual({ ...fresh, phase: 'connect' });
  });

  it('a web link with a server goes straight to sign-in; a bad one is left in the server field', async () => {
    expect(await startState('https://tkdrm.ru')).toEqual({ ...fresh, phase: 'login', server: 'https://tkdrm.ru' });
    expect(await startState('not a server')).toEqual({ ...fresh, phase: 'connect', serverInput: 'not a server' });
  });

  it('after «Выйти из аккаунта» signs in again on the saved server with the saved colours', async () => {
    h.savedServer = 'https://tkdrm.ru'; h.savedFederation = federation;
    expect(await startState('https://other.ru')).toEqual({ ...fresh, phase: 'login', server: 'https://tkdrm.ru', savedTheme: federation });
    h.fail.openLocal = new Error('locked');
    expect(await startState(null)).toEqual({ ...fresh, phase: 'login', server: 'https://tkdrm.ru' });
  });
});

describe('opening the app with a session', () => {
  beforeEach(() => { h.session = { base: 'https://tkdrm.ru', token: 't', refreshToken: 'r' }; });

  it('without a profile signs in again', async () => {
    expect(await startState(null)).toEqual({ ...fresh, phase: 'login', server: 'https://tkdrm.ru' });
  });

  it('asks for the PIN, or to choose one, with the data on the phone', async () => {
    h.profile = { federation, staff, cursor: '1' };
    h.pin = true;
    expect(await startState(null)).toEqual({ ...fresh, phase: 'pin', server: 'https://tkdrm.ru', data: { federation, staff } });
    h.pin = false;
    expect(await startState(null)).toEqual({ ...fresh, phase: 'setupPin', server: 'https://tkdrm.ru', data: { federation, staff } });
    expect(h.forgotten).toBe(0);
  });

  it('web: a session without a PIN is forgotten and the colours stay for sign-in', async () => {
    h.profile = { federation, staff, cursor: '1' }; h.pinRequired = true;
    expect(await startState(null)).toEqual({ ...fresh, phase: 'login', server: 'https://tkdrm.ru', savedTheme: federation });
    expect(h.forgotten).toBe(1);
  });

  it('a failure keeps the session server and tells why; another browser tab has its own screen', async () => {
    h.fail.openLocal = Object.assign(new Error('Нет связи'), { status: 500 });
    const start = await startState(null);
    expect(start).toMatchObject({ phase: 'connect', server: 'https://tkdrm.ru', data: null });
    expect(start.onlineError).not.toBe('');
    h.otherTab = true; h.fail.openLocal = new Error('Приложение открыто в другой вкладке');
    expect(await startState(null)).toEqual({ ...fresh, phase: 'otherTab', server: 'https://tkdrm.ru', onlineError: 'Приложение открыто в другой вкладке' });
  });

  it('a failure before the session is known keeps no server', async () => {
    h.fail.getSession = new Error('broken');
    expect(await startState(null)).toMatchObject({ phase: 'connect', server: '' });
  });
});

describe('a failed sign-in', () => {
  it('names another tab, an old version (426) per platform, or the reason', () => {
    h.otherTab = true;
    expect(signInFailure(new Error('другая вкладка'))).toEqual({ message: 'другая вкладка', phase: 'otherTab' });
    h.otherTab = false;
    expect(signInFailure(Object.assign(new Error('old'), { status: 426 }))).toEqual({ updateRequired: true, message: 'Обновите приложение, чтобы войти.' });
    h.os = 'web';
    expect(signInFailure(Object.assign(new Error('old'), { status: 426 }))).toEqual({ updateRequired: true, message: 'Открыта старая версия приложения. Обновите страницу, чтобы войти.' });
    const plain = signInFailure(Object.assign(new Error('Неверный пароль'), { status: 401 }));
    expect(plain.phase).toBeUndefined();
    expect(plain.updateRequired).toBeUndefined();
    expect(plain.message).not.toBe('');
  });
});
