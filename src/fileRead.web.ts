import { base64FromDataUrl } from './platform/webFiles';
import type { PickedFile } from './fileRead';

/**
 * Web: expo-document-picker gives the chosen File itself; it is read with FileReader (no fetch of its blob: URL, which
 * the Content-Security-Policy of docs/web-deploy.md does not allow).
 */
export async function readPickedFileBase64(asset: PickedFile): Promise<string> {
  if (!asset.file) throw new Error('Не удалось прочитать файл. Выберите его ещё раз.');
  const blob = asset.file;
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error || new Error('Не удалось прочитать файл'));
    reader.readAsDataURL(blob);
  });
  return base64FromDataUrl(dataUrl);
}
