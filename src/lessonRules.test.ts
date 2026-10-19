import { describe, expect, it } from 'vitest';
import { isConducted, lessonTookPlace, markedLessonIds } from './lessonRules';

describe('lesson "took place" rule', () => {
  const now = Date.parse('2026-10-19T12:00:00Z');
  const marked = markedLessonIds([{ id: 'a', lessonId: 2, athleteId: 7, present: false }, { id: 'b', lessonId: null, athleteId: 7 }]);

  it('collects lessons with any mark, present or absent', () => {
    expect([...marked]).toEqual(['2']);
  });
  it('treats a conducted flag or a conductedBy as conducted', () => {
    expect(isConducted({ id: 1, conducted: true })).toBe(true);
    expect(isConducted({ id: 1, conductedBy: 5 })).toBe(true);
    expect(isConducted({ id: 1, conductedBy: '' })).toBe(false);
    expect(isConducted({ id: 1, conductedBy: null, conducted: false })).toBe(false);
  });
  it('counts only started lessons that were conducted or have marks', () => {
    expect(lessonTookPlace({ id: 1, startsAt: '2026-10-18T12:00:00Z', conducted: true }, marked, now)).toBe(true);
    expect(lessonTookPlace({ id: 2, startsAt: '2026-10-18T12:00:00Z' }, marked, now)).toBe(true);
    expect(lessonTookPlace({ id: 3, startsAt: '2026-10-18T12:00:00Z' }, marked, now)).toBe(false);
    expect(lessonTookPlace({ id: 2, startsAt: '2026-10-20T12:00:00Z' }, marked, now)).toBe(false);
    expect(lessonTookPlace({ id: 1, startsAt: 'garbage', conducted: true }, marked, now)).toBe(false);
    expect(lessonTookPlace({ id: 1, startsAt: '2026-10-19T12:00:00Z', conducted: true }, marked, new Date(now))).toBe(true);
  });
});
