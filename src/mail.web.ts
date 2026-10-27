import { MailOutcome, MailPayload, mailtoUrl } from './events/sendRules';
import { askForTap } from './platform/tapPrompt';

/**
 * Web: a browser cannot attach a file to a letter. The file is downloaded («Загрузки» / «Файлы»); then the person
 * taps «Открыть письмо», and in that tap (iPhone Safari opens mailto: only from a tap) the computer's or iPhone's mail
 * program opens with the recipient, subject and text filled in; the person attaches the downloaded file. Whether the
 * letter left is unknown, so the app asks («Письмо отправлено?»).
 */
export const MAIL_ATTACHES_FILE = false;
export const MAIL_ASK_PREFIX = 'Лист жеребьёвки скачан на это устройство (папка «Загрузки» или «Файлы»). В открывшемся письме приложите этот файл и отправьте. Если почта не открылась, напишите организатору сами и приложите файл.\n\n';
export async function mailAvailable(): Promise<boolean> { return true; }
export async function composeMail(mail: MailPayload, attachment: () => Promise<string>): Promise<MailOutcome> {
  const filename = await attachment();
  const opened = await askForTap({
    title: 'Письмо организатору',
    detail: `Файл «${filename}» скачан. Нажмите «Открыть письмо»: откроется почта с адресом, темой и текстом — приложите к письму этот файл.`,
    action: 'Открыть письмо',
    run: () => { window.location.href = mailtoUrl(mail); },
  });
  if (!opened) return 'cancelled';
  // Let the browser hand the link to the mail program before «Письмо отправлено?» (a blocking confirm) is shown.
  await new Promise(resolve => setTimeout(resolve, 1000));
  return 'ask';
}
