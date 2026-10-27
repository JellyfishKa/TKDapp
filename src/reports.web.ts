import { filenameFromDisposition, saveBlob, xlsxFilename } from './platform/webFiles';
import { runInTap } from './platform/tapPrompt';

// Web version of reports.ts: there is no app cache folder and no share sheet; the XLSX is saved through the
// browser's download (PC: «Загрузки», iPhone: «Файлы»).

export async function cleanupReportCache(): Promise<void> { /* Nothing is cached on web. */ }

async function fetchXlsx(base: string, token: string, path: string, label: string): Promise<{ blob: Blob; filename: string }> {
  const response = await fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (response.status !== 200) {
    const error = new Error(`Не удалось сформировать отчёт (${response.status})`) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return { blob: await response.blob(), filename: filenameFromDisposition(response.headers.get('Content-Disposition'), xlsxFilename(label)) };
}

/**
 * Web: downloads the XLSX to the computer and returns its file name (the native version returns a cache URI). The
 * download starts at once while the tap that asked for it still counts; after a slow server answer (iPhone Safari
 * allows only a short moment) the person taps «Сохранить файл» once more.
 */
export async function downloadXlsx(base: string, token: string, path: string, label: string): Promise<string> {
  const { blob, filename } = await fetchXlsx(base, token, path, label);
  const saved = await runInTap(() => saveBlob(blob, filename, document as never, URL), { title: 'Файл готов', detail: filename, action: 'Сохранить файл' });
  if (!saved) throw new Error('Файл не сохранён: окно закрыто. Нажмите кнопку ещё раз.');
  return filename;
}

/** Web: «Сохранить или отправить XLSX» is a download; the person sends the file from «Загрузки». */
export async function shareXlsx(base: string, token: string, path: string, label: string): Promise<void> {
  await downloadXlsx(base, token, path, label);
}
