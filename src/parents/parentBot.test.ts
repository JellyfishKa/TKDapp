import { describe, expect, it } from 'vitest';
import { PARENT_BOT_OFF_TEXT, childName, parentBotLine, parentLinkCount } from './parentBot';
import { normalizeLicense } from '../license';
import type { Collections } from '../types';

const plan = (plan: 'base' | 'individual', parents: boolean) => normalizeLicense({
  plan, limits: { clubs: null, athletes: null, coaches: null, application: null },
  features: { onlinePayments: parents, excelReports: parents, parents }, usage: { clubs: 1, athletes: 1, coaches: 1, applications: {} },
});
const individual = plan('individual', true);
const baseWithoutParents = plan('base', false);
const c: Collections = { parentLinks: [{ id: 2, familyId: 2, parents: 2 }] };

describe('parents in the VK bot', () => {
  it('child name: first name when filled, else the full name', () => {
    expect(childName({ id: 3, fullName: 'Иванов Иван', firstName: 'Иван' })).toBe('Иван');
    expect(childName({ id: 4, fullName: 'Петрова Мария', firstName: '' })).toBe('Петрова Мария');
    expect(childName(undefined)).toBe('');
  });
  it('link count of a family: 0 without a row, string and number ids alike', () => {
    expect(parentLinkCount(c, 2)).toBe(2);
    expect(parentLinkCount(c, '2')).toBe(2);
    expect(parentLinkCount(c, 5)).toBe(0);
    expect(parentLinkCount({}, 2)).toBe(0);
  });
  it('bot line of the athlete card', () => {
    expect(parentBotLine(c, 2, individual)).toBe('Родителей в боте VK: 2');
    expect(parentBotLine(c, 5, individual)).toBe('Родители не подключены к боту VK. Попросите написать «Начать» в сообщения сообщества федерации.');
    expect(parentBotLine(c, 2, baseWithoutParents)).toBe('Родителей в боте VK: 2');
    expect(parentBotLine(c, 2, null)).toBe('Родителей в боте VK: 2');   // old server: no license, nothing is off
  });
});
