import { describe, expect, it } from 'vitest';
import snapshot from '../../../scripts/sync/fixtures/engine/expected/coros.json';
import { validateCard } from '../../engine/social/card';
import { agedPct, buildFriendCard } from './friend-card';
import { predictionPoint } from './history';
import { ageFactor, runnerMatrix } from './matrix';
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

describe('âge égal', () => {
  it('le pourcentage à âge égal sort, la date de naissance reste sur l’appareil', () => {
    const card = buildFriendCard({ ...input, birthday: '1980-06-15', share: all }, '2026-03-11T08:00:00.000Z');
    const races = card.records!.races;
    expect(races.length).toBeGreaterThan(0);
    for (const r of races) {
      if (r.world == null) continue;
      expect(r.aged).toBeGreaterThanOrEqual(r.world);
      expect(r.aged).toBeLessThan(r.world * 1.2);
    }
    const text = JSON.stringify(card);
    expect(text).not.toContain('1980');
    expect(text).not.toContain('birthday');
    expect(validateCard(card)).toEqual(card);
    // Sans date de naissance : pas de pourcentage
    expect(buildFriendCard({ ...input, birthday: null, share: all }, 'x').records!.races.every((r) => r.aged == null)).toBe(true);
  });

  it('facteur d’âge : 1 au pic, décroissant ensuite, plus bas pour les femmes', () => {
    expect(ageFactor('M', 28)).toBe(1);
    let prev = 1;
    for (let a = 35; a <= 90; a += 5) {
      const f = ageFactor('M', a);
      expect(f).toBeLessThan(prev);
      expect(ageFactor('F', a)).toBeLessThan(f);
      prev = f;
    }
    expect(agedPct(60, 'M', '1996-01-01', '2026-06-01')).toBeCloseTo(60, 0);
    expect(agedPct(60, 'M', '1966-01-01', '2026-06-01')).toBeGreaterThan(65);
  });
});
