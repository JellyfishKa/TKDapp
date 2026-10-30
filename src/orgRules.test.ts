import { describe, expect, it } from 'vitest';
import { canManage, cascadeQuestion, hallsForMove, nameError, orgRights, orgTree, plural, scheduleError, scheduleTitle } from './orgRules';
import type { Collections } from './types';

const data = (): Collections => ({
  clubs: [{ id: 1, name: 'Север' }, { id: 2, name: 'Архивный', archivedAt: '2026-10-01' }],
  points: [{ id: 10, clubId: 1, name: 'Зал Б' }, { id: 11, clubId: 1, name: 'Зал А' }, { id: 12, clubId: 1, name: 'Старый зал', archivedAt: '2026-10-01' }, { id: 20, clubId: 2, name: 'Чужой' }],
  groups: [{ id: 100, pointId: 10, name: 'Младшие' }, { id: 101, pointId: 10, name: 'Старшие' }, { id: 102, pointId: 10, name: 'Взрослые' }, { id: 103, pointId: 10, name: 'Ушедшая', archivedAt: '2026-10-01' }],
  schedules: [{ id: 1, groupId: 100, weekday: 3, startsTime: '18:00:00' }, { id: 2, groupId: 100, weekday: 0, startsTime: '19:00' }, { id: 3, groupId: 100, weekday: 1, startsTime: '17:00', active: false }],
});

describe('role gating', () => {
  it('clubs only for the federation admin; halls, groups and schedules also for club leaders', () => {
    expect(orgRights('federation_admin')).toEqual({ clubs: true, inside: true });
    expect(orgRights('club_leader')).toEqual({ clubs: false, inside: true });
    expect(orgRights('coach')).toEqual({ clubs: false, inside: false });
    expect(canManage('club_leader', 'club')).toBe(false);
    expect(canManage('club_leader', 'schedule')).toBe(true);
    expect(canManage('coach', 'group')).toBe(false);
  });
});

describe('form validation', () => {
  it('names', () => {
    expect(nameError(' ')).toMatch(/не короче 2/);
    expect(nameError('А')).toMatch(/не короче 2/);
    expect(nameError('  Зал  ')).toBeNull();
    expect(nameError('x'.repeat(256))).toMatch(/255/);
  });
  it('schedule slot', () => {
    expect(scheduleError(0, '18:00', '60')).toBeNull();
    expect(scheduleError(6, '07:05', '480')).toBeNull();
    expect(scheduleError(7, '18:00', '60')).toMatch(/день недели/);
    expect(scheduleError(0, '24:00', '60')).toMatch(/Время/);
    expect(scheduleError(0, '8:00', '60')).toMatch(/Время/);
    expect(scheduleError(0, '18:00', '0')).toMatch(/1 до 480/);
    expect(scheduleError(0, '18:00', '481')).toMatch(/1 до 480/);
    expect(scheduleError(0, '18:00', '45.5')).toMatch(/1 до 480/);
    expect(scheduleError(0, '18:00', '')).toMatch(/1 до 480/);
  });
});

describe('cascade question', () => {
  it('counts active children with Russian plurals', () => {
    expect(cascadeQuestion(data(), 'point', 10)).toBe('В зале 3 группы — убрать в архив вместе с ними?');
    expect(cascadeQuestion(data(), 'club', 1)).toBe('В клубе 2 зала — убрать в архив вместе с ними?');
    expect(cascadeQuestion(data(), 'group', 100)).toBe('У группы есть время в расписании (2) — убрать в архив вместе с ним?');
    expect(cascadeQuestion(data(), 'point', 11)).toMatch(/Внутри ещё есть/);
    expect([1, 2, 5, 11, 21, 22, 25].map(n => plural(n, ['группа', 'группы', 'групп']))).toEqual(['группа', 'группы', 'групп', 'групп', 'группа', 'группы', 'групп']);
  });
});

describe('tree', () => {
  it('club → halls → groups → schedule, archived hidden unless shown', () => {
    const tree = orgTree(data(), false);
    expect(tree.map(n => n.row.id)).toEqual([1]);
    expect(tree[0].children.map(n => n.row.id)).toEqual([11, 10]);
    const hall = tree[0].children[1];
    expect(hall.children.map(n => n.row.name)).toEqual(['Взрослые', 'Младшие', 'Старшие']);
    expect(hall.children[1].children.map(n => scheduleTitle(n.row))).toEqual(['Пн, 19:00', 'Чт, 18:00']);

    const full = orgTree(data(), true);
    expect(full.map(n => [n.row.id, n.archived])).toEqual([[2, true], [1, false]]);
    const north = full.find(n => n.row.id === 1)!;
    expect(north.children.map(n => n.row.id)).toEqual([11, 10, 12]);
    expect(north.children.find(n => n.row.id === 10)!.children.find(n => n.row.id === 100)!.children.map(n => [n.row.id, n.archived])).toEqual([[2, false], [3, true], [1, false]]);
  });
  it('a group moves only between active halls of its club', () => {
    expect(hallsForMove(data(), { id: 100, pointId: 10 }).map(p => p.id)).toEqual([11, 10]);
  });
});
