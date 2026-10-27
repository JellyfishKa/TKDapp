import { Share } from 'react-native';

/** Native: the system share sheet with a text (report, invitation). Web: shareText.web.ts. */
export async function shareText(message: string): Promise<'shared' | 'copied'> {
  await Share.share({ message });
  return 'shared';
}
