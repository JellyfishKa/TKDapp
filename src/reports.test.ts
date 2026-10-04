import { beforeEach, expect, it, vi } from 'vitest';

const { downloadAsync, deleteAsync, readDirectoryAsync, shareAsync } = vi.hoisted(() => ({ downloadAsync: vi.fn(), deleteAsync: vi.fn(), readDirectoryAsync: vi.fn(), shareAsync: vi.fn() }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'report-id' }));
vi.mock('expo-file-system/legacy', () => ({ cacheDirectory: 'file:///cache/', downloadAsync, deleteAsync, readDirectoryAsync }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync }));

import { cleanupReportCache, shareXlsx } from './reports';

beforeEach(() => { downloadAsync.mockReset(); deleteAsync.mockReset(); shareAsync.mockReset(); deleteAsync.mockResolvedValue(undefined); shareAsync.mockResolvedValue(undefined); });

it('downloads an authenticated XLSX, shares it, then removes the temporary file', async () => {
  downloadAsync.mockResolvedValue({ status: 200, uri: 'file:///cache/report.xlsx' });
  await shareXlsx('https://example.test', 'staff-token', '/api/mobile/events/7/export?kind=application', 'event-7');
  expect(downloadAsync).toHaveBeenCalledWith('https://example.test/api/mobile/events/7/export?kind=application', 'file:///cache/tkdapp-report-event-7-report-id.xlsx', { headers: { Authorization: 'Bearer staff-token' } });
  expect(shareAsync).toHaveBeenCalledWith('file:///cache/tkdapp-report-event-7-report-id.xlsx', expect.objectContaining({ mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  expect(deleteAsync).toHaveBeenCalledWith('file:///cache/tkdapp-report-event-7-report-id.xlsx', { idempotent: true });
});

it('does not share an unauthorized response file', async () => {
  downloadAsync.mockResolvedValue({ status: 401, uri: 'file:///cache/error.xlsx' });
  await expect(shareXlsx('https://example.test', 'expired', '/report', 'period')).rejects.toThrow('(401)');
  expect(shareAsync).not.toHaveBeenCalled();
  expect(deleteAsync).toHaveBeenCalledWith('file:///cache/tkdapp-report-period-report-id.xlsx', { idempotent: true });
});

it('removes a partial download after a network failure', async () => {
  downloadAsync.mockRejectedValue(new Error('Network error'));
  await expect(shareXlsx('https://example.test', 'token', '/report', 'period')).rejects.toThrow('Network error');
  expect(deleteAsync).toHaveBeenCalledWith('file:///cache/tkdapp-report-period-report-id.xlsx', { idempotent: true });
});

it('cleans up abandoned report files without touching other cache entries', async () => {
  readDirectoryAsync.mockResolvedValue(['tkdapp-report-old.xlsx', 'image.png']);
  await cleanupReportCache();
  expect(deleteAsync).toHaveBeenCalledTimes(1);
  expect(deleteAsync).toHaveBeenCalledWith('file:///cache/tkdapp-report-old.xlsx', { idempotent: true });
});
