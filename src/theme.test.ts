import { describe, expect, it } from 'vitest';
import { foregroundOn, readableAccent } from './theme';

describe('federation theme contrast', () => {
  it('uses dark lettering on a light primary color', () => {
    expect(foregroundOn('#FFF799')).toBe('#15293B');
    expect(readableAccent('#FFF799')).toBe('#15293B');
  });

  it('uses white lettering on a dark primary color', () => {
    expect(foregroundOn('#123456')).toBe('#FFFFFF');
    expect(readableAccent('#123456')).toBe('#123456');
  });

  it('uses a readable fallback for invalid colors', () => {
    expect(foregroundOn('red')).toBe('#15293B');
    expect(readableAccent('red')).toBe('#15293B');
  });

  it('keeps midtone buttons above the minimum text contrast', () => {
    expect(foregroundOn('#777777')).toBe('#000000');
  });
});
