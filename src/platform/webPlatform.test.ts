import { describe, expect, it, vi } from 'vitest';
import { browserDialog } from './browserDialog';
import { createWebSecretStore, KeyValueStorage, RELOADED_ACCESS_TOKEN } from './webSecretStore';
import { base64FromDataUrl, filenameFromDisposition, saveBlob, xlsxFilename } from './webFiles';
import { isLockError, nextReloadRetry, NO_STORAGE_MESSAGE, OTHER_TAB_MESSAGE, webOpenProblem } from './webDatabase';
import { askForTap, currentTapPrompt, dismissTapPrompt, hasUserActivation, pressTapPrompt, runInTap, subscribeTapPrompt } from './tapPrompt';
import { webLaunchServer } from './webLaunch';
import { createHistoryBack } from './historyBack';
import { mailtoUrl } from '../events/sendRules';

function dialogs(answers: boolean[] = []) {
  const shown: string[] = [];
  return { shown, alert: (text: string) => { shown.push(`alert:${text}`); }, confirm: (text: string) => { shown.push(`confirm:${text}`); return answers.shift() ?? false; } };
}

describe('browserDialog (Alert.alert on web)', () => {
  it('shows an alert and presses the only button', () => {
    const d = dialogs(); const onPress = vi.fn();
    browserDialog('Готово', 'Сохранено', [{ text: 'OK', onPress }], undefined, d);
    expect(d.shown).toEqual(['alert:Готово\n\nСохранено']);
    expect(onPress).toHaveBeenCalledOnce();
  });
  it('alerts without buttons', () => {
    const d = dialogs();
    browserDialog('Лимит тарифа', undefined, undefined, undefined, d);
    expect(d.shown).toEqual(['alert:Лимит тарифа']);
  });
  it('confirm accepted presses the action, refused presses cancel', () => {
    const ok = vi.fn(); const cancel = vi.fn();
    const buttons = [{ text: 'Отмена', style: 'cancel' as const, onPress: cancel }, { text: 'Удалить', style: 'destructive' as const, onPress: ok }];
    const yes = dialogs([true]);
    browserDialog('Удалить?', 'Нельзя вернуть.', buttons, undefined, yes);
    expect(ok).toHaveBeenCalledOnce(); expect(cancel).not.toHaveBeenCalled();
    expect(yes.shown[0]).toBe('confirm:Удалить?\n\nНельзя вернуть.\n\n«OK» — «Удалить».');
    browserDialog('Удалить?', 'Нельзя вернуть.', buttons, undefined, dialogs([false]));
    expect(cancel).toHaveBeenCalledOnce(); expect(ok).toHaveBeenCalledOnce();
  });
  it('names a cancel button that is not «Отмена»', () => {
    const d = dialogs([false]); const no = vi.fn();
    browserDialog('Письмо отправлено?', 'Текст', [{ text: 'Нет', style: 'cancel', onPress: no }, { text: 'Да, отправлено' }], undefined, d);
    expect(d.shown[0]).toContain('«OK» — «Да, отправлено», «Отмена» — «Нет».');
    expect(no).toHaveBeenCalledOnce();
  });
  it('without a cancel button, refusing calls onDismiss', () => {
    const onDismiss = vi.fn(); const a = vi.fn(); const b = vi.fn(); const c = vi.fn();
    browserDialog('Выбор', undefined, [{ text: 'A', onPress: a }, { text: 'B', onPress: b }, { text: 'C', onPress: c }], { onDismiss }, dialogs([false, true]));
    expect(b).toHaveBeenCalledOnce(); expect(a).not.toHaveBeenCalled(); expect(onDismiss).not.toHaveBeenCalled();
    browserDialog('Выбор', undefined, [{ text: 'A' }, { text: 'B' }, { text: 'C' }], { onDismiss }, dialogs([]));
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});

function memoryStorage(): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: k => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: k => { data.delete(k); } };
}

describe('web secret store', () => {
  const TOKEN = 'tkdapp.session.token', REFRESH = 'tkdapp.session.refresh';
  it('keeps the access token in memory only and the rest in storage', async () => {
    const storage = memoryStorage();
    const store = createWebSecretStore(storage, [TOKEN], REFRESH);
    await store.setItemAsync(TOKEN, 'access'); await store.setItemAsync(REFRESH, 'refresh');
    expect(await store.getItemAsync(TOKEN)).toBe('access');
    expect([...storage.data.keys()]).toEqual(['tkdapp:' + REFRESH]);
  });
  it('after a reload (new store, same storage) a refresh token stands in for the lost access token', async () => {
    const storage = memoryStorage();
    await createWebSecretStore(storage, [TOKEN], REFRESH).setItemAsync(REFRESH, 'refresh');
    const reloaded = createWebSecretStore(storage, [TOKEN], REFRESH);
    expect(await reloaded.getItemAsync(TOKEN)).toBe(RELOADED_ACCESS_TOKEN);
    await reloaded.deleteItemAsync(REFRESH);
    expect(await reloaded.getItemAsync(TOKEN)).toBeNull();
  });
  it('works in memory when storage throws or is missing', async () => {
    const broken: KeyValueStorage = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } };
    for (const storage of [broken, null]) {
      const store = createWebSecretStore(storage, [TOKEN], REFRESH);
      await store.setItemAsync('k', 'v');
      expect(await store.getItemAsync('k')).toBe('v');
      await store.deleteItemAsync('k');
      expect(await store.getItemAsync('k')).toBeNull();
    }
  });
});

describe('web files', () => {
  it('reads the file name from Content-Disposition', () => {
    expect(filenameFromDisposition("attachment; filename=\"draw.xlsx\"; filename*=UTF-8''%D0%9B%D0%B8%D1%81%D1%82.xlsx", 'x.xlsx')).toBe('Лист.xlsx');
    expect(filenameFromDisposition('attachment; filename="report.xlsx"', 'x.xlsx')).toBe('report.xlsx');
    expect(filenameFromDisposition('attachment; filename=../../evil.xlsx', 'x.xlsx')).toBe('evil.xlsx');
    expect(filenameFromDisposition(null, 'x.xlsx')).toBe('x.xlsx');
    expect(filenameFromDisposition('inline', 'x.xlsx')).toBe('x.xlsx');
  });
  it('builds a safe xlsx name from a label', () => {
    expect(xlsxFilename('draw-sheet-12')).toBe('draw-sheet-12.xlsx');
    expect(xlsxFilename('отчёт 2026/10')).toBe('отчёт-2026-10.xlsx');
  });
  it('saves a blob through a hidden link and revokes the URL later', () => {
    const link = { href: '', download: '', rel: '', style: { display: '' }, click: vi.fn(), remove: vi.fn() };
    const appended: unknown[] = []; let revoke: (() => void) | null = null;
    const urls = { createObjectURL: vi.fn(() => 'blob:1'), revokeObjectURL: vi.fn() };
    saveBlob(new Blob(['x']), 'a.xlsx', { createElement: () => link, body: { appendChild: node => appended.push(node) } }, urls, run => { revoke = run; });
    expect(link).toMatchObject({ href: 'blob:1', download: 'a.xlsx' });
    expect(link.click).toHaveBeenCalledOnce(); expect(link.remove).toHaveBeenCalledOnce(); expect(appended).toEqual([link]);
    expect(urls.revokeObjectURL).not.toHaveBeenCalled();
    revoke!();
    expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:1');
  });
  it('takes the base64 part of a data URL', () => {
    expect(base64FromDataUrl('data:application/octet-stream;base64,QUJD')).toBe('QUJD');
    expect(base64FromDataUrl('QUJD')).toBe('QUJD');
  });
});

describe('web database errors', () => {
  it('explains a database held by another tab', () => {
    const error = Object.assign(new Error('Access Handles cannot be created if there is another open Access Handle'), { name: 'NoModificationAllowedError' });
    expect((webOpenProblem(error) as Error).message).toBe(OTHER_TAB_MESSAGE);
  });
  it('explains a browser without storage', () => {
    expect((webOpenProblem(new Error('NotSupportedError: Backend does not support this operation')) as Error).message).toBe(NO_STORAGE_MESSAGE);
    expect((webOpenProblem(new Error('Failed to initialize AccessHandlePoolVFS')) as Error).message).toBe(NO_STORAGE_MESSAGE);
  });
  it('leaves other errors as they are', () => {
    const error = new Error('no such table: records');
    expect(webOpenProblem(error)).toBe(error);
  });
});

describe('web launch server', () => {
  it('uses the site the app is opened from', () => {
    expect(webLaunchServer('https://tkdrm.ru/app/')).toEqual({ server: 'https://tkdrm.ru', fromLink: false, cleanHref: null });
  });
  it('accepts ?server= naming this same site and removes it from the address', () => {
    expect(webLaunchServer('https://tkdrm.ru/app/?server=https%3A%2F%2Ftkdrm.ru%2F&x=1')).toEqual({ server: 'https://tkdrm.ru', fromLink: true, cleanHref: 'https://tkdrm.ru/app/?x=1' });
  });
  it('ignores ?server= of another site (no prefill, the connect screen is shown) but still removes it', () => {
    for (const other of ['https://evil.example', 'http://tkdrm.ru', 'https://tkdrm.ru:8443', 'https://sub.tkdrm.ru', 'not a url', '']) {
      expect(webLaunchServer(`https://tkdrm.ru/app/?server=${encodeURIComponent(other)}`)).toEqual({ server: null, fromLink: true, cleanHref: 'https://tkdrm.ru/app/' });
    }
  });
});

describe('browser back button', () => {
  function fakeWindow() {
    const pushes: unknown[] = []; const backs: number[] = [];
    const handlers = new Map<string, Set<() => void>>();
    const on = (type: string) => handlers.get(type) ?? handlers.set(type, new Set()).get(type)!;
    const emit = (type: string) => [...on(type)].forEach(handler => handler());
    return { pushes, backs, emit, fire: () => emit('popstate'), count: (type: string) => on(type).size, win: {
      history: { state: null, pushState: (s: unknown) => { pushes.push(s); }, back: () => { backs.push(1); } },
      addEventListener: (type: string, l: () => void) => { on(type).add(l); }, removeEventListener: (type: string, l: () => void) => { on(type).delete(l); },
    } };
  }
  it('the newest listener handles Back and the guard entry is put back', () => {
    const w = fakeWindow(); const back = createHistoryBack(w.win);
    const older = vi.fn(() => true); const newer = vi.fn(() => true);
    back.addEventListener('hardwareBackPress', older); const sub = back.addEventListener('hardwareBackPress', newer);
    expect(w.pushes).toHaveLength(1);
    w.fire();
    expect(newer).toHaveBeenCalledOnce(); expect(older).not.toHaveBeenCalled(); expect(w.pushes).toHaveLength(2);
    sub.remove(); w.fire();
    expect(older).toHaveBeenCalledOnce();
  });
  it('leaves the app when no listener handles Back', () => {
    const w = fakeWindow(); const back = createHistoryBack(w.win);
    back.addEventListener('hardwareBackPress', () => false);
    w.fire();
    expect(w.backs).toHaveLength(1); expect(w.pushes).toHaveLength(1);
  });
  it('re-arms after an unhandled Back on the next tap (the browser stayed on the page)', () => {
    const w = fakeWindow(); const back = createHistoryBack(w.win);
    let handle = false;
    back.addEventListener('hardwareBackPress', () => handle);
    w.fire();
    expect(w.pushes).toHaveLength(1);
    w.fire(); // not armed: ignored
    expect(w.backs).toHaveLength(1);
    w.emit('pointerdown');
    expect(w.pushes).toHaveLength(2);
    expect(w.count('pointerdown')).toBe(0); expect(w.count('pageshow')).toBe(0);
    handle = true; w.fire();
    expect(w.pushes).toHaveLength(3); expect(w.backs).toHaveLength(1);
  });
  it('re-arms when the page is shown again (back-forward cache)', () => {
    const w = fakeWindow(); const back = createHistoryBack(w.win);
    back.addEventListener('hardwareBackPress', () => false);
    w.fire(); w.emit('pageshow');
    expect(w.pushes).toHaveLength(2);
    expect(w.count('popstate')).toBe(1);
  });
});

describe('database open retry (web reload)', () => {
  it('a lock and the worker\'s follow-up «Invalid VFS state» both count as the file being held', () => {
    expect(isLockError(Object.assign(new Error('Access Handles cannot be created if there is another open Access Handle'), { name: 'NoModificationAllowedError' }))).toBe(true);
    expect(isLockError(new Error('Error: Invalid VFS state'))).toBe(true);
    expect((webOpenProblem(new Error('Error: Invalid VFS state')) as Error).message).toBe(OTHER_TAB_MESSAGE);
    expect(isLockError(new Error('no such table: records'))).toBe(false);
  });
  it('reloads with growing pauses, then gives up', () => {
    const delays = [200, 300, 500, 700, 900];
    expect([0, 1, 2, 3, 4].map(attempt => nextReloadRetry(attempt, delays))).toEqual(delays);
    expect(nextReloadRetry(5, delays)).toBeNull();
    expect(nextReloadRetry(-1, delays)).toBeNull();
  });
});

describe('one more tap (downloads and mailto on iPhone)', () => {
  it('runs at once while the tap still counts', async () => {
    const run = vi.fn();
    await expect(runInTap(run, { title: 'Файл готов', action: 'Сохранить файл' }, () => true)).resolves.toBe(true);
    expect(run).toHaveBeenCalledOnce(); expect(currentTapPrompt()).toBeNull();
  });
  it('otherwise shows a prompt whose button runs it synchronously in the press', async () => {
    const run = vi.fn(); const seen: Array<string | undefined> = [];
    const off = subscribeTapPrompt(() => seen.push(currentTapPrompt()?.action));
    const result = runInTap(run, { title: 'Файл готов', action: 'Сохранить файл' }, () => false);
    expect(currentTapPrompt()?.action).toBe('Сохранить файл'); expect(run).not.toHaveBeenCalled();
    pressTapPrompt();
    expect(run).toHaveBeenCalledOnce();
    await expect(result).resolves.toBe(true);
    expect(currentTapPrompt()).toBeNull(); expect(seen).toEqual(['Сохранить файл', undefined]);
    off();
  });
  it('closing resolves false; a new prompt replaces an open one', async () => {
    const first = askForTap({ title: 'A', action: 'A', run: vi.fn() });
    const second = askForTap({ title: 'B', action: 'B', run: vi.fn() });
    await expect(first).resolves.toBe(false);
    dismissTapPrompt();
    await expect(second).resolves.toBe(false);
  });
  it('reads navigator.userActivation, assuming yes where the browser has none', () => {
    expect(hasUserActivation({ userActivation: { isActive: false } })).toBe(false);
    expect(hasUserActivation({ userActivation: { isActive: true } })).toBe(true);
    expect(hasUserActivation({})).toBe(true);
  });
});

describe('mailto link (web «Отправить организатору»)', () => {
  it('fills recipient, copy, subject and CRLF body', () => {
    const url = mailtoUrl({ recipients: ['org@example.test'], ccRecipients: ['a@example.test', 'b@example.test'], subject: 'Заявка на турнир', body: 'Здравствуйте!\nКлуб: Сокол' });
    expect(url).toBe('mailto:org@example.test?cc=a@example.test,b@example.test&subject=%D0%97%D0%B0%D1%8F%D0%B2%D0%BA%D0%B0%20%D0%BD%D0%B0%20%D1%82%D1%83%D1%80%D0%BD%D0%B8%D1%80&body=%D0%97%D0%B4%D1%80%D0%B0%D0%B2%D1%81%D1%82%D0%B2%D1%83%D0%B9%D1%82%D0%B5!%0D%0A%D0%9A%D0%BB%D1%83%D0%B1%3A%20%D0%A1%D0%BE%D0%BA%D0%BE%D0%BB');
    expect(decodeURIComponent(url.split('body=')[1])).toBe('Здравствуйте!\r\nКлуб: Сокол');
  });
  it('omits an empty copy', () => {
    expect(mailtoUrl({ recipients: ['org@example.test'], ccRecipients: [], subject: 'S', body: 'B' })).toBe('mailto:org@example.test?subject=S&body=B');
  });
});
