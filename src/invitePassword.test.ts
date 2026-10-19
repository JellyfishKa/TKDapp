import { describe, expect, it, vi } from 'vitest';
import { submitInvite, validateInvitePassword } from './invitePassword';

describe('invite password confirmation', () => {
  it('requires ten characters and exact confirmation', () => {
    expect(validateInvitePassword('short', 'short')).toBe('Пароль должен содержать не менее 10 символов.');
    expect(validateInvitePassword('abcdefghij', 'abcdefghiJ')).toBe('Пароли не совпадают. Повторите пароль.');
    expect(validateInvitePassword('abcdefghij', '')).toBe('Повторите пароль для подтверждения.');
    expect(validateInvitePassword('abcdefghij', 'abcdefghij')).toBe('');
  });

  it.each([['short', 'short'], ['abcdefghij', 'abcdefghiJ'], ['abcdefghij', '']])('does not send invalid passwords', async (password, confirmation) => {
    const accept = vi.fn();
    await expect(submitInvite(accept, 'server', 'code', password, confirmation)).rejects.toThrow();
    expect(accept).not.toHaveBeenCalled();
  });

  it('preserves spaces and case in the chosen password', async () => {
    const accept = vi.fn().mockResolvedValue(undefined);
    await submitInvite(accept, 'server', ' code ', ' Abcdefghij ', ' Abcdefghij ');
    expect(accept).toHaveBeenCalledWith('server', 'code', ' Abcdefghij ');
  });
});
