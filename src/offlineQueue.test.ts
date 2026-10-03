import { describe, expect, it } from 'vitest';
import { attendanceKey, canonicalLessonId, localIdFor, pendingAttendanceFor, projectPending, resolveReferences, supersededAttendanceIds } from './offlineQueue';
import type { Command } from './types';

const event: Command = {
  id: '8cf2534f-53ce-430a-a81a-1667bde3283e', type: 'event.create',
  payload: { type: 'competition', clubId: 3, title: 'Кубок', startsOn: '2027-03-01', endsOn: '2027-03-02' },
};
const entry: Command = {
  id: 'e8f6e0d3-23b5-44ed-a319-20973f2e80a5', type: 'event.entry.create',
  payload: { eventId: localIdFor(event.id), athleteId: 17 },
};

describe('offline competition queue', () => {
  it('shows a new tournament and its athlete before they reach the server', () => {
    const original = { events: [{ id: 2, title: 'Старый кубок' }] };
    const projected = projectPending(original, [event, entry]);
    expect(projected.events).toHaveLength(2);
    expect(projected.events?.[1]).toMatchObject({ id: localIdFor(event.id), title: 'Кубок', pendingSync: true });
    expect(projected.eventEntries?.[0]).toMatchObject({ eventId: localIdFor(event.id), athleteId: 17, status: 'queued' });
    expect(original.events).toHaveLength(1);
  });

  it('sends the child only after the parent has a persistent server ID', () => {
    expect(resolveReferences(entry, () => null)).toBeNull();
    expect(resolveReferences(entry, local => local === localIdFor(event.id) ? 91 : null)?.payload.eventId).toBe(91);
    expect(entry.payload.eventId).toBe(localIdFor(event.id));
  });

  it('does not duplicate a parent already saved locally after a partial sync', () => {
    const projected = projectPending({ events: [{ id: 91, title: 'Кубок' }] }, [event, entry],
      local => local === localIdFor(event.id) ? '91' : null);
    expect(projected.events).toHaveLength(1);
    expect(projected.eventEntries?.[0].eventId).toBe('91');
  });
});

describe('offline lesson queue', () => {
  const lesson: Command = { id: 'lesson-parent', type: 'lesson.create', payload: { groupId: 3, athleteId: 17, startsAt: '2027-03-01T10:00:00Z', endsAt: '2027-03-01T11:00:00Z' } };
  const mark: Command = { id: 'lesson-child', type: 'attendance.upsert', baseVersion: 0, payload: { lessonId: localIdFor(lesson.id), athleteId: 17, present: true } };

  it('projects a pending individual lesson and resolves its attendance reference', () => {
    const projected = projectPending({ lessons: [] }, [lesson, mark]);
    expect(projected.lessons?.[0]).toMatchObject({ id: localIdFor(lesson.id), kind: 'individual', athleteId: 17, pendingSync: true });
    expect(resolveReferences(mark, () => null)).toBeNull();
    expect(resolveReferences(mark, local => local === localIdFor(lesson.id) ? 81 : null)?.payload.lessonId).toBe(81);
    expect(mark.payload.lessonId).toBe(localIdFor(lesson.id));
  });

  it('projects a pending group lesson and avoids a duplicate after ID mapping', () => {
    const groupLesson = { ...lesson, payload: { groupId: 3, startsAt: '2027-03-01T10:00:00Z', endsAt: '2027-03-01T11:00:00Z' } };
    expect(projectPending({}, [groupLesson]).lessons?.[0].kind).toBe('group');
    expect(projectPending({ lessons: [{ id: 81, groupId: 3 }] }, [groupLesson], () => '81').lessons).toHaveLength(1);
  });

  it('keeps the original local lesson ID visible while retrying a rejected create', () => {
    const retry = { ...lesson, id: 'retry-id', entityId: localIdFor(lesson.id) };
    expect(projectPending({}, [retry]).lessons?.[0].id).toBe(localIdFor(lesson.id));
  });

  it('treats mapped local and server lesson IDs as one attendance identity', () => {
    const serverMark: Command = { ...mark, id: 'server-mark', payload: { ...mark.payload, lessonId: 81, present: false } };
    const lookup = (local: string) => local === localIdFor(lesson.id) ? '81' : null;
    expect(canonicalLessonId(mark.payload.lessonId, lookup)).toBe(canonicalLessonId(81, lookup));
    expect(attendanceKey(mark, lookup)).toBe(attendanceKey(serverMark, lookup));
    expect(pendingAttendanceFor([mark], 81, 17, lookup)).toBe(true);
    expect(pendingAttendanceFor([mark, serverMark], 81, 17, lookup)).toBe(false);
    expect(supersededAttendanceIds([mark, serverMark], new Set(), lookup)).toEqual([mark.id]);
  });
});
