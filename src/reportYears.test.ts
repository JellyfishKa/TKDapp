import { expect, it } from 'vitest';
import { defaultReportYear } from './reportYears';

it('selects the current school season across December, January and May', () => {
  expect(defaultReportYear('season', new Date(2026, 11, 20))).toBe(2026);
  expect(defaultReportYear('season', new Date(2027, 0, 20))).toBe(2026);
  expect(defaultReportYear('season', new Date(2027, 4, 20))).toBe(2026);
  expect(defaultReportYear('spring', new Date(2026, 11, 20))).toBe(2027);
  expect(defaultReportYear('spring', new Date(2027, 0, 20))).toBe(2027);
  expect(defaultReportYear('month', new Date(2027, 0, 20))).toBe(2027);
});
