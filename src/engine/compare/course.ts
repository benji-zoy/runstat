// Même parcours ? Recherche, parmi toutes les sorties qui ont un tracé (polylignes de routes.json, un point tous les
// 40 m), de celles qui suivent le parcours d'une sortie de référence, quelle que soit la date : édition précédente d'une
// course, même boucle du dimanche, même côte. Préfiltre rapide (départ, distance), puis tracé comparé dans le sens du
// parcours. Option « portion commune » : deux sorties différentes qui partagent au moins 3 km continus.
import { distanceM, frameAt, gridOf, near, pathLength, projectMonotone, toPath, type LatLon, type Path } from './geo.ts';

/** Départs à moins de 300 m */
export const START_RADIUS = 300;
/** Distances à ± 5 % */
export const DISTANCE_TOLERANCE = 0.05;
/** Distance moyenne au tracé de référence (m) */
export const MEAN_DISTANCE = 100;
/** Portion commune : 3 km continus au moins */
export const MIN_PORTION = 3000;

export interface CourseTrack {
  id: string;
  /** Distance de la montre (km) */
  distanceKm: number;
  /** Tracé [lat, lon] (routes.json décodé, ou chronologie) */
  route: LatLon[];
}

export interface Portion {
  /** Bornes sur la référence (m, abscisse du tracé de référence) */
  refFrom: number;
  refTo: number;
  /** Bornes correspondantes sur l'autre sortie (m, le long de son propre tracé) */
  otherFrom: number;
  otherTo: number;
}

export interface CourseMatch {
  id: string;
  kind: 'same' | 'portion';
  /** Distance moyenne au tracé de référence (m), dans les deux sens ; plus petite = plus ressemblant */
  meanDistance: number;
  /** Ressemblance de 0 à 1 (1 = tracés confondus) */
  similarity: number;
  /** Portion commune (kind « portion ») */
  portion?: Portion;
}

/** Moyenne des distances au tracé de `ref` des points de `other`, parcourus dans l'ordre, et part du tracé de `ref` couverte */
function follow(ref: Path, other: Path): { mean: number; reach: number } {
  const p = projectMonotone(ref, other.x, other.y, { startSpan: START_RADIUS + 200 });
  const mean = p.d.reduce((a, b) => a + Math.min(b, 1000), 0) / Math.max(1, p.d.length);
  return { mean, reach: (p.s[p.s.length - 1] - ref.s[0]) / Math.max(1, pathLength(ref)) };
}

const startsNear = (a: CourseTrack, b: CourseTrack) => a.route.length > 1 && b.route.length > 1 && distanceM(a.route[0], b.route[0]) < START_RADIUS;
const distanceClose = (a: CourseTrack, b: CourseTrack) =>
  Math.abs(a.distanceKm - b.distanceKm) <= DISTANCE_TOLERANCE * Math.max(a.distanceKm, b.distanceKm);

/**
 * Même parcours dans le même sens : départs à moins de 300 m, distances à ± 5 %, et distance moyenne de chaque tracé à
 * l'autre (projection dans l'ordre du parcours) sous 100 m, l'autre tracé étant suivi jusqu'au bout (90 %). Renvoie la
 * distance moyenne, ou null.
 */
export function sameCourse(a: CourseTrack, b: CourseTrack): number | null {
  if (!startsNear(a, b) || !distanceClose(a, b)) return null;
  const frame = frameAt(a.route[0][0], a.route[0][1]);
  const pa = toPath(frame, a.route), pb = toPath(frame, b.route);
  const ab = follow(pa, pb);
  if (ab.mean >= MEAN_DISTANCE || ab.reach < 0.9) return null;
  const ba = follow(pb, pa);
  if (ba.mean >= MEAN_DISTANCE || ba.reach < 0.9) return null;
  return Math.max(ab.mean, ba.mean);
}

/**
 * Plus longue portion continue où `other` suit `ref` dans le même sens (points à moins de 40 m, qui avancent ensemble),
 * si elle fait au moins 3 km.
 */
export function commonPortion(ref: LatLon[], other: LatLon[], min = MIN_PORTION): Portion | null {
  if (ref.length < 2 || other.length < 2) return null;
  const frame = frameAt(ref[0][0], ref[0][1]);
  const pr = toPath(frame, ref), po = toPath(frame, other);
  const grid = gridOf(pr);
  let best: Portion | null = null;
  let run: Portion | null = null;
  let prevS = 0;
  const close = () => {
    if (run && (!best || run.refTo - run.refFrom > best.refTo - best.refFrom)) best = run;
    run = null;
  };
  for (let k = 0; k < po.x.length; k++) {
    const cands = near(pr, grid, po.x[k], po.y[k], 40);
    const step = k ? po.s[k] - po.s[k - 1] : 0;
    let pick: { s: number; d: number } | null = null;
    if (run) {
      // On continue la portion : un projeté qui avance d'à peu près autant que l'autre tracé
      for (const c of cands) if (c.s >= prevS - 20 && c.s - prevS <= step + 80 && (!pick || c.d < pick.d)) pick = c;
      if (pick) {
        prevS = Math.max(prevS, pick.s);
        const r: Portion = run;
        r.refTo = prevS;
        r.otherTo = po.s[k];
        continue;
      }
      close();
    }
    for (const c of cands) if (!pick || c.d < pick.d) pick = c;
    if (pick) {
      prevS = pick.s;
      run = { refFrom: pick.s, refTo: pick.s, otherFrom: po.s[k], otherTo: po.s[k] };
    }
  }
  close();
  const found = best as Portion | null;
  return found && found.refTo - found.refFrom >= min ? roundPortion(found) : null;
}

const roundPortion = (p: Portion): Portion => ({
  refFrom: Math.round(p.refFrom),
  refTo: Math.round(p.refTo),
  otherFrom: Math.round(p.otherFrom),
  otherTo: Math.round(p.otherTo),
});

/** Boîte englobante [latMin, lonMin, latMax, lonMax] */
function bbox(route: LatLon[]): [number, number, number, number] {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [lat, lon] of route) (a = Math.min(a, lat)), (b = Math.min(b, lon)), (c = Math.max(c, lat)), (d = Math.max(d, lon));
  return [a, b, c, d];
}
const overlaps = (p: number[], q: number[]) => p[0] <= q[2] && q[0] <= p[2] && p[1] <= q[3] && q[1] <= p[3];

export interface FindOptions {
  /** Ajoute les sorties qui partagent au moins 3 km continus avec la référence sans suivre le même parcours */
  portions?: boolean;
}

/**
 * Sorties qui suivent le parcours de `ref` parmi `candidates` (toutes dates, courses et entraînements), triées par
 * ressemblance (les portions communes après les parcours identiques, de la plus longue à la plus courte).
 */
export function findSameCourse(ref: CourseTrack, candidates: CourseTrack[], { portions = false }: FindOptions = {}): CourseMatch[] {
  if (ref.route.length < 2) return [];
  const box = bbox(ref.route);
  const same: CourseMatch[] = [];
  const parts: CourseMatch[] = [];
  for (const c of candidates) {
    if (c.id === ref.id || c.route.length < 2) continue;
    // Préfiltre : départ et distance (parcours identique), boîtes qui se recouvrent (portion)
    const mean = startsNear(ref, c) && distanceClose(ref, c) ? sameCourse(ref, c) : null;
    if (mean != null) {
      same.push({ id: c.id, kind: 'same', meanDistance: Math.round(mean), similarity: Math.round((1 - mean / MEAN_DISTANCE) * 100) / 100 });
      continue;
    }
    if (!portions || c.distanceKm * 1000 < MIN_PORTION || !overlaps(box, bbox(c.route))) continue;
    const portion = commonPortion(ref.route, c.route);
    if (portion) {
      const share = (portion.refTo - portion.refFrom) / Math.max(1, ref.distanceKm * 1000);
      parts.push({ id: c.id, kind: 'portion', meanDistance: 40, similarity: Math.round(Math.min(1, share) * 100) / 100, portion });
    }
  }
  same.sort((a, b) => a.meanDistance - b.meanDistance);
  parts.sort((a, b) => b.portion!.refTo - b.portion!.refFrom - (a.portion!.refTo - a.portion!.refFrom));
  return [...same, ...parts];
}
