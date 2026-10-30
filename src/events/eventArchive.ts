// 0.8.5 tournament archive: event.archive { eventId } / event.restore { eventId } with baseVersion = the event's version.
// An archived tournament (events.archivedAt) is hidden from the list behind «Показать архив» and opens read-only:
// the server closes new entries and results until it is brought back. Pure rules, unit-tested.
import type { CommandDraft } from '../athletes/athleteForm';
import { isEventArchived } from '../archive';
import { Command, Entity, Role, asText, sameId } from '../types';
import { canManageEvent } from './federationEvents';

export { isEventArchived };

/** The list as shown: archived tournaments only when «Показать архив» is on. */
export function visibleEvents(events: readonly Entity[], showArchive: boolean): Entity[] {
  return showArchive ? [...events] : events.filter(event => !isEventArchived(event));
}

/** «Убрать турнир в архив» / «Вернуть из архива» for those who can edit the tournament (canManageEvent). */
export function buildEventArchive(role: Role | string, event: Entity, archive: boolean): CommandDraft {
  if (!canManageEvent(role, event)) return { ok: false, error: 'Турнир федерации убирает в архив и возвращает только администратор федерации.' };
  if (asText(event.id).startsWith('local:')) return { ok: false, error: 'Турнир ещё не отправлен на сервер. Дождитесь отправки и попробуйте снова.' };
  if (event.pendingSync === true) return { ok: false, error: 'Предыдущее изменение турнира ещё не отправлено.' };
  if (archive && isEventArchived(event)) return { ok: false, error: 'Турнир уже в архиве.' };
  if (!archive && !isEventArchived(event)) return { ok: false, error: 'Турнир не в архиве.' };
  return { ok: true, type: archive ? 'event.archive' : 'event.restore', payload: { eventId: event.id }, entity: event };
}

/** Offline view of a queued event.archive / event.restore: archivedAt set or cleared (the snapshot replaces it). */
export function projectEventArchive(events: Entity[], command: Command, now: Date = new Date()): Entity[] {
  const eventId = command.payload.eventId ?? command.entityId;
  if (eventId == null) return events;
  const archive = command.type === 'event.archive';
  return events.map(event => {
    if (!sameId(event.id, eventId)) return event;
    const at = archive ? asText(event.archivedAt ?? event.archived_at) || now.toISOString() : null;
    return { ...event, archivedAt: at, ...('archived_at' in event ? { archived_at: at } : {}), pendingSync: true };
  });
}
