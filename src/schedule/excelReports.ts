import { Collections, Entity, asText, entityName, sameId } from '../types';
import { nameWithArchive } from '../archive';
import { describeProblem } from '../errors';

// 0.7.0 «Скачать в Excel» on the reports screen: server-built workbooks (backend routes/mobileReports.js).
// Pure helpers: request path for the chosen month / club / group, cache label, error text, filter options.

export type XlsxReport = 'attendance' | 'payments' | 'year';
export type XlsxFilter = { month: string; clubId?: string; groupId?: string };

/** Rows created offline carry `local:` ids the server does not know: they are never sent as a filter. */
const serverId = (value: unknown) => /^[1-9]\d*$/.test(asText(value));
const FILES: Record<XlsxReport, string> = { attendance: 'attendance.xlsx', payments: 'payments.xlsx', year: 'summary.xlsx' };

/** «/api/mobile/reports/attendance.xlsx?month=2026-10&clubId=1&groupId=10»; the group narrows only attendance. */
export function xlsxReportPath(kind: XlsxReport, filter: XlsxFilter): string {
  const params = [kind === 'year' ? `year=${filter.month.slice(0, 4)}` : `month=${filter.month.slice(0, 7)}`];
  if (serverId(filter.clubId)) params.push(`clubId=${encodeURIComponent(asText(filter.clubId))}`);
  if (kind === 'attendance' && serverId(filter.groupId)) params.push(`groupId=${encodeURIComponent(asText(filter.groupId))}`);
  return `/api/mobile/reports/${FILES[kind]}?${params.join('&')}`;
}

/** ASCII label of the temporary file: «attendance-2026-10», «payments-2026-10», «summary-2026». */
export function xlsxReportLabel(kind: XlsxReport, month: string): string {
  return kind === 'year' ? `summary-${month.slice(0, 4)}` : `${kind}-${month.slice(0, 7)}`;
}

export const XLSX_OFFLINE = 'Нет связи с сервером. Отчёт в Excel готовит сервер: подключитесь к интернету и нажмите кнопку ещё раз.';
export function xlsxProblemText(error: unknown): string {
  const status = (error as { status?: unknown } | null)?.status;
  if (status === 404) return 'Сервер пока не умеет готовить этот отчёт. Попросите администратора обновить сервер.';
  if (status === 403) return 'Нет доступа к этому отчёту: выберите свой клуб или группу.';
  return describeProblem(error, XLSX_OFFLINE).message;
}

const byName = (a: Entity, b: Entity) => entityName(a).localeCompare(entityName(b), 'ru');
/** Clubs of the snapshot (already in the staff member's scope) that the server knows. */
export function reportClubs(collections: Collections): Array<{ id: string; name: string }> {
  return (collections.clubs || []).filter(club => serverId(club.id)).sort(byName).map(club => ({ id: asText(club.id), name: nameWithArchive(club) }));
}
/** Groups of the snapshot, of the chosen club when one is chosen. */
export function reportGroups(collections: Collections, clubId = ''): Array<{ id: string; name: string }> {
  const points = collections.points || [];
  return (collections.groups || []).filter(group => serverId(group.id) && (!clubId
    || sameId(points.find(point => sameId(point.id, group.pointId))?.clubId, clubId)))
    .sort(byName).map(group => ({ id: asText(group.id), name: nameWithArchive(group) }));
}
