import { describe, expect, it } from 'vitest';
import { validateCoachCard, withoutCoachHealth } from '../../engine/social/coach';
import type { PlanMatch, SessionMatch } from '../../engine/plan/match';
import { sessionKey } from '../../engine/plan/links';
import { athleteStatus, buildCoachCard, byUrgency } from './coach';
import { Activity, PlannedSession } from './models';
import { parseDay } from './stats';

const today = parseDay('2026-03-11'); // mercredi
const run = (id: string, date: string, extra: Partial<Activity> = {}) =>
  ({ id, date, distanceKm: 10, durationSec: 3600, name: 'Boucle du Lac', lat: 45, lon: 3, ...extra }) as Activity;
const session = (date: string, name: string, state: SessionMatch['state'], runs: string[] = []) =>
  ({ key: sessionKey(date, name), date, name, kind: 'easy', state, runs }) as unknown as SessionMatch;
const sessions = [session('2026-03-03', 'Footing', 'missed'), session('2026-03-09', 'Footing', 'done', ['a']), session('2026-03-13', 'Longue', 'upcoming')];
const match = { sessions, byRun: new Map([['a', sessions[1].key]]) } as unknown as PlanMatch;
const calendar = [{ date: '2026-03-13', name: 'Longue', durationSec: 5400, distanceKm: 15 }] as PlannedSession[];
const acts = [
  run('a', '2026-03-09', { journal: { rpe: 7, pain: 'knee', note: 'texte libre', legs: 'heavy' } }),
  run('b', '2026-03-10'),
  run('vieux', '2026-01-02'),
];
const input = { acts, types: new Map(), match, calendar, race: { name: '10 km du Lac', date: '2026-05-03', confidence: 41 }, health: true, today };

describe('accès coach', () => {
  it('résume semaines, 14 jours, séances à venir, sans lieu ni nom de sortie', () => {
    const card = buildCoachCard(input, '2026-03-11T08:00:00.000Z');
    expect(card.weeks).toHaveLength(8);
    expect(card.weeks.at(-1)).toEqual({ w: '2026-03-09', km: 20, min: 120, runs: 2, planned: 2, done: 1, missed: 0 });
    expect(card.weeks.at(-2)).toMatchObject({ w: '2026-03-02', missed: 1, runs: 0 });
    expect(card.recent.map((d) => [d.date, d.state, d.effort, d.pain])).toEqual([
      ['2026-03-10', 'unplanned', undefined, undefined],
      ['2026-03-09', 'done', 7, 'knee'],
      ['2026-03-03', 'missed', undefined, undefined],
    ]);
    expect(card.upcoming).toEqual([{ date: '2026-03-13', type: 'easy', min: 90 }]);
    const text = JSON.stringify(card);
    for (const word of ['Boucle', 'texte libre', 'heavy', '"lat"', '"id"']) expect(text).not.toContain(word);
    // Le serveur la garde telle quelle
    expect(validateCoachCard(card)).toEqual(card);
  });

  it('sans accord santé : ni ressenti ni gêne ; sans plan : les sorties seules', () => {
    const card = buildCoachCard({ ...input, health: false }, 'x');
    expect(JSON.stringify(card)).not.toMatch(/"(effort|pain)"/);
    expect(withoutCoachHealth(buildCoachCard(input, 'x'))).toEqual(card);
    const bare = buildCoachCard({ ...input, match: null, calendar: [], race: null }, 'x');
    expect(bare.recent.map((d) => d.state)).toEqual(['unplanned', 'unplanned']);
    expect(bare.upcoming).toEqual([]);
    expect('race' in bare).toBe(false);
  });

  it('blessure : séances en pause dites seulement avec l’accord santé', () => {
    const paused = { ...match, sessions: [...sessions, session('2026-03-10', 'Seuil', 'paused')] } as unknown as PlanMatch;
    const card = buildCoachCard({ ...input, match: paused }, '2026-03-11T08:00:00.000Z');
    expect(validateCoachCard(card).recent.map((d) => d.state)).toContain('paused');
    expect(card.weeks.at(-1)!.planned).toBe(2);
    expect(JSON.stringify(withoutCoachHealth(card))).not.toContain('paused');
    expect(JSON.stringify(buildCoachCard({ ...input, match: paused, health: false }, ''))).not.toContain('paused');
  });

  it('validation : champs inconnus écartés, valeurs et tailles bornées', () => {
    const card = buildCoachCard(input, '2026-03-11T08:00:00.000Z');
    const dirty = { ...card, weight: 60, recent: card.recent.map((d) => ({ ...d, id: 'a', hr: 150, note: 'x' })), race: { ...card.race!, lat: 45 } };
    expect(validateCoachCard(dirty)).toEqual(card);
    expect(() => validateCoachCard({ ...card, recent: [{ ...card.recent[0], type: 'au parc' }] })).toThrow();
    expect(() => validateCoachCard({ ...card, recent: Array(61).fill(card.recent[0]) })).toThrow();
    expect(() => validateCoachCard({ ...card, recent: [{ ...card.recent[0], pain: 'tête' }] })).toThrow();
  });

  it('trie par urgence : gêne récente, puis séances non faites', () => {
    const pain = athleteStatus(buildCoachCard(input, 'x'), today);
    const missed = athleteStatus(buildCoachCard({ ...input, health: false }, 'x'), today);
    const none = athleteStatus(null, today);
    expect(pain.reason).toContain('Gêne au genou');
    expect(missed.reason).toBe('1 séance non faite en 14 jours');
    expect([none, missed, pain].sort(byUrgency)).toEqual([pain, missed, none]);
    // Un suivi resté en l'état un mois n'alerte plus
    expect(athleteStatus(buildCoachCard(input, 'x'), parseDay('2026-04-11')).rank).toBe(2);
  });
});
