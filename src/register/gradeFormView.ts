import { date } from '../ui/format';

/** Which button the coach pressed last; the error is shown right under it so it is not lost off-screen. */
export type ErrorSource = 'profile' | 'grade' | 'other';

export function errorPlacement(error: string, source: ErrorSource): { top: string; profile: string; grade: string } {
  return {
    top: source === 'other' ? error : '',
    profile: source === 'profile' ? error : '',
    grade: source === 'grade' ? error : '',
  };
}

/** One history row: «6 гуп · 01.06.2026», or «6 гуп · дата неизвестна» for a record without an exam date. */
export function gradeLine(grade: string, examDate: unknown): string {
  const shown = date(examDate);
  return `${grade} · ${shown || 'дата неизвестна'}`;
}
