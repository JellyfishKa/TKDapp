// «Отправить организатору» and «Образец организатора» (0.5.0): pure rules, unit-tested (no React Native imports).
import { athleteGroups, groupCoaches } from '../athletes/athleteStats';
import { Collections, Command, Entity, asText, entityName, sameId } from '../types';
import { applicationEntries } from './entryRules';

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

/** Club of every athlete in the application (by active groups, the same scope as the server's clubId filter). */
export function athleteClubIds(collections: Collections, athleteId: unknown): string[] {
  return [...new Set(athleteGroups(collections, athleteId).map(place => asText(place.club?.id ?? place.point?.clubId ?? place.group.clubId)).filter(Boolean))];
}

/** Clubs that have athletes in this event's application; more than one means the sender picks a club. */
export function applicationClubs(collections: Collections, eventId: unknown): ClubChoice[] {
  const ids = new Set<string>();
  for (const entry of applicationEntries(collections, eventId)) for (const clubId of athleteClubIds(collections, entry.athleteId ?? entry.athlete_id)) ids.add(clubId);
  return [...ids].map(clubId => {
    const club = (collections.clubs || []).find(row => sameId(row.id, clubId));
    return { id: clubId, name: club ? entityName(club) : `Клуб № ${clubId}` };
  }).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

/** Entries and coach names of one club's part of the application (all entries when no club is chosen). */
export function clubApplication(collections: Collections, eventId: unknown, clubId: string | null): { count: number; coaches: string[] } {
  const entries = applicationEntries(collections, eventId).filter(entry => clubId === null || athleteClubIds(collections, entry.athleteId ?? entry.athlete_id).includes(clubId));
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

/** `event.application.sent` for the outbox (no entity: a journal record never conflicts with event edits). */
export function applicationSentCommand(input: { eventId: string | number; clubId: string | null; recipient: string; athletesCount: number; templateId?: unknown }): { type: 'event.application.sent'; payload: Record<string, unknown> } {
  const payload: Record<string, unknown> = { eventId: input.eventId, recipient: input.recipient.trim(), athletesCount: input.athletesCount };
  if (input.clubId !== null) payload.clubId = Number.isSafeInteger(Number(input.clubId)) ? Number(input.clubId) : input.clubId;
  if (input.templateId != null && input.templateId !== '') payload.templateId = input.templateId;
  return { type: 'event.application.sent', payload };
}

/** Projection of a queued `event.application.sent`: shown in the send history at once, marked «ждёт отправки». */
export function projectedSend(command: Command, localId: string, staffName: string | null): Entity {
  const { eventId, clubId, recipient, athletesCount, templateId } = command.payload;
  return { id: localId, eventId, clubId: clubId ?? null, recipient, athletesCount, templateId: templateId ?? null, staffName, sentAt: null, pendingSync: true };
}

// ---------- Send history ----------

const pad = (n: number) => String(n).padStart(2, '0');

/** «Отправлено 20.10 в 14:05 на org@mail.ru (Иванов)»; a queued record says it waits for the internet. */
export function sendHistoryLine(row: Entity, clubName?: string): string {
  const at = new Date(asText(row.sentAt));
  const when = row.sentAt != null && row.sentAt !== '' && !Number.isNaN(at.getTime()) ? ` ${pad(at.getDate())}.${pad(at.getMonth() + 1)} в ${pad(at.getHours())}:${pad(at.getMinutes())}` : '';
  const who = asText(row.staffName).trim();
  const tail = [clubName ? `клуб ${clubName}` : '', who].filter(Boolean).join(', ');
  return `Отправлено${when} на ${asText(row.recipient) || 'почту организатора'}${tail ? ` (${tail})` : ''}${row.pendingSync === true ? ' — отметка ждёт интернета' : ''}`;
}

/** Send records of one event, newest first (queued ones on top); from the `eventApplicationSends` collection or the event row. */
export function eventSends(collections: Collections, event: Entity | undefined): Entity[] {
  if (!event) return [];
  const own = Array.isArray(event.applicationSends) ? (event.applicationSends as Entity[]) : [];
  const rows = [...(collections.eventApplicationSends || []).filter(row => sameId(row.eventId ?? row.event_id, event.id)), ...own];
  const seen = new Set<string>();
  return rows.filter(row => { const key = asText(row.id); if (seen.has(key)) return false; seen.add(key); return true; })
    .map((row): Entity => ({ ...row, sentAt: row.sentAt ?? row.sent_at ?? null, staffName: row.staffName ?? row.staff_name ?? null, clubId: row.clubId ?? row.club_id ?? null, athletesCount: row.athletesCount ?? row.athletes_count }))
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
  sportRank: 'спорт. квалификация', rank: 'спорт. квалификация', techGrade: 'техн. квалификация (гып)', grade: 'техн. квалификация (гып)', gup: 'техн. квалификация (гып)',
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
