import { describe, expect, it } from 'vitest';
import type { Collections } from '../types';
import { buildDisciplinesSet } from './entryRules';
import { buildResultCommand, offersStages, placesHintVisible } from './resultRules';
import { sparringAdmission } from './sparringRules';

// Demo data only.
describe('team masogi admission', () => {
  const start = '2026-10-18';
  it('refuses a too young athlete for масоги and командные масоги alike', () => {
    expect(sparringAdmission(['sparring'], [], '2018-01-01', '8 гуп', start)).toMatch(/допуск с 10 лет/);
    expect(sparringAdmission(['team_sparring'], [], '2018-01-01', '8 гуп', start)).toMatch(/допуск с 10 лет/);
  });
  it('lets an adult with a grade through, and keeps what the entry already has', () => {
    expect(sparringAdmission(['team_sparring'], [], '2000-01-01', '5 гуп', start)).toBeNull();
    expect(sparringAdmission(['team_sparring'], ['team_sparring'], '2018-01-01', '', start)).toBeNull();
    expect(sparringAdmission(['tul'], [], '2018-01-01', '', start)).toBeNull();
  });
  it('buildDisciplinesSet refuses командные масоги for a young athlete', () => {
    const entry = { id: 15, eventId: 7, athleteId: 5, status: 'verified', version: 1 };
    const event = { id: 7, type: 'competition', startsOn: start, registrationDeadline: '2026-10-23T20:59:59.999Z' };
    const draft = buildDisciplinesSet(entry, { disciplines: ['team_sparring'], weightCategory: '', judge: false },
      { role: 'coach', event, athlete: { id: 5, birthDate: '2018-01-01' }, grade: '8 гуп', current: [], now: new Date('2026-10-10T10:00:00Z') });
    expect(draft.ok).toBe(false);
  });
});

describe('сила удара outcomes', () => {
  it('offers no bracket outcomes for сила (individual and team)', () => {
    expect(offersStages('power')).toBe(false);
    expect(offersStages('team_power')).toBe(false);
    expect(offersStages('sparring')).toBe(true);
    expect(offersStages('tul')).toBe(true);
  });
  it('refuses a stage command for сила', () => {
    const collections: Collections = { events: [{ id: 7, type: 'competition', startsOn: '2026-10-18' }], eventEntries: [{ id: 15, eventId: 7, athleteId: 5, status: 'verified' }],
      entryDisciplines: [{ id: '15:power', entryId: 15, discipline: 'power' }] };
    const draft = buildResultCommand(collections, { id: 15, eventId: 7, athleteId: 5 }, 'power', '1/4', { role: 'coach', event: collections.events![0], now: new Date(2026, 9, 18, 9) });
    expect(draft.ok).toBe(false);
    const medal = buildResultCommand(collections, { id: 15, eventId: 7, athleteId: 5 }, 'power', '1', { role: 'coach', event: collections.events![0], now: new Date(2026, 9, 18, 9) });
    expect(medal.ok).toBe(true);
  });
});

describe('«после его начала» hint', () => {
  const event = { id: 7, type: 'competition', startsOn: '2026-10-18' };
  it('shows before the start only, never on the start day or later', () => {
    expect(placesHintVisible(event, new Date(2026, 9, 17, 12))).toBe(true);
    expect(placesHintVisible(event, new Date(2026, 9, 18, 12))).toBe(false);
    expect(placesHintVisible(event, new Date(2026, 9, 20, 12))).toBe(false);
  });
});
