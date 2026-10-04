export type PeriodKind = 'month' | 'autumn' | 'spring' | 'season';

export function defaultReportYear(kind: PeriodKind, today: Date): number {
  const year = today.getFullYear();
  const month = today.getMonth() + 1;
  if (kind === 'month') return year;
  if (kind === 'spring') return month >= 9 ? year + 1 : year;
  return month >= 9 ? year : year - 1;
}
