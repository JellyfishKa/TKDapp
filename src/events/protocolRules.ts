import { Collections, Entity, asText, sameId } from '../types';
import { date, dateTime } from '../ui/format';
import { DISCIPLINE_LABELS, isDiscipline } from './entryRules';

// Organizer's protocol (0.8.4): the HTML protocol from the organizer's program (windows-1251) is uploaded to the
// server (POST/DELETE /api/mobile/events/:id/protocol, JSON { filename, base64 }, up to 5 MB, online only). The server
// matches it with our application: `protocolPlacements` in the snapshot (category of each entry and discipline) and
// GET …/protocol/check with the problems found.

export const PROTOCOL_MAX_BYTES = 5 * 1024 * 1024;
/** expo-document-picker types: some Android file managers give .htm files no type, hence also any file. */
export const PROTOCOL_PICKER_TYPES: readonly string[] = ['text/html', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '*/*'];


/** Category of one entry and discipline from the uploaded protocol. */
export function protocolPlacement(collections: Collections, entryId: unknown, discipline: string): Entity | undefined {
  return protocolPlacementsOf(collections, entryId, discipline)[0];
}
/** Every category of one entry and discipline (preliminary groups and the «ФИНАЛ» category are separate), by number. */
export function protocolPlacementsOf(collections: Collections, entryId: unknown, discipline: string): Entity[] {
  return (collections.protocolPlacements || []).filter(row => sameId(row.entryId ?? row.entry_id, entryId) && asText(row.discipline) === discipline)
    .sort((a, b) => Number(a.categoryNumber ?? a.category_number ?? 0) - Number(b.categoryNumber ?? b.category_number ?? 0));
}

/** «№12 · Юноши 12–13 лет 4–3 гуп, от 36 до 42 кг»; '' without a placement. */
export function categoryLine(placement: Entity | undefined): string {
  if (!placement) return '';
  const number = asText(placement.categoryNumber ?? placement.category_number).trim();
  const title = asText(placement.categoryTitle ?? placement.category_title).trim();
  return [number ? `№${number}` : '', title].filter(Boolean).join(' · ');
}

/** «Доянг 2 · 25.10.2026» (or «День 1»; ITF wording, as organizers print it); '' while the protocol has no mats / days. */
export function venueLine(placement: Entity | undefined): string {
  if (!placement) return '';
  const mat = asText(placement.mat).trim();
  const day = asText(placement.day).trim();
  const dayText = !day ? '' : /^\d{4}-\d{2}-\d{2}/.test(day) ? date(day) : `День ${day}`;
  return [mat ? `Доянг ${mat}` : '', dayText].filter(Boolean).join(' · ');
}

export type PickedProtocol = { name?: string | null; size?: number | null };
/** Only .htm / .html / .xlsx up to 5 MB; returns the reason to show or null. */
export function protocolFileProblem(file: PickedProtocol): string | null {
  const name = asText(file.name).trim();
  if (!/\.(?:html?|xlsx)$/i.test(name)) return 'Выберите полный протокол организатора в формате HTML (.htm, .html) или Excel (.xlsx).';
  if (typeof file.size === 'number' && file.size <= 0) return 'Файл пустой.';
  if (typeof file.size === 'number' && file.size > PROTOCOL_MAX_BYTES) return `Файл больше 5 МБ (${(file.size / 1024 / 1024).toFixed(1)} МБ).`;
  return null;
}

export type ProtocolInfo = { filename: string; uploadedAt: string; categories: number | null; rows: number | null };
export type ProtocolProblem = { kind: string; entryId?: unknown; athleteId?: unknown; fullName: string; discipline?: string; categoryTitle?: string; detail: string };
export type ProtocolCheck = { protocol: ProtocolInfo | null; placements: number; problems: ProtocolProblem[] };

const count = (value: unknown): number | null => {
  const number = Number(value);
  return value != null && value !== '' && Number.isFinite(number) && number >= 0 ? number : null;
};
const record = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;

/** Reads the server's answer of GET …/protocol/check defensively (missing fields become empty). */
export function normalizeProtocolCheck(answer: unknown): ProtocolCheck {
  const body = record(answer) || {};
  const raw = record(body.protocol);
  const protocol = raw ? {
    filename: asText(raw.filename).trim() || 'протокол', uploadedAt: asText(raw.uploadedAt ?? raw.uploaded_at),
    categories: count(raw.categories), rows: count(raw.rows),
  } : null;
  const problems = (Array.isArray(body.problems) ? body.problems : []).flatMap(item => {
    const row = record(item);
    if (!row) return [];
    const problem: ProtocolProblem = { kind: asText(row.kind), fullName: asText(row.fullName ?? row.full_name).trim() || 'Без имени', detail: asText(row.detail).trim() };
    if (row.entryId != null) problem.entryId = row.entryId;
    if (row.athleteId != null) problem.athleteId = row.athleteId;
    if (asText(row.discipline)) problem.discipline = asText(row.discipline);
    if (asText(row.categoryTitle)) problem.categoryTitle = asText(row.categoryTitle);
    return [problem];
  });
  return { protocol, placements: Array.isArray(body.placements) ? body.placements.length : count(body.placements) ?? 0, problems };
}

/** Problem kinds in the order they matter at the hall, with plain-Russian explanations. */
export const PROBLEM_KINDS: ReadonlyArray<{ kind: string; title: string; explanation: string }> = [
  { kind: 'missing', title: 'Нет в протоколе', explanation: 'Спортсмен есть в нашей заявке, но организатор не внёс его в протокол. Подойдите к секретарю соревнований до начала.' },
  { kind: 'birth', title: 'В протоколе другая дата рождения', explanation: 'Сверьте дату рождения с документом: от неё зависит возрастная категория. Ошибку в протоколе исправляет секретарь, ошибку у нас — карточка спортсмена.' },
  // 0.8.5: the protocol has the athlete (same entry) under a differently spelled name.
  { kind: 'name', title: 'В протоколе другое ФИО — проверьте написание', explanation: 'Фамилия, имя или отчество в протоколе написаны не так, как у нас. Сверьте с документом: ошибку в протоколе исправляет секретарь, ошибку у нас — профиль спортсмена.' },
  { kind: 'grade', title: 'Другой гуп', explanation: 'В протоколе указан не тот гуп (пояс), что у нас. От гупа зависит категория — уточните у секретаря.' },
  { kind: 'discipline', title: 'Не та дисциплина', explanation: 'Спортсмен стоит в протоколе не в тех дисциплинах, что в нашей заявке.' },
  { kind: 'extra', title: 'Есть в протоколе, но нет в нашей заявке', explanation: 'Организатор записал этих спортсменов от нашего клуба, а в нашей заявке их нет. Проверьте, не ошибка ли это.' },
];
const OTHER = { title: 'Другие замечания', explanation: 'Проверьте эти строки протокола вместе с секретарём.' };

export type ProblemGroup = { kind: string; title: string; explanation: string; items: ProtocolProblem[] };
/** Problems grouped by kind in PROBLEM_KINDS order (unknown kinds last, under «Другие замечания»), names alphabetical. */
export function groupProtocolProblems(problems: readonly ProtocolProblem[]): ProblemGroup[] {
  const known = new Set(PROBLEM_KINDS.map(item => item.kind));
  const groups: ProblemGroup[] = PROBLEM_KINDS.map(item => ({ ...item, items: problems.filter(problem => problem.kind === item.kind) }));
  groups.push({ kind: 'other', ...OTHER, items: problems.filter(problem => !known.has(problem.kind)) });
  return groups.filter(group => group.items.length)
    .map(group => ({ ...group, items: [...group.items].sort((a, b) => a.fullName.localeCompare(b.fullName, 'ru')) }));
}

/** «Тестов Пётр · Масоги · Юноши 12–13 лет»: the athlete line of a problem. */
export function problemTitle(problem: ProtocolProblem): string {
  const discipline = problem.discipline ? isDiscipline(problem.discipline) ? DISCIPLINE_LABELS[problem.discipline] : problem.discipline : '';
  return [problem.fullName, discipline, problem.categoryTitle || ''].filter(Boolean).join(' · ');
}

/** «Протокол: prot.htm, загружен 24.10.2026 · 48 категорий, 312 строк». */
export function protocolSummary(protocol: ProtocolInfo, formatDate: (value: string) => string = value => dateTime(value) || date(value)): string {
  const when = protocol.uploadedAt ? formatDate(protocol.uploadedAt) : '';
  const sizes = [protocol.categories != null ? `категорий: ${protocol.categories}` : '', protocol.rows != null ? `строк: ${protocol.rows}` : ''].filter(Boolean).join(', ');
  return `Протокол: ${protocol.filename}${when ? `, загружен ${when}` : ''}${sizes ? ` (${sizes})` : ''}`;
}
