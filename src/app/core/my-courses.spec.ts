import { encodePolyline } from '../../engine/fit/analyse';
import { conditionsCost } from './conditions';
import { Activity, Athlete } from './models';
import { MyCourse, bestPass, courseName, courseTrend, groupCourses, passOf } from './my-courses';
import { SessionType } from './science';

const M_LAT = 1 / 111_195, M_LON = M_LAT / Math.cos(Math.PI / 4);
type Shape = (d: number) => [number, number];
const circle = (r: number, side = 1): Shape => (d) => [side * (r - r * Math.cos(d / r)), r * Math.sin(d / r)];
const outAndBack = (half: number): Shape => (d) => (d <= half ? [d, 0] : [2 * half - d, 6]);

const routes: Record<string, string> = {};
/** Sortie fictive près de 45, 3 : forme (m → x, y en m), décalée de `shift` m vers le nord */
function run(id: string, date: string, shape: Shape, meters = 5000, extra: Partial<Activity> = {}, shift = 0): Activity {
  const pts: [number, number][] = [];
  for (let d = 0; d <= meters; d += 40) pts.push([45 + (shape(d)[1] + shift) * M_LAT, 3 + shape(d)[0] * M_LON]);
  routes[id] = encodePolyline(pts);
  return { id, date, sportType: 100, kind: 'road', name: '', start: null, durationSec: 1500, distanceKm: meters / 1000, avgHr: 140, calories: null, lat: null, lon: null, elevGain: 0, elevLoss: 0, startAlt: 100, ...extra };
}
function group(acts: Activity[], r = routes): MyCourse[] {
  const job = groupCourses(acts, r);
  for (;;) {
    const step = job.next();
    if (step.done) return step.value;
  }
}
const ids = (cs: MyCourse[]) => cs.map((c) => c.passes.map((p) => p.id));

describe('mes parcours', () => {
  const loop = circle(800), reverse = circle(800, -1);
  const a = [1, 2, 3, 4].map((n) => run(`a${n}`, `2026-01-0${n}`, loop, 5000, {}, n * 5));

  it('regroupe dès trois passages, sens inverse à part', () => {
    const mirrored: Shape = (d) => loop(5026.5 - d);
    const b = [1, 2, 3].map((n) => run(`b${n}`, `2026-02-0${n}`, mirrored, 5000));
    const twice = [1, 2].map((n) => run(`c${n}`, `2026-03-0${n}`, reverse, 5000));
    expect(ids(group([...a, ...b, ...twice]))).toEqual([['a1', 'a2', 'a3', 'a4'], ['b1', 'b2', 'b3']]);
  });

  it('garde le nom quand le parcours change de première sortie', () => {
    const [c] = group(a);
    expect(courseName(c, { a3: 'Tour du Lac' })).toBe('Tour du Lac');
    expect(courseName(c, {})).toBeNull();
  });

  it('suit un aller-retour sans le confondre avec l’aller simple', () => {
    const back = [1, 2, 3].map((n) => run(`d${n}`, `2026-01-0${n}`, outAndBack(2500)));
    const oneWay = run('e1', '2026-01-09', (d) => [d, 0]);
    expect(ids(group([...back, oneWay]))).toEqual([['d1', 'd2', 'd3']]);
  });

  it('ignore le tapis et les sorties sans tracé', () => {
    const indoor = run('t1', '2026-01-05', loop, 5000, { kind: 'indoor', sportType: 101 });
    const bare = { ...a[0], id: 'sans-trace', date: '2026-01-06' };
    expect(ids(group([...a, indoor, bare]))).toEqual([['a1', 'a2', 'a3', 'a4']]);
    expect(group(a, {})).toEqual([]);
  });

  it('ne dépend pas de l’ordre des données et ne dérive pas de proche en proche', () => {
    // Chaque tracé est à 45 m du précédent : le dernier suit l'avant-dernier, mais plus le premier
    const line: Shape = (d) => [d, 0];
    const drift = [0, 1, 2, 3, 4, 5].map((n) => run(`f${n}`, `2026-01-0${n + 1}`, line, 5000, {}, n * 45));
    const want = ids(group([...drift, ...a]));
    expect(want).toContainEqual(['f0', 'f1', 'f2']);
    expect(want).toContainEqual(['f3', 'f4', 'f5']);
    expect(ids(group([...a].reverse().concat([...drift].reverse())))).toEqual(want);
  });

  it('rang d’un passage et meilleur passage à l’allure', () => {
    const [c] = group([...a.slice(0, 3), { ...a[3], durationSec: 1490, distanceKm: 4.8 }]);
    expect(passOf([c], 'a3')).toMatchObject({ rank: 3, course: { id: 'a1' } });
    expect(passOf([c], 'zz')).toBeNull();
    expect(bestPass(c).id).toBe('a1');
  });
});

describe('tendance à conditions égales', () => {
  const ath: Athlete = { hrMax: 190, hrRest: 50, sex: 'F', weightKg: 60, heightCm: 168, birthday: '1990-01-01' };
  const report = (a: Activity) => conditionsCost(a, ath, { elevNet: null, heatPerDeg: null });
  const weather = { temp: 12, dew: 5, rh: 60, wind: 0 };
  /** Dix passages, un tous les dix jours */
  const passes = (f: (i: number) => Partial<Activity>) =>
    Array.from({ length: 10 }, (_, i) => run(`p${i}`, new Date(Date.UTC(2026, 2, 1 + i * 10)).toISOString().slice(0, 10), circle(800), 5000, { weather, ...f(i) }));
  const trend = (acts: Activity[], type: SessionType = 'easy') => courseTrend(acts, new Map(acts.map((a) => [a.id, type])), report);

  it('footing plus lent parce que plus tranquille : pas une baisse', () => {
    expect(trend(passes((i) => ({ durationSec: 1500 * (1 + i * 0.01), avgHr: 150 / (1 + i * 0.01) }))).verdict).toBe('flat');
  });
  it('même allure, cardio plus bas : progrès ; plus haut : recul', () => {
    const t = trend(passes((i) => ({ avgHr: 150 - i })));
    expect(t.verdict).toBe('faster');
    expect(t.line![1]).toBeLessThan(t.line![0]);
    expect(trend(passes((i) => ({ avgHr: 140 + i }))).verdict).toBe('slower');
  });
  it('chaleur : le temps perdu à cause d’elle ne compte pas comme un recul', () => {
    const hot = passes((i) => ({ weather: { ...weather, temp: 12 + i * 2, dew: 5 + i * 1.5 } }));
    const slowed = hot.map((a) => ({ ...a, durationSec: (1500 * 1500) / report(a)!.standardSec }));
    expect(trend(slowed).verdict).toBe('flat');
  });
  it('variation d’un jour à l’autre : pas de verdict tranché', () => {
    expect(trend(passes((i) => ({ avgHr: 145 + (i % 2 ? 8 : -8) - i * 0.5 }))).verdict).toBe('flat');
  });
  it('trop peu de passages comparables : aucun verdict', () => {
    expect(trend(passes(() => ({})).slice(0, 5)).verdict).toBeNull();
    expect(trend(passes(() => ({})), 'interval')).toMatchObject({ points: [], verdict: null });
    expect(trend(passes(() => ({ avgHr: null })))).toMatchObject({ points: [], verdict: null });
    expect(trend(passes(() => ({ weather: undefined })))).toMatchObject({ points: [], verdict: null, noWeather: 10 });
  });
});
