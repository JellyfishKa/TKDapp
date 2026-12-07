// Plain-language error texts. Raw exception text (e.g. «fetch failed: java.net.ConnectException …») is kept only
// as `technical` for «Подробнее» and logs, never as the main message.

export type ProblemInfo = {
  /** No answer from the server at all (no internet, wrong address, server down). */
  offline: boolean;
  /** Text for the person using the app. */
  message: string;
  /** Original error text for «Подробнее». */
  technical: string;
};

const NETWORK_PATTERN = /network request failed|fetch failed|failed to fetch|networkerror|connectexception|unknownhostexception|unable to resolve host|sockettimeout|timed? ?out|econnrefused|econnreset|enotfound|ehostunreach|enetunreach|epipe|broken pipe|socket closed|ssl|tls|cert|err_network|err_connection|err_tunnel|proxy|connection (refused|reset|abort)|abort/i;
export const OFFLINE_MESSAGE = 'Нет связи с сервером. Изменения сохранены на этом устройстве и отправятся позже.';
export const OFFLINE_SIGN_IN_MESSAGE = 'Нет связи с сервером. Проверьте интернет и адрес сервера.';

function technicalText(error: unknown): string {
  if (error instanceof Error) return [error.name && error.name !== 'Error' ? error.name : '', error.message].filter(Boolean).join(': ');
  return error === null || error === undefined ? '' : String(error);
}

/** True when the request never got an HTTP answer (fetch threw); errors from the server carry a numeric `status`. */
export function isNetworkError(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === 'number') return false;
  return error instanceof TypeError || NETWORK_PATTERN.test(technicalText(error));
}

/** Server-side errors already come in Russian from the API; anything else becomes a neutral sentence. */
export function describeProblem(error: unknown, offlineMessage = OFFLINE_MESSAGE): ProblemInfo {
  const technical = technicalText(error);
  if (isNetworkError(error)) return { offline: true, message: offlineMessage, technical };
  const status = (error as { status?: unknown } | null)?.status;
  const text = error instanceof Error ? error.message.trim() : '';
  const readable = /[А-Яа-яЁё]/.test(text) ? text : typeof status === 'number' ? `Сервер ответил ошибкой (${status}).` : 'Что-то пошло не так. Попробуйте ещё раз.';
  return { offline: false, message: readable, technical };
}
