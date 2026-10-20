import { describe, expect, it } from 'vitest';
import { projectPending } from '../offlineQueue';
import { commandLabel } from '../screens/model';
import type { Collections, Staff } from '../types';
import {
  NO_CLUB, TEMPLATE_MAX_BYTES, XLSX_MIME, applicationClubs, applicationSentCommand, athletesWord, base64Bytes, buildApplicationMail, buildFederationMail, checkOrganizerEmails, clubApplication,
  clubsWordGenitive, eventSends, federationSummary, federationTotalLine, formatMappingReport, inClubRow, isFederationSend, mailOutcome, normalizeApplicationSummary, normalizeMappingReport,
  sendHistoryLine, templateFileProblem, templateInfo, templateNote,
} from './sendRules';

const leader: Staff = { id: 3, fullName: 'Иванов Иван', role: 'club_leader', groupIds: [] };
const collections: Collections = {
  clubs: [{ id: 1, name: 'Сокол' }, { id: 2, name: 'Барс' }],
  points: [{ id: 10, clubId: 1, name: 'Зал 1' }, { id: 20, clubId: 2, name: 'Зал 2' }],
  groups: [{ id: 100, pointId: 10, name: 'Младшие' }, { id: 200, pointId: 20, name: 'Старшие' }],
  memberships: [{ id: '100:5', groupId: 100, athleteId: 5, active: true }, { id: '100:6', groupId: 100, athleteId: 6, active: true }, { id: '200:7', groupId: 200, athleteId: 7, active: true }],
  athletes: [{ id: 5, fullName: 'А' }, { id: 6, fullName: 'Б' }, { id: 7, fullName: 'В' }],
  staffGrants: [{ id: '8:100', staffId: 8, groupId: 100, staffName: 'Петров П.' }, { id: '9:200', staffId: 9, groupId: 200, staffName: 'Сидоров С.' }],
  events: [{ id: 7, title: 'Кубок Мордовии', type: 'competition' }],
  eventEntries: [
    { id: 15, eventId: 7, athleteId: 5, status: 'verified' }, { id: 16, eventId: 7, athleteId: 6, status: 'verified' },
    { id: 17, eventId: 7, athleteId: 7, status: 'verified' }, { id: 18, eventId: 7, athleteId: 7, status: 'withdrawn' },
  ],
};

describe('organizer e-mail fields', () => {
  it('accepts one address and a list of copies, normalized', () => {
    expect(checkOrganizerEmails(' org@mail.ru ', 'a@b.ru; c@d.ru  e@f.ru')).toEqual({ ok: true, organizerEmail: 'org@mail.ru', organizerEmailCc: 'a@b.ru, c@d.ru, e@f.ru' });
    expect(checkOrganizerEmails('', '')).toEqual({ ok: true, organizerEmail: null, organizerEmailCc: null });
  });
  it('rejects broken addresses and copies without a main address', () => {
    expect(checkOrganizerEmails('org@mail', '')).toMatchObject({ ok: false, emailError: expect.stringContaining('name@example.ru') });
    expect(checkOrganizerEmails('org@mail.ru', 'a@b.ru, плохой')).toMatchObject({ ok: false, ccError: expect.stringContaining('плохой') });
    expect(checkOrganizerEmails('', 'a@b.ru')).toMatchObject({ ok: false, ccError: expect.stringContaining('основную') });
    expect(checkOrganizerEmails('o@m.ru', 'a@b.ru,b@b.ru,c@b.ru,d@b.ru,e@b.ru,f@b.ru')).toMatchObject({ ok: false, ccError: expect.stringContaining('5') });
  });
});

describe('club scope of the application', () => {
  it('lists clubs with athletes in the application and counts one club', () => {
    expect(applicationClubs(collections, 7)).toEqual([{ id: '2', name: 'Барс' }, { id: '1', name: 'Сокол' }]);
    expect(clubApplication(collections, 7, '1')).toEqual({ count: 2, coaches: ['Петров П.'] });
    expect(clubApplication(collections, 7, null)).toEqual({ count: 3, coaches: ['Петров П.', 'Сидоров С.'] });
  });
});

describe('mail payload builder', () => {
  const input = {
    eventTitle: 'Кубок Мордовии', eventDate: '15.11.2026', clubName: 'Сокол', coaches: ['Петров П.', 'Сидоров С.'], athletesCount: 2,
    sender: { name: 'Иванов Иван', phone: '+7 900 000-00-00', email: 'lead@club.ru' }, organizerEmail: 'org@mail.ru', organizerEmailCc: 'judge@mail.ru, ORG@mail.ru',
  };
  it('builds recipients, subject and body', () => {
    const mail = buildApplicationMail(input);
    expect(mail.recipients).toEqual(['org@mail.ru']);
    expect(mail.ccRecipients).toEqual(['judge@mail.ru']);
    expect(mail.subject).toBe('Заявка на Кубок Мордовии — Сокол');
    expect(mail.body).toContain('Направляем заявку на Кубок Мордовии (15.11.2026).');
    expect(mail.body).toContain('Клуб: Сокол');
    expect(mail.body).toContain('Тренеры: Петров П., Сидоров С.');
    expect(mail.body).toContain('В заявке: 2 спортсмена');
    expect(mail.body).toContain('Контакт: Иванов Иван, тел. +7 900 000-00-00, lead@club.ru');
    expect(mail.body).not.toMatch(/\n\n\n/);
  });
  it('leaves out what is unknown without empty lines', () => {
    const mail = buildApplicationMail({ ...input, clubName: '', coaches: ['Петров П.'], athletesCount: 1, sender: { name: '' }, organizerEmailCc: null, eventDate: undefined });
    expect(mail.subject).toBe('Заявка на Кубок Мордовии');
    expect(mail.ccRecipients).toEqual([]);
    expect(mail.body).toContain('Тренер: Петров П.');
    expect(mail.body).toContain('В заявке: 1 спортсмен');
    expect(mail.body).not.toContain('Клуб:');
    expect(mail.body).not.toContain('Контакт');
    expect(mail.body).not.toMatch(/\n\n\n/);
    expect(mail.body.endsWith('(файл Excel).')).toBe(true);
  });
  it('declines the athletes word', () => {
    expect([1, 2, 5, 11, 21, 22, 25, 111].map(n => `${n} ${athletesWord(n)}`)).toEqual(['1 спортсмен', '2 спортсмена', '5 спортсменов', '11 спортсменов', '21 спортсмен', '22 спортсмена', '25 спортсменов', '111 спортсменов']);
  });
});

describe('mail composer status handling', () => {
  it('records SENT on every platform', () => {
    expect(mailOutcome('sent', 'android')).toBe('sent');
    expect(mailOutcome('sent', 'ios')).toBe('sent');
  });
  it('asks on Android whatever else comes back', () => {
    for (const status of ['undetermined', 'cancelled', 'saved', undefined]) expect(mailOutcome(status, 'android')).toBe('ask');
  });
  it('trusts iOS saved / cancelled and asks on undetermined', () => {
    expect(mailOutcome('saved', 'ios')).toBe('saved');
    expect(mailOutcome('cancelled', 'ios')).toBe('cancelled');
    expect(mailOutcome('undetermined', 'ios')).toBe('ask');
  });
});

describe('event.application.sent', () => {
  it('builds the outbox command with a numeric club id', () => {
    expect(applicationSentCommand({ eventId: 7, clubId: '1', recipient: ' org@mail.ru ', athletesCount: 2, templateId: 4 }))
      .toEqual({ type: 'event.application.sent', payload: { eventId: 7, clubId: 1, recipient: 'org@mail.ru', athletesCount: 2, templateId: 4 } });
    expect(applicationSentCommand({ eventId: 7, clubId: null, recipient: 'org@mail.ru', athletesCount: 3 }).payload).toEqual({ eventId: 7, recipient: 'org@mail.ru', athletesCount: 3 });
    expect(commandLabel('event.application.sent')).toContain('отправлена организатору');
  });
  it('is projected as a pending send record and shown first in the history', () => {
    const synced: Collections = { ...collections, eventApplicationSends: [{ id: 1, event_id: 7, club_id: 1, staff_name: 'Иванов Иван', recipient: 'org@mail.ru', athletes_count: 2, sent_at: '2026-10-20T11:05:00Z' }] };
    const projected = projectPending(synced, [{ id: 'c1', type: 'event.application.sent', payload: { eventId: 7, clubId: 2, recipient: 'org@mail.ru', athletesCount: 1 } }], () => null, leader);
    const rows = eventSends(projected, projected.events![0]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: 'local:c1', pendingSync: true, staffName: 'Иванов Иван', clubId: 2, sentAt: null });
    expect(sendHistoryLine(rows[0])).toBe('Отправлено на org@mail.ru (Иванов Иван) — отметка ждёт интернета');
    const at = new Date('2026-10-20T11:05:00Z');
    const pad = (n: number) => String(n).padStart(2, '0');
    expect(sendHistoryLine(rows[1], 'Сокол')).toBe(`Отправлено ${pad(at.getDate())}.${pad(at.getMonth() + 1)} в ${pad(at.getHours())}:${pad(at.getMinutes())} на org@mail.ru (клуб Сокол, Иванов Иван)`);
  });
  it('reads send rows kept on the event row too', () => {
    const event = { id: 7, applicationSends: [{ id: 9, eventId: 7, recipient: 'x@y.ru', sentAt: '2026-10-19T08:00:00Z' }] };
    expect(eventSends({}, event).map(row => row.id)).toEqual([9]);
    expect(eventSends({}, undefined)).toEqual([]);
  });
});

describe('template file validation', () => {
  it('accepts an .xlsx up to 5 MB, also with a generic MIME type', () => {
    expect(templateFileProblem({ name: 'Лист.XLSX', size: 1000, mimeType: XLSX_MIME })).toBeNull();
    expect(templateFileProblem({ name: 'list.xlsx', size: TEMPLATE_MAX_BYTES, mimeType: 'application/octet-stream' })).toBeNull();
    expect(templateFileProblem({ name: 'list.xlsx' })).toBeNull();
  });
  it('rejects other formats, empty and too large files', () => {
    expect(templateFileProblem({ name: 'list.xls', size: 10, mimeType: 'application/vnd.ms-excel' })).toContain('.xlsx');
    expect(templateFileProblem({ name: 'list.xlsx', size: 10, mimeType: 'application/pdf' })).toContain('.xlsx');
    expect(templateFileProblem({ name: 'list.xlsx', size: 0 })).toBe('Файл пустой.');
    expect(templateFileProblem({ name: 'list.xlsx', size: TEMPLATE_MAX_BYTES + 1 })).toContain('больше 5 МБ');
  });
  it('measures base64 content', () => {
    expect(base64Bytes('TWFu')).toBe(3);
    expect(base64Bytes('TWE=')).toBe(2);
    expect(base64Bytes('TQ==')).toBe(1);
  });
});

describe('mapping report', () => {
  it('reads bare and wrapped reports, mapping keys to sheet wording', () => {
    expect(normalizeMappingReport({ found: ['fio', 'birthDate', { key: 'sparring', column: 'K' }], missing: ['passport'] })).toEqual({ found: ['ФИО', 'дата рождения', 'масоги'], missing: ['№ паспорта'] });
    expect(normalizeMappingReport({ template: { id: 3, mapping: { found: [{ label: 'Тренер' }], missing: [] } } })).toEqual({ found: ['Тренер'], missing: [] });
    expect(normalizeMappingReport({ mapping: { found: ['ФИО', 'ФИО'] } })).toEqual({ found: ['ФИО'], missing: [] });
    expect(normalizeMappingReport(null)).toEqual({ found: [], missing: [] });
  });
  it('formats found and missing lines', () => {
    expect(formatMappingReport({ found: ['ФИО', 'пол'], missing: ['туль'] })).toEqual({ found: 'Найдено: ФИО, пол', missing: 'Не найдено: туль. Эти колонки останутся пустыми.', complete: false });
    expect(formatMappingReport({ found: ['ФИО'], missing: [] })).toMatchObject({ missing: '', complete: true });
    expect(formatMappingReport({ found: [], missing: [] }).found).toContain('ничего');
  });
  it('reads the event template info and the download note', () => {
    const event = { id: 7, drawTemplate: { id: 4, filename: 'org.xlsx', uploaded_at: '2026-10-20T10:00:00Z', uploadedByName: 'Иванов', active: true, mapping: { found: ['fio'], missing: [] } } };
    expect(templateInfo(event)).toMatchObject({ id: 4, filename: 'org.xlsx', uploadedAt: '2026-10-20T10:00:00Z', uploadedBy: 'Иванов', mapping: { found: ['ФИО'], missing: [] } });
    expect(templateInfo({ id: 7, drawTemplate: { filename: 'old.xlsx', active: false } })).toBeNull();
    expect(templateInfo({ id: 7 })).toBeNull();
    expect(templateNote(templateInfo(event))).toContain('org.xlsx');
    expect(templateNote(null)).toContain('стандартному');
  });
});

describe('combined federation application (0.6.0)', () => {
  const today = new Date('2026-10-20T12:00:00Z');
  const ready = { sportsPassportNo: 'P1', sex: 'male', birthDate: '2012-01-01', techGrade: '10 гуп' };
  const full: Collections = {
    ...collections,
    athletes: [
      { id: 5, lastName: 'Иванов', firstName: 'Иван', middleName: 'Иванович', ...ready }, { id: 6, fullName: 'Б' },
      { id: 7, fullName: 'В' }, { id: 8, fullName: 'Г' },
    ],
    eventEntries: [...collections.eventEntries!, { id: 19, eventId: 7, athleteId: 8, status: 'verified', updatedAt: '2026-10-19T10:00:00Z' }],
    entryDisciplines: [{ id: 1, entryId: 15, discipline: 'tul' }],
  };

  it('breaks the application down by club, with a no-club row last', () => {
    const summary = federationSummary(full, 7, today);
    expect(summary.total).toBe(4);
    expect(summary.clubs.map(club => [club.clubId, club.name, club.athletes])).toEqual([['2', 'Барс', 1], ['1', 'Сокол', 2], [NO_CLUB, expect.stringContaining('Без клуба'), 1]]);
    expect(summary.clubs.find(club => club.clubId === NO_CLUB)?.lastChangeAt).toBe('2026-10-19T10:00:00Z');
    for (const club of summary.clubs) expect(club.ready + club.problems).toBe(club.athletes);
    expect(federationTotalLine(summary)).toBe('Всего в заявке: 4 спортсмена из 2 клубов');
    expect(inClubRow(full, 8, NO_CLUB)).toBe(true);
    expect(inClubRow(full, 5, '1')).toBe(true);
    expect(inClubRow(full, 5, '2')).toBe(false);
  });

  it('declines the clubs word after «из»', () => {
    expect([1, 2, 5, 11, 21].map(clubsWordGenitive)).toEqual(['клуба', 'клубов', 'клубов', 'клубов', 'клуба']);
    expect(federationTotalLine({ total: 1, clubs: [{ clubId: '1', name: 'Сокол', athletes: 1, ready: 1, problems: 0, lastChangeAt: '' }] })).toBe('Всего в заявке: 1 спортсмен из 1 клуба');
  });

  it('reads the server summary (camelCase, snake_case, under data) and rejects junk', () => {
    expect(normalizeApplicationSummary({ total: 3, clubs: [{ clubId: 1, name: 'Сокол', athletes: 2, ready: 1, problems: 1, lastChangeAt: '2026-10-20' }, { club_id: null, athletes_count: 1, ready: 1 }] }))
      .toEqual({ total: 3, clubs: [{ clubId: '1', name: 'Сокол', athletes: 2, ready: 1, problems: 1, lastChangeAt: '2026-10-20' }, { clubId: NO_CLUB, name: expect.stringContaining('Без клуба'), athletes: 1, ready: 1, problems: 0, lastChangeAt: '' }] });
    expect(normalizeApplicationSummary({ data: { clubs: [{ club_id: 2, club_name: 'Барс', athletes: 4 }] } })).toMatchObject({ total: 4, clubs: [{ clubId: '2', name: 'Барс', ready: 0, problems: 4 }] });
    expect(normalizeApplicationSummary(null)).toBeNull();
    expect(normalizeApplicationSummary({ error: 'x' })).toBeNull();
  });

  it('builds the combined letter', () => {
    const mail = buildFederationMail({
      eventTitle: 'Кубок Мордовии', eventDate: '15.11.2026', federationName: 'ФТР Мордовии', total: 3,
      clubs: [{ name: 'Барс', athletes: 1 }, { name: 'Сокол', athletes: 2 }, { name: 'Пусто', athletes: 0 }],
      sender: { name: 'Админ', email: 'admin@ftr.ru' }, organizerEmail: 'org@mail.ru', organizerEmailCc: 'judge@mail.ru',
    });
    expect(mail.subject).toBe('Заявка ФТР Мордовии на Кубок Мордовии');
    expect(mail.recipients).toEqual(['org@mail.ru']);
    expect(mail.ccRecipients).toEqual(['judge@mail.ru']);
    expect(mail.body).toContain('Направляем общую заявку ФТР Мордовии на Кубок Мордовии (15.11.2026).');
    expect(mail.body).toContain('— Барс: 1 спортсмен\n— Сокол: 2 спортсмена');
    expect(mail.body).not.toContain('Пусто');
    expect(mail.body).toContain('Всего в заявке: 3 спортсмена');
    expect(mail.body).toContain('Контакт: Админ, admin@ftr.ru');
    expect(mail.body).not.toMatch(/\n\n\n/);
    expect(buildFederationMail({ eventTitle: 'Кубок', federationName: '', total: 0, clubs: [], sender: { name: '' }, organizerEmail: 'o@m.ru' }).subject).toBe('Заявка на Кубок');
  });

  it('sends with scope federation and no club, and shows it apart in the history', () => {
    expect(applicationSentCommand({ eventId: 7, clubId: '1', recipient: 'org@mail.ru', athletesCount: 4, scope: 'federation' }))
      .toEqual({ type: 'event.application.sent', payload: { eventId: 7, scope: 'federation', recipient: 'org@mail.ru', athletesCount: 4 } });
    expect(applicationSentCommand({ eventId: 7, clubId: '1', recipient: 'org@mail.ru', athletesCount: 2, scope: 'club' }).payload).toEqual({ eventId: 7, clubId: 1, recipient: 'org@mail.ru', athletesCount: 2 });
    const synced: Collections = { ...collections, eventApplicationSends: [{ id: 1, event_id: 7, club_id: 1, recipient: 'org@mail.ru', athletes_count: 2, sent_at: '2026-10-20T11:05:00Z' }] };
    const projected = projectPending(synced, [{ id: 'c2', type: 'event.application.sent', payload: { eventId: 7, scope: 'federation', recipient: 'org@mail.ru', athletesCount: 3 } }], () => null, leader);
    const rows = eventSends(projected, projected.events![0]);
    expect(rows.map(row => [row.id, row.scope])).toEqual([['local:c2', 'federation'], [1, 'club']]);
    expect(rows.filter(isFederationSend)).toHaveLength(1);
    expect(sendHistoryLine(rows[0])).toBe('Общая заявка отправлена на org@mail.ru, 3 спортсмена (Иванов Иван) — отметка ждёт интернета');
    expect(sendHistoryLine(rows[1])).toMatch(/^Отправлено /);
  });
});

describe('server snapshot collections (0.5.0 backend)', () => {
  it('reads the organizer template from eventDrawTemplates and its template_id', () => {
    const collections = { eventDrawTemplates: [{ id: 7, template_id: 31, event_id: 7, filename: 'org.xlsx', uploaded_at: '2026-10-20T10:00:00Z', uploaded_by_name: 'Иванов', active: true, mapping: { found: ['ФИО'], missing: [] } }] } as unknown as Collections;
    expect(templateInfo({ id: 7 }, collections)).toMatchObject({ id: 31, filename: 'org.xlsx', uploadedBy: 'Иванов' });
    expect(templateInfo({ id: 8 }, collections)).toBeNull();
    const reverted = { eventDrawTemplates: [{ id: 7, template_id: 31, event_id: 7, filename: 'org.xlsx', active: false }] } as unknown as Collections;
    expect(templateInfo({ id: 7 }, reverted)).toBeNull();
  });
  it('reads sends from eventApplicationSends', () => {
    const collections = { eventApplicationSends: [{ id: 1, event_id: 7, club_id: 1, staff_name: 'Иванов Иван', recipient: 'org@mail.ru', athletes_count: 2, sent_at: '2026-10-20T11:05:00Z' }] } as unknown as Collections;
    expect(eventSends(collections, { id: 7 })).toHaveLength(1);
  });
});
