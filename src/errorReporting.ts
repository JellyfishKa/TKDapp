import * as Crypto from 'expo-crypto';
import { sendClientError, type ClientErrorReport } from './api';
import { installedVersion } from './appUpdate';
import type { Collections, Conflict } from './types';

/*
 * 0.8.0 self-hosted error reports (no third-party SDK). Crashes caught by the error screen, unhandled JS errors and
 * promise rejections, failed syncs and refused commands are queued on the phone (encrypted local database, meta key
 * 'client-errors') and sent to POST /api/mobile/client-errors after a successful sync.
 *
 * Personal data never leaves the phone: before a report is queued its message and stack are scrubbed — every name,
 * phone, e-mail and passport number the phone knows (athletes, families, staff) is replaced, then e-mails, phone-like
 * and long numbers, «Фамилия Имя» sequences, tokens and URL query strings are masked. Only the scrubbed message and
 * stack, the screen (route) name, the app version, the platform and the time are sent; the server takes the staff
 * member from the token.
 *
 * Pure apart from expo-crypto: storage, platform and data are given by App.tsx through configureErrorReporting().
 */

export type ReportKind = ClientErrorReport['kind'];
export type ReportStorage = { get: (key: string) => Promise<string | null>; put: (key: string, value: string) => Promise<void> };
type Context = {
  storage?: ReportStorage;
  platform?: string;
  osVersion?: string;
  /** The data on the phone, for scrubbing the names and contacts it contains. */
  collections?: () => Collections | undefined;
  /** Current route or tab name. */
  screen?: () => string | undefined;
};

export const ERROR_QUEUE_KEY = 'client-errors';
export const LAST_ERROR_KEY = 'client-error-last';
/** Queue cap: the oldest report goes first; repeats of a queued error only raise its count. */
export const MAX_QUEUED_REPORTS = 20;
const MAX_MESSAGE = 1000;
const MAX_STACK = 6000;
const HIDDEN = '[скрыто]';

let context: Context = {};
export function configureErrorReporting(next: Context): void { context = { ...context, ...next }; }

/** Fields whose values are personal data (names, contacts, documents), in snake_case or camelCase.
 *  athlete_name: 0.8.0 guest marks carry the guest's name (the guest is not in the host coach's athletes). */
const PERSONAL_FIELD = /^(full_?name|first_?name|last_?name|patronymic|representative_?name|guardian_?name|parent_?name|athlete_?name|phone|email|passport\w*|sports_?passport_?no|birth_?date|staff_?name|recorded_?by_?name|voided_?by_?name|conducted_?by_?name|cancelled_?by_?name|given_?by|examiner)$/i;

/** Names, phones, e-mails and document numbers present in the phone's data (longest first). */
export function knownPersonalValues(collections: Collections | undefined, limit = 20000): string[] {
  const values = new Set<string>();
  for (const rows of Object.values(collections || {})) {
    for (const row of rows || []) {
      for (const [key, value] of Object.entries(row)) {
        if (typeof value !== 'string' || !PERSONAL_FIELD.test(key)) continue;
        const text = value.trim();
        if (text.length >= 3) values.add(text);
        // «Иванов Иван Иванович» may appear in parts: each part of a person's name is personal too.
        for (const part of text.split(/\s+/)) if (part.length >= 4 && /[A-Za-zА-Яа-яЁё]/.test(part)) values.add(part);
        if (values.size >= limit) break;
      }
    }
  }
  return [...values].sort((a, b) => b.length - a.length);
}

function maskKnown(text: string, known: string[]): string {
  let result = text;
  let lower = result.toLowerCase();
  for (const value of known) {
    const needle = value.toLowerCase();
    let at = lower.indexOf(needle);
    while (at >= 0) {
      result = result.slice(0, at) + HIDDEN + result.slice(at + value.length);
      lower = result.toLowerCase();
      at = lower.indexOf(needle, at + HIDDEN.length);
    }
  }
  return result;
}

/** Removes personal data from a message or stack. */
export function scrubText(text: string, known: string[] = []): string {
  return maskKnown(text, known)
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, '[token]')
    .replace(/(Bearer|token|password|pin)(["'\s:=]+)[^\s"',;]+/gi, '$1$2[token]')
    .replace(/(https?:\/\/[^\s?#"']+)[?#][^\s"']*/g, '$1?[…]')
    .replace(/[^\s@<>()"',;:]+@[^\s@<>()"',;:]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/\+?\d[\d\s\-()]{8,}\d/g, '[число]')
    .replace(/\b\d{7,}\b/g, '[число]')
    // «Иванов Иван», «Петрова Анна Сергеевна»: two or three capitalised Cyrillic words in a row.
    .replace(/[А-ЯЁ][а-яё]+(?:-[А-ЯЁ][а-яё]+)?(?:\s+[А-ЯЁ][а-яё]+(?:-[А-ЯЁ][а-яё]+)?){1,2}/g, '[ФИО]');
}

function errorParts(error: unknown): { message: string; stack: string } {
  if (error instanceof Error) {
    const name = error.name && error.name !== 'Error' ? `${error.name}: ` : '';
    return { message: `${name}${error.message || 'Ошибка без текста'}`, stack: typeof error.stack === 'string' ? error.stack : '' };
  }
  if (typeof error === 'string') return { message: error, stack: '' };
  try { return { message: JSON.stringify(error) ?? String(error), stack: '' }; } catch { return { message: String(error), stack: '' }; }
}

const SCREEN = /^[A-Za-z0-9_.:-]{1,64}$/;
/** Builds a scrubbed report; never throws. */
export function buildReport(kind: ReportKind, error: unknown, options: { componentStack?: string; screen?: string; now?: Date; known?: string[] } = {}): ClientErrorReport {
  let known = options.known;
  if (!known) { try { known = knownPersonalValues(context.collections?.()); } catch { known = []; } }
  const parts = errorParts(error);
  const stack = [parts.stack, options.componentStack ? `Component stack:${options.componentStack}` : ''].filter(Boolean).join('\n');
  let screen = options.screen;
  if (screen === undefined) { try { screen = context.screen?.(); } catch { screen = undefined; } }
  const version = installedVersion();
  return {
    id: Crypto.randomUUID(),
    kind,
    message: scrubText(parts.message, known).slice(0, MAX_MESSAGE) || 'Ошибка без текста',
    ...(stack ? { stack: scrubText(stack, known).slice(0, MAX_STACK) } : {}),
    ...(screen && SCREEN.test(screen) ? { screen } : {}),
    appVersion: `${version.versionName} (${version.versionCode})`,
    ...(context.platform ? { platform: context.platform.slice(0, 16) } : {}),
    ...(context.osVersion ? { osVersion: context.osVersion.slice(0, 32) } : {}),
    occurredAt: (options.now || new Date()).toISOString(),
    count: 1,
  };
}

function parseQueue(value: string | null): ClientErrorReport[] {
  if (!value) return [];
  try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed.filter(item => item && typeof item.id === 'string' && typeof item.message === 'string') : []; }
  catch { return []; }
}

/** Every queue change runs one after another (a crash loop must not lose reports to read-modify-write races). */
let chain: Promise<unknown> = Promise.resolve();
function locked<T>(work: (storage: ReportStorage) => Promise<T>): Promise<T | undefined> {
  const run = chain.then(() => context.storage ? work(context.storage) : undefined);
  chain = run.catch(() => undefined);
  return run.catch(() => undefined);
}

/** Queues a scrubbed report (same kind, message and screen as a queued one → its count goes up). Never throws. */
export function recordError(kind: ReportKind, error: unknown, options: { componentStack?: string; screen?: string } = {}): Promise<void> {
  let report: ClientErrorReport;
  try { report = buildReport(kind, error, options); } catch { return Promise.resolve(); }
  return locked(async storage => {
    const queue = parseQueue(await storage.get(ERROR_QUEUE_KEY));
    const same = queue.find(item => item.kind === report.kind && item.message === report.message && item.screen === report.screen);
    if (same) { same.count = (same.count || 1) + 1; same.occurredAt = report.occurredAt; }
    else { queue.push(report); while (queue.length > MAX_QUEUED_REPORTS) queue.shift(); }
    await storage.put(ERROR_QUEUE_KEY, JSON.stringify(queue));
    await storage.put(LAST_ERROR_KEY, JSON.stringify({ at: report.occurredAt, kind: report.kind, message: report.message }));
  }).then(() => undefined);
}

export async function readQueuedReports(): Promise<ClientErrorReport[]> {
  return (await locked(async storage => parseQueue(await storage.get(ERROR_QUEUE_KEY)))) || [];
}
export async function readLastError(): Promise<{ at: string; kind: string; message: string } | null> {
  try { const value = await context.storage?.get(LAST_ERROR_KEY); return value ? JSON.parse(value) : null; } catch { return null; }
}

let flushing: Promise<number> | null = null;
/**
 * Sends the queued reports one by one (after a successful sync, so online and signed in). Stops at the first network
 * problem, rate limit or server error and keeps the rest; a report the server refuses as invalid (400/413) is dropped.
 * Returns how many were sent. Never throws.
 */
export function flushErrors(base: string, token: string, send: typeof sendClientError = sendClientError): Promise<number> {
  if (flushing) return flushing;
  flushing = (async () => {
    let sent = 0;
    for (const report of await readQueuedReports()) {
      let drop = false;
      try { await send(base, token, report); sent += 1; drop = true; }
      catch (error) {
        const status = (error as { status?: unknown } | null)?.status;
        if (status !== 400 && status !== 413) break;
        drop = true;
      }
      if (drop) await locked(async storage => {
        const queue = parseQueue(await storage.get(ERROR_QUEUE_KEY));
        const index = queue.findIndex(item => item.id === report.id);
        if (index < 0) return;
        const current = queue[index];
        // Repeated while it was being sent: keep the new repeats as a fresh report.
        if ((current.count || 1) > (report.count || 1)) queue[index] = { ...current, id: Crypto.randomUUID(), count: (current.count || 1) - (report.count || 1) };
        else queue.splice(index, 1);
        await storage.put(ERROR_QUEUE_KEY, JSON.stringify(queue));
      });
    }
    return sent;
  })().catch(() => 0).finally(() => { flushing = null; });
  return flushing;
}

/** «Сервер не принял изменения» summary of newly refused commands (types and server reasons, scrubbed later). */
export function conflictSummary(conflicts: Conflict[]): string {
  const groups = new Map<string, number>();
  for (const conflict of conflicts) {
    const reason = conflict.result.status === 'conflict' ? 'conflict' : `${conflict.result.status}${conflict.result.error ? ` «${conflict.result.error}»` : ''}`;
    const key = `${conflict.command.type}: ${reason}`;
    groups.set(key, (groups.get(key) || 0) + 1);
  }
  return `Сервер не принял изменения: ${[...groups].map(([key, count]) => `${key} ×${count}`).join('; ')}`;
}

type ErrorUtilsLike = { getGlobalHandler: () => ((error: unknown, isFatal?: boolean) => void) | undefined; setGlobalHandler: (handler: (error: unknown, isFatal?: boolean) => void) => void };
type HermesLike = { enablePromiseRejectionTracker?: (options: { allRejections: boolean; onUnhandled: (id: number, reason: unknown) => void; onHandled: (id: number) => void }) => void };
let installed = false;
/**
 * Global JS error handler (chained to React Native's own, which still shows the red box in development and stops the
 * app on a fatal error — after the report is queued, at most `fatalWaitMs` later) and, outside development, the
 * Hermes unhandled promise rejection tracker (in development React Native's own tracker keeps its warnings).
 */
export function installGlobalHandlers(target: { ErrorUtils?: ErrorUtilsLike; HermesInternal?: HermesLike; __DEV__?: boolean } = globalThis as never, fatalWaitMs = 1500): void {
  if (installed) return;
  installed = true;
  const utils = target.ErrorUtils;
  if (utils?.getGlobalHandler && utils.setGlobalHandler) {
    const previous = utils.getGlobalHandler();
    utils.setGlobalHandler((error, isFatal) => {
      const recorded = recordError(isFatal ? 'crash' : 'error', error);
      if (!isFatal) { previous?.(error, isFatal); return; }
      void Promise.race([recorded, new Promise(resolve => setTimeout(resolve, fatalWaitMs))]).finally(() => previous?.(error, isFatal));
    });
  }
  if (!target.__DEV__ && target.HermesInternal?.enablePromiseRejectionTracker) {
    target.HermesInternal.enablePromiseRejectionTracker({ allRejections: true, onUnhandled: (_id, reason) => { void recordError('unhandled', reason); }, onHandled: () => {} });
  }
}
/** Tests only: lets installGlobalHandlers run again and forgets the configuration. */
export function resetErrorReportingForTests(): void { installed = false; context = {}; chain = Promise.resolve(); flushing = null; }
