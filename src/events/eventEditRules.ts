// 0.9.1 «Изменить сведения»: pure rules behind src/EventTools.tsx (tournaments and camps), unit-tested.
import { Entity, asText } from '../types';

/** Registration deadline and start are plain YYYY-MM-DD days; the deadline may be the start day itself. */
export function registrationDeadlineProblem(deadlineDay: string, startDay: string): string | null {
  return deadlineDay && startDay && deadlineDay > startDay ? 'Срок заявок должен быть не позже начала' : null;
}

/**
 * What the form does when its event prop changes: a new event is seeded; a newer version of the same event re-seeds
 * only a closed form — an open one keeps what the user typed and shows a notice (web fix 3).
 */
export function versionChangeAction(seeded: { id: unknown; version?: unknown } | null, next: { id: unknown; version?: unknown }, editing: boolean): 'seed' | 'keep' | 'none' {
  if (!seeded || asText(seeded.id) !== asText(next.id)) return 'seed';
  if (asText(seeded.version) === asText(next.version)) return 'none';
  return editing ? 'keep' : 'seed';
}

export function eventChangedNotice(event: Entity): string {
  return `${asText(event.type) === 'camp' ? 'Сборы' : 'Турнир'} изменили на другом устройстве. Проверьте поля перед сохранением.`;
}
