import { describe, expect, it } from 'vitest';
import { XLSX_OFFLINE, reportClubs, reportGroups, xlsxProblemText, xlsxReportLabel, xlsxReportPath } from './excelReports';
import { Collections } from '../types';

describe('xlsxReportPath', () => {
  it('builds the attendance path with month, club and group', () => {
    expect(xlsxReportPath('attendance', { month: '2026-10' })).toBe('/api/mobile/reports/attendance.xlsx?month=2026-10');
    expect(xlsxReportPath('attendance', { month: '2026-10', clubId: '1', groupId: '10' }))
      .toBe('/api/mobile/reports/attendance.xlsx?month=2026-10&clubId=1&groupId=10');
  });
  it('payments and the year summary ignore the group', () => {
    expect(xlsxReportPath('payments', { month: '2026-10', clubId: '2', groupId: '10' })).toBe('/api/mobile/reports/payments.xlsx?month=2026-10&clubId=2');
    expect(xlsxReportPath('year', { month: '2026-10', groupId: '10' })).toBe('/api/mobile/reports/summary.xlsx?year=2026');
    expect(xlsxReportPath('year', { month: '2026-10', clubId: '3' })).toBe('/api/mobile/reports/summary.xlsx?year=2026&clubId=3');
  });
  it('never sends empty, local or malformed ids', () => {
    expect(xlsxReportPath('attendance', { month: '2026-10', clubId: '', groupId: 'local:abc' })).toBe('/api/mobile/reports/attendance.xlsx?month=2026-10');
    expect(xlsxReportPath('attendance', { month: '2026-10', clubId: '1&x=2', groupId: '0' })).toBe('/api/mobile/reports/attendance.xlsx?month=2026-10');
  });
});

it('labels the temporary file in ASCII', () => {
  expect(xlsxReportLabel('attendance', '2026-10')).toBe('attendance-2026-10');
  expect(xlsxReportLabel('payments', '2026-10')).toBe('payments-2026-10');
  expect(xlsxReportLabel('year', '2026-10')).toBe('summary-2026');
});

describe('xlsxProblemText', () => {
  it('offline gets a clear Russian message', () => {
    expect(xlsxProblemText(new TypeError('Network request failed'))).toBe(XLSX_OFFLINE);
    expect(xlsxProblemText(new Error('java.net.UnknownHostException: Unable to resolve host'))).toBe(XLSX_OFFLINE);
  });
  it('explains refusals and an old server', () => {
    expect(xlsxProblemText(Object.assign(new Error('Не удалось сформировать отчёт (403)'), { status: 403 }))).toMatch(/Нет доступа/);
    expect(xlsxProblemText(Object.assign(new Error('Не удалось сформировать отчёт (404)'), { status: 404 }))).toMatch(/обновить сервер/);
    expect(xlsxProblemText(Object.assign(new Error('Не удалось сформировать отчёт (400)'), { status: 400 }))).toBe('Не удалось сформировать отчёт (400)');
  });
});

describe('filter options', () => {
  const collections: Collections = {
    clubs: [{ id: 2, name: 'Клуб Тигр' }, { id: 1, name: 'Клуб Дракон' }, { id: 'local:x', name: 'Новый клуб' }],
    points: [{ id: 5, clubId: 1, name: 'Зал на Ленина' }, { id: 6, clubId: 2, name: 'Зал на Мира' }],
    groups: [{ id: 10, pointId: 5, name: 'Младшая группа' }, { id: 20, pointId: 6, name: 'Старшая группа', archivedAt: '2026-09-01' }, { id: 'local:g', pointId: 5, name: 'Черновик' }],
  };
  it('lists server clubs by name', () => {
    expect(reportClubs(collections)).toEqual([{ id: '1', name: 'Клуб Дракон' }, { id: '2', name: 'Клуб Тигр' }]);
  });
  it('lists groups of the chosen club', () => {
    expect(reportGroups(collections)).toEqual([{ id: '10', name: 'Младшая группа' }, { id: '20', name: 'Старшая группа (архив)' }]);
    expect(reportGroups(collections, '1')).toEqual([{ id: '10', name: 'Младшая группа' }]);
  });
});
