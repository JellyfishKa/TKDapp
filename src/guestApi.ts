import { UNEXPECTED_ANSWER_MESSAGE, fetchWithTimeout } from './api';
import type { GuestCandidate } from './guestVisits';

// 0.8.0 guest search (online only): GET /api/mobile/athletes/guest-search?q=… — active athletes of the whole
// federation, at most 20, with only id, name, club, birth year and whether the current month is paid.
type RawGuest = { id?: string | number; fullName?: unknown; clubName?: unknown; birthYear?: unknown; monthPaid?: unknown };

export function toGuestCandidate(raw: RawGuest): GuestCandidate {
  const year = Number(raw.birthYear);
  return {
    id: String(raw.id ?? ''), fullName: typeof raw.fullName === 'string' ? raw.fullName : '',
    clubName: typeof raw.clubName === 'string' && raw.clubName ? raw.clubName : null,
    birthYear: Number.isInteger(year) && year > 1900 ? year : null,
    monthPaid: typeof raw.monthPaid === 'boolean' ? raw.monthPaid : null,
  };
}

/** Throws an Error with `status` (401 → the caller renews the token once; no status → no connection). */
export async function fetchGuests(base: string, token: string, query: string): Promise<GuestCandidate[]> {
  const response = await fetchWithTimeout(`${base}/api/mobile/athletes/guest-search?q=${encodeURIComponent(query.trim())}`, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
  });
  const parsed = await response.json().then(value => ({ value }), () => null);
  const json = parsed?.value ?? {};
  if (!response.ok) {
    const error = new Error(json.error || `Ошибка сервера (${response.status})`) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  // 0.8.2: a 2xx page that is not JSON (a Wi-Fi login page) is not «никого не нашли» — same rule as request() in api.ts.
  if (!parsed) {
    const error = new Error(UNEXPECTED_ANSWER_MESSAGE) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return (Array.isArray(json.athletes) ? json.athletes : []).map(toGuestCandidate).filter((row: GuestCandidate) => row.id && row.fullName);
}
