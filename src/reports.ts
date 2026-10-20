import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';

const REPORT_PREFIX = 'tkdapp-report-';

export async function cleanupReportCache(): Promise<void> {
  if (!FileSystem.cacheDirectory) return;
  const names = await FileSystem.readDirectoryAsync(FileSystem.cacheDirectory);
  await Promise.all(names.filter(name => name.startsWith(REPORT_PREFIX) && name.endsWith('.xlsx'))
    .map(name => FileSystem.deleteAsync(`${FileSystem.cacheDirectory}${name}`, { idempotent: true })));
}

/** Downloads an XLSX into the cache (removed by cleanupReportCache on the next start) and returns its file URI. */
export async function downloadXlsx(base: string, token: string, path: string, label: string): Promise<string> {
  if (!FileSystem.cacheDirectory) throw new Error('Сохранение файлов недоступно на этом устройстве');
  const filename = `${REPORT_PREFIX}${label.replace(/[^a-z0-9-]/gi, '-')}-${Crypto.randomUUID()}.xlsx`;
  const uri = `${FileSystem.cacheDirectory}${filename}`;
  try {
    const file = await FileSystem.downloadAsync(`${base}${path}`, uri, { headers: { Authorization: `Bearer ${token}` } });
    if (file.status !== 200) {
      const error = new Error(`Не удалось сформировать отчёт (${file.status})`) as Error & { status?: number };
      error.status = file.status;
      throw error;
    }
    return uri;
  } catch (error) {
    try { await FileSystem.deleteAsync(uri, { idempotent: true }); } catch { /* Cleanup is retried on the next app start. */ }
    throw error;
  }
}

export async function shareXlsx(base: string, token: string, path: string, label: string): Promise<void> {
  if (!FileSystem.cacheDirectory || !(await Sharing.isAvailableAsync())) throw new Error('Передача файлов недоступна на этом устройстве');
  const uri = await downloadXlsx(base, token, path, label);
  try {
    await Sharing.shareAsync(uri, { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', dialogTitle: 'Сохранить или отправить XLSX' });
  } finally { try { await FileSystem.deleteAsync(uri, { idempotent: true }); } catch { /* Cleanup is retried on the next app start. */ } }
}
