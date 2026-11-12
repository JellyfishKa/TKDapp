import { Entity, Role, asText } from '../types';
import { dateInputError, dateInputToIso, isoToDateInput } from '../ui/format';
import { COACH_FIELDS, GRADES, PROFILE_FIELDS, ProfileKey, SPORT_RANKS, field } from './profileRules';

// Commands of the athlete register (server: backend services/athleteProfile.js). Pure builders, like athleteForm.ts.

export type Draft = { ok: true; type: string; payload: Record<string, unknown>; entity?: Entity } | { ok: false; error: string };
/** Text form state: dates as «ДД.ММ.ГГГГ», weight as typed («42,5»). */
export type ProfileForm = Record<ProfileKey, string>;

const DATE_KEYS: readonly ProfileKey[] = ['sportRankDate', 'weightMeasuredOn', 'medicalValidUntil', 'insuranceValidUntil'];
const KEYS = Object.keys(PROFILE_FIELDS) as ProfileKey[];

export const canEditProfile = (role: Role | string | undefined) => role === 'federation_admin' || role === 'club_leader';
/** Fields this role may change: editors everything, coaches the weight only. */
export function editableFields(role: Role | string | undefined): readonly ProfileKey[] {
  return canEditProfile(role) ? KEYS : role === 'coach' ? COACH_FIELDS : [];
}
export const canRecordGrade = (role: Role | string | undefined) => canEditProfile(role) || role === 'coach';
/** Editors void any record; a coach only the records they made. */
export function canVoidGrade(role: Role | string | undefined, grade: Entity, staffId?: string | number): boolean {
  if (canEditProfile(role)) return true;
  return role === 'coach' && staffId != null && asText(grade.recordedBy ?? grade.recorded_by) === asText(staffId);
}

export function profileFormOf(athlete: Entity): ProfileForm {
  return Object.fromEntries(KEYS.map(key => {
    const value = field(athlete, key);
    return [key, DATE_KEYS.includes(key) ? isoToDateInput(value) : key === 'weightKg' ? value.replace('.', ',') : value];
  })) as ProfileForm;
}

function localIso(today: Date) {
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
}

/**
 * athlete.profile.update with only the changed fields this role may edit. Empty text clears a field (null).
 * baseVersion is the athlete's version (entity) — the server answers a conflict when someone changed it meanwhile.
 */
export function buildProfileUpdate(athlete: Entity, form: ProfileForm, role: Role | string | undefined, today = new Date()): Draft {
  const allowed = editableFields(role);
  const before = profileFormOf(athlete);
  const payload: Record<string, unknown> = { athleteId: athlete.id };
  for (const key of allowed) {
    const text = (form[key] ?? '').trim();
    if (text === before[key].trim()) continue;
    if (!text) { payload[key] = null; continue; }
    if (DATE_KEYS.includes(key)) {
      const iso = dateInputToIso(text);
      if (!iso) return { ok: false, error: `${PROFILE_FIELDS[key]}: ${dateInputError}` };
      if ((key === 'sportRankDate' || key === 'weightMeasuredOn') && iso > localIso(today)) return { ok: false, error: `${PROFILE_FIELDS[key]}: дата в будущем` };
      payload[key] = iso;
    } else if (key === 'weightKg') {
      const weight = Number(text.replace(',', '.'));
      if (!Number.isFinite(weight) || weight < 10 || weight > 250) return { ok: false, error: 'Вес — число от 10 до 250 кг' };
      payload[key] = Math.round(weight * 100) / 100;
    } else if (key === 'sex') {
      if (text !== 'm' && text !== 'f') return { ok: false, error: 'Пол: м или ж' };
      payload[key] = text;
    } else if (key === 'sportRank') {
      if (!(SPORT_RANKS as readonly string[]).includes(text)) return { ok: false, error: 'Выберите спортивную квалификацию из списка' };
      payload[key] = text;
    } else if (key === 'lastName' || key === 'firstName' || key === 'patronymic') {
      if (!/^[A-Za-zА-Яа-яЁё][A-Za-zА-Яа-яЁё' -]*$/.test(text)) return { ok: false, error: `${PROFILE_FIELDS[key]}: только буквы, дефис и пробел` };
      payload[key] = text;
    } else payload[key] = text;
  }
  if (Object.keys(payload).length === 1) return { ok: false, error: 'Нет изменений' };
  return { ok: true, type: 'athlete.profile.update', payload, entity: athlete };
}

/** 0.9.1: `dateUnknown` records the grade without an exam date (examDate null); the typed date is then ignored. */
export type GradeForm = { grade: string; examDate: string; dateUnknown: boolean; examiner: string; note: string };
export function buildGradeRecord(athleteId: string | number, form: GradeForm, today = new Date()): Draft {
  if (!GRADES.includes(form.grade)) return { ok: false, error: 'Выберите гуп или дан' };
  let examDate: string | null = null;
  if (!form.dateUnknown) {
    const iso = dateInputToIso(form.examDate);
    if (iso === '') return { ok: false, error: 'Укажите дату аттестации' };
    if (!iso) return { ok: false, error: dateInputError };
    if (iso > localIso(today)) return { ok: false, error: 'Дата аттестации в будущем' };
    if (iso < '1955-01-01') return { ok: false, error: 'Слишком ранняя дата аттестации' };
    examDate = iso;
  }
  const examiner = form.examiner.trim(); const note = form.note.trim();
  return { ok: true, type: 'athlete.grade.record', payload: { athleteId, grade: form.grade, examDate, ...(examiner ? { examiner } : {}), ...(note ? { note } : {}) } };
}
export function buildGradeVoid(grade: Entity, reason: string): Draft {
  const text = reason.trim();
  if (text.length < 3) return { ok: false, error: 'Укажите причину отмены' };
  // A grade recorded offline has only its local id until the sync: the server would refuse the void as a conflict.
  if (asText(grade.id).startsWith('local:') || grade.pendingSync === true) return { ok: false, error: 'Аттестация ещё не отправлена на сервер. Обновите данные и попробуйте снова.' };
  return { ok: true, type: 'athlete.grade.void', payload: { gradeId: grade.id, reason: text } };
}
