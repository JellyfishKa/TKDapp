import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientErrorReport } from './api';
import type { Collections, Conflict } from './types';

let uuid = 0;
vi.mock('expo-crypto', () => ({ randomUUID: () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, '0')}` }));

import {
  buildReport, configureErrorReporting, conflictSummary, flushErrors, installGlobalHandlers, knownPersonalValues,
  LAST_ERROR_KEY, MAX_QUEUED_REPORTS, readLastError, readQueuedReports, recordError, resetErrorReportingForTests, scrubText,
} from './errorReporting';

const collections: Collections = {
  athletes: [{ id: 1, fullName: 'Смирнова Алиса Петровна', full_name: 'Смирнова Алиса Петровна', sportsPassportNo: 'АБ-777', birthDate: '2015-04-03', weightKg: 31.5 }],
  families: [{ id: 2, representative_name: 'Kuznetsov Oleg', representativeName: 'Kuznetsov Oleg', phone: '+79991234567', email: 'oleg.k@mail.ru' }],
  staffGrants: [{ id: '5:7', staffName: 'Тренер Петров', staffId: 5 }],
  clubs: [{ id: 3, name: 'Клуб Дракон' }],
  groups: [{ id: 7, name: 'Группа А' }],
};
let store: Map<string, string>;
beforeEach(() => {
  resetErrorReportingForTests();
  store = new Map();
  configureErrorReporting({ storage: { get: async key => store.get(key) ?? null, put: async (key, value) => { store.set(key, value); } },
    platform: 'android', osVersion: '14', collections: () => collections, screen: () => 'athlete' });
});

describe('PII scrubbing', () => {
  it('knows the names, contacts and documents on the phone, not club or group names', () => {
    const known = knownPersonalValues(collections);
    expect(known).toEqual(expect.arrayContaining(['Смирнова Алиса Петровна', 'Смирнова', 'Алиса', 'Петровна', 'Kuznetsov Oleg', '+79991234567', 'oleg.k@mail.ru', 'АБ-777', '2015-04-03', 'Тренер Петров']));
    expect(known).not.toContain('Клуб Дракон');
    expect(known).not.toContain('Группа А');
    expect(known[0]).toBe('Смирнова Алиса Петровна');
  });

  it('knows guest names of attendance marks (server and waiting rows) and who gave a consent', () => {
    const known = knownPersonalValues({
      attendance: [{ id: '1:9', guest: true, athlete_name: 'Гостев Пётр', athlete_club_name: 'Клуб Гостей' },
        { id: 'local:2', guest: true, athleteName: 'Гостева Ольга', athleteClubName: 'Клуб Гостей' }],
      pdConsents: [{ id: 4, athlete_id: 1, given_by: 'Иванова Мария Петровна' }, { id: 'local:5', athleteId: 1, givenBy: 'Сидоров Олег' }],
    });
    expect(known).toEqual(expect.arrayContaining(['Гостев Пётр', 'Гостева Ольга', 'Иванова Мария Петровна', 'Сидоров Олег']));
    expect(known).not.toContain('Клуб Гостей');
  });

  it('removes athlete and parent names, passports, phones and e-mails from message and stack', () => {
    const error = new TypeError('Cannot save Смирнова Алиса Петровна (passport АБ-777, born 2015-04-03): parent Kuznetsov Oleg, +7 999 123-45-67, oleg.k@mail.ru');
    error.stack = 'TypeError: Cannot save Смирнова\n    at AthleteCard (index.android.bundle:1:23456)\n    at kuznetsov oleg';
    const report = buildReport('crash', error, { now: new Date('2026-10-20T10:00:00Z') });
    const sent = JSON.stringify(report);
    for (const secret of ['Смирнова', 'Алиса', 'Петровна', 'АБ-777', '2015-04-03', 'Kuznetsov', 'Oleg', 'oleg', '999', '123-45-67', 'mail.ru'])
      expect(sent.toLowerCase()).not.toContain(secret.toLowerCase());
    expect(report.message).toBe('TypeError: Cannot save [скрыто] (passport [скрыто], born [скрыто]): parent [скрыто], [число], [скрыто]');
    expect(report.stack).toContain('at AthleteCard (index.android.bundle:1:23456)');
    expect(report).toMatchObject({ kind: 'crash', screen: 'athlete', platform: 'android', osVersion: '14', occurredAt: '2026-10-20T10:00:00.000Z', count: 1 });
    expect(report.appVersion).toMatch(/^\d+\.\d+\.\d+ \(\d+\)$/);
    // No other fields: no staff, no data from the phone.
    expect(Object.keys(report).sort()).toEqual(['appVersion', 'count', 'id', 'kind', 'message', 'occurredAt', 'osVersion', 'platform', 'screen', 'stack']);
  });

  it('masks unknown people, contacts, numbers, tokens and URL queries by pattern', () => {
    expect(scrubText('Не найден Иванов Иван Иванович и Петрова-Водкина Анна')).toBe('Не найден [ФИО] и [ФИО]');
    expect(scrubText('write anna@example.org, call 8 (912) 345-67-89, passport 4510 123456, id 9876543')).toBe('write [email], call [число], passport [число], id [число]');
    expect(scrubText('GET https://tkdrm.ru/api/mobile/changes?cursor=5&have=x failed')).toBe('GET https://tkdrm.ru/api/mobile/changes?[…] failed');
    expect(scrubText('Authorization: Bearer abc.def token=secret123 eyJhbGciOiJIUzI1NiJ9.eyJzdGFmZklkIjoxfQ.sig')).toBe('Authorization: Bearer [token] token=[token] [token]');
    // Ordinary Russian server messages and stack frames stay readable.
    expect(scrubText('Нет доступа к группе')).toBe('Нет доступа к группе');
    expect(scrubText('at render (index.bundle:1:2345)')).toBe('at render (index.bundle:1:2345)');
  });

  it('screen names that are not route names are dropped; long texts are cut', () => {
    const report = buildReport('error', new Error('x'.repeat(5000)), { screen: 'Смирнова Алиса', known: [] });
    expect(report.screen).toBeUndefined();
    expect(report.message.length).toBeLessThanOrEqual(1000);
    expect(buildReport('error', 'plain text', { known: [] }).message).toBe('plain text');
    expect(buildReport('error', { code: 42 }, { known: [] }).message).toBe('{"code":42}');
  });
});

describe('offline queue', () => {
  it('queues reports, counts repeats, keeps at most 20 and remembers the last error', async () => {
    await recordError('error', new Error('boom'));
    await recordError('error', new Error('boom'));
    expect((await readQueuedReports()).map(report => [report.message, report.count])).toEqual([['boom', 2]]);
    for (let i = 0; i < 25; i += 1) await recordError('error', new Error(`e${i}`));
    const queue = await readQueuedReports();
    expect(queue).toHaveLength(MAX_QUEUED_REPORTS);
    expect(queue[queue.length - 1].message).toBe('e24');
    expect(await readLastError()).toMatchObject({ kind: 'error', message: 'e24' });
    expect(store.has(LAST_ERROR_KEY)).toBe(true);
  });

  it('concurrent reports are not lost', async () => {
    await Promise.all(Array.from({ length: 10 }, (_, i) => recordError('unhandled', new Error(`p${i}`))));
    expect(await readQueuedReports()).toHaveLength(10);
  });

  it('a broken storage never throws to the caller', async () => {
    configureErrorReporting({ storage: { get: async () => { throw new Error('db locked'); }, put: async () => { throw new Error('db locked'); } } });
    await expect(recordError('crash', new Error('x'))).resolves.toBeUndefined();
  });

  it('flush sends in order and removes sent reports; stops on network errors, rate limit and server errors', async () => {
    for (const message of ['a', 'b', 'c']) await recordError('error', new Error(message));
    const sent: ClientErrorReport[] = [];
    const offline = vi.fn(async () => { throw new TypeError('Network request failed'); });
    expect(await flushErrors('https://tkd.test', 'token', offline)).toBe(0);
    expect(offline).toHaveBeenCalledTimes(1);
    expect(await readQueuedReports()).toHaveLength(3);
    let calls = 0;
    const limited = async (_b: string, _t: string, report: ClientErrorReport) => {
      if (++calls === 2) throw Object.assign(new Error('Слишком много'), { status: 429 });
      sent.push(report); return { stored: true };
    };
    expect(await flushErrors('https://tkd.test', 'token', limited)).toBe(1);
    expect((await readQueuedReports()).map(report => report.message)).toEqual(['b', 'c']);
    const invalid = async (_b: string, _t: string, report: ClientErrorReport) => {
      if (report.message === 'b') throw Object.assign(new Error('Некорректный отчёт'), { status: 400 });
      sent.push(report); return { stored: true };
    };
    expect(await flushErrors('https://tkd.test', 'token', invalid)).toBe(1);
    expect(await readQueuedReports()).toEqual([]);
    expect(sent.map(report => report.message)).toEqual(['a', 'c']);
  });

  it('repeats queued while a report is being sent are kept as a new report', async () => {
    await recordError('error', new Error('loop'));
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const slow = async () => { await gate; return { stored: true }; };
    const flushing = flushErrors('https://tkd.test', 'token', slow);
    await new Promise(resolve => setTimeout(resolve, 0));
    await recordError('error', new Error('loop'));
    await recordError('error', new Error('loop'));
    release();
    await flushing;
    const queue = await readQueuedReports();
    expect(queue.map(report => [report.message, report.count])).toEqual([['loop', 2]]);
  });
});

describe('global handlers and conflicts', () => {
  it('chains the JS error handler, waits for the report before a fatal error and tracks rejections outside development', async () => {
    let handler: (error: unknown, isFatal?: boolean) => void = () => {};
    const previous = vi.fn();
    let tracker: { onUnhandled: (id: number, reason: unknown) => void } | null = null;
    installGlobalHandlers({
      ErrorUtils: { getGlobalHandler: () => previous, setGlobalHandler: next => { handler = next; } },
      HermesInternal: { enablePromiseRejectionTracker: options => { tracker = options; } },
      __DEV__: false,
    }, 50);
    handler(new Error('soft'), false);
    expect(previous).toHaveBeenCalledWith(expect.any(Error), false);
    handler(new Error('fatal'), true);
    expect(previous).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(previous).toHaveBeenCalledTimes(2));
    tracker!.onUnhandled(1, new Error('rejected'));
    await vi.waitFor(async () => expect((await readQueuedReports()).map(report => [report.kind, report.message]))
      .toEqual([['error', 'soft'], ['crash', 'fatal'], ['unhandled', 'rejected']]));
  });

  it('leaves the development rejection tracker of React Native alone', () => {
    const enable = vi.fn();
    installGlobalHandlers({ HermesInternal: { enablePromiseRejectionTracker: enable }, __DEV__: true });
    expect(enable).not.toHaveBeenCalled();
  });

  it('summarises refused commands by type and reason', () => {
    const conflict = (type: string, status: 'conflict' | 'rejected', error?: string): Conflict => ({ id: type + status, command: { id: 'c', type, payload: {} }, result: { id: 'c', status, ...(error ? { error } : {}) } });
    expect(conflictSummary([conflict('attendance.upsert', 'conflict'), conflict('attendance.upsert', 'conflict'), conflict('lesson.create', 'rejected', 'Нет доступа к группе')]))
      .toBe('Сервер не принял изменения: attendance.upsert: conflict ×2; lesson.create: rejected «Нет доступа к группе» ×1');
  });
});
