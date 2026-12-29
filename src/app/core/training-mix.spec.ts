import { Activity } from './models';
import { SessionType } from './science';
import { classOfPlanned, classOfRun, modelOfPlanned, paceTable } from './training-mix';

function run(date: string, distanceKm: number, durationSec: number, extra: Partial<Activity> = {}): Activity {
  return {
    id: date + distanceKm + (extra.name ?? ''), sportType: 100, kind: 'road', date, name: '', start: null, durationSec, distanceKm,
    avgHr: null, calories: null, lat: null, lon: null, ...extra,
  };
}

describe('composition de l’entraînement', () => {
  it('range une sortie par sa nature, le nom de la séance aidant sans FIT', () => {
    expect(classOfRun(run('2026-12-19', 7, 2900, { name: 'Côte 8 × 120 m' }), 'easy')).toBe('quality');
    expect(classOfRun(run('2026-12-19', 7, 2900, { name: 'Côte 8 × 120 m', journal: { type: 'easy' } }), 'easy')).toBe('easy');
    expect(classOfRun(run('2026-12-13', 11, 3770, { name: 'Sortie longue courte' }), 'easy')).toBe('long');
    expect(classOfRun(run('2026-12-16', 7, 2700, { name: 'Footing' }), 'easy')).toBe('easy');
    expect(classOfRun(run('2026-12-16', 7, 2700, { name: 'Footing' }), 'tempo')).toBe('quality');
    expect(classOfRun(run('2026-11-21', 80, 40000, { kind: 'trail' }), 'race')).toBeNull();
    expect(classOfPlanned({ date: '2026-12-21', name: 'Renfo haut du corps', distanceKm: null, durationSec: 1800, load: null })).toBeNull();
    expect(classOfPlanned({ date: '2026-12-21', name: 'Footing', kind: 'quality', distanceKm: 8, durationSec: null, load: null })).toBe('quality');
  });

  it('allure habituelle = médiane par nature, déduite quand une nature manque', () => {
    const ref = new Date(2026, 11, 20);
    const acts = [
      run('2026-12-01', 8, 2400, { name: 'Footing' }), run('2026-12-03', 8, 2480, { name: 'Footing' }), run('2026-12-05', 8, 3200, { name: 'Footing' }),
      run('2026-12-10', 10, 2900, { name: 'Seuil 3 × 8\'' }),
    ];
    const types = new Map<string, SessionType>(acts.map((a) => [a.id, 'easy']));
    const t = paceTable(acts, types, ref)!;
    expect(t.easy).toBe(310);
    expect(t.quality).toBe(290);
    expect(t.long).toBe(310);
    expect(t.race).toBeCloseTo(290 * 0.95, 6);
    // Séance prévue sans distance : km = durée ÷ allure habituelle de sa nature
    const m = modelOfPlanned([{ date: '2026-12-22', name: 'Footing', distanceKm: null, durationSec: 3100, load: null }], t, 0.5);
    expect(m.km).toBeCloseTo(5, 6);
    expect(m.mix.easy).toBe(1);
  });
});
