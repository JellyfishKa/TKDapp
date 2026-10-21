import { fetchWithTimeout } from './api';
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
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(json.error || `Ошибка сервера (${response.status})`) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return (Array.isArray(json.athletes) ? json.athletes : []).map(toGuestCandidate).filter((row: GuestCandidate) => row.id && row.fullName);
}
