import type { Collections, Entity } from '../types';
import type { MergePreview } from './mergeRules';

// Synthetic fixtures of the merge screens and rules (shared by duplicates.test.ts, mergeRules.test.ts and the screen tests).

const rows: Entity[] = [
  { id: '12:40', athleteA: '12', athleteB: '40', nameA: 'Семенов Петр', nameB: 'Семёнов Пётр Ильич', birthDate: '2015-04-03', websiteA: false, websiteB: true,
    clubA: 'Сокол', clubB: null, canMerge: true, reviewId: null, reviewBy: null, reviewAt: null, version: 1 },
  { id: '15:44', athleteA: '15', athleteB: '44', nameA: 'Иванов Иван', nameB: 'Иванов Иван Сергеевич', birthDate: '2014-09-01', websiteA: false, websiteB: false,
    clubA: 'Сокол', clubB: 'Сокол', canMerge: true, reviewId: '78', reviewBy: 'Тренер Иванова', reviewAt: '2026-11-07T09:00:00.000Z', version: 1 },
];
export const c: Collections = { athleteDuplicates: rows };
export const pair = (id: string): Entity => {
  const row = rows.find(item => item.id === id);
  if (!row) throw new Error(`no fixture pair ${id}`);
  return row;
};

export const PREVIEW: MergePreview = {
  pairId: '12:40',
  kept: { id: '12', fullName: 'Семенов Петр', birthDate: '2015-04-03', clubName: 'Сокол', website: false, version: 3,
    history: { attendance: 10, charges: 3, payments: 2, grades: 0, entries: 1 } },
  removed: { id: '40', fullName: 'Семёнов Пётр Ильич', birthDate: '2015-04-03', clubName: null, website: true, version: 1,
    history: { attendance: 4, charges: 2, payments: 1, grades: 1, entries: 1 } },
  fields: [
    { key: 'patronymic', label: 'Отчество', kept: '', removed: 'Ильич', choose: true },
    { key: 'birthDate', label: 'Дата рождения', kept: '03.04.2015', removed: '03.04.2015', choose: false },
  ],
  familyFields: [],
  sameFamily: true,
  siblings: 0,
  charges: [
    { key: 'charge:monthly_subscription:2026-10-01:30', label: 'Абонемент · октябрь 2026',
      kept: { id: '101', amountKopecks: 300000, paidKopecks: 300000, cancelled: false }, removed: { id: '201', amountKopecks: 300000, paidKopecks: 0, cancelled: false }, keep: 'kept', choose: true },
    { key: 'charge:monthly_subscription:2026-11-01:30', label: 'Абонемент · ноябрь 2026',
      kept: { id: '102', amountKopecks: 300000, paidKopecks: 0, cancelled: false }, removed: { id: '202', amountKopecks: 300000, paidKopecks: 300000, cancelled: false }, keep: 'removed', choose: true },
  ],
  entries: [{ key: '50', label: 'Кубок города · 15.11.2026', kept: { id: '301', status: 'confirmed' }, removed: { id: '302', status: 'confirmed' }, keep: 'kept' }],
  attendanceBoth: 1,
  doublePayments: [],
  canResolvePayments: false,
  review: null,
};

export const PREVIEW2: MergePreview = {
  ...PREVIEW,
  doublePayments: [{ key: 'month:2026-10-01', label: 'Абонемент · октябрь 2026',
    kept: [{ id: 'settlement:1', amountKopecks: 300000, label: 'Наличные 3 000 ₽ · 05.10.2026' }],
    removed: [{ id: 'line:9', amountKopecks: 300000, label: 'Сайт 3 000 ₽ · 06.10.2026 · ожидает оплаты' }],
    moveTargets: [{ chargeId: '101', label: 'Абонемент · декабрь 2026' }],
    absorbed: { kept: [], removed: [] } }],
  canResolvePayments: true,
};
