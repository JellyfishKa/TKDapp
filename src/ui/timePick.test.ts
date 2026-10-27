import { describe, expect, it } from 'vitest';
import { DAY_HOURS, MINUTES, formatClock, hourChoices, localClockOf, localDateTime, localDayOf, minuteChoices, parseClock, withHour, withMinute } from './timePick';

describe('time picker helpers', () => {
  it('parses and formats a time of day', () => {
    expect(parseClock('18:30')).toEqual({ hour: 18, minute: 30 });
    expect(parseClock('8:05')).toEqual({ hour: 8, minute: 5 });
    expect(parseClock('18:30:00')).toEqual({ hour: 18, minute: 30 });
    expect(parseClock('24:00')).toBeNull();
    expect(parseClock('18.30')).toBeNull();
    expect(formatClock({ hour: 7, minute: 5 })).toBe('07:05');
  });
  it('a chip changes the hour or the minutes and keeps the other part', () => {
    expect(withHour('18:30', 19)).toBe('19:30');
    expect(withHour('', 9)).toBe('09:00');
    expect(withMinute('18:30', 45)).toBe('18:45');
    expect(withMinute('', 15)).toBe('18:15');
  });
  it('choices: training hours and 5-minute steps, plus an off-grid value already stored', () => {
    expect(DAY_HOURS[0]).toBe(7);
    expect(DAY_HOURS[DAY_HOURS.length - 1]).toBe(22);
    expect(hourChoices('18:00')).toEqual(DAY_HOURS);
    expect(hourChoices('06:30')).toEqual([6, ...DAY_HOURS]);
    expect(hourChoices('', true)).toHaveLength(24);
    expect(MINUTES).toEqual([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]);
    expect(minuteChoices('18:07')).toContain(7);
  });
  it('local date and time', () => {
    const date = localDateTime('2026-10-28', '18:30')!;
    expect([date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes()]).toEqual([2026, 9, 28, 18, 30]);
    expect(localDateTime('2026-02-31', '18:30')).toBeNull();
    expect(localDateTime('2026-10-28', '')).toBeNull();
    expect(localDayOf(date)).toBe('2026-10-28');
    expect(localClockOf(date)).toBe('18:30');
  });
});
