import { ConditionFactor } from './conditions';
import { Goal } from './models';
import { RaceResultInput, inWords, raceResult } from './race-result';

const goal: Goal = { id: 'lac', name: '10 km du Lac', date: '2026-10-11', distanceKm: 10, kind: 'road', targetSec: 2760 };
const factor = (key: ConditionFactor['key'], pct: number) => ({ key, pct }) as ConditionFactor;
const input = (o: { goal?: Partial<Goal>; debrief?: object; record?: object | null; factors?: ConditionFactor[] } = {}): RaceResultInput => ({
  goal: { ...goal, ...o.goal },
  debrief: { official: 2772, predictedGap: 20, previousBest: null, halves: [1393, 1379], activity: { result: { rank: 182, finishers: 624 } }, ...o.debrief } as unknown as RaceResultInput['debrief'],
  review: { record: o.record === undefined ? { text: '', best: true, previousSec: 2820 } : o.record, keep: [], fix: [] } as unknown as RaceResultInput['review'],
  prep: { pct: 91, due: 32, done: 29 },
  conditions: { factors: o.factors ?? [] },
});

describe('raceResult', () => {
  it('record battu en tête, écart à l\'objectif ensuite', () => {
    const r = raceResult(input({ factors: [factor('wind', -0.5), factor('elevation', -3)] }));
    expect(r.record).toBe(true);
    expect(r.won).toBe('48 secondes de mieux que ton ancien record');
    expect(r.stats.map((s) => s.value)).toEqual(['4:37', '182e', '−14 s']);
    expect(r.points.map((p) => p.text)).toEqual(['Préparation tenue', 'Du vent']);
    expect(r.goal).toEqual({ title: 'Objectif : 46:00', text: 'À 12 secondes. Sans le vent ni la chaleur, tu y étais.', gap: '+12 s' });
  });

  it('un meilleur passage déjà mesuré dans une sortie n\'est pas un record battu', () => {
    const r = raceResult(input({ debrief: { previousBest: 2700 } }));
    expect(r.record).toBe(false);
    expect(r.goal.text).toBe('À 12 secondes.');
  });

  it('première course, objectif atteint, barrière et « finir »', () => {
    expect(raceResult(input({ record: { text: '', best: true, previousSec: null } })).won).toBe('Ta première course sur cette distance');
    expect(raceResult(input({ goal: { targetSec: 2800 }, record: null })).won).toBe('28 secondes de mieux que ton objectif');
    const trail = { kind: 'trail' as const, distanceKm: 24, elevGain: 1200, targetSec: undefined };
    const cut = raceResult(input({ goal: { ...trail, cutoffSec: 16200 }, debrief: { official: 13500 }, record: null }));
    expect(cut.won).toBe('Finie 45 min avant la barrière horaire');
    expect(cut.goal).toEqual({ title: 'Barrière horaire : 4:30:00', text: 'Passée à temps.', gap: '−45:00' });
    const done = raceResult(input({ goal: trail, debrief: { official: 13500 }, record: null }));
    expect(done.won).toContain('1\u202f200 m de montée');
    expect(done.goal.gap).toBeNull();
  });

  it('écrit les durées en mots', () => {
    expect([inWords(1), inWords(125), inWords(3900), inWords(-7200)]).toEqual(['1 seconde', '2 min 05 s', '1 h 05 min', '2 h']);
  });
});
