import { expect, it } from 'vitest';
import { describeProblem, isNetworkError, OFFLINE_MESSAGE } from './errors';

it('turns a raw Android connection failure into the plain offline text and keeps the detail', () => {
  const raw = new TypeError('fetch failed: java.net.ConnectException: Failed to connect to /10.0.2.2:3000');
  const problem = describeProblem(raw);
  expect(problem).toMatchObject({ offline: true, message: OFFLINE_MESSAGE });
  expect(problem.message).toBe('Нет связи с сервером. Изменения сохранены на этом устройстве и отправятся позже.');
  expect(problem.message).not.toContain('java');
  expect(problem.technical).toContain('java.net.ConnectException');
  expect(isNetworkError(new Error('Network request failed'))).toBe(true);
});

it('keeps Russian server messages and hides English ones behind a neutral sentence', () => {
  const denied = Object.assign(new Error('Нет доступа к занятию'), { status: 403 });
  expect(describeProblem(denied)).toMatchObject({ offline: false, message: 'Нет доступа к занятию' });
  const crash = Object.assign(new Error('Internal Server Error'), { status: 500 });
  expect(describeProblem(crash)).toMatchObject({ offline: false, message: 'Сервер ответил ошибкой (500).', technical: 'Internal Server Error' });
  expect(isNetworkError(crash)).toBe(false);
});

it('treats VPN / TLS / proxy drops as offline network errors', () => {
  expect(isNetworkError(new Error('javax.net.ssl.SSLHandshakeException: Connection closed by peer'))).toBe(true);
  expect(isNetworkError(new Error('net::ERR_TUNNEL_CONNECTION_FAILED'))).toBe(true);
  expect(isNetworkError(new Error('write EPIPE'))).toBe(true);
});
