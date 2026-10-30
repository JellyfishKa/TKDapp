import { describe, expect, it } from 'vitest';
import { projectPending } from '../offlineQueue';
import type { Collections } from '../types';
import { weightOptions } from './entryRules';
import {
  EMPTY_CATEGORY, ageByBirthYear, buildCategoryCreate, buildCategoryDelete, buildCategoryUpdate, canEditCategories, categoryFits, categoryName, categoryProblem, categoryTitle, eventCategories,
} from './categoryRules';

// Weight categories of a tournament (TKDsite migration 040). Demo data only.
const clubEvent = { id: 7, type: 'competition', clubId: 2, title: 'Кубок клуба', startsOn: '2026-11-01' };
const federationEvent = { id: 8, type: 'competition', clubId: null, title: 'Первенство', startsOn: '2026-11-01' };
const base: Collections = {
  events: [clubEvent, federationEvent],
  eventCategories: [
    { id: 1, eventId: 7, discipline: 'sparring', weightCategory: '-42 кг', sex: 'm', ageFrom: 12, ageTo: 13 },
    { id: 2, event_id: 7, discipline: 'sparring', weight_category: '-42 кг', sex: 'f', age_from: 12, age_to: 13 },
    { id: 3, eventId: 7, discipline: 'sparring', weightCategory: '+65 кг', sex: 'm', ageFrom: 16 },
    { id: 4, eventId: 7, discipline: 'sparring', weightCategory: '-30 кг' },
    { id: 5, eventId: 8, discipline: 'sparring', weightCategory: '-50 кг' },
  ],
};
const boy12 = { id: 5, sex: 'm', birthDate: '2014-03-01' };
const girl12 = { id: 6, sex: 'f', birthDate: '2014-03-01' };

describe('weight categories of a tournament', () => {
  it('names and order: for everyone first, then boys, girls; youngest and lightest first', () => {
    expect(categoryName('m', 12, 13, '-42 кг')).toBe('Юноши 12–13 лет -42 кг');
    expect(categoryName('f', 16, null, '+65 кг')).toBe('Девушки от 16 лет +65 кг');
    expect(categoryName(null, null, 10, '-30 кг')).toBe('до 10 лет -30 кг');
    expect(eventCategories(base, 7).map(row => row.id)).toEqual([4, 1, 3, 2]);
    expect(categoryTitle(base.eventCategories![1])).toBe('Девушки 12–13 лет -42 кг');
  });
  it('ages on the tournament\'s first day and the fit by sex and age', () => {
    expect(ageByBirthYear('2014-03-01', '2026-11-01')).toBe(12);
    // By birth year (owner decision): born in December 2014, 11 full years on the first day, but 12 for the categories.
    expect(ageByBirthYear('2014-12-15', '2026-11-01')).toBe(12);
    expect(categoryFits(base.eventCategories![0], { id: 7, sex: 'm', birthDate: '2014-12-15' }, clubEvent)).toBe(true);
    expect(ageByBirthYear('', '2026-11-01')).toBeNull();
    expect(categoryFits(base.eventCategories![0], boy12, clubEvent)).toBe(true);
    expect(categoryFits(base.eventCategories![0], girl12, clubEvent)).toBe(false);
    expect(categoryFits(base.eventCategories![2], boy12, clubEvent)).toBe(false);
    expect(categoryFits(base.eventCategories![3], girl12, clubEvent)).toBe(true);
    expect(categoryFits(base.eventCategories![0], { id: 9 }, clubEvent)).toBe(true);
  });
  it('the entry editor offers only the athlete\'s categories (with the right category id)', () => {
    const boy = weightOptions(base, 7, row => categoryFits(row, boy12, clubEvent));
    expect(boy.map(option => [option.value, option.categoryId])).toEqual([['-30 кг', 4], ['-42 кг', 1]]);
    const girl = weightOptions(base, 7, row => categoryFits(row, girl12, clubEvent));
    expect(girl.map(option => [option.value, option.categoryId])).toEqual([['-30 кг', 4], ['-42 кг', 2]]);
    expect(weightOptions(base, 7).map(option => option.value)).toEqual(['-30 кг', '-42 кг', '+65 кг']);
  });
  it('form checks', () => {
    expect(categoryProblem(EMPTY_CATEGORY)).toBe('Укажите весовую категорию, например -42 кг.');
    expect(categoryProblem({ ...EMPTY_CATEGORY, weightCategory: 'x'.repeat(33) })).toBe('Весовая категория слишком длинная.');
    expect(categoryProblem({ weightCategory: '-42', sex: '', ageFrom: '2', ageTo: '' })).toBe('Возраст — целое число лет от 3 до 99.');
    expect(categoryProblem({ weightCategory: '-42', sex: '', ageFrom: '14', ageTo: '12' })).toBe('Возраст «до» меньше возраста «от».');
    expect(categoryProblem({ weightCategory: '-42', sex: 'm', ageFrom: '12', ageTo: '13' })).toBeNull();
  });
  it('editors as for the tournament: a federation tournament only by the administrator; archived and camps read-only', () => {
    expect(canEditCategories('coach', clubEvent)).toBe(true);
    expect(canEditCategories('club_leader', federationEvent)).toBe(false);
    expect(canEditCategories('federation_admin', federationEvent)).toBe(true);
    expect(canEditCategories('federation_admin', { ...clubEvent, archivedAt: '2026-10-01T00:00:00Z' })).toBe(false);
    expect(canEditCategories('federation_admin', { ...clubEvent, type: 'camp' })).toBe(false);
  });
  it('commands', () => {
    const form = { weightCategory: ' -45  кг ', sex: 'm' as const, ageFrom: '12', ageTo: '13' };
    expect(buildCategoryCreate(base, clubEvent, form, 'club_leader')).toEqual({ ok: true, type: 'event.category.create',
      payload: { eventId: 7, weightCategory: '-45 кг', sex: 'm', ageFrom: 12, ageTo: 13 } });
    expect(buildCategoryCreate(base, clubEvent, { ...form, weightCategory: '-42 кг' }, 'club_leader')).toEqual({ ok: false, error: 'Такая категория уже есть.' });
    expect(buildCategoryCreate(base, federationEvent, form, 'club_leader').ok).toBe(false);
    expect(buildCategoryCreate(base, { ...clubEvent, id: 'local:x' }, form, 'club_leader').ok).toBe(false);
    expect(buildCategoryUpdate(base.eventCategories![0], clubEvent, { ...form, ageTo: '' }, 'coach')).toEqual({ ok: true, type: 'event.category.update',
      payload: { categoryId: 1, weightCategory: '-45 кг', sex: 'm', ageFrom: 12, ageTo: null } });
    expect(buildCategoryDelete(base.eventCategories![0], clubEvent, 'coach')).toEqual({ ok: true, type: 'event.category.delete', payload: { categoryId: 1 } });
    expect(buildCategoryDelete({ id: 'local:c1', eventId: 7 }, clubEvent, 'coach').ok).toBe(false);
  });
  it('offline projection: create, update and delete show at once', () => {
    const projected = projectPending(base, [
      { id: 'c1', type: 'event.category.create', payload: { eventId: 7, weightCategory: '-45 кг', sex: 'f', ageFrom: 12, ageTo: 13 } },
      { id: 'c2', type: 'event.category.update', payload: { categoryId: 1, ageTo: 14 } },
      { id: 'c3', type: 'event.category.delete', payload: { categoryId: 4 } },
    ]);
    expect(projected.eventCategories!.find(row => row.id === 'local:c1')).toMatchObject({ name: 'Девушки 12–13 лет -45 кг', pendingSync: true });
    expect(projected.eventCategories!.find(row => row.id === 1)).toMatchObject({ ageTo: 14, name: 'Юноши 12–14 лет -42 кг', weightCategory: '-42 кг' });
    expect(projected.eventCategories!.some(row => row.id === 4)).toBe(false);
  });
  it('offline projection keeps the name sent with the create (as the server), else builds it', () => {
    const projected = projectPending(base, [
      { id: 'n1', type: 'event.category.create', payload: { eventId: 7, weightCategory: '-42 кг', sex: null, ageFrom: 12, ageTo: 13, name: ' Юноши 12-13 -42 ' } },
      { id: 'n2', type: 'event.category.create', payload: { eventId: 7, weightCategory: '-48 кг', sex: null, ageFrom: 12, ageTo: 13, name: '  ' } },
    ]);
    expect(categoryTitle(projected.eventCategories!.find(row => row.id === 'local:n1')!)).toBe('Юноши 12-13 -42');
    expect(categoryTitle(projected.eventCategories!.find(row => row.id === 'local:n2')!)).toBe('12–13 лет -48 кг');
  });
});
