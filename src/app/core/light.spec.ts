import { describe, expect, it } from 'vitest';
import type { RunNote } from '../../engine/journal';
import { dayLight, noteSignals } from './light';
import { Activity, Health } from './models';
import type { SessionType } from './science';
import { addDays, isoDay } from './stats';

const today = new Date(2026, 10, 11);
const run = (ago: number, journal?: RunNote, trainingLoad = 100): Activity =>
  ({ id: `r${ago}`, date: isoDay(addDays(today, -ago)), name: 'Sortie', durationSec: 2700, distanceKm: 8, trainingLoad, journal }) as unknown as Activity;
/** Un footing tous les deux jours depuis trois mois : fraîcheur neutre */
const steady = (last: Activity[] = []) => [...Array.from({ length: 45 }, (_, k) => run(90 - 2 * k)), ...last];
const types = new Map<string, SessionType>([0, 1, 2, 3, 5].map((n) => [`r${n}`, 'easy']));
/** 40 jours de santé stable, puis les 7 derniers jours donnés */
const health = (last: { hrv?: number; rhr?: number; sleepMin?: number }, end = 0): Health => ({
  days: Object.fromEntries(Array.from({ length: 45 }, (_, k) => {
    const ago = end + 44 - k;
    const wave = k % 2 ? 2 : -2;
    return [isoDay(addDays(today, -ago)), { hrv: 60 + wave, rhr: 50 + wave / 2, sleepMin: 450, ...(k >= 38 ? last : {}) }];
  })),
}) as unknown as Health;
const light = (o: Partial<Parameters<typeof dayLight>[0]>) => dayLight({ today, kind: 'quality', health: null, acts: steady(), types, ...o });

describe('dayLight', () => {
  it('pas de feu sans données', () => {
    expect(light({ acts: [] })).toBeNull();
  });
  it('vert, avec sa raison en une phrase', () => {
    const l = light({ health: health({}), acts: steady([run(1, { rpe: 3, legs: 'light' })]) })!;
    expect(l.label).toBe('Feu vert');
    expect(l.reason).toBe('Séance normale : bonne nuit, jambes légères.');
  });
  it('sans santé, la fraîcheur suffit ; sans séance, pas de « séance normale »', () => {
    const l = light({ kind: null })!;
    expect(l.freshOnly).toBe(true);
    expect(l.color).toBe('green');
    expect(l.reason).toBe('Journée normale : rien ne te freine.');
  });
  it('orange sur un signal, rouge quand ils se cumulent', () => {
    expect(light({ acts: steady([run(1, { legs: 'heavy' })]) })).toMatchObject({ color: 'orange', reason: 'Allège la séance : jambes lourdes hier.' });
    expect(light({ acts: steady([run(1, { legs: 'empty', rpe: 8 })]) })!.color).toBe('red');
    expect(light({ health: health({ hrv: 30 }) })!.color).toBe('red');
  });
  it('ignore une santé de plus de trois jours', () => {
    expect(light({ health: health({ hrv: 30 }, 5) })!.freshOnly).toBe(true);
  });
  it('après une coupure : peu de fatigue si une séance est prévue, reprise en douceur sinon', () => {
    const acts = steady().filter((a) => a.date < isoDay(addDays(today, -16)));
    expect(light({ acts })!.reason).toBe('Séance normale : peu de fatigue accumulée.');
    expect(light({ acts, kind: null })!.reason).toBe('Reprends en douceur : tu as levé le pied.');
  });
});

describe('noteSignals', () => {
  const s = (...acts: Activity[]) => noteSignals(acts, types, today);
  it('une gêne isolée pèse peu, une gêne qui revient beaucoup', () => {
    expect(s(run(1, { pain: 'knee' }))).toMatchObject({ strong: [], weak: ['gêne au genou ou au tibia notée hier'] });
    expect(s(run(5, { pain: 'knee' }), run(1, { pain: 'knee' }))!.strong).toEqual(['gêne au genou ou au tibia qui revient']);
  });
  it('seule la dernière note compte, trois jours au plus', () => {
    expect(s(run(2, { pain: 'foot' }), run(1, { rpe: 4 }))).toMatchObject({ strong: [], weak: [] });
    expect(s(run(5, { legs: 'empty' }))).toBeNull();
  });
  it('un footing noté dur est un signal, pas une séance de seuil', () => {
    expect(s(run(1, { rpe: 8 }))!.weak).toEqual(['footing ressenti dur hier (8/10)']);
    expect(noteSignals([run(1, { rpe: 8 })], new Map([['r1', 'tempo']]), today)!.weak).toEqual([]);
  });
});
