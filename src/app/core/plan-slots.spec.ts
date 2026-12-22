import { compareStructure, doneBlocks, plannedWork } from '../../engine/plan/structure';
import { alignSteps, lapNotes, regroup, suggestLinks } from './plan-slots';
import { blockKey, doneSteps, isStrayLap, stepBlocks } from './plan-view';

const EASY = 370;
const run = (distanceKm: number, durationSec: number, blocks: number[][]) => ({ distanceKm, durationSec, fit: { blocks } });
const align = (steps: string, r: ReturnType<typeof run>) =>
  alignSteps(stepBlocks(steps, EASY, 197)!, doneSteps([r], EASY), compareStructure(plannedWork(steps)!, doneBlocks(r.fit.blocks)!).checks);
const size = (s: { parts: { size: number }[] }) => Math.round(s.parts.reduce((t, p) => t + p.size, 0));

// Séance de côte du 19 déc. 2026 : échauffement relancé (21 min pour 20 prévues), 8 côtes, retour au calme écourté
const HILL = "20' Z2 + 8×(120 m Z5 / 2' Z1) + 15' Z2";
const SEC = [30, 27, 27, 27, 27, 29, 29, 27];
const reps: number[][] = [];
let t = 1273, m = 3699;
for (const s of SEC) {
  reps.push([m, 120, s, 120 / s, 150, t]);
  t += s + 120;
  m += 280;
}
const saturday = run(7.12, 2907, reps);

describe('alignSteps', () => {
  it('le bloc de travail prévu suit la règle de plannedWork', () => {
    for (const s of [HILL, "15' Z1 + 20' @ 4:30-4:35 + 10' Z1", '1h40 @ FC 135-145', "34' @ FC 140-152 + 6×(100 m @ 3:45-3:55 / 1' Z1)", "10' Z2 + 5' Z3 + 10' Z4"]) {
      expect(stepBlocks(s, EASY, 197)!.filter((b) => b.work).length).toBe(plannedWork(s)!.length);
    }
  });

  it('échauffement trop long : chaque côte reste dans sa case', () => {
    const slots = align(HILL, saturday);
    expect(slots.length).toBe(18);
    expect(slots.every((s) => s.planned && s.parts.length)).toBe(true);
    expect(slots[0].parts.map((p) => [Math.round(p.size), p.over])).toEqual([[1200, false], [73, true]]);
    // Côte de 120 m jugée en mètres : la monter vite ne la raccourcit pas
    const rep = slots[1];
    expect(rep.parts.length).toBe(1);
    expect(rep.parts[0].size).toBeCloseTo(rep.planned!.sec);
    // Dernière récupération remplie, le reste va au retour au calme
    expect(size(slots[16])).toBe(120);
    expect(size(slots[17])).toBeLessThan(500);
    expect(slots.reduce((s, x) => s + x.sec, 0)).toBeCloseTo(2907, 0);
  });

  it('répétitions manquées en fin de séance : cases vides, le reste au retour au calme', () => {
    const slots = align(HILL, run(6, 2700, reps.slice(0, 6)));
    const empty = slots.flatMap((s, i) => (s.parts.length ? [] : [i]));
    expect(empty).toEqual([13, 14, 15, 16]);
    expect(size(slots[17])).toBeGreaterThan(300);
  });

  it('répétition de plus : sa propre case, sans décaler', () => {
    const slots = align(HILL, run(7.5, 3000, [...reps, [m, 120, 27, 120 / 27, 150, t]]));
    expect(slots.length).toBe(19);
    expect(slots.filter((s) => !s.planned).length).toBe(1);
    expect(slots.at(-1)!.planned!.label).toBe('15 min Z2');
    expect(slots.at(-1)!.parts.length).toBeGreaterThan(0);
  });

  it('échauffement lu comme un bloc : versé dans l’échauffement prévu', () => {
    const slots = align("15' Z2 + 3×(8' @ 4:20-4:25 / 2' Z1) + 15' Z2", run(11, 3390, [
      [0, 2870, 900, 3.19, 154, 0], [2866, 1808, 480, 3.77, 173, 900], [4925, 1821, 480, 3.79, 176, 1500], [6961, 1842, 480, 3.84, 177, 2100], [8998, 2005, 690, 2.91, 157, 2700],
    ]));
    expect(slots.map(size)).toEqual([900, 480, 120, 480, 120, 480, 120, 690]);
  });

  it('sans sortie, ou sans blocs lus : le prévu seul ; séance d’un seul bloc : tout dedans', () => {
    const p = stepBlocks(HILL, EASY, 197)!;
    expect(alignSteps(p, null, []).every((s) => !s.parts.length)).toBe(true);
    expect(alignSteps(p, doneSteps([{ distanceKm: 7, durationSec: 2900, fit: null }], EASY), []).every((s) => !s.parts.length)).toBe(true);
    const one = alignSteps([{ sec: 2700, level: 2, rest: false, label: '45 min' }], doneSteps([run(8, 3000, [])], EASY), []);
    expect(one.length).toBe(1);
    expect(one[0].parts.map((x) => [Math.round(x.size), x.over])).toEqual([[2700, false], [300, true]]);
    expect(alignSteps([{ sec: 3300, level: 3, rest: false, label: '55 min' }], doneSteps([saturday], EASY), []).length).toBe(1);
  });

  describe('tours de la montre', () => {
    // Samedi 19 déc. : échauffement, échauffement relancé, tour de 5 s lancé par erreur, 8 × (côte / 2'), retour au calme
    const laps = [[0, 1197, 3494], [1197, 70, 205], [1267, 5, 0]];
    for (const [i, r] of reps.entries()) laps.push([r[5], r[2], 120], [r[5] + r[2], i === 7 ? 95 : 120, i === 2 ? 0 : 160]);
    laps.push([reps[7][5] + reps[7][2] + 95, 477, 1230]);
    const withLaps = { ...saturday, fit: { ...saturday.fit, watchLaps: laps } };

    it('échauffement relancé regroupé, tour parasite ignoré, récupération à l’arrêt gardée', () => {
      const slots = align(HILL, withLaps);
      expect(slots.length).toBe(18);
      expect(slots[0].pieces).toEqual([1197, 70]);
      expect(slots[0].parts.map((p) => [Math.round(p.size), p.over])).toEqual([[1200, false], [67, true]]);
      expect(size(slots[6])).toBe(120);
      // Dernière récupération écourtée : le retour au calme ne la complète pas
      expect(size(slots[16])).toBe(95);
      expect(size(slots[17])).toBe(477);
      expect(lapNotes(slots, laps.filter(isStrayLap))).toEqual(['Échauffement : 2 tours regroupés (19:57 + 1:10).', 'Un tour de 5 s ignoré.']);
    });

    it('sans tours : une récupération à l’arrêt n’est pas une case vide', () => {
      const still = run(7, 2907, reps.map((r, i) => [3699 + 120 * i, ...r.slice(1)]));
      expect(align(HILL, still).every((s) => s.parts.length)).toBe(true);
    });
  });

  describe('associations proposées', () => {
    const suggest = (steps: string, r: ReturnType<typeof run>) =>
      suggestLinks(stepBlocks(steps, EASY, 197)!, doneSteps([r], EASY), compareStructure(plannedWork(steps)!, doneBlocks(r.fit.blocks)!).checks);
    const at = (start: number, sec: number, speed = 3.8) => [start * 3, sec * speed, sec, speed, 170, start];

    it('répétition coupée en deux par un tour de trop', () => {
      const s = suggest("15' Z2 + 3×(8' @ 4:20-4:25 / 2' Z1) + 15' Z2", run(11, 3300, [at(900, 480), at(1500, 300), at(1800, 180), at(2100, 480)]));
      expect(s).toEqual([expect.objectContaining({ kind: 'complete', rep: 2, sec: 180 })]);
    });

    it('le bloc en trop a sa propre case, la récupération garde la sienne', () => {
      const r = run(11, 3300, [at(900, 480), at(1500, 300), at(1800, 180), at(2100, 480)]);
      const slots = align("15' Z2 + 3×(8' @ 4:20-4:25 / 2' Z1) + 15' Z2", r);
      expect(slots.map((s) => [s.planned?.sec ?? null, Math.round(s.sec)])).toEqual(
        [[900, 900], [480, 480], [120, 120], [480, 300], [null, 180], [120, 120], [480, 480], [120, 120], [900, 600]]);
    });

    it('bloc fait dans un autre ordre : proposé pour la répétition manquante', () => {
      const s = suggest("15' Z2 + 8' @ 4:20-4:25 + 3' Z1 + 3' @ 3:50-4:00 + 10' Z2", run(9, 2500, [at(900, 180, 4.2), at(1260, 480)]));
      expect(s).toEqual([expect.objectContaining({ kind: 'missing', rep: 2, sec: 180 })]);
    });

    it('séance suivie, ou échauffement vif : rien à proposer', () => {
      expect(suggest(HILL, saturday)).toEqual([]);
      expect(suggest("15' Z2 + 3×(8' @ 4:20-4:25 / 2' Z1) + 15' Z2", run(11, 3390, [at(0, 900, 3.19), at(900, 480), at(1500, 480), at(2100, 480), at(2700, 690, 2.91)]))).toEqual([]);
    });
  });

  describe('blocs corrigés à la main', () => {
    const at = (start: number, sec: number, speed = 3.8) => [start * 3, sec * speed, sec, speed, 170, start];
    const fixed = (steps: string, r: ReturnType<typeof run>, roles: [number, number][]) => {
      const done = doneBlocks(r.fit.blocks, roles)!;
      const checks = compareStructure(plannedWork(steps)!, done).checks;
      const steps2 = regroup(doneSteps([r], EASY)!, checks, new Set(done.filter((d) => d.rep === 0).map(blockKey)));
      return alignSteps(stepBlocks(steps, EASY, 197)!, steps2, checks).map((s) => [s.planned?.sec ?? null, Math.round(s.sec)]);
    };

    it('répétition coupée en deux : une seule case pleine, plus de bloc en trop', () => {
      const r = run(11, 3300, [at(900, 480), at(1500, 300), at(1800, 180), at(2100, 480)]);
      expect(fixed("15' Z2 + 3×(8' @ 4:20-4:25 / 2' Z1) + 15' Z2", r, [[900, 1], [1500, 2], [1800, 2], [2100, 3]])).toEqual(
        [[900, 900], [480, 480], [120, 120], [480, 480], [120, 120], [480, 480], [120, 120], [900, 600]]);
    });

    it('bloc ignoré retiré ; bloc fait avant son tour posé dans sa case', () => {
      const r = run(9, 2500, [at(900, 180, 4.2), at(1260, 480), at(1900, 30)]);
      const slots = fixed("15' Z2 + 8' @ 4:20-4:25 + 3' Z1 + 3' @ 3:50-4:00 + 10' Z2", r, [[900, 2], [1260, 1], [1900, 0]]);
      expect(slots.every(([p]) => p !== null)).toBe(true);
      expect([slots[1], slots[3]]).toEqual([[480, 480], [180, 180]]);
    });
  });
});
