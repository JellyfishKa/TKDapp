import { fetchWithTimeout } from '../api';
import { Collections, Entity, asText } from '../types';

export const SCHEDULE_DAYS_BACK = 7;
export const SCHEDULE_DAYS_AHEAD = 14;

const pad = (value: number) => String(value).padStart(2, '0');
/** Local calendar date as YYYY-MM-DD (not UTC). */
export function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}
export function scheduleWindow(today: Date): { from: string; to: string } {
  return { from: localDateKey(addDays(today, -SCHEDULE_DAYS_BACK)), to: localDateKey(addDays(today, SCHEDULE_DAYS_AHEAD)) };
}

/**
 * Asks the server to create missing group lessons from the weekly schedule for today−7 … today+14.
 * Safe on every online sync: the endpoint is idempotent, and servers older than 0.2.0
 * (no such route: 404/405) yield 0 instead of an error. Other failures throw.
 */
export async function ensureScheduledLessons(base: string, token: string, today: Date = new Date()): Promise<number> {
  const response = await fetchWithTimeout(`${base}/api/mobile/lessons/from-schedule`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(scheduleWindow(today)),
  });
  if (response.status === 404 || response.status === 405) return 0;
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(json.error || json.message || `Ошибка сервера (${response.status})`) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return Number(json.created) || 0;
}

function startTime(lesson: Entity): number { return Date.parse(asText(lesson.startsAt)); }
function endTime(lesson: Entity): number {
  const end = Date.parse(asText(lesson.endsAt));
  return Number.isFinite(end) ? end : startTime(lesson);
}
const byStart = (a: Entity, b: Entity) => startTime(a) - startTime(b);

/** Lessons starting on the given local day (Date or 'YYYY-MM-DD'), earliest first. */
export function lessonsForDay(collections: Collections, day: Date | string): Entity[] {
  const key = typeof day === 'string' ? day.slice(0, 10) : localDateKey(day);
  return (collections.lessons || [])
    .filter(lesson => Number.isFinite(startTime(lesson)) && localDateKey(new Date(startTime(lesson))) === key)
    .sort(byStart);
}

/** Lessons that have not ended yet (including the one in progress), earliest first. */
export function upcomingLessons(collections: Collections, now: Date = new Date(), limit = 5): Entity[] {
  const at = now.getTime();
  return (collections.lessons || [])
    .filter(lesson => Number.isFinite(startTime(lesson)) && endTime(lesson) >= at)
    .sort(byStart)
    .slice(0, Math.max(0, limit));
}
