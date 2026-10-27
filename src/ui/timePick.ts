// Time picker (0.8.x): hours and minutes as chips instead of typing «18:00» — the same on Android, iPhone and PC
// browsers, no native module. Pure helpers, unit-tested; the component is ui/TimePicker.tsx.

/** Hours offered first (training hours); the others appear under «другой час». */
export const DAY_HOURS = Array.from({ length: 16 }, (_, index) => index + 7); // 07 … 22
export const ALL_HOURS = Array.from({ length: 24 }, (_, index) => index);
export const MINUTES = Array.from({ length: 12 }, (_, index) => index * 5); // 00, 05 … 55

const pad = (value: number) => String(value).padStart(2, '0');
export type Clock = { hour: number; minute: number };

/** «18:30» / «8:05» / «18:30:00» → {hour, minute}; null when it is not a time of day. */
export function parseClock(text: string): Clock | null {
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(text.trim());
  if (!match) return null;
  const hour = Number(match[1]), minute = Number(match[2]);
  return hour <= 23 && minute <= 59 ? { hour, minute } : null;
}
export const formatClock = ({ hour, minute }: Clock) => `${pad(hour)}:${pad(minute)}`;

/** The value with another hour (minutes kept; 00 when nothing was chosen). */
export function withHour(value: string, hour: number): string {
  return formatClock({ hour, minute: parseClock(value)?.minute ?? 0 });
}
/** The value with other minutes (the hour kept; 18 when nothing was chosen). */
export function withMinute(value: string, minute: number): string {
  return formatClock({ hour: parseClock(value)?.hour ?? 18, minute });
}
/** Hour chips to show: training hours, plus the chosen hour when it is outside them (or every hour on request). */
export function hourChoices(value: string, all = false): number[] {
  if (all) return ALL_HOURS;
  const hour = parseClock(value)?.hour;
  return hour === undefined || DAY_HOURS.includes(hour) ? DAY_HOURS : [...DAY_HOURS, hour].sort((a, b) => a - b);
}
/** Minute chips: every 5 minutes, plus the chosen minute when it is not on the 5-minute grid (e.g. 18:07 from the server). */
export function minuteChoices(value: string): number[] {
  const minute = parseClock(value)?.minute;
  return minute === undefined || MINUTES.includes(minute) ? MINUTES : [...MINUTES, minute].sort((a, b) => a - b);
}

/** Local date of 'YYYY-MM-DD' plus «ЧЧ:ММ»; null when either is not valid. */
export function localDateTime(day: string, clock: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  const time = parseClock(clock);
  if (!match || !time) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), time.hour, time.minute);
  return date.getDate() === Number(match[3]) && date.getMonth() === Number(match[2]) - 1 ? date : null;
}
/** Local calendar day 'YYYY-MM-DD' and «ЧЧ:ММ» of a date. */
export const localDayOf = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
export const localClockOf = (date: Date) => formatClock({ hour: date.getHours(), minute: date.getMinutes() });
