import { afterEach, describe, expect, it, vi } from 'vitest';
import { updateStaff } from './staffApi';
import { staffEditDraft, staffEditRights } from './staffLogic';

// Full name and e-mail of a staff member (PATCH /api/mobile/staff/:id). Demo data only.
const coach = { id: 20, role: 'coach' as const, fullName: 'Тренер Старый', email: 'coach@example.org' };
const leaderSelf = { id: 12, role: 'club_leader' as const, fullName: 'Руководитель', email: 'lead@example.org' };
const otherLeader = { id: 13, role: 'club_leader' as const, fullName: 'Другой', email: 'other@example.org' };

describe('who changes what', () => {
  it('the administrator: name and e-mail of anyone; a club leader: the name of a coach and his own; a coach: nothing', () => {
    expect(staffEditRights({ role: 'federation_admin', id: 1 }, coach)).toEqual({ name: true, email: true });
    expect(staffEditRights({ role: 'club_leader', id: 12 }, coach)).toEqual({ name: true, email: false });
    expect(staffEditRights({ role: 'club_leader', id: 12 }, leaderSelf)).toEqual({ name: true, email: false });
    expect(staffEditRights({ role: 'club_leader', id: 12 }, otherLeader)).toEqual({ name: false, email: false });
    expect(staffEditRights({ role: 'coach', id: 20 }, coach)).toEqual({ name: false, email: false });
  });
});

describe('the changes to send', () => {
  const all = { name: true, email: true };
  it('only changed fields, trimmed; the e-mail in lower case', () => {
    expect(staffEditDraft(coach, { fullName: '  Тренер   Новый ', email: 'coach@example.org' }, all)).toEqual({ ok: true, changes: { fullName: 'Тренер Новый' } });
    expect(staffEditDraft(coach, { fullName: 'Тренер Старый', email: ' New@Example.org ' }, all)).toEqual({ ok: true, changes: { email: 'new@example.org' } });
    expect(staffEditDraft(coach, { fullName: 'Тренер Новый', email: 'x@example.org' }, { name: true, email: false })).toEqual({ ok: true, changes: { fullName: 'Тренер Новый' } });
  });
  it('refusals', () => {
    expect(staffEditDraft(coach, { fullName: 'Я', email: coach.email }, all)).toEqual({ ok: false, error: 'Укажите ФИО: от 2 до 255 символов.' });
    expect(staffEditDraft(coach, { fullName: coach.fullName, email: 'not-mail' }, all)).toEqual({ ok: false, error: 'Проверьте электронную почту.' });
    expect(staffEditDraft(coach, { fullName: coach.fullName, email: coach.email }, all)).toEqual({ ok: false, error: 'Ничего не изменилось.' });
  });
});

describe('updateStaff', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('PATCHes the changes and reads the answer as a staff member', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ id: 20, full_name: 'Тренер Новый', email: 'coach@example.org', role: 'coach', active: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    const member = await updateStaff('https://demo.example', 'token', 20, { fullName: 'Тренер Новый' });
    expect(member).toMatchObject({ id: 20, fullName: 'Тренер Новый', role: 'coach' });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://demo.example/api/mobile/staff/20');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ fullName: 'Тренер Новый' });
  });
  it('a refusal keeps the server\'s message and status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Эта почта уже есть у другого сотрудника' }), { status: 409 })));
    await expect(updateStaff('https://demo.example', 'token', 20, { email: 'busy@example.org' })).rejects.toMatchObject({ message: 'Эта почта уже есть у другого сотрудника', status: 409 });
  });
});
