import { describe, expect, it } from 'vitest';
import { startPhase } from './startPhase';

describe('startPhase', () => {
  it('a saved PIN always asks for it', () => {
    expect(startPhase(true, false)).toBe('pin');
    expect(startPhase(true, true)).toBe('pin');
  });
  it('native: a session without a PIN goes on to «Придумайте PIN» (as before)', () => {
    expect(startPhase(false, false)).toBe('setupPin');
  });
  it('web: a session without a PIN is signed out, never resumed', () => {
    expect(startPhase(false, true)).toBe('signedOut');
  });
});
