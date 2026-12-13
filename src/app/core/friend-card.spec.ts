import { describe, expect, it } from 'vitest';
import snapshot from '../../../scripts/sync/fixtures/engine/expected/coros.json';
import { validateCard } from '../../engine/social/card';
import { buildFriendCard } from './friend-card';
import { predictionPoint } from './history';
import { runnerMatrix } from './matrix';
import { CorosData } from './models';
import { classifyAll } from './science';
import { parseDay } from './stats';

const data = snapshot as unknown as CorosData;
const today = parseDay('2026-03-11');
const athlete = data.athlete!;
const acts = data.activities;
const types = classifyAll(acts, athlete);
const matrix = runnerMatrix({ acts, athlete, types, health: data.health, today, corosVo2max: data.fitness?.vo2max ?? null });
const input = { acts, types, sex: 'M' as const, chip: new Map<string, number>(), matrix, predicted: predictionPoint(acts, types, athlete, today), today };
const all = { records: true, volume: true, matrix: true };

describe('carte d’ami', () => {
  it('ne contient que les parties cochées', () => {
    expect(Object.keys(buildFriendCard({ ...input, share: { records: true, volume: false, matrix: false } }, 'x'))).toEqual(['v', 'updatedAt', 'records']);
    expect(Object.keys(buildFriendCard({ ...input, share: { records: false, volume: false, matrix: false } }, 'x'))).toEqual(['v', 'updatedAt']);
  });

  it('ne laisse fuir ni lieu, ni nom de sortie, ni identifiant, ni santé, ni heure', () => {
    const card = buildFriendCard({ ...input, share: all }, '2026-03-11T08:00:00.000Z');
    const text = JSON.stringify(card);
    for (const a of acts) {
      expect(text).not.toContain(`"${a.id}"`);
      if (a.name.length > 3) expect(text).not.toContain(a.name);
      if (a.lat != null) expect(text).not.toContain(String(a.lat));
      if (a.lon != null) expect(text).not.toContain(String(a.lon));
    }
    for (const word of ['hrv', 'rhr', 'sleep', 'weight', 'poids', 'lat', 'lon', 'name', 'startTime', 'hr']) expect(text).not.toMatch(new RegExp(`"${word}"`));
    expect(text).not.toMatch(/T\d{2}:\d{2}(?!:00\.000Z)/);
    // Le serveur la garde telle quelle
    expect(validateCard(card)).toEqual(card);
  });

  it('volume : 52 semaines, 90 jours au plus, série en cours', () => {
    const v = buildFriendCard({ ...input, share: all }, 'x').volume!;
    expect(v.weeks).toHaveLength(52);
    expect(v.weeks.at(-1)!.w).toBe('2026-03-09');
    expect(v.days.every((d) => d.d >= '2025-12-12' && d.d <= '2026-03-11')).toBe(true);
    const km = acts.filter((a) => a.date >= '2025-12-12' && a.date <= '2026-03-11').reduce((s, a) => s + a.distanceKm, 0);
    expect(v.days.reduce((s, d) => s + d.km, 0)).toBeCloseTo(km, 0);
    expect(v.streakWeeks).toBeGreaterThanOrEqual(0);
  });
});
