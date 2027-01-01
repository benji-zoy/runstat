import type { PlanSession, TrainingPlan } from '../../engine/plan/plan';
import { formatSteps, parseSteps } from '../../engine/plan/plan';
import { lightenSession, shiftSession } from './adjust';

// Semaine du lundi 9 mars 2026
const s = (date: string, kind: PlanSession['kind'], name: string, extra: Partial<PlanSession> = {}): PlanSession => ({ date, kind, name, durationMin: 45, ...extra });
const plan = (...sessions: PlanSession[]): TrainingPlan => ({ goalId: 'lac', importedAt: '2026-03-01T00:00:00Z', sessions });
const tempo = s('2026-03-10', 'quality', 'Seuil 3 × 8 min', { durationMin: 60, distanceKm: 10.7, steps: "20' Z2 + 3×(8' @ 4:35-4:45 / 2' Z1) + 10' Z2" });
const END = '2026-05-01';
const dates = (p: TrainingPlan) => p.sessions.map((x) => `${x.date.slice(8)} ${x.name}`);

describe('décaler une séance', () => {
  it('échange avec le footing le plus proche, plus tard dans la semaine, loin de la sortie longue', () => {
    const p = plan(s('2026-03-09', 'easy', 'Footing 45 min'), tempo, s('2026-03-12', 'easy', 'Footing'), s('2026-03-14', 'easy', 'Footing court'), s('2026-03-15', 'long', 'Sortie longue'));
    const r = shiftSession(p, '2026-03-10|seuil 3 × 8 min', '2026-03-10', END)!;
    // Mercredi 11 est libre et le plus proche
    expect([r.date, r.swap]).toEqual(['2026-03-11', null]);
    const busy = plan(...p.sessions, s('2026-03-11', 'easy', 'Récup'));
    const x = shiftSession(busy, '2026-03-10|seuil 3 × 8 min', '2026-03-10', END, new Set(['2026-03-11|récup']))!;
    expect(dates(x.plan)).toEqual(['09 Footing 45 min', '10 Footing', '11 Récup', '12 Seuil 3 × 8 min', '14 Footing court', '15 Sortie longue']);
    expect(x.moved).toEqual([
      { from: '2026-03-10|seuil 3 × 8 min', to: '2026-03-12|seuil 3 × 8 min' },
      { from: '2026-03-12|footing', to: '2026-03-10|footing' },
    ]);
  });

  it('jamais deux séances dures de suite, ni le passé, ni une course', () => {
    const key = '2026-03-12|côtes';
    const p = plan(s('2026-03-10', 'quality', 'VMA'), s('2026-03-12', 'quality', 'Côtes'), s('2026-03-15', 'long', 'Longue'));
    // Vendredi 13 est le seul jour possible ; dès samedi, plus rien : le 14 touche la sortie longue
    expect(shiftSession(p, key, '2026-03-12', END)!.date).toBe('2026-03-13');
    expect(shiftSession(p, key, '2026-03-14', END)).toBeNull();
    expect(shiftSession(plan(s('2026-03-12', 'race', '10 km du Lac')), '2026-03-12|10 km du lac', '2026-03-10', END)).toBeNull();
    // Rien après la fin du plan
    expect(shiftSession(p, key, '2026-03-12', '2026-03-12')).toBeNull();
  });

  it('un footing ne s’échange pas avec un footing, et pas d’homonyme le même jour', () => {
    const p = plan(s('2026-03-10', 'easy', 'Footing'), s('2026-03-11', 'easy', 'Footing 2'), s('2026-03-12', 'strength', 'Gainage'));
    expect(shiftSession(p, '2026-03-10|footing', '2026-03-10', END)!.date).toBe('2026-03-12');
  });
});

describe('alléger une séance', () => {
  const light = (x: PlanSession) => {
    const r = lightenSession(plan(x), `${x.date}|${x.name.toLowerCase()}`, 340, 190);
    return r && { what: r.what, ...r.plan.sessions[0] };
  };

  it('retire des répétitions, et le dit dans le nom, la durée et la distance', () => {
    const r = light(tempo)!;
    expect(r).toMatchObject({ what: '2 × 8 min au lieu de 3', name: 'Seuil 2 × 8 min', steps: '20 min Z2 + 2×(8 min @ 4:35-4:45 / 2 min Z1) + 10 min Z2', durationMin: 50 });
    expect(r.distanceKm).toBeCloseTo(8.9, 1);
  });

  it('raccourcit la partie la plus longue quand il n’y a pas de répétitions de qualité', () => {
    expect(light(s('2026-03-15', 'long', 'Sortie longue 1 h 40', { durationMin: 100, distanceKm: 18, steps: "100' Z2" }))).toMatchObject({ what: '1 h 15 au lieu de 1 h 40', name: 'Sortie longue 1 h 15', durationMin: 75, distanceKm: 13.5, steps: '75 min Z2' });
    // Les lignes droites d'un footing restent
    expect(light(s('2026-03-12', 'easy', 'Footing', { durationMin: 54, steps: "50' Z2 + 4×(20 s Z5 / 40 s Z1)" }))).toMatchObject({ steps: '36 min Z2 + 4×(20 s Z5 / 40 s Z1)', durationMin: 40 });
    expect(light(s('2026-03-12', 'easy', 'Footing 45 min'))).toMatchObject({ what: '35 min au lieu de 45 min', name: 'Footing 35 min', durationMin: 35 });
    expect(light(s('2026-03-12', 'easy', 'Footing 8 km', { durationMin: undefined, distanceKm: 8 }))).toMatchObject({ what: '6 km au lieu de 8', name: 'Footing 6 km', distanceKm: 6 });
  });

  it('refuse une course, des étapes illisibles, une séance déjà courte', () => {
    expect(light(s('2026-03-12', 'race', '10 km du Lac'))).toBeNull();
    expect(light(s('2026-03-12', 'quality', 'Seuil', { steps: 'au feeling' }))).toBeNull();
    expect(light(s('2026-03-12', 'easy', 'Footing', { durationMin: 15 }))).toBeNull();
  });
});

it('formatSteps se relit à l’identique', () => {
  for (const t of ["15' Z1 + 6×(1000 m @ 4:10-4:15 / 1'30\" Z1) + 10' Z1", "3×(12,5 km @ FC 140-150 / 45 s) + 1 h 10 Z2"]) {
    expect(parseSteps(formatSteps(parseSteps(t)!))).toEqual(parseSteps(t));
  }
});

describe('alléger sous feu rouge', () => {
  it('une séance dure devient un footing facile', () => {
    const r = lightenSession(plan(tempo), '2026-03-10|seuil 3 × 8 min', 360, 190, true)!;
    expect(r.plan.sessions).toEqual([{ date: '2026-03-10', kind: 'easy', name: 'Footing facile 30 min', durationMin: 30 }]);
  });
});
