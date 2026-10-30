import { Dispatch, SetStateAction } from 'react';
import { Linking, Platform } from 'react-native';
import { guardianLinkCode, inviteGuardian, logout } from '../api';
import { fetchAppVersion } from '../appUpdate';
import { describeProblem } from '../errors';
import { reloadPage } from '../launch';
import { licenseRefusal } from '../license';
import { getSession, UnsentChangesError } from '../local';
import { AppData, loadData, newCommand, queueCommand } from '../sync';
import { asText, Entity } from '../types';
import { showAlert } from '../ui/dialog';

/** Message shown (and thrown to the caller) when a change could not be written to the phone's database. */
const SAVE_FAILED = 'Изменение не сохранилось на этом устройстве. Попробуйте нажать ещё раз.';

/**
 * Queues a change made on a screen: shown at once, written to the phone, then sent after a short pause
 * (`scheduleSilent`), so a burst of taps goes to the server in one sync.
 */
export async function queueChange(data: AppData | null, setData: Dispatch<SetStateAction<AppData | null>>, scheduleSilent: () => void,
  type: string, payload: Record<string, unknown>, entity?: Entity, onQueued?: (commandId: string) => void): Promise<void> {
  if (!data) return;
  // 0.8.0 offline pre-check against the cached tariff (the server stays authoritative and checks again).
  const refusal = licenseRefusal(data.license, type, payload, data.collections, data.outbox);
  if (refusal) { showAlert('Лимит тарифа', refusal); throw new Error(refusal); }
  const command = newCommand(type, payload, entity?.id, entity?.version);
  // Show the change at once (e.g. the attendance tick) while the phone writes it; undone below if the write fails.
  setData(withOutbox(outbox => [...outbox, command]));
  try { await queueCommand(command); }
  catch (error) {
    console.warn('Saving a change on the phone failed:', error);
    setData(withOutbox(outbox => outbox.filter(item => item.id !== command.id)));
    // Many callers fire and forget, so the person is told here; the error still reaches callers with their own message.
    showAlert('Не сохранилось', SAVE_FAILED);
    throw new Error(SAVE_FAILED);
  }
  onQueued?.(command.id);
  // The change is safely queued now; a failed reload must not look like a failed save.
  try { setData(await loadData(data.federation, data.staff)); } catch (error) { console.warn('Reloading local data failed:', error); }
  scheduleSilent();
}

/** The loaded data with its outbox changed; nothing while no data is loaded. */
const withOutbox = (change: (outbox: AppData['outbox']) => AppData['outbox']) =>
  (current: AppData | null) => current ? { ...current, outbox: change(current.outbox) } : current;

/** Best effort: ends this device's session on the server too; offline it simply expires there. */
export async function endServerSession(): Promise<() => void> {
  const session = await getSession().catch(() => null);
  return () => { if (session?.refreshToken) void logout(session.base, session.refreshToken).catch(() => undefined); };
}

/** «Выйти из аккаунта» refused: changes still wait to be sent (the counts are reloaded), or the sign-out failed. */
export function signOutRefused(error: unknown, data: AppData | null, setData: (next: AppData) => void) {
  if (error instanceof UnsentChangesError) {
    if (data) void loadData(data.federation, data.staff).then(setData).catch(() => {});
    showAlert('Есть неотправленные изменения', `Ещё не отправлено: ${error.count}. Отправьте их, затем выйдите.`);
  } else showAlert('Не удалось выйти', describeProblem(error).message);
}

/** 426 at sign-in: Android opens the published APK link, the browser reloads the page (the new version). */
export function updateApp(server: string) {
  if (Platform.OS === 'web') { reloadPage(); return; }
  void fetchAppVersion(server).then(info => info ? Linking.openURL(info.downloadUrl) : Promise.reject(new Error('no release')))
    .catch(() => showAlert('Обновите приложение', 'Ссылку на новую версию TKDapp можно получить у руководителя или администратора федерации.'));
}

export async function showLinkCode(familyId: string | number) {
  const session = await getSession();
  if (!session) return;
  try { const result = await guardianLinkCode(session.base, session.token, familyId); showAlert('Код для родителя', `Попросите родителя написать в сообщения сообщества VK: КОД ${result.code}\nКод действует 15 минут.`); }
  catch (error) { showAlert('Не удалось получить код', describeProblem(error, 'Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.').message); }
}

export async function invite(entry: Entity) {
  const session = await getSession();
  if (!session) return;
  try { const results = await inviteGuardian(session.base, session.token, entry.id); showAlert(results.every(r => r.status === 'sent') ? 'Приглашение отправлено' : 'Проверьте доставку', results.map(r => r.error || r.status).join('\n')); }
  catch (error) { showAlert('Не удалось отправить приглашение', asText((error as Error).message)); }
}
