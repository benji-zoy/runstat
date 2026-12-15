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
