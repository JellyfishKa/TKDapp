/**
 * Web: the browser's share sheet where there is one (iPhone, Android, Windows Chrome / Edge); otherwise the text is
 * copied to the clipboard and the caller says so. Throws when neither works (the text stays on screen to copy).
 */
export async function shareText(message: string): Promise<'shared' | 'copied'> {
  if (typeof navigator.share === 'function') {
    try { await navigator.share({ text: message }); return 'shared'; }
    catch (error) {
      // The person closed the share sheet: nothing more to do.
      if ((error as { name?: string } | null)?.name === 'AbortError') return 'shared';
    }
  }
  await navigator.clipboard.writeText(message);
  return 'copied';
}
