// Comparaison de tracés sur des chronologies fictives : même parcours ou non, portion commune, alignement (ligne droite,
// aller-retour, boucle parcourue deux fois), courbe d'écart, tronçons du profil et verdicts, positions du fantôme.
import type { TimelinePoint } from '../fit/timeline.ts';
import { buildTimeline } from '../fit/timeline.ts';
import { align, atTime, gapCurve, latLonOf, portionRange, refDistanceAt, selfSeries } from './align.ts';
import { commonPortion, findSameCourse, sameCourse, startRadius, type CourseTrack } from './course.ts';
import { biggest, compareSegments, segments, verdict } from './segments.ts';

const LAT0 = 45, LON0 = 5;
const M_LAT = 1 / 111_195;
const M_LON = 1 / (111_195 * Math.cos((LAT0 * Math.PI) / 180));
type Shape = (d: number) => [number, number];

/** Chronologie fictive : forme (m → x, y en m), allure (s/m selon la distance), altitude et FC facultatives */
function timeline(shape: Shape, total: number, pace: (d: number) => number, ele?: (d: number) => number, hr?: (d: number) => number, shift: [number, number] = [0, 0]): TimelinePoint[] {
  const out: TimelinePoint[] = [];
  let t = 0;
  for (let d = 0; d <= total; d += 10) {
    if (d) t += pace(d) * 10;
    const [x, y] = shape(d);
    out.push([d, Math.round(t * 10) / 10, LAT0 + (y + shift[1]) * M_LAT, LON0 + (x + shift[0]) * M_LON, ele ? ele(d) : null, hr ? hr(d) : null]);
  }
  return out;
}
const track = (id: string, tl: TimelinePoint[]): CourseTrack => ({ id, distanceKm: tl[tl.length - 1][0] / 1000, route: latLonOf(tl).filter((_, i) => i % 4 === 0) });

const straight: Shape = (d) => [d, 0.00002 * d * d];
const outAndBack = (L: number): Shape => (d) => (d <= L ? [d, 0] : [2 * L - d, 6]);
const circle = (r: number): Shape => (d) => [r * Math.sin(d / r), r - r * Math.cos(d / r)];
const uniform = (p: number) => () => p;

describe('même parcours', () => {
  const ref = timeline(straight, 5000, uniform(0.3));
  it('reconnaît le même parcours, avec un peu de bruit GPS', () => {
    const other = timeline(straight, 5100, uniform(0.31), undefined, undefined, [15, -20]);
    expect(sameCourse(track('a', ref), track('b', other))).toBeLessThan(40);
  });
  it('refuse le sens inverse, un autre départ, une autre distance', () => {
    const back = timeline((d) => straight(5000 - d), 5000, uniform(0.3));
    const loop = timeline(circle(800), 5000, uniform(0.3));
    // Boucle parcourue dans l'autre sens : même départ, même distance
    const reverse = timeline((d) => { const [x, y] = circle(800)(d); return [x * -1, y]; }, 5000, uniform(0.3));
    expect(sameCourse(track('a', ref), track('b', back))).toBeNull();
    expect(sameCourse(track('a', loop), track('b', reverse))).toBeNull();
    expect(sameCourse(track('a', loop), track('c', loop.map((p) => [...p] as TimelinePoint)))).toBe(0);
    expect(sameCourse(track('a', ref), track('b', timeline(straight, 6000, uniform(0.3))))).toBeNull();
    expect(sameCourse(track('a', ref), track('b', timeline(straight, 5000, uniform(0.3), undefined, undefined, [0, 400])))).toBeNull();
  });
  it('cherche dans toutes les sorties, triées par ressemblance, portions communes à part', () => {
    const near = timeline(straight, 5000, uniform(0.3), undefined, undefined, [0, 10]);
    const far = timeline(straight, 5000, uniform(0.3), undefined, undefined, [0, 60]);
    // Même route sur 4 km, mais partie 1 km plus loin et allée 2 km plus loin
    const part = timeline((d) => straight(d + 1000), 6000, uniform(0.3));
    const elsewhere = timeline(straight, 5000, uniform(0.3), undefined, undefined, [50_000, 0]);
    const found = findSameCourse(track('ref', ref), [track('far', far), track('near', near), track('part', part), track('else', elsewhere), track('ref', ref)]);
    expect(found.map((m) => m.id)).toEqual(['near', 'far']);
    expect(found[0].similarity).toBeGreaterThan(found[1].similarity);
    const withParts = findSameCourse(track('ref', ref), [track('far', far), track('near', near), track('part', part), track('else', elsewhere)], { portions: true });
    expect(withParts.map((m) => [m.id, m.kind])).toEqual([['near', 'same'], ['far', 'same'], ['part', 'portion']]);
    const p = withParts[2].portion!;
    expect(p.refFrom).toBeGreaterThan(900);
    expect(p.refFrom).toBeLessThan(1100);
    expect(p.refTo).toBeGreaterThan(4800);
    expect(p.otherFrom).toBeLessThan(100);
  });
  it('portion commune : 3 km au moins', () => {
    const a = latLonOf(timeline(straight, 5000, uniform(0.3)));
    const b = latLonOf(timeline((d) => (d < 2500 ? straight(d + 2000) : [4500, 0.00002 * 4500 * 4500 + (d - 2500)]), 4000, uniform(0.3)));
    expect(commonPortion(a, b)).toBeNull();
    expect(commonPortion(a, b, 2000)?.refTo).toBeGreaterThan(4300);
  });
});

describe('alignement', () => {
  it('ligne droite : l’autre perd 30 s sur la seconde moitié', () => {
    const ref = timeline(straight, 6000, uniform(0.3));
    const other = timeline(straight, 6000, (d) => (d > 3000 ? 0.305 : 0.3), undefined, undefined, [0, 8]);
    const al = align(ref, other);
    expect(al.i0).toBe(0);
    expect(al.i1).toBe(ref.length - 1);
    expect(al.meanDistance).toBeLessThan(15);
    const gap = gapCurve(ref, al, al.i0, al.i1);
    expect(gap[0].gap).toBeCloseTo(0, 0);
    expect(gap.find((g) => g.d === 3000)!.gap).toBeCloseTo(0, 0);
    expect(gap[gap.length - 1].gap).toBeCloseTo(15, 0);
  });

  it('aller-retour : le retour ne se projette pas sur l’aller', () => {
    const shape = outAndBack(2500);
    const ref = timeline(shape, 5000, uniform(0.3));
    const other = timeline(shape, 5000, (d) => (d > 2500 ? 0.32 : 0.3), undefined, undefined, [0, 3]);
    const al = align(ref, other);
    const gap = gapCurve(ref, al, al.i0, al.i1, 500);
    // Demi-tour : quelques secondes de flottement au plus, puis le retour reprend sa place
    expect(gap.find((g) => g.d === 2000)!.gap).toBeCloseTo(0, 0);
    expect(gap.find((g) => g.d === 3000)!.gap).toBeCloseTo(10, 0);
    // 2 500 m à 0,02 s/m de plus au retour
    expect(gap[gap.length - 1].gap).toBeCloseTo(50, 0);
    for (let k = 1; k < gap.length; k++) expect(gap[k].gap).toBeGreaterThanOrEqual(gap[k - 1].gap - 6);
  });

  it('boucle parcourue deux fois : l’écart du second tour reste au second tour', () => {
    const r = 2000 / (2 * Math.PI);
    const ref = timeline(circle(r), 4000, uniform(0.3));
    const other = timeline(circle(r), 4000, (d) => (d > 2000 ? 0.31 : 0.3));
    const al = align(ref, other);
    expect(al.i1).toBe(ref.length - 1);
    const gap = gapCurve(ref, al, al.i0, al.i1, 250);
    expect(Math.abs(gap.find((g) => g.d === 2000)!.gap)).toBeLessThan(1);
    expect(gap[gap.length - 1].gap).toBeCloseTo(20, 0);
  });

  it('portion commune : temps comptés depuis le début de la portion', () => {
    const ref = timeline(straight, 6000, uniform(0.3));
    const other = timeline((d) => straight(d + 2000), 3000, uniform(0.25));
    const al = align(ref, other, { refFrom: 2000, refTo: 5000, otherFrom: 0 });
    expect(ref[al.i0][0]).toBeGreaterThanOrEqual(2000);
    expect(ref[al.i1][0]).toBeLessThanOrEqual(5000);
    expect(ref[al.i1][0]).toBeGreaterThan(4900);
    const gap = gapCurve(ref, al, al.i0, al.i1);
    // 0,05 s/m de moins pour l'autre sur environ 3 km
    expect(gap[gap.length - 1].gap).toBeLessThan(-140);
  });

  it('portion commune : la suite de l’autre sortie, hors du parcours, ne compte pas', () => {
    const ref = timeline(straight, 6000, uniform(0.3));
    // 3 km sur le parcours, puis 5 km qui s'en écartent à angle droit
    const other = timeline((d) => (d <= 3000 ? straight(d + 2000) : [straight(5000)[0], straight(5000)[1] + (d - 3000)]), 8000, uniform(0.3));
    const wide = align(ref, other, { refFrom: 2000, refTo: 5000, otherFrom: 0 });
    const al = align(ref, other, { refFrom: 2000, refTo: 5000, otherFrom: 0, otherTo: 3000 });
    expect(wide.meanDistance).toBeGreaterThan(150); // était écarté
    expect(al.meanDistance).toBeLessThan(30);
    expect(ref[al.i1][0]).toBeGreaterThan(4900);
  });

  it('fantôme : positions au même instant', () => {
    const ref = timeline(straight, 3000, uniform(0.3));
    const other = timeline(straight, 3000, uniform(0.33));
    const al = align(ref, other);
    const p = atTime(other, 330);
    expect(p.d).toBeCloseTo(1000, -1);
    expect(refDistanceAt(ref, al, al.i0, al.i1, 330)).toBeCloseTo(1000, -1);
    expect(atTime(other, 99_999).done).toBe(true);
    expect(refDistanceAt(ref, selfSeries(ref), 0, ref.length - 1, 300)).toBeCloseTo(1000, -1);
  });
});

describe('tronçons', () => {
  // Plat 2 km, montée 1 km à 6 %, descente 1 km, plat 2 km
  const ele = (d: number) => (d < 2000 ? 100 : d < 3000 ? 100 + 0.06 * (d - 2000) : d < 4000 ? 160 - 0.06 * (d - 3000) : 100);
  const ref = timeline(straight, 6000, (d) => (d > 2000 && d <= 3000 ? 0.4 : 0.3), ele, () => 150);
  const other = timeline(straight, 6000, (d) => (d > 2000 && d <= 3000 ? 0.43 : d > 3000 && d <= 4000 ? 0.28 : 0.3), ele, (d) => (d > 2000 && d <= 3000 ? 160 : 150));

  it('montées, descentes et plats du profil', () => {
    const segs = segments(ref);
    expect(segs.map((s) => s.kind)).toEqual(['plat', 'montee', 'descente', 'plat']);
    expect(segs[1].from).toBeCloseTo(2000, -2);
    expect(segs[1].up).toBeCloseTo(60, -1);
    expect(segs[1].grade).toBeCloseTo(0.06, 2);
    expect(segs[1].flat).toBeGreaterThan(1200);
    expect(segs[2].flat).toBeLessThan(1000);
  });

  it('écarts par tronçon, verdicts et plus gros gains / pertes', () => {
    const rows = compareSegments(segments(ref), [selfSeries(ref), align(ref, other)]);
    const climb = rows[1], descent = rows[2];
    expect(climb.delta[1]).toBeCloseTo(30, -1);
    expect(climb.verdict[1]).toBe('gain-efficace');
    expect(descent.delta[1]).toBeCloseTo(-20, -1);
    expect(descent.verdict[1]).toBe('perte-egal');
    expect(rows[0].runners[0].gap).toBeCloseTo(300, -1);
    expect(climb.runners[0].hr).toBe(150);
    expect(climb.runners[1].hr).toBe(160);
    expect(biggest(rows, 1)).toEqual({ gains: [1], losses: [2] });
  });

  it('sans relief : points de passage, sinon kilomètres', () => {
    const flat = timeline(straight, 3500, uniform(0.3), () => 100);
    expect(segments(flat).map((s) => [s.kind, s.to])).toEqual([['km', 1000], ['km', 2000], ['km', 3000], ['km', 3500]]);
    const byWp = segments(flat, { waypoints: [{ name: 'Ravito', km: 1.5 }] });
    expect(byWp.map((s) => [s.name, s.to])).toEqual([['Ravito', 1500], ['Arrivée', 3500]]);
    expect(segments(timeline(straight, 30_000, uniform(0.3))).length).toBe(6);
  });

  it('verdict selon la FC', () => {
    expect(verdict(10, 150, 155)).toBe('gain-efficace');
    expect(verdict(10, 160, 150)).toBe('gain-effort');
    expect(verdict(-10, 140, 150)).toBe('perte-economie');
    expect(verdict(-10, 150, 150)).toBe('perte-egal');
    expect(verdict(-10, null, 150)).toBe('perte');
    expect(verdict(0.4, 150, 150)).toBe('egal');
  });
});

describe('chronologie', () => {
  it('un point tous les 10 m, positions et FC comblées, arrivée exacte', () => {
    const n = 200;
    const tl = buildTimeline({
      dist: Array.from({ length: n }, (_, i) => i * 3.3),
      time: Array.from({ length: n }, (_, i) => i),
      lat: Array.from({ length: n }, (_, i) => (i % 7 ? 45 + i * 1e-5 : null)),
      lon: Array.from({ length: n }, () => 5),
      alt: null,
      hr: Array.from({ length: n }, (_, i) => (i < 5 ? null : 140)),
    })!;
    expect(tl[1][0]).toBe(10);
    expect(tl[1][1]).toBeCloseTo(3, 0);
    expect(tl.every((p) => p[2] != null && p[5] === 140 && p[4] === null)).toBe(true);
    expect(tl[tl.length - 1][0]).toBe(Math.round(199 * 3.3));
    expect(tl[tl.length - 1][1]).toBe(199);
  });
  it('sans GPS : pas de chronologie', () => {
    const n = 50;
    const empty = Array.from({ length: n }, () => null);
    expect(buildTimeline({ dist: empty.map((_, i) => i * 3), time: empty.map((_, i) => i), lat: empty, lon: empty, alt: null, hr: empty })).toBeNull();
  });
});

// Ultra de nuit, point à point (80 km) : départ déplacé d'une édition à l'autre, distance de la montre plus longue que le
// tracé mesuré (2 % ici : GPS en forêt, lacets), portion commune ramenée aux distances des chronologies
describe('long parcours (80 km)', () => {
  const wind = (from = 0): Shape => (d) => [d + from, 100 * Math.sin((d + from) / 900)];
  const hills = (from = 0) => (d: number) => 300 + 200 * Math.sin((d + from) / 4000);
  /** Distance de la montre = 1,02 × tracé */
  const watch = (tl: TimelinePoint[]): TimelinePoint[] => tl.map((p) => [Math.round(p[0] * 1.02), ...p.slice(1)] as TimelinePoint);
  const ref = watch(timeline(wind(), 80_000, uniform(0.55), hills()));

  it('autre édition : départ 600 m plus loin, 3 km de moins → même parcours', () => {
    expect(startRadius(80)).toBe(800);
    const other = watch(timeline(wind(600), 77_000, uniform(0.6), hills(600), undefined, [10, -10]));
    expect(sameCourse(track('a', ref), track('b', other))).toBeLessThan(40);
    // Sur un 5 km, un départ à 600 m n'est pas le même parcours
    const short = timeline(wind(), 5000, uniform(0.55));
    expect(sameCourse(track('a', short), track('b', timeline(wind(600), 4800, uniform(0.55))))).toBeNull();
  });

  it('portion commune de 76 km alignée jusqu’au bout, en peu de temps', () => {
    const other = watch(timeline(wind(1500), 76_000, uniform(0.6), hills(1500)));
    const t0 = performance.now();
    const p = commonPortion(track('a', ref).route, track('b', other).route)!;
    expect(p.refLength).toBeLessThan(ref[ref.length - 1][0] * 0.99); // tracé mesuré plus court que la distance de la montre
    const range = portionRange(p, ref, other);
    expect(range.refFrom).toBeGreaterThan(1300);
    expect(range.refFrom).toBeLessThan(1800);
    const al = align(ref, other, range);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(ref[al.i0][0]).toBeLessThan(1800);
    expect(ref[al.i1][0]).toBeGreaterThan(78_500); // fin de l'autre sortie : (1,5 + 76 km) × 1,02 = 79 km
    expect(al.meanDistance).toBeLessThan(10);
    // Bornes du tracé prises telles quelles : la comparaison s'arrêtait plus d'un kilomètre avant la fin
    const raw = align(ref, other, { refFrom: p.refFrom, refTo: p.refTo, otherFrom: p.otherFrom });
    expect(ref[raw.i1][0]).toBeLessThan(ref[al.i1][0] - 1000);
    // L'autre est plus lent de 0,05 s par mètre de tracé : 3 800 s perdues sur 76 km, à la minute près
    const gap = gapCurve(ref, al, al.i0, al.i1);
    expect(gap[gap.length - 1].gap).toBeGreaterThan(3700);
    expect(gap[gap.length - 1].gap).toBeLessThan(3900);
    const segs = segments(ref, { i0: al.i0, i1: al.i1 });
    expect(segs.length).toBeGreaterThan(10);
    expect(compareSegments(segs, [selfSeries(ref), al]).every((r) => r.runners[1].time != null)).toBe(true);
  });
});
