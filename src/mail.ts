import { Platform } from 'react-native';
import * as MailComposer from 'expo-mail-composer';
import { MailOutcome, MailPayload, mailOutcome } from './events/sendRules';

// Native: the letter opens in the phone's mail app with the file attached. Web: mail.web.ts.

/** true: the file is attached to the letter by the app; false (web): the person attaches the downloaded file. */
export const MAIL_ATTACHES_FILE = true;
/** Said before «Письмо отправлено?» (web: how to attach the downloaded file). */
export const MAIL_ASK_PREFIX = '';
export function mailAvailable(): Promise<boolean> { return MailComposer.isAvailableAsync(); }
/** Opens the letter. `attachment` downloads the file and returns its URI. */
export async function composeMail(mail: MailPayload, attachment: () => Promise<string>): Promise<MailOutcome> {
  const uri = await attachment();
  const result = await MailComposer.composeAsync({ ...mail, attachments: [uri] });
  return mailOutcome(result.status, Platform.OS);
}
