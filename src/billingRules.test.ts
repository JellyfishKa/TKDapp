import { describe, expect, it } from 'vitest';
import { dueDateEndIso, parseAmountKopecks } from './billingRules';

describe('event charge inputs', () => {
  it('converts rubles to exact kopecks', () => {
    expect(parseAmountKopecks('1500,25')).toBe(150025);
    expect(parseAmountKopecks('1500.2')).toBe(150020);
    expect(parseAmountKopecks('0,01')).toBe(1);
  });
  it('rejects zero, extra decimals, negative and unsafe amounts', () => {
    for (const value of ['0', '1,001', '-1', 'abc', '999999999999999999999', '21474836,48']) expect(parseAmountKopecks(value)).toBeNull();
  });
  it('rejects impossible dates and accepts an optional due date', () => {
    expect(dueDateEndIso('')).toBeUndefined();
    expect(dueDateEndIso('2026-02-30')).toBeNull();
    expect(new Date(dueDateEndIso('2026-11-15')!).getDate()).toBe(15);
  });
});
