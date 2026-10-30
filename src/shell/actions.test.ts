import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppData } from '../sync';

const h = vi.hoisted(() => ({ refusal: '' as string, queueFails: false, reloadFails: false, alerts: [] as string[][], queued: [] as string[] }));
vi.mock('react-native', () => ({ Linking: {}, Platform: { OS: 'android' } }));
vi.mock('../ui/dialog', () => ({ showAlert: (...args: string[]) => { h.alerts.push(args); } }));
vi.mock('../license', () => ({ licenseRefusal: () => h.refusal || null }));
vi.mock('../local', () => ({ getSession: async () => null, UnsentChangesError: class extends Error {} }));
vi.mock('../launch', () => ({ reloadPage: () => {} }));
vi.mock('../appUpdate', () => ({ fetchAppVersion: async () => null }));
vi.mock('../api', () => ({ guardianLinkCode: async () => ({}), inviteGuardian: async () => [], logout: async () => {} }));
vi.mock('../sync', () => ({
  newCommand: (type: string, payload: Record<string, unknown>) => ({ id: `cmd-${type}`, type, payload }),
  queueCommand: async (command: { id: string }) => { if (h.queueFails) throw new Error('disk full'); h.queued.push(command.id); },
  loadData: async (federation: unknown, staff: unknown) => { if (h.reloadFails) throw new Error('read failed'); return { federation, staff, outbox: [{ id: 'reloaded' }] }; },
}));

import { queueChange } from './actions';

const data = { federation: { name: 'Ф' }, staff: { id: 1 }, collections: {}, outbox: [{ id: 'old' }], conflicts: [] } as unknown as AppData;
/** setData as React applies it: updaters get the current value. */
function holder(initial: AppData | null) {
  const states: Array<AppData | null> = [initial];
  const setData = (next: AppData | null | ((current: AppData | null) => AppData | null)) => {
    states.push(typeof next === 'function' ? next(states.at(-1)!) : next);
  };
  return { states, setData };
}
const outboxIds = (state: AppData | null) => state?.outbox.map(command => command.id);

beforeEach(() => {
  Object.assign(h, { refusal: '', queueFails: false, reloadFails: false, alerts: [], queued: [] });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('a change made on a screen', () => {
  it('shows at once, is written, reloaded and sent after a pause', async () => {
    const { states, setData } = holder(data);
    const schedule = vi.fn(); const queued = vi.fn();
    await queueChange(data, setData, schedule, 'attendance.upsert', { present: true }, undefined, queued);
    expect(states.map(outboxIds)).toEqual([['old'], ['old', 'cmd-attendance.upsert'], ['reloaded']]);
    expect(h.queued).toEqual(['cmd-attendance.upsert']);
    expect(queued).toHaveBeenCalledWith('cmd-attendance.upsert');
    expect(schedule).toHaveBeenCalledTimes(1);
  });

  it('nothing happens before the data are loaded', async () => {
    const { states, setData } = holder(null);
    const schedule = vi.fn();
    await queueChange(null, setData, schedule, 'attendance.upsert', {});
    expect(states).toEqual([null]);
    expect(schedule).not.toHaveBeenCalled();
  });

  it('a tariff refusal is told and thrown before anything is written', async () => {
    h.refusal = 'Лимит спортсменов';
    const { states, setData } = holder(data);
    await expect(queueChange(data, setData, vi.fn(), 'athlete.create', {})).rejects.toThrow('Лимит спортсменов');
    expect(h.alerts).toEqual([['Лимит тарифа', 'Лимит спортсменов']]);
    expect(states).toHaveLength(1);
  });

  it('a failed write takes the change back off the screen and says so', async () => {
    h.queueFails = true;
    const { states, setData } = holder(data);
    const schedule = vi.fn(); const queued = vi.fn();
    await expect(queueChange(data, setData, schedule, 'attendance.upsert', {}, undefined, queued)).rejects.toThrow('Изменение не сохранилось');
    expect(states.map(outboxIds)).toEqual([['old'], ['old', 'cmd-attendance.upsert'], ['old']]);
    expect(h.alerts[0][0]).toBe('Не сохранилось');
    expect(queued).not.toHaveBeenCalled();
    expect(schedule).not.toHaveBeenCalled();
  });

  it('a failed reload after the write is not a failed save', async () => {
    h.reloadFails = true;
    const { states, setData } = holder(data);
    const schedule = vi.fn();
    await queueChange(data, setData, schedule, 'attendance.upsert', {});
    expect(states.map(outboxIds)).toEqual([['old'], ['old', 'cmd-attendance.upsert']]);
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(h.alerts).toEqual([]);
  });
});
