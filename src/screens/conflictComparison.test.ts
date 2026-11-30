import { describe, expect, it } from 'vitest';
import type { Conflict, Entity, Staff } from '../types';
import { conflictComparison, partialComparison } from './conflictComparison';

const staff: Staff = { id: 1, fullName: 'Тренер', role: 'coach', groupIds: [] };
function rows(type: string, payload: Record<string, unknown>, entity?: Entity) {
  const conflict: Conflict = { id: 'a', command: { id: 'a', type, payload }, result: { id: 'a', status: 'conflict', entity, serverVersion: entity ? 2 : 0 } };
  return conflictComparison(conflict, { points: [{ id: 2, name: 'Малый зал' }] }, staff);
}
describe('readable conflict details', () => {
  it('preserves explicit absence, false values and missing records', () => {
    expect(rows('attendance.upsert', { present: false }, { id: 1, present: true })).toEqual([{ label: 'Посещение', mine: 'Не был', server: 'Был' }]);
    expect(rows('attendance.upsert', { present: true })[0].server).toBe('Запись отсутствовала');
  });
  it('compares the raw server field with the local hall by name', () => {
    expect(rows('athlete.assignPoint', { pointId: 2 }, { id: 1, home_point_id: null })[0]).toEqual({ label: 'Зал', mine: 'Малый зал', server: 'Не указано' });
  });
  it('shows changes to the tournament deadline and flags fields outside the comparison', () => {
    const payload = { eventId: 3, title: 'Чемпионат', registrationDeadline: '2026-11-21', paymentRequired: false };
    expect(rows('event.update', payload, { id: 3, title: payload.title, registration_deadline: '2026-11-20', payment_required: true }))
      .toEqual([{ label: 'Приём заявок до', mine: '21.11.2026', server: '20.11.2026' }, { label: 'Требуется оплата', mine: 'Нет', server: 'Да' }]);
    const c: Conflict = { id: 'a', command: { id: 'a', type: 'event.update', payload }, result: { id: 'a', status: 'conflict' } };
    expect(partialComparison(c)).toBe(false);
    expect(partialComparison({ ...c, command: { ...c.command, payload: { ...payload, other: true } } })).toBe(true);
  });
  it('compares changed dates and omits unchanged fields and internal data', () => {
    const result = rows('athlete.update', { fullName: 'А. Б.', birthDate: '2014-01-01', extra: 'private' },
      { id: 1, full_name: 'А. Б.', birth_date: '2014-01-02', extra: 'private' });
    expect(result).toEqual([{ label: 'Дата рождения', mine: '01.01.2014', server: '02.01.2014' }]);
  });
});
