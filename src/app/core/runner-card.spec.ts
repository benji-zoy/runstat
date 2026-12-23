import { Activity } from './models';
import { cardTraits, runnerCard } from './runner-card';
import { validateRunnerCards } from '../../engine/entries';
import { SessionType } from './science';

const run = (date: string, km: number, extra: Partial<Activity> = {}): Activity =>
  ({ id: date, date, name: 'Sortie secrète', kind: 'road', distanceKm: km, durationSec: km * 330, elevGain: 10, lat: 45.1234, lon: 3.1234, start: null, ...extra }) as unknown as Activity;
const card = (acts: Activity[], year = 2026, today = new Date(2027, 2, 1), types = new Map<string, SessionType>()) =>
  runnerCard({ acts, types, sex: 'M', chip: new Map(), today }, year);

describe('runnerCard', () => {
  it('rien couru dans l’année : pas de carte', () => {
    expect(card([run('2025-05-01', 10)])).toBeNull();
  });

  it('type : ultra, puis trail, fond, vitesse, sinon route', () => {
    const base = [run('2026-01-05', 10), run('2026-01-07', 10)];
    expect(card(base)!.type).toBe('route');
    expect(card(base, 2026, undefined, new Map([['2026-01-05', 'interval']]))!.type).toBe('vitesse');
    expect(card([...base, run('2026-02-01', 32)])!.type).toBe('fond');
    expect(card([...base, run('2026-02-01', 20, { kind: 'trail', elevGain: 800 })])!.type).toBe('trail');
    expect(card([...base, run('2026-02-01', 50)])!.type).toBe('ultra');
    // 40 km et 2 000 m de D+ : 60 km-effort
    expect(card([...base, run('2026-02-01', 40, { kind: 'trail', elevGain: 2000, elevLoss: 0 })])!.type).toBe('ultra');
  });

  it('une année finie ne dépend plus de la suite', () => {
    const acts = [run('2026-01-05', 10), run('2026-06-07', 5)];
    expect(card([...acts, run('2027-02-01', 90)])).toEqual(card(acts));
    expect(card(acts)!.partial).toBe(false);
    expect(card(acts, 2026, new Date(2026, 11, 31))!.partial).toBe(true);
  });

  it('PV = jours courus ; repos compté depuis la première sortie, jusqu’à aujourd’hui pour l’année en cours', () => {
    const c = card([run('2026-01-05', 10), run('2026-01-05', 3, { id: 'b' }), run('2026-01-07', 10)], 2026, new Date(2026, 0, 8))!;
    expect(c.hp).toBe(2);
    expect(c.rest).toBeCloseTo(3.5); // 2 jours sans courir sur 4
  });

  it('attaques : l’ultra ouvre par sa plus longue sortie, puis la distance la plus proche du niveau mondial', () => {
    const c = card([run('2026-01-05', 80, { durationSec: 40000 }), run('2026-02-05', 10, { durationSec: 2670 }), run('2026-03-05', 5, { durationSec: 1700 })])!;
    expect(c.attacks[0]).toEqual({ id: 'long', value: 40000, km: 80 });
    expect(c.attacks[1]).toMatchObject({ id: '10000', value: 2670, pr: true });
    expect(c.attacks).toHaveLength(2);
  });

  it('type : tapis, voyageur et régulier', () => {
    const days = (n: number, step: number, extra: (i: number) => Partial<Activity> = () => ({})) =>
      Array.from({ length: n }, (_, i) => run(new Date(Date.UTC(2026, 0, 5 + i * step)).toISOString().slice(0, 10), 8, extra(i)));
    expect(card(days(10, 7, (i) => (i < 4 ? { kind: 'indoor' } : {})))!.type).toBe('tapis');
    expect(card(days(15, 7, (i) => ({ lat: 43 + i / 10 })))!.type).toBe('voyageur');
    expect(card(days(50, 7))!.type).toBe('regulier');
    expect(card(days(20, 14))!.type).toBe('route');
  });

  it('résistance et faiblesse : la meilleure et la moins bonne mesure ; inconnues sans assez de sorties', () => {
    expect(card([run('2026-01-05', 10)])).toMatchObject({ strength: null, weakness: null });
    // Dix sorties longues au rythme parfait, mais dont la FC monte de 20 % dans le dernier tiers
    const laps = Array.from({ length: 16 }, (_, i) => [1000, 330, i < 11 ? 140 : 168, 0, 0, 330, 0, 170]);
    const acts = Array.from({ length: 10 }, (_, i) => run(`2026-03-${String(10 + i)}`, 16, { km: laps } as unknown as Partial<Activity>));
    expect(cardTraits(acts, new Map())).toEqual([
      expect.objectContaining({ id: 'finish', score: expect.any(Number) }),
      { id: 'pace', value: 0, score: 6.67 },
    ]);
    const c = card(acts)!;
    expect([c.strength!.id, c.weakness!.id]).toEqual(['pace', 'finish']);
    expect(c.weakness!.score).toBeLessThan(-5);
  });

  it('forme face à la même période de l’année d’avant', () => {
    const past = [run('2025-01-10', 10), run('2025-11-10', 100, { distanceKm: 40 })];
    const today = new Date(2026, 5, 1);
    expect(card([...past, run('2026-01-10', 20)], 2026, today)!.form).toBe('up');
    expect(card([...past, run('2026-01-10', 10)], 2026, today)!.form).toBe('steady');
    expect(card([...past, run('2026-01-10', 5)], 2026, today)!.form).toBe('rest');
  });

  it('tampon : premier ultra, premier marathon, première année, année record', () => {
    expect(card([run('2026-01-05', 10)])!.stamp).toBe('first');
    expect(card([run('2026-01-05', 42.3)])!.stamp).toBe('marathon');
    expect(card([run('2025-01-05', 42.3), run('2026-01-05', 43)])!.stamp).toBe('record');
    expect(card([run('2025-01-05', 42.3), run('2026-01-05', 60)])!.stamp).toBe('ultra');
    expect(card([run('2025-01-05', 42.3), run('2026-01-05', 10)])!.stamp).toBeNull();
  });

  it('calques : saison la plus courue, moment, météo marquante', () => {
    const at = (h: number) => ({ start: new Date(2026, 6, 6, h).getTime() / 1000 });
    const w = (temp: number, wind = 5) => ({ weather: { temp, dew: 5, rh: 60, wind } });
    const c = card([run('2026-01-05', 10, { ...at(7), ...w(12) }), run('2026-07-06', 12, { ...at(12), ...w(28) }), run('2026-07-07', 4, { ...at(12), ...w(15) })])!;
    expect([c.season, c.moment, c.sky]).toEqual(['summer', 'dawn', 'heat']);
    expect(card([run('2026-12-05', 10)])).toMatchObject({ season: 'winter', moment: 'day', sky: 'clear', gear: null });
  });

  it('rareté : niveau FFA de la meilleure course', () => {
    const acts = [run('2026-01-05', 10, { durationSec: 2670 })];
    expect(card(acts)!.stars).toBe(1);
    const c = card(acts, 2026, undefined, new Map([['2026-01-05', 'race']]))!;
    expect([c.ffa, c.stars]).toEqual(['D5', 2]);
  });

  it('acceptée telle quelle par la validation de la saisie, sans nom de sortie ni lieu', () => {
    const c = card([run('2025-01-05', 10), run('2026-01-05', 80), run('2026-02-05', 10)])!;
    expect(validateRunnerCards({ v: 1, cards: [c] })).toEqual({ v: 1, cards: [c] });
    expect(JSON.stringify(c)).not.toMatch(/secrète|45\.12/);
  });
});
