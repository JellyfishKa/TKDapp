import { Collections, Entity, Parent, asText, sameId } from '../types';
import { dateOnly } from './athleteStats';

// Input parsing and command builders for athlete forms. Pure: the UI only renders the returned error text.

export type ParsedDate = { iso: string; error?: undefined } | { iso?: undefined; error: string };
export type CommandDraft = { ok: true; type: string; payload: Record<string, unknown>; entity?: Entity } | { ok: false; error: string };
/** 0.8.5: `email` of a new family is optional (family.create stores it). */
export type FamilyChoice = { mode: 'existing'; familyId: string } | { mode: 'new'; representativeName: string; phone: string; email?: string };
export type IntakeDraft = { pointId: string; groupId?: string; fullName: string; birthDate: string; family: FamilyChoice };
/** `reason` is required when an active athlete is switched to inactive (the server rejects it otherwise); optional for other edits. */
export type AthleteEditDraft = { fullName: string; birthDate: string; status: 'active' | 'inactive'; inactiveFrom: string; reason?: string };

const pad = (value: number) => String(value).padStart(2, '0');
function realDate(y: number, m: number, d: number): string {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : '';
}
function localToday(today: Date): string { return `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`; }

/** Accepts 'ДД.ММ.ГГГГ' (also '/', '-', ' ' separators, single-digit day/month, 8 digits without separators) or 'ГГГГ-ММ-ДД'. */
export function parseDateInput(input: string): ParsedDate {
  const text = input.trim();
  if (!text) return { error: 'Укажите дату' };
  let y = 0; let m = 0; let d = 0;
  const ru = /^(\d{1,2})[.\/\-\s](\d{1,2})[.\/\-\s](\d{4})$/.exec(text);
  const compact = /^(\d{2})(\d{2})(\d{4})$/.exec(text);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (ru || compact) { const match = (ru || compact)!; d = Number(match[1]); m = Number(match[2]); y = Number(match[3]); }
  else if (iso) { y = Number(iso[1]); m = Number(iso[2]); d = Number(iso[3]); }
  else return { error: 'Введите дату в виде ДД.ММ.ГГГГ, например 05.03.2015' };
  const value = realDate(y, m, d);
  return value ? { iso: value } : { error: 'Такой даты нет в календаре' };
}
/** Birth date: valid calendar day, not in the future, year 1900 or later. */
export function parseBirthDate(input: string, today = new Date()): ParsedDate {
  const parsed = parseDateInput(input);
  if (parsed.error !== undefined) return parsed;
  if (parsed.iso < '1900-01-01') return { error: 'Проверьте год рождения' };
  if (parsed.iso > localToday(today)) return { error: 'Дата рождения не может быть в будущем' };
  return parsed;
}
/** 'YYYY-MM-DD' (or timestamp) → 'ДД.ММ.ГГГГ' for prefilling inputs. */
export function toDateInput(value: unknown): string {
  const iso = dateOnly(value);
  return iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '';
}

export function nameError(name: string): string | null {
  const text = name.trim();
  if (text.length < 2) return 'Введите фамилию и имя (не меньше 2 букв)';
  if (text.length > 255) return 'Слишком длинное имя';
  return null;
}
/** Phone for a new family: 10–15 digits, e.g. +7 900 123-45-67. */
export function phoneError(phone: string): string | null {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return 'Укажите телефон полностью, например +7 900 123-45-67';
  return null;
}
/** 0.8.5: optional e-mail of a new family: empty is fine, otherwise it must look like an address. */
export function emailError(email: string): string | null {
  const text = email.trim();
  return !text || (text.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text)) ? null : 'Проверьте e-mail, например ivanova@mail.ru, или оставьте поле пустым';
}
function positiveId(value: unknown): number | null {
  const id = Number(value);
  return asText(value) !== '' && Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** Builds athlete.create (existing family) or family.create (new family) per the 0.2.0 contract. */
export function buildIntakeCommand(draft: IntakeDraft, today = new Date()): CommandDraft {
  if (!draft.pointId) return { ok: false, error: 'Выберите зал' };
  const name = nameError(draft.fullName);
  if (name) return { ok: false, error: name };
  const birth = parseBirthDate(draft.birthDate, today);
  if (birth.error !== undefined) return { ok: false, error: `Дата рождения: ${birth.error}` };
  const place = { pointId: draft.pointId, ...(draft.groupId ? { groupId: draft.groupId } : {}) };
  const athlete = { fullName: draft.fullName.trim(), birthDate: birth.iso };
  if (draft.family.mode === 'existing') {
    const familyId = positiveId(draft.family.familyId);
    if (familyId === null) return { ok: false, error: 'Выберите семью из списка или создайте новую' };
    return { ok: true, type: 'athlete.create', payload: { familyId, ...place, ...athlete } };
  }
  const representative = draft.family.representativeName.trim();
  if (representative.length < 2) return { ok: false, error: 'Введите имя родителя или представителя' };
  const phone = phoneError(draft.family.phone);
  if (phone) return { ok: false, error: phone };
  const email = (draft.family.email || '').trim();
  const mail = emailError(email);
  if (mail) return { ok: false, error: mail };
  return { ok: true, type: 'family.create', payload: { ...place, representativeName: representative, phone: draft.family.phone.trim(), ...(email ? { email } : {}), athletes: [athlete] } };
}

/** athlete.update; keeps the existing admin note because the server overwrites it with the payload value. */
export function buildAthleteUpdate(athlete: Entity, draft: AthleteEditDraft, today = new Date()): CommandDraft {
  const name = nameError(draft.fullName);
  if (name) return { ok: false, error: name };
  const birth = parseBirthDate(draft.birthDate, today);
  if (birth.error !== undefined) return { ok: false, error: `Дата рождения: ${birth.error}` };
  let inactiveFrom: string | null = null;
  if (draft.status === 'inactive') {
    const parsed = draft.inactiveFrom.trim() ? parseDateInput(draft.inactiveFrom) : { iso: localToday(today) };
    if (parsed.error !== undefined) return { ok: false, error: `Дата ухода: ${parsed.error}` };
    inactiveFrom = parsed.iso!;
  }
  const reason = (draft.reason || '').trim();
  if (draft.status === 'inactive' && athlete.status !== 'inactive' && !reason) return { ok: false, error: 'Напишите, почему спортсмен больше не занимается' };
  const adminNote = typeof athlete.adminNote === 'string' ? { adminNote: athlete.adminNote } : {};
  return { ok: true, type: 'athlete.update', entity: athlete,
    payload: { athleteId: athlete.id, fullName: draft.fullName.trim(), birthDate: birth.iso, ...adminNote, status: draft.status, inactiveFrom, ...(reason ? { reason } : {}) } };
}

/** 0.8.5: «Изменить контакты» of a family (parents block of the athlete card). */
export type FamilyEditDraft = { representativeName: string; phone: string; email: string };
/**
 * family.update { familyId, representativeName?, phone?, email? } with only the changed fields; an emptied e-mail is
 * sent as '' (= remove it). A phone or e-mail is checked only when it changes, so an old odd number does not block
 * a name fix. entity = the family, so its version travels as baseVersion.
 */
export function buildFamilyUpdate(family: Entity, draft: FamilyEditDraft): CommandDraft {
  if (asText(family.id).startsWith('local:')) return { ok: false, error: 'Семья ещё не отправлена на сервер. Изменить контакты можно после отправки.' };
  if (family.pendingSync === true) return { ok: false, error: 'Предыдущее изменение контактов ещё не отправлено' };
  const representativeName = draft.representativeName.trim();
  if (representativeName.length < 2) return { ok: false, error: 'Введите имя родителя или представителя' };
  if (representativeName.length > 255) return { ok: false, error: 'Слишком длинное имя' };
  const phone = draft.phone.trim(); const email = draft.email.trim();
  const changes: Record<string, unknown> = {};
  if (representativeName !== asText(family.representativeName).trim()) changes.representativeName = representativeName;
  if (phone !== asText(family.phone).trim()) {
    const problem = phoneError(phone);
    if (problem) return { ok: false, error: problem };
    changes.phone = phone;
  }
  if (email !== asText(family.email).trim()) {
    const problem = emailError(email);
    if (problem) return { ok: false, error: problem };
    changes.email = email;
  }
  if (!Object.keys(changes).length) return { ok: false, error: 'Контакты не изменились' };
  return { ok: true, type: 'family.update', payload: { familyId: family.id, ...changes }, entity: family };
}

/** 0.9.1: all parents of a family, the representative first, then `otherParents` by position (more than 6 after a merge are kept). */
export function familyParents(family: Entity): Parent[] {
  const others = Array.isArray(family.otherParents) ? family.otherParents as Array<Record<string, unknown>> : [];
  return [{ fullName: asText(family.representativeName), phone: asText(family.phone), email: asText(family.email) },
    ...others.map(item => ({ fullName: asText(item?.fullName), phone: asText(item?.phone), email: asText(item?.email) }))];
}
const MAX_PARENTS = 6;
const cleanText = (value: string, max = 255) => value.trim().replace(/\s+/g, ' ').slice(0, max);
/** Last 10 digits of a phone (as the server's phoneKey): «+7 912…» and «8 912…» are one number. */
const phoneKey = (phone: string) => phone.replace(/\D/g, '').slice(-10);

/**
 * 0.9.1 family.parents.set { familyId, parents } — the whole list at once, parent #1 first. Same rules and Russian
 * messages as the server (backend services/familyParents.js cleanParents); entity = the family, so its version is baseVersion.
 */
export function buildParentsSet(family: Entity, parents: Parent[]): CommandDraft {
  if (asText(family.id).startsWith('local:')) return { ok: false, error: 'Семья ещё не отправлена на сервер. Изменить контакты можно после отправки.' };
  if (family.pendingSync === true) return { ok: false, error: 'Предыдущее изменение контактов ещё не отправлено' };
  if (!parents.length) return { ok: false, error: 'Нужен хотя бы один родитель' };
  if (parents.length > MAX_PARENTS) return { ok: false, error: `Не больше ${MAX_PARENTS} родителей — удалите лишних` };
  const seen = new Set<string>();
  const cleaned: Parent[] = [];
  for (const item of parents) {
    const fullName = cleanText(item.fullName); const phone = cleanText(item.phone, 50); const email = cleanText(item.email);
    if (!fullName && !phone) return { ok: false, error: 'У каждого родителя укажите ФИО или телефон' };
    if (fullName && (fullName.match(/\p{L}/gu) || []).length < 2) return { ok: false, error: 'Укажите ФИО родителя: не короче 2 букв' };
    if (phone && phone.length < 5) return { ok: false, error: 'Укажите телефон: не короче 5 символов' };
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: 'Некорректный e-mail' };
    const key = phoneKey(phone);
    if (key && seen.has(key)) return { ok: false, error: 'Этот телефон уже указан у другого родителя' };
    if (key) seen.add(key);
    cleaned.push({ fullName, phone, email });
  }
  return { ok: true, type: 'family.parents.set', payload: { familyId: family.id, parents: cleaned }, entity: family };
}

export function buildAssignPoint(athlete: Entity, pointId: string | null): CommandDraft {
  return { ok: true, type: 'athlete.assignPoint', payload: { athleteId: athlete.id, pointId: pointId || null }, entity: athlete };
}

/** groupMembership.upsert with the same version entity as TrainingManagement (existing row or {id:'group:athlete', version:0}). */
export function buildMembershipToggle(collections: Collections, groupId: unknown, athleteId: unknown, active: boolean): CommandDraft {
  const key = `${asText(groupId)}:${asText(athleteId)}`;
  const existing = (collections.memberships || []).find(m => sameId(m.groupId, groupId) && sameId(m.athleteId, athleteId));
  if (existing?.pendingSync) return { ok: false, error: 'Предыдущее изменение ещё не отправлено' };
  if (!existing && !active) return { ok: false, error: 'Спортсмен не состоит в этой группе' };
  if (existing && (existing.active !== false) === active) return { ok: false, error: active ? 'Спортсмен уже в этой группе' : 'Спортсмен уже убран из группы' };
  return { ok: true, type: 'groupMembership.upsert', payload: { groupId, athleteId, active }, entity: existing || { id: key, version: 0 } };
}
