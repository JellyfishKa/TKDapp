// «Отправить организатору» and «Образец организатора» (0.5.0): pure rules, unit-tested (no React Native imports).
import { athleteGroups, groupCoaches } from '../athletes/athleteStats';
import { Collections, Command, Entity, asText, entityName, sameId } from '../types';
import { EntryCollections, athleteClubIds, entryRowProblems, sheetEntries } from './entryRules';

export { athleteClubIds };

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** Some Android file managers report an .xlsx as a generic binary or zip; the extension decides then. */
export const TEMPLATE_MIME_TYPES: readonly string[] = [XLSX_MIME, 'application/octet-stream', 'application/zip'];
export const TEMPLATE_MAX_BYTES = 5 * 1024 * 1024;

const EMAIL = /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/;

// ---------- Organizer e-mail fields of the event form ----------

export function isEmail(value: string): boolean { return EMAIL.test(value.trim()); }

/** Copy recipients: one or more addresses separated by commas, semicolons or spaces. */
export function splitEmails(value: unknown): string[] {
  return asText(value).split(/[,;\s]+/).map(item => item.trim()).filter(Boolean);
}

export type OrganizerEmailCheck = { ok: true; organizerEmail: string | null; organizerEmailCc: string | null } | { ok: false; emailError?: string; ccError?: string };

/** «Почта организатора» (one address) and «Копия» (up to 5): empty means «не указана». */
export function checkOrganizerEmails(email: string, cc: string): OrganizerEmailCheck {
  const to = email.trim();
  const copies = splitEmails(cc);
  const emailError = to && !isEmail(to) ? 'Проверьте адрес: он пишется как name@example.ru.' : undefined;
  const bad = copies.filter(item => !isEmail(item));
  const ccError = bad.length ? `Проверьте адрес: ${bad.join(', ')}` : copies.length > 5 ? 'Не больше 5 адресов в копии.' : !to && copies.length ? 'Сначала укажите основную почту организатора.' : undefined;
  if (emailError || ccError) return { ok: false, emailError, ccError };
  return { ok: true, organizerEmail: to || null, organizerEmailCc: copies.length ? copies.join(', ') : null };
}

// ---------- Which club's application is sent ----------

export type ClubChoice = { id: string; name: string };

/** Clubs that have athletes in this event's application; more than one means the sender picks a club. */
export function applicationClubs(collections: Collections, eventId: unknown): ClubChoice[] {
  const ids = new Set<string>();
  for (const entry of sheetEntries(collections, eventId)) for (const clubId of athleteClubIds(collections, entry.athleteId ?? entry.athlete_id)) ids.add(clubId);
  return [...ids].map(clubId => {
    const club = (collections.clubs || []).find(row => sameId(row.id, clubId));
    return { id: clubId, name: club ? entityName(club) : `Клуб № ${clubId}` };
  }).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

/** Entries and coach names of one club's part of the application (all entries when no club is chosen). */
export function clubApplication(collections: Collections, eventId: unknown, clubId: string | null): { count: number; coaches: string[] } {
  const entries = sheetEntries(collections, eventId).filter(entry => clubId === null || athleteClubIds(collections, entry.athleteId ?? entry.athlete_id).includes(clubId));
  const coaches = new Set<string>();
  for (const entry of entries) {
    for (const place of athleteGroups(collections, entry.athleteId ?? entry.athlete_id)) {
      if (clubId !== null && asText(place.club?.id ?? place.point?.clubId) !== clubId) continue;
      for (const name of groupCoaches(collections, place.group.id)) coaches.add(name);
    }
  }
  return { count: entries.length, coaches: [...coaches].sort((a, b) => a.localeCompare(b, 'ru')) };
}

// ---------- The letter ----------

export type MailInput = {
  eventTitle: string; eventDate?: string; clubName: string; coaches: string[]; athletesCount: number;
  sender: { name: string; phone?: string; email?: string };
  organizerEmail: string; organizerEmailCc?: string | null;
};
export type MailPayload = { recipients: string[]; ccRecipients: string[]; subject: string; body: string };

/** Russian plural: 1 спортсмен, 2 спортсмена, 5 спортсменов. */
export function athletesWord(count: number): string {
  const n = Math.abs(count) % 100, d = n % 10;
  return n > 10 && n < 20 ? 'спортсменов' : d === 1 ? 'спортсмен' : d >= 2 && d <= 4 ? 'спортсмена' : 'спортсменов';
}

/** Letter for MailComposer (without the attachment): «Заявка на <турнир> — <клуб>». */
export function buildApplicationMail(input: MailInput): MailPayload {
  const title = input.eventTitle.trim() || 'турнир';
  const club = input.clubName.trim();
  const contact = [input.sender.name.trim(), input.sender.phone?.trim() ? `тел. ${input.sender.phone.trim()}` : '', input.sender.email?.trim() || ''].filter(Boolean).join(', ');
  const lines: Array<string | null> = [
    'Здравствуйте!',
    '',
    `Направляем заявку на ${title}${input.eventDate ? ` (${input.eventDate})` : ''}.`,
    club ? `Клуб: ${club}` : null,
    input.coaches.length ? `${input.coaches.length > 1 ? 'Тренеры' : 'Тренер'}: ${input.coaches.join(', ')}` : null,
    `В заявке: ${input.athletesCount} ${athletesWord(input.athletesCount)}`,
    '',
    'Лист жеребьёвки — во вложении (файл Excel).',
    contact ? '' : null,
    contact ? `Контакт: ${contact}` : null,
  ];
  return {
    recipients: [input.organizerEmail.trim()],
    ccRecipients: splitEmails(input.organizerEmailCc).filter(item => item.toLowerCase() !== input.organizerEmail.trim().toLowerCase()),
    subject: club ? `Заявка на ${title} — ${club}` : `Заявка на ${title}`,
    body: lines.filter((line): line is string => line !== null).join('\n'),
  };
}

/**
 * mailto: link for the web build (RFC 6068): recipients, copy, subject and text; the file is attached by hand.
 * Line breaks become CRLF, as mail programs expect.
 */
export function mailtoUrl(mail: MailPayload): string {
  const encode = (value: string) => encodeURIComponent(value).replace(/%40/g, '@');
  const query = [
    mail.ccRecipients.length ? `cc=${mail.ccRecipients.map(encode).join(',')}` : '',
    `subject=${encode(mail.subject)}`,
    `body=${encode(mail.body.replace(/\r?\n/g, '\r\n'))}`,
  ].filter(Boolean).join('&');
  return `mailto:${mail.recipients.map(encode).join(',')}?${query}`;
}

// ---------- What MailComposer's answer means ----------

export type MailOutcome = 'sent' | 'ask' | 'saved' | 'cancelled';

/**
 * iOS reports SENT / SAVED / CANCELLED reliably. Android starts the mail app with an intent and cannot know what
 * happened: it answers UNDETERMINED (or whatever the mail app returned), so the person is asked «Письмо отправлено?».
 */
export function mailOutcome(status: unknown, platform: string): MailOutcome {
  const value = asText(status).toLowerCase();
  if (value === 'sent') return 'sent';
  if (platform === 'android') return 'ask';
  if (value === 'saved') return 'saved';
  if (value === 'cancelled') return 'cancelled';
  return 'ask';
}

export type SendScope = 'club' | 'federation';

/**
 * `event.application.sent` for the outbox (no entity: a journal record never conflicts with event edits).
 * scope 'federation' (0.6.0, administrator) = the combined application of all clubs: no clubId.
 */
export function applicationSentCommand(input: { eventId: string | number; clubId: string | null; recipient: string; athletesCount: number; templateId?: unknown; scope?: SendScope }): { type: 'event.application.sent'; payload: Record<string, unknown> } {
  const payload: Record<string, unknown> = { eventId: input.eventId, recipient: input.recipient.trim(), athletesCount: input.athletesCount };
  if (input.scope === 'federation') payload.scope = 'federation';
  else if (input.clubId !== null) payload.clubId = Number.isSafeInteger(Number(input.clubId)) ? Number(input.clubId) : input.clubId;
  if (input.templateId != null && input.templateId !== '') payload.templateId = input.templateId;
  return { type: 'event.application.sent', payload };
}

/** Projection of a queued `event.application.sent`: shown in the send history at once, marked «ждёт отправки». */
export function projectedSend(command: Command, localId: string, staffName: string | null): Entity {
  const { eventId, clubId, recipient, athletesCount, templateId } = command.payload;
  const scope: SendScope = command.payload.scope === 'federation' ? 'federation' : 'club';
  return { id: localId, eventId, clubId: clubId ?? null, scope, recipient, athletesCount, templateId: templateId ?? null, staffName, sentAt: null, pendingSync: true };
}

// ---------- Combined federation application (0.6.0) ----------

/** Row key for athletes without a club (no active group, no home hall; testID federation-club-row-none). */
export const NO_CLUB = 'none';
const NO_CLUB_NAME = 'Без клуба (нет группы и домашнего зала)';

export type ClubSummary = { clubId: string; name: string; athletes: number; ready: number; problems: number; lastChangeAt: string };
export type ApplicationSummary = { total: number; clubs: ClubSummary[] };

const changedAt = (row: Entity) => asText(row.updatedAt ?? row.updated_at ?? row.createdAt ?? row.created_at);
const sortClubs = (clubs: ClubSummary[]) => clubs.sort((a, b) => Number(a.clubId === NO_CLUB) - Number(b.clubId === NO_CLUB) || a.name.localeCompare(b.name, 'ru'));
const counted = (value: unknown) => { const n = Number(value); return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0; };

/**
 * Per-club breakdown of the event's application from the phone's data: club by the athlete's active groups (the
 * server's clubId filter), «готово» = no problem by the draw-sheet rules. `total` counts each entry once, even when
 * the athlete trains in two clubs.
 */
export function federationSummary(collections: EntryCollections, eventId: unknown, today: Date = new Date()): ApplicationSummary {
  const byClub = new Map<string, ClubSummary>();
  const entries = sheetEntries(collections, eventId);
  for (const entry of entries) {
    const athleteId = entry.athleteId ?? entry.athlete_id;
    const problems = entryRowProblems(collections, entry, today);
    const clubIds = athleteClubIds(collections, athleteId);
    for (const clubId of clubIds.length ? clubIds : [NO_CLUB]) {
      const club = clubId === NO_CLUB ? undefined : (collections.clubs || []).find(row => sameId(row.id, clubId));
      const line = byClub.get(clubId) || { clubId, name: clubId === NO_CLUB ? NO_CLUB_NAME : club ? entityName(club) : `Клуб № ${clubId}`, athletes: 0, ready: 0, problems: 0, lastChangeAt: '' };
      line.athletes += 1;
      if (problems.length) line.problems += 1; else line.ready += 1;
      const at = changedAt(entry);
      if (at > line.lastChangeAt) line.lastChangeAt = at;
      byClub.set(clubId, line);
    }
  }
  return { total: entries.length, clubs: sortClubs([...byClub.values()]) };
}

/** GET /events/:id/application-summary → ApplicationSummary (camelCase or snake_case, bare or under `data`); null when unusable. */
export function normalizeApplicationSummary(raw: unknown): ApplicationSummary | null {
  const body = (raw && typeof raw === 'object' ? raw : null) as Record<string, unknown> | null;
  const source = (body?.data && typeof body.data === 'object' ? body.data : body) as Record<string, unknown> | null;
  if (!source || !Array.isArray(source.clubs)) return null;
  const clubs = (source.clubs as unknown[]).map(item => {
    const row = (item || {}) as Record<string, unknown>;
    const clubId = asText(row.clubId ?? row.club_id) || NO_CLUB;
    const athletes = counted(row.athletes ?? row.athletesCount ?? row.athletes_count);
    const ready = Math.min(athletes, counted(row.ready));
    const problems = row.problems == null ? athletes - ready : counted(row.problems);
    const name = asText(row.name ?? row.clubName ?? row.club_name) || (clubId === NO_CLUB ? NO_CLUB_NAME : `Клуб № ${clubId}`);
    return { clubId, name, athletes, ready, problems, lastChangeAt: asText(row.lastChangeAt ?? row.last_change_at) };
  });
  const total = source.total == null ? clubs.reduce((sum, club) => sum + club.athletes, 0) : counted(source.total);
  return { total, clubs: sortClubs(clubs) };
}

/** Genitive after «из»: из 1 клуба, из 2 клубов, из 21 клуба. */
export function clubsWordGenitive(value: number): string {
  const n = Math.abs(value) % 100, d = n % 10;
  return d === 1 && n !== 11 ? 'клуба' : 'клубов';
}

/** «Всего в заявке: N спортсменов из K клубов» (the no-club row is not a club). */
export function federationTotalLine(summary: ApplicationSummary): string {
  const clubs = summary.clubs.filter(club => club.clubId !== NO_CLUB && club.athletes > 0).length;
  return `Всего в заявке: ${summary.total} ${athletesWord(summary.total)} из ${clubs} ${clubsWordGenitive(clubs)}`;
}

export type FederationMailInput = {
  eventTitle: string; eventDate?: string; federationName: string; clubs: Array<{ name: string; athletes: number }>; total: number;
  sender: { name: string; phone?: string; email?: string };
  organizerEmail: string; organizerEmailCc?: string | null;
};

/** Combined letter (without the attachment): subject «Заявка <федерация> на <турнир>», body lists clubs and counts. */
export function buildFederationMail(input: FederationMailInput): MailPayload {
  const title = input.eventTitle.trim() || 'турнир';
  const federation = input.federationName.trim();
  const contact = [input.sender.name.trim(), input.sender.phone?.trim() ? `тел. ${input.sender.phone.trim()}` : '', input.sender.email?.trim() || ''].filter(Boolean).join(', ');
  const clubs = input.clubs.filter(club => club.athletes > 0);
  const lines: Array<string | null> = [
    'Здравствуйте!',
    '',
    `Направляем общую заявку${federation ? ` ${federation}` : ''} на ${title}${input.eventDate ? ` (${input.eventDate})` : ''}.`,
    clubs.length ? '' : null,
    clubs.length ? 'Клубы:' : null,
    ...clubs.map(club => `— ${club.name.trim()}: ${club.athletes} ${athletesWord(club.athletes)}`),
    '',
    `Всего в заявке: ${input.total} ${athletesWord(input.total)}`,
    '',
    'Лист жеребьёвки — во вложении (файл Excel).',
    contact ? '' : null,
    contact ? `Контакт: ${contact}` : null,
  ];
  return {
    recipients: [input.organizerEmail.trim()],
    ccRecipients: splitEmails(input.organizerEmailCc).filter(item => item.toLowerCase() !== input.organizerEmail.trim().toLowerCase()),
    subject: federation ? `Заявка ${federation} на ${title}` : `Заявка на ${title}`,
    body: lines.filter((line): line is string => line !== null).join('\n'),
  };
}

/** Entries of one row of the federation breakdown (ApplicationScreen's club filter); NO_CLUB = athletes outside any active group. */
export function inClubRow(collections: Collections, athleteId: unknown, clubId: string): boolean {
  const clubs = athleteClubIds(collections, athleteId);
  return clubId === NO_CLUB ? clubs.length === 0 : clubs.includes(clubId);
}

// ---------- Send history ----------

const pad = (n: number) => String(n).padStart(2, '0');

/** Federation-level (combined) send record: scope 'federation' from the server or the queued command. */
export const isFederationSend = (row: Entity) => asText(row.scope) === 'federation';

/**
 * «Отправлено 20.10 в 14:05 на org@mail.ru (Иванов)»; a queued record says it waits for the internet.
 * A federation-level send reads «Общая заявка отправлена … , N спортсменов».
 */
export function sendHistoryLine(row: Entity, clubName?: string): string {
  const at = new Date(asText(row.sentAt));
  const when = row.sentAt != null && row.sentAt !== '' && !Number.isNaN(at.getTime()) ? ` ${pad(at.getDate())}.${pad(at.getMonth() + 1)} в ${pad(at.getHours())}:${pad(at.getMinutes())}` : '';
  const who = asText(row.staffName).trim();
  const tail = [clubName ? `клуб ${clubName}` : '', who].filter(Boolean).join(', ');
  const federation = isFederationSend(row);
  const athletes = Number(row.athletesCount);
  const count = federation && row.athletesCount != null && row.athletesCount !== '' && Number.isFinite(athletes) ? `, ${athletes} ${athletesWord(athletes)}` : '';
  return `${federation ? 'Общая заявка отправлена' : 'Отправлено'}${when} на ${asText(row.recipient) || 'почту организатора'}${count}${tail ? ` (${tail})` : ''}${row.pendingSync === true ? ' — отметка ждёт интернета' : ''}`;
}

/** Send records of one event, newest first (queued ones on top); from the `eventApplicationSends` collection or the event row. */
export function eventSends(collections: Collections, event: Entity | undefined): Entity[] {
  if (!event) return [];
  const own = Array.isArray(event.applicationSends) ? (event.applicationSends as Entity[]) : [];
  const rows = [...(collections.eventApplicationSends || []).filter(row => sameId(row.eventId ?? row.event_id, event.id)), ...own];
  const seen = new Set<string>();
  return rows.filter(row => { const key = asText(row.id); if (seen.has(key)) return false; seen.add(key); return true; })
    .map((row): Entity => ({ ...row, sentAt: row.sentAt ?? row.sent_at ?? null, staffName: row.staffName ?? row.staff_name ?? null, clubId: row.clubId ?? row.club_id ?? null, athletesCount: row.athletesCount ?? row.athletes_count, scope: asText(row.scope) === 'federation' ? 'federation' : 'club' }))
    .sort((a, b) => Number(b.pendingSync === true) - Number(a.pendingSync === true) || asText(b.sentAt).localeCompare(asText(a.sentAt)));
}

// ---------- Organizer's template ----------

export type PickedFile = { name?: string | null; size?: number | null; mimeType?: string | null };

/** Bytes of a base64 string (without data: prefix). */
export function base64Bytes(base64: string): number {
  const clean = base64.replace(/\s/g, '');
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor(clean.length * 3 / 4) - padding);
}

/** Only .xlsx up to 5 MB; returns the reason to show or null. */
export function templateFileProblem(file: PickedFile): string | null {
  const name = asText(file.name).trim();
  if (!/\.xlsx$/i.test(name)) return 'Нужен файл Excel в формате .xlsx. Старый формат .xls сохраните в Excel как «Книга Excel (.xlsx)».';
  const mime = asText(file.mimeType).trim().toLowerCase();
  if (mime && !TEMPLATE_MIME_TYPES.includes(mime)) return 'Нужен файл Excel в формате .xlsx.';
  if (typeof file.size === 'number' && file.size <= 0) return 'Файл пустой.';
  if (typeof file.size === 'number' && file.size > TEMPLATE_MAX_BYTES) return `Файл больше 5 МБ (${(file.size / 1024 / 1024).toFixed(1)} МБ). Удалите из образца лишние листы и картинки.`;
  return null;
}

export type MappingReport = { found: string[]; missing: string[] };
export type TemplateInfo = { id: unknown; filename: string; uploadedAt: string; uploadedBy: string; active: boolean; mapping: MappingReport };

/** Column names of the server's mapping report (key → wording of the official sheet); unknown keys stay as sent. */
const COLUMN_LABELS: Record<string, string> = {
  number: '№', index: '№', passport: '№ паспорта', passportNumber: '№ паспорта', fio: 'ФИО', fullName: 'ФИО', name: 'ФИО',
  sex: 'пол', gender: 'пол', birthDate: 'дата рождения', birthdate: 'дата рождения', dateOfBirth: 'дата рождения',
  sportRank: 'спорт. квалификация', rank: 'спорт. квалификация', techGrade: 'техн. квалификация (гуп)', grade: 'техн. квалификация (гуп)', gup: 'техн. квалификация (гуп)',
  weightCategory: 'весовая категория', weight: 'весовая категория', sparring: 'масоги', masogi: 'масоги', tul: 'туль', pattern: 'туль',
  power: 'сила', powerBreaking: 'сила', special: 'спец. техника', specialTechnique: 'спец. техника',
  department: 'ведомство', club: 'клуб', coach: 'тренер', region: 'регион', competition: 'название соревнований', venue: 'место проведения', date: 'дата проведения',
};

function columnLabel(item: unknown): string {
  if (item && typeof item === 'object') {
    const row = item as Record<string, unknown>;
    const text = asText(row.label ?? row.title ?? row.header ?? row.name ?? row.key).trim();
    return COLUMN_LABELS[text] || text;
  }
  const text = asText(item).trim();
  return COLUMN_LABELS[text] || text;
}

const list = (value: unknown): string[] => Array.isArray(value) ? [...new Set(value.map(columnLabel).filter(Boolean))] : [];

/** The report may come bare ({found, missing}) or wrapped ({mapping}, {report}, {template: {mapping}}). */
export function normalizeMappingReport(raw: unknown): MappingReport {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const nested = [source, source.mapping, source.report, source.mappingReport, source.mapping_report, (source.template as Record<string, unknown> | undefined)?.mapping]
    .find(item => item && typeof item === 'object' && ('found' in (item as object) || 'missing' in (item as object))) as Record<string, unknown> | undefined;
  return { found: list(nested?.found), missing: list(nested?.missing) };
}

/** «Найдено: ФИО, дата рождения…» / «Не найдено: …» lines for the screen. */
export function formatMappingReport(report: MappingReport): { found: string; missing: string; complete: boolean } {
  return {
    found: report.found.length ? `Найдено: ${report.found.join(', ')}` : 'Найдено: ничего — проверьте, что в файле есть строка заголовков таблицы спортсменов.',
    missing: report.missing.length ? `Не найдено: ${report.missing.join(', ')}. Эти колонки останутся пустыми.` : '',
    complete: report.missing.length === 0,
  };
}

/**
 * Uploaded organizer template of the event: the `eventDrawTemplates` snapshot row (row id = event id, `templateId` =
 * the template), or a field on the event row (a few spellings tolerated); null = built-in sheet.
 */
export function templateInfo(event: Entity | undefined, collections?: Collections): TemplateInfo | null {
  if (!event) return null;
  const fromCollection = (collections?.eventDrawTemplates || []).find(row => sameId(row.eventId ?? row.event_id ?? row.id, event.id));
  const raw = (fromCollection ?? event.drawTemplate ?? event.draw_template ?? event.drawSheetTemplate ?? event.draw_sheet_template) as Record<string, unknown> | null | undefined;
  if (!raw || typeof raw !== 'object') return null;
  const active = raw.active !== false;
  if (!active) return null;
  return {
    id: raw.templateId ?? raw.template_id ?? (fromCollection ? null : raw.id) ?? null,
    filename: asText(raw.filename ?? raw.fileName ?? raw.name) || 'образец.xlsx',
    uploadedAt: asText(raw.uploadedAt ?? raw.uploaded_at ?? raw.createdAt ?? raw.created_at),
    uploadedBy: asText(raw.uploadedByName ?? raw.uploaded_by_name ?? raw.uploaderName ?? raw.staffName).trim(),
    active,
    mapping: normalizeMappingReport(raw),
  };
}

/** Note under «Скачать лист жеребьёвки»: which template the server fills. */
export function templateNote(info: TemplateInfo | null): string {
  return info ? `Лист заполняется по образцу организатора: ${info.filename}.` : 'Лист заполняется по стандартному образцу федерации.';
}
