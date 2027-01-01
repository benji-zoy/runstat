import { Activity, Athlete } from './models';
import { RaceCheck, accuracyReport, countsAsTest, raceCheck } from './model-accuracy';
import { SessionType } from './science';

const ath: Athlete = { hrMax: 190, hrRest: 50, sex: 'M', weightKg: 70, heightCm: 175, birthday: '1990-01-01' };
function race(date: string, distanceKm: number, durationSec: number, extra: Partial<Activity> = {}): Activity {
  return {
    id: date, sportType: 100, kind: 'road', date, name: '10 km du Lac', start: null, durationSec, distanceKm,
    avgHr: 172, calories: null, lat: 45, lon: 3, ...extra,
  };
}
const typesOf = (acts: Activity[], type: SessionType = 'race') => new Map(acts.map((a) => [a.id, type]));
const check = (trail: boolean, errors: RaceCheck['errors']): RaceCheck => ({ trail, errors });

describe('fiabilité des modèles', () => {
  it('rejoue la veille : ni la course elle-même, ni les suivantes ne changent la prédiction', () => {
    const first = race('2026-03-15', 10, 2700);
    const second = race('2026-06-14', 10, 2500);
    const later = race('2026-09-20', 10, 2200);
    const all = [first, second, later];
    const known = raceCheck(second, 2500, [first, second], typesOf(all), ath)!;
    expect(raceCheck(second, 2500, all, typesOf(all), ath)).toEqual(known);
    expect(known.errors.vdot).toBeCloseTo(2700 / 2500 - 1, 2);
    expect(known.errors.coros).toBeUndefined();
    // Rien avant la première course : aucun modèle ne se prononce
    expect(raceCheck(first, 2700, all, typesOf(all), ath)).toBeNull();
  });

  it('réunit les trails extrapolés en une seule famille', () => {
    const trail = (date: string, km: number, sec: number) => race(date, km, sec, { kind: 'trail', sportType: 102, elevGain: 600, elevLoss: 600, name: 'Trail des Crêtes' });
    const acts = [trail('2026-03-15', 20, 8000), trail('2026-05-10', 22, 8900), trail('2026-07-12', 21, 8300)];
    const c = raceCheck(acts[2], 8300, acts, typesOf(acts), ath)!;
    expect(c.trail).toBe(true);
    expect(Object.keys(c.errors).sort()).toEqual(['consensus', 'trails']);
  });

  it('écarte les courses qui n\'ont pas été courues à fond', () => {
    const counts = (extra: Partial<Activity>, athlete = ath, type: SessionType = 'race') => {
      const a = race('2026-03-15', 10, 2700, extra);
      return countsAsTest(a, typesOf([a], type), athlete);
    };
    expect(counts({})).toBe(true);
    expect(counts({ avgHr: null })).toBe(true);
    expect(counts({ avgHr: 145 })).toBe(false);
    expect(counts({ avgHr: 145, kind: 'trail' })).toBe(true);
    expect(counts({ journal: { rpe: 5 } })).toBe(false);
    expect(counts({ distanceKm: 3 })).toBe(false);
    expect(counts({ kind: 'indoor' })).toBe(false);
    expect(counts({}, ath, 'tempo')).toBe(false);
    expect(counts({}, { ...ath, raceWeights: { '2026-03-15': 0 } })).toBe(false);
  });

  it('moins de trois courses : le dit, sans classement ; route et trail séparés', () => {
    const list = [check(false, { consensus: 0.01, vdot: 0.01 }), check(false, { consensus: 0.01, vdot: 0.01 }), check(true, { consensus: 0.2, trails: 0.2 })];
    expect(accuracyReport(list, false)).toMatchObject({ races: 2, rows: [] });
    expect(accuracyReport(list, true).title).toContain('une seule');
    expect(accuracyReport([], true).title).toContain('aucune');
  });

  it('classe par erreur, dit le biais, et ne juge pas un modèle trop peu noté', () => {
    const list = [-0.02, -0.03, -0.01, -0.02].map((e, i) => check(false, {
      consensus: 0.03, vdot: e, cs: i % 2 ? 0.06 : -0.06, ...(i < 2 && { tanda: 0.001 }),
    }));
    const r = accuracyReport(list, false);
    expect(r.rows.map((x) => x.key)).toEqual(['vdot', 'consensus', 'cs', 'tanda']);
    expect(r.rows[0].error).toBeCloseTo(0.02, 6);
    expect(r.rows[0].bias).toBe('trop optimiste de 2,0 %');
    expect(r.rows[1].bias).toBe('trop prudent de 3,0 %');
    expect(r.rows[2].bias).toBe('sans penchant');
    expect(r.rows[3]).toMatchObject({ races: 2, error: null, bias: null });
    expect(r.title).toContain('« VDOT de Daniels » est le modèle le plus juste');
  });

  it('ne nomme pas de premier quand l\'écart est du bruit', () => {
    const list = [1, 2, 3].map(() => check(false, { consensus: 0.03, vdot: 0.03, cs: 0.035 }));
    expect(accuracyReport(list, false).title).toContain('aucun modèle ne se détache');
  });
});
