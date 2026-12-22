import { compareStructure, doneBlocks, plannedWork } from './structure.ts';
import { completion, pairScore } from './match.ts';

const STEPS = "15' Z1 + 6×(1000 m @ 4:10-4:15 / 2' Z1) + 10' Z1";
/** 6 blocs de 1000 m à l'allure (s/km) donnée */
const reps = (pace: number, n = 6) => Array.from({ length: n }, (_, i) => [3000 + i * 1500, 1000, pace, 1000 / pace, 170]);

describe('blocs de travail prévus', () => {
  it('répétitions, tempo, footing', () => {
    const w = plannedWork(STEPS)!;
    expect(w.length).toBe(6);
    expect(w[0]).toEqual({ sec: null, m: 1000, pace: [250, 255], label: '1 km @ 4:10-4:15' });
    expect(plannedWork("15' Z1 + 20' @ 4:30-4:35 + 10' Z1")!.map((x) => x.sec)).toEqual([1200]);
    expect(plannedWork("40' Z2")).toEqual([]);
    expect(plannedWork('1h40 @ FC 135-145')).toEqual([]);
    expect(plannedWork('illisible')).toBeNull();
    expect(plannedWork(undefined)).toBeNull();
  });
});

describe('structure', () => {
  const planned = plannedWork(STEPS)!;

  it('séance faite comme prévue', () => {
    const r = compareStructure(planned, doneBlocks(reps(252))!);
    expect(r.b).toBe(1);
    expect(r.structure).toBe(100);
    expect(r.intensity).toBe(100);
    expect(r.checks.every((c) => c.status === 'ok')).toBe(true);
  });

  it('blocs manquants, trop rapides ou trop lents', () => {
    const r = compareStructure(planned, doneBlocks([...reps(252, 3), [0, 1000, 235, 1000 / 235, 180], [0, 1000, 265, 1000 / 265, 165]])!);
    expect(r.structure).toBe(83);
    expect(r.checks.map((c) => c.status)).toEqual(['ok', 'ok', 'ok', 'fast', 'slow', 'missing']);
    // 3 + ½ (plus de 10 s/km trop vite) + 0 + 0 sur 6
    expect(r.intensity).toBe(58);
    expect(r.b).toBeLessThan(1);
  });

  it('échauffement compté comme un bloc : écarté, les répétitions restent appariées (seuil 3 × 8\')', () => {
    const seuil = plannedWork("15' Z2 + 3×(8' @ 4:20-4:25 / 2' Z1) + 15' Z2")!;
    const done = doneBlocks([[0, 2870, 900, 3.19, 154, 0], [2866, 1808, 480, 3.77, 173, 900], [4925, 1821, 480, 3.79, 176, 1500], [6961, 1842, 480, 3.84, 177, 2100], [8998, 2005, 690, 2.91, 157, 2700]])!;
    const r = compareStructure(seuil, done);
    expect(r.checks.map((c) => c.done?.startM)).toEqual([2866, 4925, 6961]);
    expect(r.checks.every((c) => c.status !== 'missing')).toBe(true);
    expect(r.structure).toBe(100);
    // Échauffement et retour au calme, plus lents que les répétitions : ni en trop, ni pénalisés
    expect(r.extra).toBe(0);
    expect(r.b).toBe(1);
  });

  it('lignes droites de 100 m : la tolérance tient compte de la seconde de chrono (11 déc.)', () => {
    const strides = plannedWork("34' @ FC 140-152 + 6×(100 m @ 3:45-3:55 / 1' Z1)")!;
    const done = doneBlocks([[5957, 100, 24, 4.12, 164, 2040], [6207, 100, 23, 4.34, 163, 2124], [6454, 100, 22, 4.45, 163, 2207], [6705, 100, 22, 4.57, 162, 2290], [6920, 100, 23, 4.35, 147, 2372], [7141, 100, 21, 4.75, 153, 2455]])!;
    const r = compareStructure(strides, done);
    expect(r.checks.filter((c) => c.planned.m === 100).every((c) => c.status === 'ok')).toBe(true);
  });

  it('répétition coupée en deux : le retour au calme, bien plus lent, ne prend pas sa place', () => {
    const seuil = plannedWork("15' Z2 + 3×(8' @ 4:20-4:25 / 2' Z1) + 15' Z2")!;
    const done = doneBlocks([[0, 2870, 900, 3.19, 154, 0], [2866, 1808, 480, 3.77, 173, 900], [4925, 1138, 300, 3.79, 176, 1500], [6063, 683, 180, 3.79, 176, 1800], [6961, 1842, 480, 3.84, 177, 2100], [8998, 2005, 690, 2.91, 157, 2700]])!;
    expect(compareStructure(seuil, done).checks.map((c) => c.done?.startM)).toEqual([2866, 4925, 6961]);
  });

  it('cible en zone ou en FC : bloc court jugé sur son pic, pas sur sa moyenne', () => {
    // Côte du 19 déc. 2026 (FC max 197, Z5 dès 177) : moyennes de 143 à 158, pics de 177 à 183
    const hills = (peaks: (number | null)[]) => doneBlocks(peaks.map((p, i) => [3700 + 280 * i, 120, 28, 4.3, 150, 1273 + 148 * i, 7, 0, p, null]))!;
    const peaks = [179, 183, 181, 182, 181, 182, 177, 178];
    for (const steps of ["20' Z2 + 8×(120 m Z5 / 2' Z1) + 15' Z2", "20' Z2 + 8×(120 m @ FC 177-197 / 2' Z1) + 15' Z2"]) {
      const r = compareStructure(plannedWork(steps)!, hills(peaks), 197);
      expect(r.intensity).toBe(100);
      expect(r.checks[0]).toMatchObject({ status: 'ok', hr: { bpm: 179, by: 'peak' } });
    }
    const z5 = plannedWork("8×(120 m Z5 / 2' Z1)")!;
    // Un peu sous la zone : moitié ; loin dessous : rien ; analyse d'avant le pic, ou FC max inconnue : pas jugé
    expect(compareStructure(z5, hills(Array(8).fill(168)), 197)).toMatchObject({ intensity: 50, checks: expect.arrayContaining([expect.objectContaining({ status: 'slow' })]) });
    expect(compareStructure(z5, hills(Array(8).fill(150)), 197).intensity).toBe(0);
    expect(compareStructure(z5, hills(Array(8).fill(null)), 197).intensity).toBeNull();
    expect(compareStructure(z5, hills(peaks)).intensity).toBeNull();
  });

  it('bloc de 2 à 4 min : sans la première minute ; plus long : moyenne ; ligne droite : pas jugée', () => {
    const one = (steps: string, sec: number) => compareStructure(plannedWork(steps)!, doneBlocks([[0, sec * 4, sec, 4, 160, 0, 0, 0, 185, 172]])!, 197).checks[0];
    expect(one("4×(3' Z4 / 2' Z1)", 180)).toMatchObject({ status: 'ok', hr: { bpm: 172, by: 'settled' } });
    expect(one("3×(8' Z4 / 2' Z1)", 480)).toMatchObject({ status: 'slow', hr: { bpm: 160, by: 'mean' } });
    expect(one("4×(3' Z3 / 2' Z1)", 180).status).toBe('fast');
    expect(one('6×(80 m Z5 / 1\' Z1)', 18).status).toBe('free');
  });

  it('footing face à une sortie régulière ou fractionnée', () => {
    expect(compareStructure([], []).b).toBe(1);
    expect(compareStructure([], doneBlocks(reps(252))!).b).toBe(0.2);
    expect(doneBlocks(undefined)).toBeNull();
  });

  it('la structure départage un fractionné et un footing de même durée', () => {
    const session = { date: '2026-12-08', name: 'Fractionné', kind: 'quality' as const, durationSec: 3600, distanceKm: 11, steps: STEPS };
    const easy = { date: '2026-12-08', durationSec: 3600, distanceKm: 11, type: 'interval' as const, blocks: [] };
    const hard = { ...easy, blocks: reps(252) };
    expect(pairScore(session, hard)!.score).toBeGreaterThan(pairScore(session, easy)!.score);
    expect(pairScore(session, { ...easy, blocks: undefined })!.structure).toBeNull();
  });

  it('complétion bloc par bloc d’une séance de qualité', () => {
    const session = { date: '2026-12-08', name: 'Fractionné', kind: 'quality' as const, durationSec: 3600, distanceKm: 11, steps: STEPS };
    const run = { id: 'r', date: '2026-12-08', durationSec: 3600, distanceKm: 11, type: 'interval' as const, blocks: reps(252, 4) };
    const c = completion(session, [run]);
    expect(c.structure).toBe(67);
    expect(c.intensity).toBe(67);
    expect(c.checks?.length).toBe(6);
    // 0,3 × 100 + 0,4 × 67 + 0,3 × 67
    expect(c.global).toBe(77);
  });
});
