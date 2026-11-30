import { Collections, Conflict, Staff, entityName } from '../types';
import { eventLevelLabel } from '../events/eventLevel';
import { date, dateTime, disciplineLabel, moneyKopecks } from '../ui/format';
import { entryStatusLabel } from './model';

type Row = { label: string; mine: string; server: string };
const text = (value: unknown) => value == null || value === '' ? 'Не указано' : String(value);
const labels: Record<string, string> = {
  fullName: 'ФИО', title: 'Название', name: 'Название', birthDate: 'Дата рождения', status: 'Статус',
  inactiveFrom: 'Дата прекращения занятий', inactiveReason: 'Причина прекращения занятий',
  startsAt: 'Начало', endsAt: 'Окончание', startsOn: 'Первый день', endsOn: 'Последний день',
  registrationDeadline: 'Приём заявок до', paymentRequired: 'Требуется оплата', organizer: 'Организатор', description: 'Описание',
  region: 'Регион', department: 'Ведомство', drawSheetTitle: 'Заголовок ведомости', organizerEmail: 'Почта организатора',
  organizerEmailCc: 'Копия письма', level: 'Уровень турнира', festivalDisciplines: 'Фестивальные дисциплины',
  amountKopecks: 'Сумма', present: 'Посещение', active: 'В составе группы', pointId: 'Зал',
  weightCategory: 'Весовая категория', location: 'Место проведения', adminNote: 'Заметка администратора',
};

export function partialComparison(c: Conflict): boolean {
  const identifyingFields = ['eventId', 'lessonId', 'athleteId', 'entryId', 'performanceId', 'chargeId', 'categoryId'];
  return Object.keys(c.command.payload).some(key => {
    if (key in labels || identifyingFields.includes(key)) return false;
    if (c.command.type === 'lesson.conducted' && (key === 'conductedBy' || key === 'conducted')) return false;
    return !(c.command.type === 'groupMembership.upsert' && key === 'groupId');
  });
}

export function conflictComparison(c: Conflict, collections: Collections, staff: Staff): Row[] {
  if (c.result.status !== 'conflict') return [];
  const { type, payload } = c.command;
  const entity = c.result.entity;
  function current(key: string) {
    if (!entity) return undefined;
    if (key in entity) return entity[key];
    return entity[key.replace(/[A-Z]/g, letter => '_' + letter.toLowerCase())];
  }
  function format(key: string, value: unknown): string {
    if (value == null || value === '') return text(value);
    if (key === 'present') return value === true ? 'Был' : 'Не был';
    if (key === 'festivalDisciplines' && Array.isArray(value)) return value.map(disciplineLabel).join(', ') || 'Не выбраны';
    if (key === 'level') return eventLevelLabel({ id: '', level: value }) || text(value);
    if (key === 'active' || key === 'paymentRequired') return value === true ? 'Да' : 'Нет';
    if (key === 'status') {
      if (type.startsWith('event.entry.')) return entryStatusLabel(value);
      if (value === 'active') return 'Занимается';
      if (value === 'inactive') return 'Не занимается';
    }
    if (key === 'pointId') {
      const point = collections.points?.find(p => String(p.id) === String(value));
      return point ? entityName(point) : 'Зал № ' + value;
    }
    if (key === 'amountKopecks') return moneyKopecks(value);
    if (['birthDate', 'inactiveFrom', 'startsOn', 'endsOn'].includes(key)) return date(value);
    if (key === 'startsAt' || key === 'endsAt' || key === 'registrationDeadline') return dateTime(value) || text(value);
    return text(value);
  }
  const unavailable = c.result.serverVersion === 0 && !entity ? 'Запись отсутствовала' : 'Нет данных в ответе сервера';
  const rows: Row[] = [];
  function add(label: string, mine: string, server: string | undefined) {
    rows.push({ label, mine, server: server ?? unavailable });
  }
  for (const [key, label] of Object.entries(labels)) {
    if (!(key in payload)) continue;
    const value = current(key === 'pointId' && type === 'athlete.assignPoint' ? 'homePointId' : key);
    add(label, format(key, payload[key]), value === undefined ? undefined : format(key, value));
  }
  if (type === 'lesson.conducted') {
    const id = payload.conductedBy;
    const trainer = id == null || staff.role === 'coach' || String(id) === String(staff.id) ? staff.fullName :
      collections.staffGrants?.find(grant => String(grant.staffId) === String(id))?.staffName || 'Сотрудник № ' + id;
    const recorded = current('conductedBy');
    add('Кто провёл занятие', payload.conducted ? String(trainer) : 'Отметка снята',
      recorded === undefined ? undefined : recorded == null ? 'Без отметки' : String(current('conductedByName') || 'Сотрудник № ' + recorded));
  }
  if (type === 'lesson.cancel' || type === 'lesson.restore') {
    const cancelled = current('cancelledAt');
    add('Занятие', type === 'lesson.cancel' ? 'Отменено' : 'В расписании',
      cancelled === undefined ? undefined : cancelled ? 'Отменено' : 'В расписании');
  }
  if (type === 'event.entry.withdraw' || type === 'event.entry.verify') {
    const status = current('status');
    add('Заявка', type === 'event.entry.withdraw' ? 'Снят с заявки' : 'Заявка проверена',
      status === undefined ? undefined : entryStatusLabel(status));
  }
  const differences = rows.filter(row => row.mine !== row.server);
  return differences.length ? differences : rows;
}
