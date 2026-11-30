import { describeProblem } from '../errors';

// 0.9.0 merging two athlete records: the types mirror the JSON of routes/athleteMerge.js (services/athleteMerge.js previewOf),
// and the pure rules of the merge screens. The merge itself works online only.

export type Side = 'kept' | 'removed';
export type MergeHistory = { attendance: number; charges: number; payments: number; grades: number; entries: number };
export type MergeAthlete = { id: string; fullName: string; birthDate: string | null; clubName: string | null; website: boolean; version: number; history: MergeHistory };
/** A field both records have; `choose` = the two values differ and the person picks one. */
export type MergeField = { key: string; label: string; kept: string; removed: string; choose: boolean };
export type ChargeSide = { id: string; amountKopecks: number; paidKopecks: number; cancelled: boolean };
/** The same charge on both records; `keep` is the server's preselection, `choose` = the person may change it. */
export type ChargeCollision = { key: string; label: string; kept: ChargeSide; removed: ChargeSide; keep: Side; choose: boolean };
/** One entry of a collision; newer servers preserve unique results and disciplines. */
export type EntrySide = { id: string; status: string; results?: boolean; disciplines?: boolean };
export type EntryCollision = { key: string; label: string; kept: EntrySide; removed: EntrySide; keep: Side; preservesChildren?: boolean; conflicts?: string[]; token?: string };
export type PaymentLine = { id: string; amountKopecks: number; label: string };
export type DoublePayment = { key: string; label: string; kept: PaymentLine[]; removed: PaymentLine[];
  moveTargets: Array<{ chargeId: string; label: string }>;
  /** Charges of the month in another hall that go into the covering charge when the other side covers. */
  absorbed: { kept: Array<{ chargeId: string; label: string }>; removed: Array<{ chargeId: string; label: string }> } };
export type MergeChoices = { fields: Record<string, Side>; charges: Record<string, Side>; entries: Record<string, Side> };
export type MergeReview = { mergeId: string; requestedBy: string | null; requestedAt: string | null; choices: MergeChoices };
export type MergePreview = {
  pairId: string; kept: MergeAthlete; removed: MergeAthlete;
  fields: MergeField[]; familyFields: MergeField[]; sameFamily: boolean; siblings: number; familyContactProblem?: string | null; familyScope?: { children: string[]; count: number; token: string | null } | null;
  charges: ChargeCollision[]; entries: EntryCollision[]; attendanceBoth: number;
  doublePayments: DoublePayment[];
  /** Only the administrator decides a double payment at once. */
  canResolvePayments: boolean;
  review: MergeReview | null;
};
/** `covering` = whose money covers the month; `other` = where the other record's money goes. */
export type PaymentResolution = { covering: Side; other: 'overpayment' | { moveToChargeId: string } };
export type MergeRequest = { keptId: string; removedId: string; versions: Record<string, number> } & MergeChoices & { familyScopeToken?: string; payments?: Record<string, PaymentResolution>; entryTokens?: Record<string, string> };
export type MergeResult = { status: 'merged'; keptId: string; mergeId: string } | { status: 'review'; mergeId: string };

export const MERGE_OFFLINE = 'Объединение работает только при подключении к интернету. Подключитесь и откройте экран снова.';
/** The merge was sent but no answer came in time: it may have gone through; the server answers a repeat as «объединено». */
export const MERGE_NO_ANSWER = 'Нет ответа сервера. Проверьте, объединились ли записи, и повторите — повтор безопасен.';
const TIMED_OUT = /timed? ?out|timeout/i;

const sides = <T extends { key: string; keep: Side }>(rows: T[]): Record<string, Side> => Object.fromEntries(rows.map(row => [row.key, row.keep]));

/** The server sends an empty field value as null; the screen reads it as an empty text. */
const fieldRows = (rows: unknown): MergeField[] => (Array.isArray(rows) ? rows : []).map(row => ({
  ...row, kept: typeof row?.kept === 'string' ? row.kept : '', removed: typeof row?.removed === 'string' ? row.removed : '' }));
/** The preview or review as it comes from the server, checked once where it enters the app. */
export function parseMergePreview(raw: unknown): MergePreview {
  const preview = raw as MergePreview;
  return { ...preview, fields: fieldRows(preview.fields), familyFields: fieldRows(preview.familyFields) };
}

/** What the screen shows before any tap: the stored choices of a pair under review, else the server's preselection. */
export function initialChoices(preview: MergePreview): MergeChoices {
  if (preview.review?.choices) return preview.review.choices;
  const fields: Record<string, Side> = {};
  for (const field of [...preview.fields, ...preview.familyFields]) if (field.choose) fields[field.key] = 'kept';
  return { fields, charges: sides(preview.charges), entries: sides(preview.entries) };
}

export function initialResolutions(preview: MergePreview): Record<string, PaymentResolution> {
  return Object.fromEntries(preview.doublePayments.map(double => [double.key, { covering: 'kept', other: 'overpayment' } as PaymentResolution]));
}

export function resolutionProblem(preview: MergePreview, resolutions: Record<string, PaymentResolution>): string | null {
  for (const double of preview.doublePayments) {
    const resolution = resolutions[double.key];
    if (!resolution) return 'Решите, как поступить с двойной оплатой.';
    if (typeof resolution.other === 'object' && !resolution.other.moveToChargeId) return 'Выберите месяц, на который перенести оплату.';
  }
  return null;
}

export function mergeRequest(preview: MergePreview, choices: MergeChoices, resolutions?: Record<string, PaymentResolution>): MergeRequest {
  const request: MergeRequest = { keptId: preview.kept.id, removedId: preview.removed.id,
    versions: { [preview.kept.id]: preview.kept.version, [preview.removed.id]: preview.removed.version },
    fields: choices.fields, charges: choices.charges, entries: choices.entries };
  const entryTokens = Object.fromEntries(preview.entries.filter(entry => typeof entry.token === 'string').map(entry => [entry.key, entry.token!]));
  if (Object.keys(entryTokens).length) request.entryTokens = entryTokens;
  if (preview.canResolvePayments && resolutions) request.payments = resolutions;
  return request;
}

/** The confirmation before the merge: what stays, what is deleted, what moves over (counts of the removed record); `final: false` = it goes to the administrator first. */
export function mergeSummary(preview: MergePreview, { final = true }: { final?: boolean } = {}): string {
  const { kept, removed } = preview;
  const { attendance, payments, grades, entries } = removed.history;
  return [`Останется: ${kept.fullName}.`, `Будет удалена: ${removed.fullName}${removed.website ? ' (с сайта)' : ''}.`,
    `Перейдёт: посещений ${attendance}, оплат ${payments}, аттестаций ${grades}, турниров ${entries}.`,
    final ? 'Отменить объединение будет нельзя.' : 'Объединение завершит администратор федерации после проверки.'].join('\n');
}

export function mergeOutcome(result: MergeResult): string {
  return result.status === 'merged' ? 'Записи объединены.'
    : 'Оплата за один и тот же месяц или турнир есть на обеих записях. Объединение отправлено администратору федерации на проверку.';
}

export function mergeLoadProblem(error: unknown): { offline: boolean; message: string } {
  const { offline, message } = describeProblem(error, MERGE_OFFLINE);
  return { offline, message };
}

/** The line under the button after a failed send: a timeout is not «offline» — the merge may have gone through. */
export function mergeSendProblem(error: unknown): string {
  const { offline, message, technical } = describeProblem(error, MERGE_OFFLINE);
  return offline && TIMED_OUT.test(technical) ? MERGE_NO_ANSWER : message;
}
