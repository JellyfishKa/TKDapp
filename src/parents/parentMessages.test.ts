import { describe, expect, it } from 'vitest';
import { projectPending } from '../offlineQueue';
import { commandLabel } from '../screens/model';
import type { Collections } from '../types';
import { buildMessageRead, parentMessageRows, projectMessageRead, unreadCount } from './parentMessages';

// 0.9.0 parents' messages (TKDsite parentMessage.read). Demo data only.
const c: Collections = {
  athletes: [{ id: 3, fullName: 'Иванов Иван' }, { id: 4, fullName: 'Иванова Мария' }],
  parentMessages: [
    { id: 8, athleteId: 3, familyId: 2, text: 'Опоздаем', createdAt: '2026-11-08T10:00:00.000Z', readAt: null, readBy: null },
    { id: 9, athleteId: 4, familyId: 2, text: 'Не поедем на турнир', createdAt: '2026-11-08T12:00:00.000Z', readAt: null, readBy: null },
    { id: 7, athleteId: 3, familyId: 2, text: 'Заболел', createdAt: '2026-11-07T09:00:00.000Z', readAt: '2026-11-07T10:00:00.000Z', readBy: 12, readByName: 'Тренер' },
  ],
};

describe('parents messages', () => {
  it('rows newest first with the child, unread count, read command and its offline projection', () => {
    const rows = parentMessageRows(c);
    expect(rows.map(r => [r.message.id, r.title, r.unread])).toEqual([
      [9, 'Сообщение от родителя: Иванова Мария', true],
      [8, 'Сообщение от родителя: Иванов Иван', true],
      [7, 'Сообщение от родителя: Иванов Иван', false],
    ]);
    expect(rows[0].athlete?.id).toBe(4);
    expect(unreadCount(c)).toBe(2);
    expect(unreadCount({})).toBe(0);

    const draft = buildMessageRead(c.parentMessages![0]);
    expect(draft).toEqual({ ok: true, type: 'parentMessage.read', payload: { messageId: 8 }, entity: c.parentMessages![0] });
    expect(buildMessageRead(c.parentMessages![2])).toEqual({ ok: false, error: 'Сообщение уже прочитано.' });

    const projected = projectMessageRead(c, { id: 'cmd-1', type: 'parentMessage.read', payload: { messageId: 8 } });
    expect(projected.parentMessages?.find(m => m.id === 8)).toMatchObject({ pendingSync: true });
    expect(projected.parentMessages?.find(m => m.id === 8)?.readAt).toBeTruthy();
    expect(projected.parentMessages?.find(m => m.id === 9)?.readAt).toBeNull();
    expect(unreadCount({ ...c, ...projected })).toBe(1);
    // Already read: the row is not touched.
    expect(projectMessageRead(c, { id: 'cmd-2', type: 'parentMessage.read', payload: { messageId: 7 } }).parentMessages).toEqual(c.parentMessages);
  });

  it('the queue projection and the label of the command', () => {
    const queued = projectPending(c, [{ id: 'cmd-1', type: 'parentMessage.read', payload: { messageId: 9 } }]);
    expect(unreadCount(queued)).toBe(1);
    expect(commandLabel('parentMessage.read')).toBe('Отметка «прочитано» у сообщения родителя');
  });

  it('a message of an athlete outside the snapshot still lists, without the child name', () => {
    const rows = parentMessageRows({ parentMessages: [{ id: 1, athleteId: 99, text: 'Привет', createdAt: '2026-11-08T10:00:00.000Z' }] });
    expect(rows[0].title).toBe('Сообщение от родителя');
    expect(rows[0].athlete).toBeUndefined();
  });
});
