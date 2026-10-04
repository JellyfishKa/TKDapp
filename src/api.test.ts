import { describe, expect, it } from 'vitest';
import { normalizeServerUrl } from './api';

describe('federation server address', () => {
  it('explains an invalid address in Russian', () => {
    expect(() => normalizeServerUrl('thttp')).toThrow('Введите полный адрес сервера');
  });

  it('accepts the HTTPS origin', () => {
    expect(normalizeServerUrl('https://tkdrm.ru/')).toBe('https://tkdrm.ru');
  });
});
