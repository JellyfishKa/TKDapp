import { describe, expect, it } from 'vitest';
import { Collections } from '../types';
import { canReceiveGrants, groupCoaches, inviteShareMessage, leaderClubNames, staffHalls } from './staffLogic';

const collections: Collections = {
  points: [{ id: 1, name: 'Зал Север', clubId: 1 }, { id: 2, name: 'Зал Юг', clubId: 1 }],
  groups: [{ id: 10, name: 'Младшие', pointId: 1 }, { id: 11, name: 'Старшие', pointId: 1 }, { id: 20, name: 'Дети', pointId: 2 }],
  staffGrants: [{ id: '4:10', staffId: 4, staffName: 'Иван', staffRole: 'coach', groupId: 10 }, { id: '5:20', staffId: 5, staffName: 'Пётр', staffRole: 'club_leader', groupId: 20 }],
};
const member = { id: 4, fullName: 'Иван', email: 'i@x.ru', role: 'coach' as const, active: true, groupIds: [10, 11, 20], clubIds: [] };

describe('staff logic', () => {
  it('groups granted groups by hall and detects whole halls', () => {
    const halls = staffHalls({ groupIds: [10, 11, 20] }, collections);
    expect(halls.map(h => [h.point.id, h.groups.length, h.wholeHall])).toEqual([[1, 2, true], [2, 1, true]]);
    expect(staffHalls({ groupIds: [10] }, collections)[0].wholeHall).toBe(false);
  });

  it('lists group coaches from the server list or from synced grants', () => {
    expect(groupCoaches(20, collections, [member])).toEqual([{ staffId: '4', name: 'Иван', role: 'coach', active: true }]);
    expect(groupCoaches('20', collections).map(c => c.name)).toEqual(['Пётр']);
  });

  it('allows grants only to active coaches and leaders', () => {
    expect(canReceiveGrants(member)).toBe(true);
    expect(canReceiveGrants({ ...member, active: false })).toBe(false);
    expect(canReceiveGrants({ ...member, role: 'federation_admin' })).toBe(false);
  });

  it('builds a step-by-step invite message', () => {
    const text = inviteShareMessage({ base: 'https://tkdrm.ru', fullName: 'Иван', email: 'i@x.ru', code: 'abc', expiresInHours: 72, role: 'coach' });
    expect(text).toContain('https://tkdrm.ru');
    expect(text).toContain('«У меня есть код приглашения»');
    expect(text).not.toContain('«Принять приглашение»');
    expect(text).toContain('abc');
    expect(text).toContain('два раза');
    expect(text).toContain('i@x.ru');
    expect(text).toContain('72 ч');
  });
});

describe('club leaders and invite wording', () => {
  const collections: Collections = { clubs: [{ id: 1, name: 'Тигры' }, { id: 2, name: 'Барсы' }] };
  it('shows a club leader\'s whole clubs instead of «Группы не назначены»', () => {
    expect(leaderClubNames({ role: 'club_leader', clubIds: [1, 2, 9] }, collections)).toBe('Тигры, Барсы, клуб № 9');
    expect(leaderClubNames({ role: 'club_leader', clubIds: [] }, collections)).toBe('');
    expect(leaderClubNames({ role: 'coach', clubIds: [1] }, collections)).toBe('');
  });
  it('asks not to forward the code, in plain words', () => {
    const message = inviteShareMessage({ base: 'https://tkd.example', fullName: 'Иван', email: 'i@example.com', code: 'x'.repeat(64), expiresInHours: 72, role: 'coach' });
    expect(message).toContain('Не пересылайте код другим людям.');
    expect(message).not.toContain('Никому, кроме себя');
  });
});
