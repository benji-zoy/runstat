// Tronçons d'un parcours pour comparer des passages : montées, descentes et plats (profil de la référence, hystérésis
// comme le D+ de fit/analyse.ts), sinon points de passage (GPX de l'objectif), sinon kilomètres. Par tronçon et par
// coureur : temps, écart, allure ajustée à la pente (Minetti), FC moyenne, et verdict « à effort égal ».
import type { TimelinePoint } from '../fit/timeline.ts';
import { minetti } from '../fit/analyse.ts';
import type { Series } from './align.ts';

export type SegmentKind = 'montee' | 'descente' | 'plat' | 'passage' | 'km';

export interface Segment {
  kind: SegmentKind;
  /** Bornes (indices de la chronologie de référence, et distances m) */
  i0: number;
  i1: number;
  from: number;
  to: number;
  /** D+ et D− (m), pente moyenne (dénivelé net / distance) */
  up: number;
  down: number;
  grade: number;
  /** Distance équivalent plat (m, Minetti) */
  flat: number;
  /** Nom du point de passage d'arrivée (kind « passage ») */
  name?: string;
}

export interface SegmentOptions {
  i0?: number;
  i1?: number;
  /** Points de passage (km depuis le départ de la référence) */
  waypoints?: { name: string; km: number }[];
}

/** Écart d'altitude qui confirme un changement de sens (m) */
const HYSTERESIS = 8;
/** Montée ou descente : au moins 12 m et 3 % de pente moyenne */
const MIN_RISE = 12;
const MIN_GRADE = 0.03;

/** Distance équivalent plat entre deux indices (pente sur ± 30 m autour de chaque pas) */
function flatDistance(ref: TimelinePoint[], i0: number, i1: number): number {
  let sum = 0;
  for (let i = i0 + 1; i <= i1; i++) {
    const dd = ref[i][0] - ref[i - 1][0];
    const a = Math.max(0, i - 3), b = Math.min(ref.length - 1, i + 3);
    const ea = ref[a][4], eb = ref[b][4];
    const span = ref[b][0] - ref[a][0];
    const g = ea != null && eb != null && span > 0 ? (eb - ea) / span : 0;
    sum += (dd * minetti(g)) / minetti(0);
  }
  return sum;
}

function make(ref: TimelinePoint[], kind: SegmentKind, i0: number, i1: number, name?: string): Segment {
  let up = 0, down = 0;
  for (let i = i0 + 1; i <= i1; i++) {
    const dz = (ref[i][4] ?? 0) - (ref[i - 1][4] ?? 0);
    if (dz > 0) up += dz;
    else down -= dz;
  }
  const dist = ref[i1][0] - ref[i0][0];
  const net = (ref[i1][4] ?? 0) - (ref[i0][4] ?? 0);
  return {
    kind, i0, i1, from: ref[i0][0], to: ref[i1][0], up: Math.round(up), down: Math.round(down),
    grade: dist > 0 ? Math.round((net / dist) * 1000) / 1000 : 0,
    flat: Math.round(flatDistance(ref, i0, i1)),
    ...(name ? { name } : {}),
  };
}

/** Points tournants du profil (hystérésis) entre i0 et i1 ; un replat au sommet ou au creux devient son propre tronçon */
function turningPoints(ele: number[], i0: number, i1: number): number[] {
  const out = [i0];
  const add = (i: number) => i > out[out.length - 1] && out.push(i);
  /** Sommet ou creux en `ext`, confirmé en `i` : jusqu'où s'étend le replat (à moins de 2 m) */
  const turn = (ext: number, i: number) => {
    let j = ext;
    while (j + 1 < i && Math.abs(ele[j + 1] - ele[ext]) < 2) j++;
    add(ext);
    add(j);
  };
  let dir = 0, ext = i0, lo = i0, hi = i0;
  for (let i = i0 + 1; i <= i1; i++) {
    if (dir === 0) {
      if (ele[i] <= ele[lo]) lo = i;
      if (ele[i] >= ele[hi]) hi = i;
      if (ele[i] - ele[lo] >= HYSTERESIS) add(lo), (dir = 1), (ext = i);
      else if (ele[hi] - ele[i] >= HYSTERESIS) add(hi), (dir = -1), (ext = i);
    } else if (dir > 0) {
      if (ele[i] > ele[ext]) ext = i;
      else if (ele[ext] - ele[i] >= HYSTERESIS) turn(ext, i), (dir = -1), (ext = i);
    } else if (ele[i] < ele[ext]) ext = i;
    else if (ele[i] - ele[ext] >= HYSTERESIS) turn(ext, i), (dir = 1), (ext = i);
  }
  if (dir !== 0) add(ext);
  add(i1);
  return out;
}

/** Tronçons de `step` m depuis le départ (le dernier, plus court, rattaché au précédent sous 200 m) */
function byKm(ref: TimelinePoint[], i0: number, i1: number, step: number): Segment[] {
  const out: Segment[] = [];
  let a = i0;
  for (let mark = ref[i0][0] + step; a < i1; mark += step) {
    let b = a;
    while (b < i1 && ref[b][0] < mark - 1e-6) b++;
    if (ref[i1][0] - ref[b][0] < 200) b = i1;
    out.push(make(ref, 'km', a, b));
    a = b;
  }
  return out;
}

/** Découpe régulière de [i0, i1] en tronçons d'environ `step` m */
function bySteps(ref: TimelinePoint[], i0: number, i1: number, step: number, kind: SegmentKind): Segment[] {
  const total = ref[i1][0] - ref[i0][0];
  const count = Math.max(1, Math.round(total / step));
  const out: Segment[] = [];
  let a = i0;
  for (let k = 1; k <= count; k++) {
    const target = ref[i0][0] + (k * total) / count;
    let b = a;
    while (b < i1 && ref[b][0] < target - 1e-6) b++;
    if (k === count) b = i1;
    if (b > a) out.push(make(ref, kind, a, b));
    a = b;
  }
  return out;
}

/**
 * Tronçons de la référence entre i0 et i1. Avec un profil vallonné : montées et descentes (au moins 12 m et 3 %),
 * plats entre elles (découpés vers 2 km au-delà de 3 km). Sans relief : points de passage, sinon kilomètres (5 km au-delà
 * de 25 km).
 */
export function segments(ref: TimelinePoint[], { i0 = 0, i1 = ref.length - 1, waypoints }: SegmentOptions = {}): Segment[] {
  if (i1 <= i0) return [];
  const hasEle = ref.slice(i0, i1 + 1).every((p) => p[4] != null);
  if (hasEle) {
    const ele = ref.map((p) => p[4] ?? 0);
    const tp = turningPoints(ele, i0, i1);
    // Tranches entre points tournants, classées puis fusionnées (plats consécutifs, bouts trop courts)
    const raw: { kind: SegmentKind; a: number; b: number }[] = [];
    for (let k = 1; k < tp.length; k++) {
      const a = tp[k - 1], b = tp[k];
      const dz = ele[b] - ele[a], dd = ref[b][0] - ref[a][0];
      const kind: SegmentKind = Math.abs(dz) >= MIN_RISE && dd > 0 && Math.abs(dz / dd) >= MIN_GRADE ? (dz > 0 ? 'montee' : 'descente') : 'plat';
      const last = raw[raw.length - 1];
      if (last && last.kind === kind) last.b = b;
      else raw.push({ kind, a, b });
    }
    // Plat de moins de 200 m entre deux tranches : rattaché à la précédente
    for (let k = raw.length - 2; k >= 1; k--) {
      const r = raw[k];
      if (r.kind === 'plat' && ref[r.b][0] - ref[r.a][0] < 200) {
        raw[k - 1].b = r.b;
        raw.splice(k, 1);
        if (raw[k] && raw[k].kind === raw[k - 1].kind) (raw[k - 1].b = raw[k].b), raw.splice(k, 1);
      }
    }
    if (raw.some((r) => r.kind !== 'plat')) {
      return raw.flatMap((r) => (r.kind === 'plat' && ref[r.b][0] - ref[r.a][0] > 3000 ? bySteps(ref, r.a, r.b, 2000, 'plat') : [make(ref, r.kind, r.a, r.b)]));
    }
  }
  const from = ref[i0][0], to = ref[i1][0];
  const marks = (waypoints ?? []).map((w) => ({ name: w.name, d: w.km * 1000 })).filter((w) => w.d > from + 200 && w.d < to - 200).sort((a, b) => a.d - b.d);
  if (marks.length) {
    const out: Segment[] = [];
    let a = i0;
    for (const m of marks) {
      let b = a;
      while (b < i1 && ref[b][0] < m.d) b++;
      if (b > a) out.push(make(ref, 'passage', a, b, m.name)), (a = b);
    }
    if (i1 > a) out.push(make(ref, 'passage', a, i1, 'Arrivée'));
    return out;
  }
  return byKm(ref, i0, i1, to - from > 25_000 ? 5000 : 1000);
}

/**
 * Lecture d'un écart du point de vue de la référence : gagné ou perdu, et l'effort (FC) qui va avec. « perte-egal » :
 * perdu à effort égal ou supérieur ; « perte-economie » : perdu, mais avec moins d'effort ; « gain-efficace » : gagné à
 * effort égal ou moindre ; « gain-effort » : gagné en forçant plus.
 */
export type Verdict = 'gain-efficace' | 'gain-effort' | 'perte-egal' | 'perte-economie' | 'gain' | 'perte' | 'egal';

export interface RunnerSegment {
  /** Temps (s) */
  time: number | null;
  /** Allure ajustée à la pente (s/km) */
  gap: number | null;
  /** FC moyenne */
  hr: number | null;
}

export interface SegmentRow {
  segment: Segment;
  /** Coureurs dans l'ordre des séries : la référence d'abord */
  runners: RunnerSegment[];
  /** Écart de chaque autre coureur sur la référence (s, positif : la référence a gagné du temps) ; [0] = 0 */
  delta: (number | null)[];
  verdict: (Verdict | null)[];
}

function meanHr(series: Series, i0: number, i1: number): number | null {
  let s = 0, w = 0;
  for (let i = i0 + 1; i <= i1; i++) {
    const h = series.hr[i], a = series.t[i - 1], b = series.t[i];
    if (h == null || a == null || b == null || b <= a) continue;
    s += h * (b - a);
    w += b - a;
  }
  return w ? Math.round(s / w) : null;
}

export function verdict(delta: number, refHr: number | null, otherHr: number | null): Verdict {
  if (Math.abs(delta) < 1) return 'egal';
  if (refHr == null || otherHr == null) return delta > 0 ? 'gain' : 'perte';
  if (delta > 0) return refHr <= otherHr + 1 ? 'gain-efficace' : 'gain-effort';
  return refHr < otherHr - 1 ? 'perte-economie' : 'perte-egal';
}

/** Tronçons comparés : séries alignées sur la référence (la référence d'abord, voir selfSeries) */
export function compareSegments(segs: Segment[], series: Series[]): SegmentRow[] {
  return segs.map((segment) => {
    const runners = series.map((s): RunnerSegment => {
      const a = s.t[segment.i0], b = s.t[segment.i1];
      const time = a != null && b != null ? Math.round((b - a) * 10) / 10 : null;
      return {
        time,
        gap: time != null && segment.flat > 0 ? Math.round((time / segment.flat) * 1000) : null,
        hr: meanHr(s, segment.i0, segment.i1),
      };
    });
    const ref = runners[0];
    const delta = runners.map((r, k) => (k === 0 ? 0 : r.time != null && ref.time != null ? Math.round((r.time - ref.time) * 10) / 10 : null));
    return {
      segment,
      runners,
      delta,
      verdict: runners.map((r, k) => (k === 0 || delta[k] == null ? null : verdict(delta[k]!, ref.hr, r.hr))),
    };
  });
}

/** Les `count` plus gros gains et pertes de la référence face au coureur `k` (indices des lignes) */
export function biggest(rows: SegmentRow[], k: number, count = 3): { gains: number[]; losses: number[] } {
  const idx = rows.map((r, i) => ({ i, d: r.delta[k] })).filter((x): x is { i: number; d: number } => x.d != null && Math.abs(x.d) >= 1);
  return {
    gains: idx.filter((x) => x.d > 0).sort((a, b) => b.d - a.d).slice(0, count).map((x) => x.i),
    losses: idx.filter((x) => x.d < 0).sort((a, b) => a.d - b.d).slice(0, count).map((x) => x.i),
  };
}
