import type { CommandDraft } from '../athletes/athleteForm';
import { Collections, Entity, Role, asText, sameId } from '../types';
import { athleteGroups } from '../athletes/athleteStats';
import { EVENT_ARCHIVED_TEXT, isEventArchived } from '../archive';
import { sparringRefusal } from './sparringRules';
import { DRAW_SHEET_GRADES, MIN_BIRTH_DATE, RegisterCollections, SEX_LABELS, SPORT_RANKS, currentGrade, drawSheetSex, field, fioOf, sexOf, weightOf } from '../register/profileRules';

// Tournament application (0.4.0): disciplines of one entry and the same checks as the official draw sheet
// («лист для жеребьёвки»: «Проверка заполнения», «Проверка пола», passport, weight category for sparring).
// The server runs the same rules in GET /events/:id/draw-sheet/check; these are the offline mirror.

/** Discipline codes of `event.entry.disciplines.set` (= draw-sheet columns), in the sheet's order. */
export const DISCIPLINES = ['sparring', 'tul', 'power', 'special_technique', 'team_sparring', 'team_tul', 'team_power', 'team_special_technique', 'traditional'] as const;
export type DisciplineCode = typeof DISCIPLINES[number];
export const DISCIPLINE_LABELS: Record<DisciplineCode, string> = {
  sparring: 'Масоги', tul: 'Туль', power: 'Сила', special_technique: 'Спецтехника',
  team_sparring: 'Командные масоги', team_tul: 'Командный туль', team_power: 'Командная сила', team_special_technique: 'Командная спецтехника',
  traditional: 'Традиционное',
};
export const isDiscipline = (value: unknown): value is DisciplineCode => (DISCIPLINES as readonly string[]).includes(asText(value));

export type EntryDiscipline = { discipline: DisciplineCode; weightCategory: string; categoryId: string | number | null };
/** Collections with the 0.4.0 snapshot collection. */
export type EntryCollections = RegisterCollections & { entryDisciplines?: Entity[] };

/** Entries the draw sheet leaves out (same exclusion as the server). */
export const INACTIVE_ENTRY_STATUSES: readonly string[] = ['withdrawn', 'guardian_declined', 'declined', 'cancelled', 'rejected'];

/** Entries of one event that go into the application, in a stable order. */
export function applicationEntries(collections: Collections, eventId: unknown): Entity[] {
  return (collections.eventEntries || []).filter(entry => sameId(entry.eventId ?? entry.event_id, eventId) && !INACTIVE_ENTRY_STATUSES.includes(asText(entry.status)));
}

/** Server refusals (TKDsite 0.8.3) for an athlete who cannot get a new tournament entry; same wording. */
export const ATHLETE_INACTIVE_ENTRY = 'Спортсмен не занимается: сначала верните его в занимающиеся';
export const ATHLETE_ANONYMIZED_ENTRY = 'Данные спортсмена удалены по запросу: в заявку его не добавить';

/** Why the athlete cannot be in an application (not active / personal data deleted); null when they can. A missing status counts as active. */
export function entryBlockReason(athlete: Entity | undefined): string | null {
  if (!athlete) return null;
  const status = asText(athlete.status);
  if (status && status !== 'active') return ATHLETE_INACTIVE_ENTRY;
  return athlete.anonymizedAt ?? athlete.anonymized_at ? ATHLETE_ANONYMIZED_ENTRY : null;
}

/**
 * Entries of the draw sheet, its check, the application summary and the tariff usage: `applicationEntries` without
 * the athletes who are not active or were anonymized (results and performances still use `applicationEntries`).
 */
export function sheetEntries(collections: Collections, eventId: unknown): Entity[] {
  const athletes = collections.athletes || [];
  return applicationEntries(collections, eventId).filter(entry => entryBlockReason(athletes.find(row => sameId(row.id, entry.athleteId ?? entry.athlete_id))) === null);
}

/** Discipline rows of one entry (snapshot `entryDisciplines`, camelCase first). */
export function entryDisciplines(collections: EntryCollections, entryId: unknown): EntryDiscipline[] {
  return (collections.entryDisciplines || [])
    .filter(row => sameId(row.entryId ?? row.entry_id, entryId) && isDiscipline(row.discipline))
    .map(row => ({ discipline: row.discipline as DisciplineCode, weightCategory: field(row, 'weightCategory'), categoryId: (row.categoryId ?? row.category_id ?? null) as string | number | null }))
    .sort((a, b) => DISCIPLINES.indexOf(a.discipline) - DISCIPLINES.indexOf(b.discipline));
}

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * What the judges' committee would reject, in plain Russian; [] when the row is ready. Same rules and wording as the
 * server's check (backend services/drawSheet.js rowProblems) except the coach of the group, which only the server knows.
 * An empty sport rank is not a problem: the sheet gets «НЕТ».
 */
export function entryProblems(athlete: Entity | undefined, grade: string, disciplines: readonly EntryDiscipline[], today: Date = new Date(),
  /** false = the athlete has no club (no active group, no home hall): the sheet's club column stays empty. */ clubKnown?: boolean,
  /** 0.8.x the tournament's first day ('YYYY-MM-DD'): the ITF admission to масоги (sparringRules) is checked against it. */ eventStart?: string): string[] {
  if (!athlete) return ['Спортсмена нет в данных этого устройства: обновите данные'];
  const problems: string[] = [];
  const name = fioOf(athlete);
  if (!name) problems.push('Не указаны фамилия и имя');
  else if (name.split(/\s+/).length < 3) problems.push('ФИО неполное: нужны фамилия, имя и отчество');
  if (!field(athlete, 'sportsPassportNo')) problems.push('Нет номера спортивного паспорта');
  const sex = sexOf(athlete);
  if (!sex) problems.push('Не указан пол');
  else if (name) {
    const bySheet = drawSheetSex(name);
    if (bySheet && bySheet !== sex) problems.push(`Проверьте пол: по ФИО лист определит «${SEX_LABELS[bySheet]}»`);
  }
  const birth = /^\d{4}-\d{2}-\d{2}/.exec(field(athlete, 'birthDate'))?.[0] || '';
  const fourYearsAgo = isoDay(new Date(today.getFullYear() - 4, today.getMonth(), today.getDate()));
  if (!birth) problems.push('Нет даты рождения');
  else if (birth < MIN_BIRTH_DATE) problems.push('Дата рождения раньше 01.01.1955');
  else if (birth > fourYearsAgo) problems.push('Дата рождения: спортсмену меньше 4 лет');
  const rank = field(athlete, 'sportRank');
  if (rank && !(SPORT_RANKS as readonly string[]).includes(rank)) problems.push('Спортивная квалификация не из списка');
  if (!grade) problems.push('Нет технической квалификации (гуп/дан)');
  else if (!DRAW_SHEET_GRADES.includes(grade)) problems.push(`Техническая квалификация «${grade}» не входит в список листа`);
  if (!disciplines.length) problems.push('Не выбрана ни одна дисциплина');
  if (disciplines.some(d => d.discipline === 'sparring' && !d.weightCategory.trim())) problems.push('Масоги: не указана весовая категория');
  const sparring = disciplines.some(d => d.discipline === 'sparring') && eventStart ? sparringRefusal(field(athlete, 'birthDate'), grade, eventStart) : null;
  if (sparring) problems.push(sparring);
  if (clubKnown === false) problems.push(NO_ATHLETE_CLUB);
  return problems;
}

export const NO_ATHLETE_CLUB = 'Не указан клуб спортсмена';

/**
 * Club(s) of an athlete — never the event's club (a federation tournament has none): clubs of the active groups
 * (group → hall → club), otherwise the club of the home hall; [] when neither is known.
 */
export function athleteClubIds(collections: Collections, athleteId: unknown): string[] {
  const fromGroups = [...new Set(athleteGroups(collections, athleteId).map(place => asText(place.club?.id ?? place.point?.clubId ?? place.group.clubId)).filter(Boolean))];
  if (fromGroups.length) return fromGroups;
  const athlete = (collections.athletes || []).find(row => sameId(row.id, athleteId));
  const homePointId = athlete?.homePointId ?? athlete?.home_point_id;
  if (homePointId == null || homePointId === '') return [];
  const point = (collections.points || []).find(row => sameId(row.id, homePointId));
  const clubId = asText(point?.clubId ?? point?.club_id);
  return clubId ? [clubId] : [];
}

/** Problems of one application row from the phone's data (same rules as the server's draw-sheet check, club included). */
export function entryRowProblems(collections: EntryCollections, entry: Entity, today: Date = new Date()): string[] {
  const athleteId = entry.athleteId ?? entry.athlete_id;
  const athlete = (collections.athletes || []).find(row => sameId(row.id, athleteId));
  const event = (collections.events || []).find(row => sameId(row.id, entry.eventId ?? entry.event_id));
  return entryProblems(athlete, athlete ? currentGrade(collections, athlete.id) : '', entryDisciplines(collections, entry.id), today, athlete ? athleteClubIds(collections, athleteId).length > 0 : undefined,
    asText(event?.startsOn ?? event?.starts_on).slice(0, 10) || undefined);
}

// ---- weight categories ----
export type WeightOption = { value: string; categoryId: string | number | null; limit: number | null; over: boolean };
/** «-42 кг» / «до 42» / «42» → limit 42; «+65» / «свыше 65» → over 65; null limit when there is no number. */
export function parseWeightCategory(value: string): { limit: number | null; over: boolean } {
  const text = value.trim().toLowerCase();
  const match = /(\d+(?:[.,]\d+)?)/.exec(text);
  const limit = match ? Number(match[1].replace(',', '.')) : null;
  return { limit, over: /^\+|свыше|св\.|более|больше/.test(text) };
}
/**
 * Distinct sparring weight categories of the event (tkd_event_categories.weight_category), lightest first.
 * `fits` (migration 040): only the categories for this athlete's sex and age (categoryRules.categoryFits).
 */
export function weightOptions(collections: Collections, eventId: unknown, fits?: (category: Entity) => boolean): WeightOption[] {
  const seen = new Set<string>();
  const options: WeightOption[] = [];
  for (const row of collections.eventCategories || []) {
    if (!sameId(row.eventId ?? row.event_id, eventId) || asText(row.discipline) !== 'sparring') continue;
    if (fits && !fits(row)) continue;
    const value = field(row, 'weightCategory');
    if (!value || seen.has(value)) continue;
    seen.add(value);
    options.push({ value, categoryId: row.id ?? null, ...parseWeightCategory(value) });
  }
  return options.sort((a, b) => (a.limit ?? Infinity) - (b.limit ?? Infinity) || Number(a.over) - Number(b.over));
}
/** The category for the athlete's last weight: the lightest «до» limit not below it, otherwise the open «+» one; '' when unknown. */
export function suggestWeightCategory(weightKg: number | null, options: readonly WeightOption[]): string {
  if (weightKg === null || !options.length) return '';
  const upper = options.filter(o => !o.over && o.limit !== null && weightKg <= o.limit).sort((a, b) => a.limit! - b.limit!)[0];
  if (upper) return upper.value;
  const open = options.filter(o => o.over && o.limit !== null && weightKg > o.limit).sort((a, b) => b.limit! - a.limit!)[0];
  return open ? open.value : '';
}
export function suggestForAthlete(athlete: Entity | undefined, options: readonly WeightOption[]): string {
  return athlete ? suggestWeightCategory(weightOf(athlete), options) : '';
}

// ---- deadline ----
/** Federation time is Moscow (UTC+3, no daylight saving): the calendar day «today» for tournament rules. */
export const federationDay = (now: Date = new Date()) => new Date(now.getTime() + 3 * 3600 * 1000).toISOString().slice(0, 10);

/** True after the event's registration deadline (ISO instant; a plain YYYY-MM-DD is the end of that day in Moscow). */
export function deadlinePassed(event: Entity | undefined, now: Date = new Date()): boolean {
  const deadline = field(event, 'registrationDeadline');
  if (!deadline) return false;
  const at = new Date(/^\d{4}-\d{2}-\d{2}$/.test(deadline) ? `${deadline}T23:59:59.999+03:00` : deadline).getTime();
  return Number.isFinite(at) && at < now.getTime();
}
export function canEditApplication(role: Role | string, event: Entity | undefined, now: Date = new Date()): boolean {
  return role === 'federation_admin' || !deadlinePassed(event, now);
}
/** `event.entry.disciplines.set` is refused for such an athlete until the tournament starts (from the first day it is allowed: history, results). */
export function disciplinesBlockReason(athlete: Entity | undefined, event: Entity | undefined, now: Date = new Date()): string | null {
  const reason = entryBlockReason(athlete);
  const start = /^\d{4}-\d{2}-\d{2}/.exec(asText(event?.startsOn ?? event?.starts_on))?.[0];
  return reason && start && federationDay(now) < start ? reason : null;
}
export const isLocalId = (value: unknown) => asText(value).startsWith('local:');

// ---- command ----
export type EntryForm = { disciplines: DisciplineCode[]; weightCategory: string; judge: boolean };
export function entryFormOf(collections: EntryCollections, entry: Entity): EntryForm {
  const rows = entryDisciplines(collections, entry.id);
  return { disciplines: rows.map(r => r.discipline), weightCategory: rows.find(r => r.discipline === 'sparring')?.weightCategory || '', judge: entry.judge === true };
}
/** `event.entry.disciplines.set` for the outbox (entity = the entry, so its version travels as baseVersion). */
export function buildDisciplinesSet(entry: Entity, form: EntryForm, context: { role: Role | string; event?: Entity; options?: readonly WeightOption[]; now?: Date; athlete?: Entity;
  /** 0.8.x the athlete's current grade and the disciplines the entry has on the server (масоги admission). */ grade?: string; current?: readonly string[] }): CommandDraft {
  if (isLocalId(entry.id)) return { ok: false, error: 'Заявка ещё не отправлена на сервер. Обновите данные и попробуйте снова.' };
  if (isEventArchived(context.event)) return { ok: false, error: EVENT_ARCHIVED_TEXT };
  const blocked = disciplinesBlockReason(context.athlete, context.event, context.now);
  if (blocked) return { ok: false, error: blocked };
  if (!canEditApplication(context.role, context.event, context.now)) return { ok: false, error: 'Срок подачи заявок истёк. Изменить заявку может только администратор федерации.' };
  const weight = form.weightCategory.trim();
  const sparring = form.disciplines.includes('sparring');
  if (sparring && !weight) return { ok: false, error: 'Для масоги укажите весовую категорию.' };
  // 0.8.2: the server refuses more than 32 characters (TKDsite services/events.js), so the outbox must not take them.
  if (weight.length > 32) return { ok: false, error: 'Весовая категория слишком длинная.' };
  // 0.8.x ITF admission to масоги, checked when it is added (as the server does); an entry that has it keeps it.
  const start = asText(context.event?.startsOn ?? context.event?.starts_on).slice(0, 10);
  if (sparring && start && context.athlete && !(context.current || []).includes('sparring')) {
    const refusal = sparringRefusal(field(context.athlete, 'birthDate'), context.grade ?? '', start);
    if (refusal) return { ok: false, error: `${refusal}.` };
  }
  const category = (context.options || []).find(o => o.value === weight);
  const disciplines = DISCIPLINES.filter(code => form.disciplines.includes(code)).map(discipline => discipline === 'sparring'
    ? { discipline, weightCategory: weight, ...(category?.categoryId != null && !isLocalId(category.categoryId) ? { categoryId: category.categoryId } : {}) }
    : { discipline });
  return { ok: true, type: 'event.entry.disciplines.set', payload: { entryId: entry.id, disciplines, judge: form.judge }, entity: entry };
}

/**
 * «Убрать из заявки» (0.8.4): `event.entry.withdraw` { entryId } with the entry's version (status → 'withdrawn').
 * Coaches and leaders until the deadline, the administrator always; never once the entry has results (the server
 * refuses it too). Adding the athlete again with event.entry.create brings the entry back.
 */
export function buildEntryWithdraw(collections: Collections, entry: Entity, context: { role: Role | string; event?: Entity; now?: Date }): CommandDraft {
  if (asText(entry.status) === 'withdrawn') return { ok: false, error: 'Спортсмен уже снят с заявки.' };
  if (isLocalId(entry.id)) return { ok: false, error: 'Заявка ещё не отправлена на сервер. Обновите данные при интернете и попробуйте снова.' };
  if (isEventArchived(context.event)) return { ok: false, error: EVENT_ARCHIVED_TEXT };
  if (!canEditApplication(context.role, context.event, context.now)) return { ok: false, error: 'Срок подачи заявок истёк. Убрать спортсмена из заявки может только администратор федерации.' };
  if ((collections.performances || []).some(row => sameId(row.entryId ?? row.entry_id, entry.id))) {
    return { ok: false, error: 'У спортсмена уже есть результаты на этом турнире. Сначала отмените их в «Результатах».' };
  }
  return { ok: true, type: 'event.entry.withdraw', payload: { entryId: entry.id }, entity: entry };
}

/**
 * «Родитель подтвердил» (0.9.1): the coach / leader / administrator confirms for a parent who has not answered:
 * `event.entry.guardianConfirm` { entryId } with the entry's version. Only from 'invited' (the server refuses the rest).
 * Tournament → guardian_confirmed; camp → confirmed or waitlisted by the seats, decided on the server.
 */
export function buildGuardianConfirm(entry: Entity, context: { event?: Entity }): CommandDraft {
  if (isLocalId(entry.id)) return { ok: false, error: 'Заявка ещё не отправлена на сервер. Обновите данные при интернете и попробуйте снова.' };
  if (isEventArchived(context.event)) return { ok: false, error: EVENT_ARCHIVED_TEXT };
  const status = asText(entry.status);
  if (status === 'guardian_declined' || status === 'declined') return { ok: false, error: 'Родитель отказался от участия: подтвердить за него нельзя.' };
  if (status !== 'invited') return { ok: false, error: 'Подтвердить за родителя можно только заявку, которая ждёт его ответа.' };
  return { ok: true, type: 'event.entry.guardianConfirm', payload: { entryId: entry.id }, entity: entry };
}

// ---- server check (GET /api/mobile/events/:eventId/draw-sheet/check) ----
export type DrawSheetCheckRow = { entryId: string; athleteId: string; fullName: string; problems: string[] };
/** `eventProblems`: header problems of the sheet (venue, region, too many rows); optional in the contract. */
export type DrawSheetCheck = { rows: DrawSheetCheckRow[]; ok: number; total: number; eventProblems: string[] };
/** Accepts camelCase (contract) and snake_case keys. */
export function normalizeDrawSheetCheck(raw: unknown): DrawSheetCheck {
  const outer = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  // The server answers `{ success, data: {...} }`; an older shape had the fields at the top.
  const body = (outer.data && typeof outer.data === 'object' && !Array.isArray(outer.data) ? outer.data : outer) as Record<string, unknown>;
  const rows = (Array.isArray(body.rows) ? body.rows : []).map(item => {
    const row = (item || {}) as Record<string, unknown>;
    return {
      entryId: asText(row.entryId ?? row.entry_id), athleteId: asText(row.athleteId ?? row.athlete_id), fullName: asText(row.fullName ?? row.full_name),
      problems: Array.isArray(row.problems) ? row.problems.map(asText).filter(Boolean) : [],
    };
  });
  const ok = Number(body.ok); const total = Number(body.total);
  const eventProblems = Array.isArray(body.eventProblems ?? body.event_problems) ? (body.eventProblems ?? body.event_problems) as unknown[] : [];
  return {
    rows, ok: Number.isFinite(ok) ? ok : rows.filter(r => !r.problems.length).length, total: Number.isFinite(total) ? total : rows.length,
    eventProblems: eventProblems.map(asText).filter(Boolean),
  };
}
