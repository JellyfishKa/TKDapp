import type { CommandDraft } from '../athletes/athleteForm';
import { asText, Collections, Command, entityName, Entity, sameId } from '../types';

// 0.9.0 «Сообщения родителей» (TKDsite services/parentBot/parentMessages.js): what linked parents wrote to the bot in VK
// about a child of the coach's groups (the server sends the last 90 days). The coach answers the parent himself; the only
// command is parentMessage.read { messageId }.

export type ParentMessageRow = { message: Entity; athlete?: Entity; title: string; unread: boolean };

const athleteOf = (row: Entity) => row.athleteId ?? row.athlete_id;
const createdAt = (row: Entity) => asText(row.createdAt ?? row.created_at);
const readAt = (row: Entity) => row.readAt ?? row.read_at;
const isUnread = (row: Entity) => !readAt(row);

/** Messages newest first, each with its child. */
export function parentMessageRows(collections: Collections): ParentMessageRow[] {
  return [...(collections.parentMessages || [])]
    .sort((a, b) => createdAt(b).localeCompare(createdAt(a)) || Number(b.id) - Number(a.id))
    .map(message => {
      const athlete = (collections.athletes || []).find(row => sameId(row.id, athleteOf(message)));
      return { message, athlete, title: athlete ? `Сообщение от родителя: ${entityName(athlete)}` : 'Сообщение от родителя', unread: isUnread(message) };
    });
}

export function unreadCount(collections: Collections): number {
  return (collections.parentMessages || []).filter(isUnread).length;
}

/** parentMessage.read for one message. */
export function buildMessageRead(message: Entity): CommandDraft {
  if (!isUnread(message)) return { ok: false, error: 'Сообщение уже прочитано.' };
  return { ok: true, type: 'parentMessage.read', payload: { messageId: Number(message.id) }, entity: message };
}

/** A queued «прочитано» shows at once; the snapshot brings the server's time and the name of the reader. */
export function projectMessageRead(collections: Collections, command: Command): Pick<Collections, 'parentMessages'> {
  const messages = collections.parentMessages || [];
  const stamp = new Date().toISOString();
  return { parentMessages: messages.map(row => sameId(row.id, command.payload.messageId) && isUnread(row) ? { ...row, readAt: stamp, pendingSync: true } : row) };
}
