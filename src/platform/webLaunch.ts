/**
 * Which federation server the web app starts with when nothing is saved yet. The web app lives on the federation's
 * own server (e.g. https://tkdrm.ru/app/), so that server is the default.
 * A link `?server=…` is honoured only when it names this same site: a link to another server must not be able to
 * send a sign-in (password) there. Any other value is ignored and the «Подключение к федерации» screen is shown
 * (`server: null`), where the address can be typed in on purpose. The parameter is always removed from the address bar.
 */
export function webLaunchServer(href: string): { server: string | null; fromLink: boolean; cleanHref: string | null } {
  const url = new URL(href);
  const linked = url.searchParams.get('server');
  if (linked === null) return { server: url.origin, fromLink: false, cleanHref: null };
  url.searchParams.delete('server');
  const cleanHref = url.toString();
  let linkedOrigin: string | null = null;
  try { linkedOrigin = new URL(linked.trim()).origin; } catch { /* Not an address. */ }
  if (linkedOrigin !== url.origin) return { server: null, fromLink: true, cleanHref };
  return { server: url.origin, fromLink: true, cleanHref };
}
