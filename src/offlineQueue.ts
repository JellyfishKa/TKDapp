import type { Collections, Command, Entity } from './types';

export function localIdFor(commandId: string): string { return `local:${commandId}`; }

export function canonicalLessonId(lessonId: unknown, lookup: (localId: string) => string | number | null = () => null): string {
  const value = String(lessonId);
  return value.startsWith('local:') ? String(lookup(value) ?? value) : value;
}

export function attendanceKey(command: Command, lookup: (localId: string) => string | number | null = () => null): string | null {
  if (command.type !== 'attendance.upsert') return null;
  const { lessonId, athleteId } = command.payload;
  return lessonId == null || athleteId == null ? null : `${canonicalLessonId(lessonId, lookup)}:${athleteId}`;
}

export function pendingAttendanceFor(commands: Command[], lessonId: unknown, athleteId: unknown, lookup: (localId: string) => string | number | null = () => null): boolean | null {
  const key = `${canonicalLessonId(lessonId, lookup)}:${athleteId}`;
  const command = [...commands].reverse().find(item => attendanceKey(item, lookup) === key);
  return command ? command.payload.present === true : null;
}

export function supersededAttendanceIds(commands: Command[], sentIds: ReadonlySet<string> = new Set(), lookup: (localId: string) => string | number | null = () => null): string[] {
  const latest = new Set<string>();
  const superseded: string[] = [];
  for (const command of [...commands].reverse()) {
    const key = attendanceKey(command, lookup);
    if (key === null) continue;
    if (latest.has(key) && !sentIds.has(command.id)) superseded.push(command.id);
    else latest.add(key);
  }
  return superseded;
}

export function projectPending(collections: Collections, commands: Command[], lookup: (localId: string) => string | number | null = () => null): Collections {
  const projected: Collections = { ...collections };
  for (const command of commands) {
    if (command.type === 'event.create') {
      if (lookup(localIdFor(command.id)) !== null) continue;
      const event: Entity = { ...command.payload, id: localIdFor(command.id), version: 0, pendingSync: true };
      projected.events = [...(projected.events || []), event];
    } else if (command.type === 'lesson.create') {
      const projectedId = typeof command.entityId === 'string' && command.entityId.startsWith('local:') ? command.entityId : localIdFor(command.id);
      if (lookup(projectedId) !== null) continue;
      const lesson: Entity = { ...command.payload, id: projectedId, kind: command.payload.athleteId ? 'individual' : 'group', version: 0, pendingSync: true };
      projected.lessons = [...(projected.lessons || []), lesson];
    } else if (command.type === 'event.entry.create') {
      const resolved = resolveReferences(command, lookup);
      const entry: Entity = { ...(resolved || command).payload, id: localIdFor(command.id), status: 'queued', pendingSync: true };
      projected.eventEntries = [...(projected.eventEntries || []), entry];
    }
  }
  return projected;
}

export function resolveReferences(command: Command, lookup: (localId: string) => string | number | null): Command | null {
  let payload = command.payload;
  for (const field of ['eventId', 'lessonId'] as const) {
    const reference = payload[field];
    if (typeof reference !== 'string' || !reference.startsWith('local:')) continue;
    const resolved = lookup(reference);
    if (resolved === null) return null;
    payload = { ...payload, [field]: resolved };
  }
  return payload === command.payload ? command : { ...command, payload };
}
