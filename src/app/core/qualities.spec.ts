import { Activity, FitAnalysis } from './models';
import { QualityContext, Quality, fastFinish, intenseEfforts, plannedQualities, sessionQualities, speedOfPace, strengthDose, typicalRates } from './qualities';
import type { SessionType } from './science';

const THR = speedOfPace('4:20')!; // 3,85 m/s
const ctx: QualityContext = { thresholdSpeed: THR, thresholdSource: 'coros', lt1: 150, lt2: 175, goal: null };

function fit(extra: Partial<FitAnalysis> = {}): FitAnalysis {
  return {
    duration: 0, distance: 0, gapDistance: 0, maxHr: null, lt: [150, 175], zones5: [0, 0, 0, 0, 0], zones3: [0, 0, 0], trimp: 0,
    efforts: {}, effortsGap: {}, curve: {}, decoupling: null, durability: null, lapCount: 0, lapCv: null, avgPower: null,
    terrain: [[0], [0], [0], [0], [0], [0], [0]], blocks: [], ...extra,
  };
}
function run(name: string, km: number, sec: number, f: Partial<FitAnalysis> | null, extra: Partial<Activity> = {}): Activity {
  return {
    id: name, sportType: 100, kind: 'road', date: '2026-12-15', name, start: null, durationSec: sec, distanceKm: km,
    avgHr: 150, calories: null, lat: null, lon: null, fit: f ? fit(f) : undefined, ...extra,
  };
}
const dose = (a: Activity, q: Quality, c = ctx) => sessionQualities(a, c).doses.find((d) => d.quality === q)!.dose;
const terrain = (secs: number[]) => secs.map((s) => [s]);

describe('qualités travaillées par une sortie', () => {
  it('footing : base aérobie seulement', () => {
    const a = run('Footing', 7.5, 2700, { zones3: [2450, 250, 0], zones5: [100, 500, 2100, 0, 0], terrain: terrain([0, 0, 0, 2700, 0, 0, 0]) });
    expect(dose(a, 'base')).toBeCloseTo((2450 + 250) / 60, 1);
    for (const q of ['threshold', 'vo2', 'durability', 'climb', 'descent', 'economy'] as Quality[]) expect(dose(a, q)).toBe(0);
  });

  it('footing tout entier sous LT1 : pas de seuil, même à l\'allure d\'une vitesse critique trop basse', () => {
    const km = Array.from({ length: 6 }, () => [1000, 446, 135, 0, 0, 446]);
    const slow = { ...ctx, thresholdSpeed: 1000 / 450, thresholdSource: 'cs' as const };
    const a = run('Sortie', 6, 2676, { zones3: [2676, 0, 0], blocks: [[1000, 2000, 892, 2.24, 138, 446]] }, { km, avgHr: 135 });
    expect(dose(a, 'threshold', slow)).toBe(0);
    expect(dose({ ...a, fit: fit({ zones3: [2676, 0, 0] }) }, 'threshold', slow)).toBe(0);
    // La même sortie au-dessus de LT1 compte
    expect(dose({ ...a, fit: fit({ zones3: [0, 2676, 0] }), km: km.map((k) => [k[0], k[1], 165, 0, 0, k[5]]) }, 'threshold', slow)).toBeGreaterThan(30);
  });

  it('vitesse critique : seulement avec des efforts intenses', () => {
    const easy = run('Footing', 8, 3500, { zones3: [3500, 0, 0] }, { avgHr: 135 });
    const hard = run('Test', 5, 1300, { zones3: [100, 300, 900] }, { avgHr: 172 });
    const efforts = (a: Activity, b: Activity) => new Map([[1000, { time: 300, activity: a }], [3000, { time: 950, activity: b }]]);
    expect(intenseEfforts(efforts(easy, easy), new Map(), 175)).toBe(false);
    expect(intenseEfforts(efforts(hard, easy), new Map(), 175)).toBe(true);
    const noHr = { ...easy, avgHr: null };
    expect(intenseEfforts(efforts(noHr, noHr), new Map(), 175)).toBe(false);
    expect(intenseEfforts(efforts(noHr, noHr), new Map<string, SessionType>([['Footing', 'race']]), 175)).toBe(true);
  });

  it('seuil 3 × 8\' : 24 min au seuil, l\'échauffement plus lent ne compte pas', () => {
    const a = run('Seuil 3 × 8\'', 11, 3360, {
      zones3: [600, 2040, 720], zones5: [20, 150, 750, 1840, 600],
      blocks: [[0, 2700, 900, 3, 145, 0], [2700, 1830, 480, 3.81, 165, 900], [4800, 1830, 480, 3.81, 168, 1500], [6900, 1830, 480, 3.81, 170, 2100]],
    });
    const q = sessionQualities(a, ctx);
    expect(dose(a, 'threshold')).toBe(24);
    expect(dose(a, 'vo2')).toBe(0);
    expect(q.doses.find((d) => d.quality === 'threshold')!.detail).toMatch(/3 blocs au seuil.*4:20/);
  });

  it('fractionné au-delà du seuil : VO₂max × 1,5', () => {
    const blocks = Array.from({ length: 6 }, (_, i) => [i * 1500, 1000, 230, 4.35, 182, i * 400]);
    const a = run('6 × 1000 m', 10, 3000, { zones3: [1500, 900, 600], blocks });
    expect(dose(a, 'vo2')).toBeCloseTo(1.5 * 23, 1);
    // Intervalles longs (≥ 2 min) : la moitié compte aussi pour l'économie (Franch 1998)
    expect(dose(a, 'economy')).toBeCloseTo(0.5 * 23, 1);
  });

  it('lignes droites : économie et foulée', () => {
    const blocks = Array.from({ length: 6 }, (_, i) => [5900 + i * 250, 100, 22, 4.5, 160, 2000 + i * 80]);
    const a = run('Footing + lignes droites', 7, 2400, { zones3: [1250, 1130, 20], blocks });
    expect(dose(a, 'economy')).toBe(3);
    expect(dose(a, 'threshold')).toBe(0);
  });

  it('séance de côte : montée, et l\'effort jugé à la FC, pas à la vitesse', () => {
    // 8 × 1'30 en côte, lentes en vitesse (2,8 m/s), FC 165-175
    const blocks = Array.from({ length: 8 }, (_, i) => [3000 + i * 500, 252, 90, 2.8, i < 2 ? 175 : 165, 1000 + i * 200]);
    const a = run('Côtes 8 x 1\'30', 10, 3600, { zones3: [1800, 1600, 200], blocks, terrain: terrain([0, 300, 600, 1700, 600, 400, 0]) }, { elevGain: 250 });
    const q = sessionQualities(a, ctx);
    expect(q.hill).toBe('repeats');
    expect(dose(a, 'climb')).toBe(12);
    expect(dose(a, 'vo2')).toBe(3);
    expect(dose(a, 'threshold')).toBe(4.5);
  });

  it('montée hors séance de côte : comptée au rabais', () => {
    const a = run('Sortie vallonnée', 12, 4200, { zones3: [3800, 400, 0], terrain: terrain([0, 0, 300, 3000, 600, 300, 0]) }, { elevGain: 180 });
    expect(sessionQualities(a, ctx).hill).toBeNull();
    expect(dose(a, 'climb')).toBeCloseTo(0.5 * 5 + 0.15 * 10, 1);
  });

  it('sortie longue finie plus vite : durabilité avec bonus (× 1,3 au plus)', () => {
    const km = Array.from({ length: 18 }, (_, i) => [1000, 360, 150, 3, 3, i >= 14 ? 340 : 360, 0, 170]);
    const flat = run('Sortie longue', 18, 6300, { zones3: [5800, 500, 0] }, { km: km.map((k, i) => (i >= 14 ? [...k] : k.map((v, j) => (j === 5 ? 360 : v)))) });
    expect(fastFinish(flat).bonus).toBeGreaterThan(0.2);
    expect(dose(flat, 'durability')).toBeCloseTo((6300 / 60 - 75) * (1 + fastFinish(flat).bonus), 1);
    // Même sortie, allure régulière : pas de bonus
    const even = run('Sortie longue', 18, 6300, { zones3: [5800, 500, 0] }, { km: km.map((k) => k.map((v, j) => (j === 5 ? 360 : v))) });
    expect(fastFinish(even).bonus).toBe(0);
    expect(dose(even, 'durability')).toBeCloseTo(6300 / 60 - 75, 1);
  });

  it('spécifique : temps près de l\'allure de la course préparée', () => {
    const km = [[1000, 258, 170, 0, 0, 258], [1000, 300, 150, 0, 0, 300], [1000, 252, 172, 0, 0, 252]];
    const a = run('Allure 10 km', 3, 810, { zones3: [300, 400, 110] }, { km });
    const c = { ...ctx, goal: { name: '10 km du Lac', paceSec: 252, trail: false } };
    // 258 s/km : à 2,4 % de l'allure (poids 0,6) ; 252 : poids 1 ; 300 : hors bande
    expect(dose(a, 'specific', c)).toBeCloseTo((0.603 * 258 + 252) / 60, 1);
    expect(dose(a, 'specific')).toBe(0);
  });

  it('sortie continue : les tours au km disent l\'intensité, pas la FC qui dérive', () => {
    // Footing à 6:00 /km, FC qui monte à 80-90 % de la FC max : rien au seuil
    const easy = Array.from({ length: 8 }, () => [1000, 360, 160, 3, 3, 360]);
    const footing = run('Footing', 8, 2880, { zones3: [1200, 1680, 0], zones5: [0, 300, 1500, 1080, 0] }, { km: easy });
    expect(dose(footing, 'threshold')).toBe(0);
    // 10 km de course à 4:12 /km (104 % de l'allure au seuil) : du seuil, pas de la VO₂max
    const race = run('10 km', 10, 2520, { zones3: [100, 900, 1520] }, { km: Array.from({ length: 10 }, () => [1000, 252, 178, 2, 2, 252]) });
    expect(dose(race, 'threshold')).toBe(42);
    expect(dose(race, 'vo2')).toBe(0);
  });

  it('trail : la montée compte pleinement, un effort de plus de 8 min ne compte pas pour la VO₂max', () => {
    const a = run('Trail', 22, 10000, { zones3: [100, 6000, 3900], blocks: [[0, 9000, 5000, 1.8, 178, 0]], terrain: terrain([300, 1400, 1000, 3300, 1600, 1800, 600]) },
      { kind: 'trail', elevGain: 1300, elevLoss: 1300 });
    expect(sessionQualities(a, ctx).hill).toBeNull();
    expect(dose(a, 'vo2')).toBe(0);
    expect(dose(a, 'threshold')).toBe(65);
    expect(dose(a, 'climb')).toBeCloseTo(2400 / 60 + 0.4 * 1600 / 60, 1);
    expect(dose(a, 'descent')).toBeCloseTo(0.5 * 1700 / 60 + 0.1 * 1000 / 60, 1);
  });

  describe('séances de côte reconnues au D+ de chaque bloc (lot 2)', () => {
    // 8 × 90 s à 6 % (2,8 m/s : 252 m, 15 m de D+), FC 168, sans nom de côte, plus un échauffement plat
    const repeats = (grade: number, kind: Activity['kind'] = 'road', name = 'Séance du mardi') => {
      const b: (number | null)[][] = [[0, 2000, 720, 2.78, 140, 0, 2, 2]];
      for (let i = 0; i < 8; i++) b.push([2500 + i * 600, 252, 90, 2.8, 168, 900 + i * 240, Math.round(252 * grade), 0]);
      return run(name, 9, 3000, { zones3: [1800, 1200, 0], blocks: b, terrain: terrain([0, 0, 400, 1900, 700, 0, 0]) }, { kind });
    };

    it('répétitions qui montent : séance de côte, même sans le nom', () => {
      const q = sessionQualities(repeats(0.06), ctx);
      expect(q.hill).toBe('repeats');
      expect(dose(repeats(0.06), 'climb')).toBe(12);
      expect(q.doses.find((d) => d.quality === 'climb')!.detail).toMatch(/8 répétitions en côte.*6 % de pente moyenne/);
      expect(dose(repeats(0.06), 'threshold')).toBe(6);
    });

    it('répétitions sur le plat : pas une séance de côte, même avec du terrain vallonné', () => {
      expect(sessionQualities(repeats(0.01), ctx).hill).toBeNull();
      expect(dose(repeats(0.01), 'climb')).toBeCloseTo(0.15 * 700 / 60, 0);
    });

    it('le nom d\'une côte abaisse la pente demandée de moitié', () => {
      expect(sessionQualities(repeats(0.025), ctx).hill).toBeNull();
      expect(sessionQualities(repeats(0.025, 'road', 'Côtes 8 × 1\'30'), ctx).hill).toBe('repeats');
    });

    it('côtes suivies d\'un fartlek sur le plat, pyramide de côtes courtes nommée', () => {
      const b: (number | null)[][] = [];
      for (let i = 0; i < 6; i++) b.push([i * 700, 258, 95, 2.7, 170, i * 300, 17, 0]);
      for (let i = 0; i < 10; i++) b.push([5000 + i * 300, 120, 25, 4.8, 165, 2000 + i * 90, 1, 0]);
      const mixed = run('Fartlek', 10, 3400, { zones3: [900, 2300, 200], blocks: b });
      expect(sessionQualities(mixed, ctx).hill).toBe('repeats');
      expect(dose(mixed, 'climb')).toBe(9.5);
      // Économie : 9,5 min de côtes en répétitions, 10 accélérations courtes à ½ min
      expect(dose(mixed, 'economy')).toBe(14.5);
      const pyramid = [45, 30, 20, 45, 30, 20].map((t, i) => [i * 400, t * 4.6, t, 4.6, 165, i * 200, Math.round(t * 4.6 * 0.045), 0]);
      expect(sessionQualities(run('Séance', 8, 2700, { zones3: [2000, 700, 0], blocks: pyramid }), ctx).hill).toBeNull();
      expect(sessionQualities(run('Endurance de force', 8, 2700, { zones3: [2000, 700, 0], blocks: pyramid }), ctx).hill).toBe('repeats');
    });

    it('trail : répétitions en descente, la descente des blocs n\'est pas comptée deux fois', () => {
      const b: (number | null)[][] = [];
      for (let i = 0; i < 6; i++) b.push([i * 800, 300, 75, 4, 150, i * 400, 0, 36]);
      const a = run('Trail du jeudi', 8, 3600, { zones3: [2400, 1200, 0], blocks: b, terrain: terrain([0, 600, 300, 1500, 600, 600, 0]) }, { kind: 'trail' });
      const q = sessionQualities(a, ctx);
      expect(q.hill).toBe('descent');
      // 6 × 75 s de répétitions, puis la pente raide restante (600 − 450 s) pour moitié et 300 s à 0,1
      expect(dose(a, 'descent')).toBeCloseTo(7.5 + 0.5 * 150 / 60 + 0.1 * 300 / 60, 0);
      expect(dose(a, 'threshold')).toBe(0);
    });

    it('route : un long bloc en côte (≥ 6 min à ≥ 5 %)', () => {
      const a = run('Sortie', 12, 3600, { zones3: [2400, 900, 300], blocks: [[3000, 1500, 600, 2.5, 176, 1200, 90, 0]], terrain: terrain([0, 0, 0, 3000, 0, 600, 0]) });
      const q = sessionQualities(a, ctx);
      expect(q.hill).toBe('long');
      expect(dose(a, 'climb')).toBe(10);
      expect(dose(a, 'threshold')).toBe(10);
    });

    it('bloc qui monte un peu : sa vitesse ramenée au plat le classe au seuil', () => {
      // 3 × 1 km à 3,3 m/s (86 % du seuil) en montant de 2 % : 96 % une fois ramené au plat
      const blocks = [0, 1, 2].map((i) => [i * 2000, 1000, 303, 3.3, 165, i * 600, 20, 0]);
      expect(dose(run('Tempo', 10, 3000, { zones3: [2000, 1000, 0], blocks }), 'threshold')).toBeCloseTo(15.2, 1);
      const flat = blocks.map((b) => [...b.slice(0, 6), null, null]);
      expect(dose(run('Tempo', 10, 3000, { zones3: [2000, 1000, 0], blocks: flat }), 'threshold')).toBeCloseTo(7.6, 1);
    });
  });

  it('sans FIT : estimé d\'après la FC moyenne et le nom', () => {
    const a = run('Footing', 8, 2900, null, { avgHr: 145 });
    const q = sessionQualities(a, ctx);
    expect(q.estimated).toBe(true);
    expect(dose(a, 'base')).toBeCloseTo(2900 / 60, 1);
  });
});

describe('qualités d’une séance prévue', () => {
  const zero = { base: 0, threshold: 0, vo2: 0, durability: 0, specific: 0, climb: 0, descent: 0, economy: 0 };
  // Doses types : footing = 1 min de base par minute, longue en trail avec de la montée
  const rates = {
    easy: { ...zero, base: 1, economy: 0.02 },
    quality: { ...zero, base: 0.6, threshold: 0.3 },
    long: { ...zero, base: 1, climb: 0.2, descent: 0.1 },
    race: { ...zero, base: 0.5, threshold: 0.5 },
  };
  const plan = (name: string, durationSec: number | null, steps?: string, kind?: 'easy' | 'quality' | 'long' | 'race' | 'strength') =>
    plannedQualities({ name, durationSec, distanceKm: null, steps, kind }, { ...ctx, goal: { name: '10 km', paceSec: 250, trail: false } }, rates, 330);

  it('lit le seuil, la VMA et les lignes droites dans les étapes', () => {
    const thr = plan('Seuil', 3600, "15' Z1 + 3×(8' @ 4:20-4:25 / 2' Z1) + 10' Z1");
    expect(thr.threshold).toBeCloseTo(24, 1);
    // Échauffement et retour au calme, récupérations, seuil pour moitié, 5 min hors étapes
    expect(thr.base).toBeCloseTo(15 + 10 + 6 + 12 + 5, 1);
    // 6 × 3 min à 3:50 : au-delà de 106 % du seuil, × 1,5
    expect(plan('VMA', 3000, "20' Z1 + 6×(3' @ 3:48-3:52 / 2' Z1) + 5' Z1").vo2).toBeCloseTo(27, 1);
    expect(plan('Footing', 2700, "35' Z1 + 6×(20\" Z5 / 1' Z1)").economy).toBe(3);
    // Économie : seuil pour moitié (24 min → 12), intervalles longs pour moitié (18 min → 9), courts pour un quart
    expect(thr.economy).toBeCloseTo(12, 1);
    expect(plan('VMA', 3000, "20' Z1 + 6×(3' @ 3:48-3:52 / 2' Z1) + 5' Z1").economy).toBeCloseTo(9, 1);
    expect(plan('VMA courte', 2700, "20' Z1 + 10×(1' @ 3:40-3:45 / 1' Z1) + 5' Z1").economy).toBeCloseTo(2.5, 1);
  });

  it('compte la spécifique près de l’allure visée et les côtes d’après le nom', () => {
    // 3 × 3 km à 4:10 (allure visée 250 s/km) : 3 × 12 min 30
    expect(plan('Allure 10 km', 3600, "15' Z1 + 3×(3 km @ 4:08-4:12 / 2' Z1) + 10' Z1").specific).toBeCloseTo(37.5, 1);
    const hill = plan('Côtes', 3000, "20' Z1 + 8×(90\" Z5 / 2' Z1) + 10' Z1");
    expect(hill.climb).toBeCloseTo(12, 1);
    expect(hill.vo2).toBeCloseTo(12, 1);
  });

  it('sans étapes : doses types de la nature, durabilité au-delà de 1 h 15, économie pour le renfo', () => {
    const long = plan('Sortie longue', 2 * 3600);
    expect(long.durability).toBe(45);
    expect(long.climb).toBe(24);
    expect(long.base).toBe(120);
    expect(plan('Seuil 3x10', 3600).threshold).toBe(18);
    expect(plan('Renfo', 1800, undefined, 'strength')).toEqual({ ...zero, economy: 15 });
    expect(plan('Mobilité', 1800, undefined, 'strength')).toEqual(zero);
    expect(plan('Renfo haut du corps', 1800, undefined, 'strength')).toEqual(zero);
    // Les études portent sur les jambes : bas du corps et pliométrie pleins, gainage seul un tiers
    expect(strengthDose('Renfo bas du corps (poids du corps)')).toBe(15);
    expect(strengthDose('Pliométrie')).toBe(15);
    expect(strengthDose('Gainage')).toBe(5);
  });

  it('doses types tirées de tes sorties de même nature', () => {
    const a = (id: string, min: number) => ({ id, durationSec: min * 60 }) as Activity;
    const types = new Map<string, SessionType>([['f', 'easy'], ['t', 'tempo'], ['l', 'trail']]);
    const r = typicalRates([
      { activity: a('f', 60), doses: { ...zero, base: 60 } },
      { activity: a('t', 50), doses: { ...zero, base: 30, threshold: 20, durability: 0 } },
      { activity: a('l', 120), doses: { ...zero, base: 120, climb: 30, durability: 45 } },
    ], types);
    expect(r.quality.threshold).toBeCloseTo(0.4, 9);
    // Trail de 2 h : sortie longue ; la durabilité ne se moyenne pas
    expect(r.long.climb).toBeCloseTo(0.25, 9);
    expect(r.long.durability).toBe(0);
    // Pas de course : footing à 1 min de base par minute
    expect(r.race.base).toBe(1);
  });
});
