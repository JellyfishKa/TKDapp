import { beforeEach, expect, it, vi } from 'vitest';
import type { Command } from './types';

// 0.8.0: the snapshot license is cached on the phone (meta 'license') and a tariff refusal keeps its code in the conflict list.
const state = vi.hoisted(() => ({
  meta: new Map<string, string>(),
  outbox: [] as Command[],
  conflicts: [] as unknown[],
  license: undefined as unknown,
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'id' }));
vi.mock('./local', () => ({
  readOutbox: async () => [...state.outbox],
  removeOutbox: async (id: string) => { state.outbox = state.outbox.filter(command => command.id !== id); },
  getMeta: async (key: string) => state.meta.get(key) || null,
  putMeta: async (key: string, value: string) => { state.meta.set(key, value); },
  deleteMeta: async (key: string) => { state.meta.delete(key); },
  appliedMetaKey: (id: string) => `applied:${id}`,
  readAppliedIds: async () => new Set([...state.meta.keys()].filter(key => key.startsWith('applied:')).map(key => key.slice('applied:'.length))),
  readCollections: async () => ({}),
  readConflicts: async () => [...state.conflicts],
  storeCollections: async () => {},
  readFingerprints: async () => ({}),
  saveProfile: async () => {},
  addConflict: async (conflict: unknown) => { state.conflicts.push(conflict); },
  deleteRecords: async () => {},
  enqueue: async () => {},
  removeConflict: async () => {},
}));
vi.mock('./api', () => ({
  bootstrap: async () => ({}),
  changes: async () => ({ collections: {}, cursor: '2', ...(state.license === undefined ? {} : { license: state.license }) }),
  sendCommands: async (_base: string, _token: string, commands: Command[]) => ({ cursor: '2', results: [{ id: commands[0].id, status: 'rejected',
    code: 'LICENSE_LIMIT', limit: 'athletes', max: 80, used: 80, error: 'Достигнут лимит тарифа: 80 спортсменов. Отметьте ушедших спортсменов «не занимается» или обновите тарифный план.' }] }),
}));
vi.mock('./schedule/scheduleSync', () => ({ ensureScheduledLessons: async () => 0 }));

import { acceptBootstrap, loadData, synchronize } from './sync';

const staff = { id: 1, fullName: 'Администратор', role: 'federation_admin' as const, groupIds: [] };
const previous = { federation: { name: 'Федерация' }, staff, collections: {}, outbox: [], conflicts: [], cursor: '0' };
const LICENSE = { plan: 'base', planLabel: 'Базовый', limits: { clubs: 2, athletes: 80, coaches: 2, application: 80 },
  features: { onlinePayments: false, excelReports: false, parents: false }, usage: { clubs: 1, athletes: 80, coaches: 2, applications: { 7: 3 } } };

beforeEach(() => { state.meta.clear(); state.outbox = []; state.conflicts = []; state.license = undefined; });

it('bootstrap and changes cache the license; loadData hands it to the screens', async () => {
  const data = await acceptBootstrap({ federation: { name: 'Федерация' }, staff, collections: {}, cursor: '1', license: LICENSE });
  expect(data.license).toMatchObject({ plan: 'individual', usage: { athletes: 80, applications: { 7: 3 } } });
  state.license = { ...LICENSE, usage: { ...LICENSE.usage, athletes: 79 } };
  const next = await synchronize('https://fed.example', 'token', data);
  expect(next.license?.usage.athletes).toBe(79);
});

it('an older server without a license keeps nothing limited, a cached license stays until a new one arrives', async () => {
  expect((await loadData(previous.federation, staff)).license).toBeUndefined();
  state.meta.set('license', JSON.stringify(LICENSE));
  expect((await synchronize('https://fed.example', 'token', previous)).license?.plan).toBe('individual');
});

it('a LICENSE_LIMIT refusal lands in «Требуют решения» with its code and the server message', async () => {
  state.outbox = [{ id: 'create', type: 'athlete.create', payload: { familyId: 9, fullName: 'Новый', birthDate: '2016-01-01' } }];
  const data = await synchronize('https://fed.example', 'token', previous);
  expect(data.outbox).toEqual([]);
  expect(data.conflicts).toEqual([expect.objectContaining({ id: 'create', result: expect.objectContaining({ status: 'rejected', code: 'LICENSE_LIMIT',
    limit: 'athletes', error: expect.stringMatching(/^Достигнут лимит тарифа: 80 спортсменов/) }) })]);
});
