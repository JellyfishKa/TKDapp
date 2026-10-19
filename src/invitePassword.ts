export function validateInvitePassword(password: string, confirmation: string): string {
  if (password.length < 10) return 'Пароль должен содержать не менее 10 символов.';
  if (!confirmation) return 'Повторите пароль для подтверждения.';
  if (password !== confirmation) return 'Пароли не совпадают. Повторите пароль.';
  return '';
}

export async function submitInvite(
  accept: (server: string, code: string, password: string) => Promise<unknown>,
  server: string, code: string, password: string, confirmation: string,
): Promise<void> {
  const error = validateInvitePassword(password, confirmation);
  if (error) throw new Error(error);
  await accept(server, code.trim(), password);
}
