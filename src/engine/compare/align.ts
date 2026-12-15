// Alignement de deux chronologies (fit/timeline.ts) sur le tracé de la référence : chaque point de l'autre sortie est
// projeté dans l'ordre du parcours (geo.ts, projection monotone : aller-retour et boucles), d'où son temps de passage
// à chaque point de la référence, t(d), et la courbe d'écart Δ(d). Aussi : positions à un instant donné (fantôme).
import type { TimelinePoint } from '../fit/timeline.ts';
import type { Portion } from './course.ts';
import { frameAt, projectMonotone, toPath, type LatLon } from './geo.ts';

/** Série d'un coureur sur la grille de la référence (même indice que ses points) */
export interface Series {
  /** Temps de passage (s, chronomètre de la sortie), null hors de la partie comparée */
  t: (number | null)[];
  hr: (number | null)[];
}

export interface Aligned extends Series {
  /** Premier et dernier indices de la référence comparés */
  i0: number;
  i1: number;
  /** Distance moyenne au tracé de référence (m) */
  meanDistance: number;
  /** Part des points à plus de 50 m du tracé (détours, GPS) */
  offCourse: number;
}

export interface AlignRange {
  /** Bornes sur la référence (m, distance de sa chronologie) */
  refFrom: number;
  refTo: number;
  /** Début correspondant sur l'autre sortie (m, distance de sa chronologie) */
  otherFrom: number;
  /**
   * Fin correspondante sur l'autre sortie (facultative) : ses points au-delà (plus 200 m) sont ignorés, sans quoi la
   * suite de la sortie, hors du parcours, gonfle la distance moyenne au tracé et fait écarter le passage.
   */
  otherTo?: number;
}

const located = (p: TimelinePoint) => p[2] != null && p[3] != null;
export const latLonOf = (tl: TimelinePoint[]): LatLon[] => tl.filter(located).map((p) => [p[2]!, p[3]!]);

/** Série de la référence elle-même */
export const selfSeries = (ref: TimelinePoint[]): Series => ({ t: ref.map((p) => p[1]), hr: ref.map((p) => p[5]) });

/**
 * Portion commune (course.ts, distances le long des tracés mesurés) ramenée aux distances des chronologies : la montre
 * mesure autrement que la somme des segments du tracé (jusqu'à 2 % d'écart), sans quoi une portion de 75 km
 * s'arrêterait 1 à 2 km avant sa fin.
 */
export function portionRange(p: Portion, ref: TimelinePoint[], other: TimelinePoint[]): AlignRange {
  const kr = p.refLength > 0 ? ref[ref.length - 1][0] / p.refLength : 1;
  const ko = p.otherLength > 0 ? other[other.length - 1][0] / p.otherLength : 1;
  return { refFrom: p.refFrom * kr, refTo: p.refTo * kr, otherFrom: p.otherFrom * ko, otherTo: p.otherTo * ko };
}

/** Indice du premier point dont la distance atteint `d` */
export function indexAt(tl: TimelinePoint[], d: number): number {
  let lo = 0, hi = tl.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tl[mid][0] < d) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Temps de passage de `other` à chaque point de `ref` (tout le parcours, ou la portion commune `range`) */
export function align(ref: TimelinePoint[], other: TimelinePoint[], range?: AlignRange): Aligned {
  const refPts = ref.filter(located);
  const empty: Aligned = { t: ref.map(() => null), hr: ref.map(() => null), i0: 0, i1: -1, meanDistance: Infinity, offCourse: 1 };
  if (refPts.length < 2 || refPts.length !== ref.length) return empty;
  const frame = frameAt(ref[0][2]!, ref[0][3]!);
  const path = toPath(frame, ref.map((p) => [p[2]!, p[3]!]), ref.map((p) => p[0]));
  const start = range ? indexAt(other, range.otherFrom) : 0;
  const end = range?.otherTo != null ? indexAt(other, range.otherTo + 200) + 1 : other.length;
  const pts = other.slice(start, end).filter(located);
  if (pts.length < 2) return empty;
  const xs = pts.map((p) => (p[3]! - frame.lon0) * frame.kx);
  const ys = pts.map((p) => (p[2]! - frame.lat0) * frame.ky);
  const proj = range ? projectMonotone(path, xs, ys, { from: range.refFrom - 250, startSpan: 500 }) : projectMonotone(path, xs, ys, { startSpan: 500 });
  const refTo = range?.refTo ?? ref[ref.length - 1][0];

  // Couples (abscisse, temps, FC) strictement croissants : premier passage à chaque position
  const s: number[] = [], t: number[] = [], h: (number | null)[] = [];
  let dSum = 0, off = 0, used = 0;
  for (let k = 0; k < pts.length; k++) {
    if (s.length && proj.s[k] > refTo + 30) break;
    used++;
    dSum += Math.min(proj.d[k], 1000);
    if (proj.d[k] > 50) off++;
    if (s.length && proj.s[k] <= s[s.length - 1]) continue;
    s.push(proj.s[k]);
    t.push(pts[k][1]);
    h.push(pts[k][5]);
  }
  if (s.length < 2) return empty;

  const out: Series = { t: ref.map(() => null), hr: ref.map(() => null) };
  const from = range?.refFrom ?? 0;
  let i0 = -1, i1 = -1, j = 1;
  // Allure des 100 derniers mètres : prolonge jusqu'à 30 m au-delà du dernier point projeté (arrivée)
  let back = s.length - 1;
  while (back > 0 && s[s.length - 1] - s[back] < 100) back--;
  const endPace = (t[t.length - 1] - t[back]) / Math.max(1, s[s.length - 1] - s[back]);
  for (let i = 0; i < ref.length; i++) {
    const d = ref[i][0];
    if (d < from - 1e-6 || d > refTo + 1e-6) continue;
    let ti: number | null = null, hi: number | null = null;
    if (d >= s[0] && d <= s[s.length - 1]) {
      while (j < s.length - 1 && s[j] < d) j++;
      const f = (d - s[j - 1]) / (s[j] - s[j - 1]);
      ti = t[j - 1] + f * (t[j] - t[j - 1]);
      hi = h[j - 1] != null && h[j] != null ? h[j - 1]! + f * (h[j]! - h[j - 1]!) : (h[j - 1] ?? h[j]);
    } else if (d > s[s.length - 1] && d - s[s.length - 1] <= 30) {
      ti = t[t.length - 1] + (d - s[s.length - 1]) * endPace;
      hi = h[h.length - 1];
    } else if (d < s[0] && s[0] - d <= 30 && !range) {
      ti = Math.max(0, t[0] - (s[0] - d) * endPace);
      hi = h[0];
    }
    if (ti == null) continue;
    out.t[i] = Math.round(ti * 10) / 10;
    out.hr[i] = hi == null ? null : Math.round(hi);
    if (i0 < 0) i0 = i;
    i1 = i;
  }
  return { ...out, i0, i1, meanDistance: Math.round(dSum / Math.max(1, used)), offCourse: Math.round((off / Math.max(1, used)) * 100) / 100 };
}

/**
 * Courbe d'écart Δ(d) = temps de l'autre − temps de la référence depuis le début de la partie comparée (s ; positif :
 * la référence est devant), un point tous les `step` m.
 */
export function gapCurve(ref: TimelinePoint[], other: Series, i0: number, i1: number, step = 100): { d: number; gap: number }[] {
  const t0 = other.t[i0], r0 = ref[i0]?.[1];
  if (t0 == null || r0 == null) return [];
  const out: { d: number; gap: number }[] = [];
  let next = ref[i0][0];
  for (let i = i0; i <= i1; i++) {
    const ti = other.t[i];
    if (ref[i][0] < next && i !== i1) continue;
    if (ti != null) out.push({ d: ref[i][0], gap: Math.round((ti - t0 - (ref[i][1] - r0)) * 10) / 10 });
    next = ref[i][0] + step;
  }
  return out;
}

/** Position d'une chronologie au temps `time` (s) : point interpolé, ou le dernier une fois arrivé */
export function atTime(tl: TimelinePoint[], time: number): { d: number; lat: number | null; lon: number | null; done: boolean } {
  const n = tl.length;
  if (time <= tl[0][1]) return { d: tl[0][0], lat: tl[0][2], lon: tl[0][3], done: false };
  if (time >= tl[n - 1][1]) return { d: tl[n - 1][0], lat: tl[n - 1][2], lon: tl[n - 1][3], done: true };
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (tl[mid][1] <= time) lo = mid;
    else hi = mid;
  }
  const a = tl[lo], b = tl[hi];
  const f = b[1] > a[1] ? (time - a[1]) / (b[1] - a[1]) : 0;
  const mix = (x: number | null, y: number | null) => (x == null || y == null ? (x ?? y) : x + (y - x) * f);
  return { d: a[0] + (b[0] - a[0]) * f, lat: mix(a[2], b[2]), lon: mix(a[3], b[3]), done: false };
}

/**
 * Position sur la référence (m) d'un coureur dont la série donne le temps de passage à chaque point, au temps `time` :
 * inverse de t(d) (temps croissants), bornée à la partie comparée.
 */
export function refDistanceAt(ref: TimelinePoint[], series: Series, i0: number, i1: number, time: number): number {
  let prev = i0;
  if (series.t[i0] == null || time <= series.t[i0]!) return ref[i0][0];
  for (let i = i0 + 1; i <= i1; i++) {
    const ti = series.t[i];
    if (ti == null) continue;
    if (ti >= time) {
      const tp = series.t[prev]!;
      const f = ti > tp ? (time - tp) / (ti - tp) : 1;
      return ref[prev][0] + f * (ref[i][0] - ref[prev][0]);
    }
    prev = i;
  }
  return ref[prev][0];
}
