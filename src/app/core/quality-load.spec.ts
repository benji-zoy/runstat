import { Activity, Goal } from './models';
import { QUALITIES } from './qualities';
import { DatedDoses, TAU, acquiredAt, levelOf, qualityReport, raceContribution, raceDemand, targetOf, topContributors } from './quality-load';

const goal = (distanceKm: number, extra: Partial<Goal> = {}): Goal => ({ id: 'g', name: 'Course', date: '2027-03-08', distanceKm, kind: 'road', ...extra });
const sum = (r: Record<string, number>) => Object.values(r).reduce((s, x) => s + x, 0);
const act = (date: string, name = 'Séance'): Activity => ({
  id: date + name, sportType: 100, kind: 'road', date, name, start: null, durationSec: 3600, distanceKm: 10, avgHr: 150, calories: null, lat: null, lon: null,
});
const zero = () => Object.fromEntries(QUALITIES.map((q) => [q, 0])) as DatedDoses['doses'];
const session = (date: string, doses: Partial<DatedDoses['doses']>, name?: string): DatedDoses => ({ activity: act(date, name), doses: { ...zero(), ...doses } });

describe('ce que demande une course', () => {
  it('poids de somme 1, la VO₂max pèse plus sur 5 km, la durabilité au marathon', () => {
    for (const km of [5, 10, 15, 21.1, 30, 42.2]) expect(sum(raceDemand(goal(km), 'road').weights)).toBeCloseTo(1, 6);
    const five = raceDemand(goal(5), 'road').weights, mara = raceDemand(goal(42.195), 'road').weights;
    expect(five.vo2).toBeGreaterThan(mara.vo2);
    expect(mara.durability).toBeGreaterThan(five.durability);
    // Route : jamais de descente
    expect(mara.descent).toBe(0);
    // Entre 10 km et semi : entre les deux
    const t15 = raceDemand(goal(15), 'road').weights;
    expect(t15.base).toBeGreaterThan(0.25);
    expect(t15.base).toBeLessThan(0.3);
    expect(raceDemand(goal(15), 'road').profile).toBe('semi');
  });

  it('trail : montée et descente selon le dénivelé par km', () => {
    const flat = raceDemand(goal(30, { kind: 'trail', elevGain: 600 }), 'trail').weights;
    const steep = raceDemand(goal(30, { kind: 'trail', elevGain: 1800 }), 'trail').weights;
    expect(sum(steep)).toBeCloseTo(1, 6);
    expect(steep.climb).toBeGreaterThan(flat.climb);
    expect(steep.descent).toBeGreaterThan(flat.descent);
    expect(raceDemand(goal(30, { kind: 'trail', elevGain: 1800 }), 'trail').weekly.climb).toBe(72);
  });

  it('repères : volume conseillé en minutes à l\'allure des footings, proportionnés à l\'ambition', () => {
    // 10 km : 25 km par semaine à 6:00 /km = 150 min de base
    expect(raceDemand(goal(10), 'road', 1, 360).weekly.base).toBe(150);
    expect(raceDemand(goal(10), 'road', 1.2, 360).weekly.threshold).toBeCloseTo(36, 6);
  });
});

describe('mémoire et niveau', () => {
  it('une séance compte pour moitié au bout de τ × ln 2', () => {
    const s = [session('2026-12-01', { threshold: 24 })];
    expect(acquiredAt(s, '2026-12-01').threshold).toBe(24);
    const half = Math.round(TAU.threshold * Math.LN2);
    expect(acquiredAt(s, `2026-12-${String(1 + half).padStart(2, '0')}`).threshold).toBeCloseTo(12, 0);
    // Rien avant la séance
    expect(acquiredAt(s, '2026-11-30').threshold).toBe(0);
  });

  it('une très longue sortie est plafonnée : au-delà de 2 h 30 de base, un quart seulement', () => {
    expect(acquiredAt([session('2026-11-29', { base: 600 })], '2026-11-29').base).toBe(150 + 0.25 * 450);
    expect(acquiredAt([session('2026-11-29', { base: 100 })], '2026-11-29').base).toBe(100);
  });

  it('niveau : 100 % au repère tenu chaque semaine, rendements décroissants', () => {
    // 30 min de seuil chaque semaine pendant six mois : l'acquis rejoint le repère
    const weekly = Array.from({ length: 26 }, (_, i) => session(new Date(Date.UTC(2026, 5, 1 + 7 * i)).toISOString().slice(0, 10), { threshold: 30 }));
    const target = targetOf('threshold', 30);
    // En dents de scie autour du repère (+13 % le jour de la séance, −12 % la veille de la suivante) : en moyenne, le repère
    const days = Array.from({ length: 7 }, (_, d) => acquiredAt(weekly, `2026-11-${23 + d}`).threshold / target);
    expect(days[0]).toBeCloseTo(1.13, 2);
    expect(days.reduce((s, x) => s + x, 0) / 7).toBeCloseTo(1, 1);
    expect(levelOf(target, target)).toBe(1);
    expect(levelOf(2 * target, target)).toBe(1);
    expect(levelOf(target / 2, target)).toBeCloseTo(0.62, 2);
  });

  it('bilan : poids × niveau, comparé à quatre semaines plus tôt ; séances qui pèsent le plus', () => {
    const sessions = [session('2026-11-01', { base: 40 }), session('2026-12-10', { base: 50, threshold: 24 }, 'Seuil'), session('2026-12-15', { threshold: 10 }, 'Tempo')];
    const r = qualityReport(sessions, raceDemand(goal(10), 'road'), '2026-12-19');
    expect(r.overall).toBeGreaterThan(r.overallBefore);
    const thr = r.qualities.find((q) => q.quality === 'threshold')!;
    expect(thr.levelBefore).toBe(0);
    expect(thr.level).toBeGreaterThan(0);
    expect(thr.weeklyNow).toBeCloseTo(((24 * Math.exp(-9 / 28) + 10 * Math.exp(-4 / 28)) * 7) / 28, 6);
    expect(topContributors(sessions, 'threshold', '2026-12-19').map((x) => x.activity.name)).toEqual(['Seuil', 'Tempo']);
  });
});

describe('apport d\'une sortie pour une course', () => {
  const zero = { base: 0, threshold: 0, vo2: 0, durability: 0, specific: 0, climb: 0, descent: 0, economy: 0 };
  const ten = raceDemand({ id: 'x', name: '10 km', date: '2027-03-07', distanceKm: 10, kind: 'road' } as Goal, 'road', 1, 330);

  it('part de la semaine couverte, pondérée par ce que la course demande ; plafonnée au repère entier', () => {
    const seuil = raceContribution({ ...zero, base: 40, threshold: 24 }, ten);
    const expected = ten.weights.threshold * Math.min(1, 24 / ten.weekly.threshold) + ten.weights.base * Math.min(1, 40 / ten.weekly.base);
    expect(seuil.share).toBeCloseTo(expected, 6);
    expect(seuil.parts[0].quality).toBe('threshold');
    expect(raceContribution({ ...zero, threshold: 500 }, ten).share).toBeCloseTo(ten.weights.threshold, 6);
  });

  it('étoiles : footing une, séance clé deux ou trois ; une qualité sans poids ne compte pas', () => {
    expect(raceContribution({ ...zero, base: 40 }, ten).stars).toBe(1);
    expect(raceContribution({ ...zero, base: 45, threshold: 30, economy: 15 }, ten).stars).toBeGreaterThanOrEqual(2);
    expect(raceContribution({ ...zero, descent: 30 }, ten)).toEqual({ share: 0, stars: 0, parts: [] });
  });
});
