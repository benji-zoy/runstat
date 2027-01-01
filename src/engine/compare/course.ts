// Même parcours ? Recherche, parmi toutes les sorties qui ont un tracé (polylignes de routes.json, un point tous les
// 40 m), de celles qui suivent le parcours d'une sortie de référence, quelle que soit la date : édition précédente d'une
// course, même boucle du dimanche, même côte. Préfiltre rapide (départ, distance), puis tracé comparé dans le sens du
// parcours. Option « portion commune » : deux sorties différentes qui partagent au moins 3 km continus.
import { distanceM, frameAt, gridOf, near, pathLength, projectMonotone, toPath, type LatLon, type Path } from './geo.ts';

/** Départs à moins de 300 m (davantage sur un long parcours, voir startRadius) */
export const START_RADIUS = 300;
/** Distances à ± 5 % (8 % à partir de 40 km, voir distanceTolerance) */
export const DISTANCE_TOLERANCE = 0.05;

/**
 * Rayon de départ (m) selon la distance (km) : 300 m, ou 10 m par km au-delà de 30 km (800 m sur 80 km). D'une édition
 * à l'autre, le départ d'un trail ou d'un ultra bouge souvent de quelques centaines de mètres.
 */
export const startRadius = (km: number): number => Math.max(START_RADIUS, km * 10);
/** Tolérance sur la distance selon la distance (km) : ± 5 %, ± 8 % à partir de 40 km (parcours retouchés, GPS en forêt) */
export const distanceTolerance = (km: number): number => (km >= 40 ? 0.08 : DISTANCE_TOLERANCE);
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
  /**
   * Longueurs des deux tracés mesurés (m) : les bornes sont des distances le long du tracé (géométriques), qui diffèrent
   * de la distance de la montre (jusqu'à 2 % : 1,6 km sur 80 km) ; portionRange (align.ts) les ramène à la chronologie.
   */
  refLength: number;
  otherLength: number;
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
function follow(ref: Path, other: Path, radius: number): { mean: number; reach: number } {
  const p = projectMonotone(ref, other.x, other.y, { startSpan: radius + 200, maxSum: MEAN_DISTANCE * other.x.length });
  if (p.d.length < other.x.length) return { mean: Infinity, reach: 0 };
  const mean = p.d.reduce((a, b) => a + Math.min(b, 1000), 0) / Math.max(1, p.d.length);
  return { mean, reach: (p.s[p.s.length - 1] - ref.s[0]) / Math.max(1, pathLength(ref)) };
}

/**
 * Rejet rapide : la distance à la boîte englobante de `ref` ne dépasse jamais la distance à son tracé, donc une moyenne déjà
 * au-dessus du seuil suffit à écarter deux boucles parties du même endroit vers des directions différentes.
 */
function outside(ref: Path, other: Path): boolean {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const x of ref.x) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x));
  for (const y of ref.y) (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
  let sum = 0;
  for (let k = 0; k < other.x.length; k++) {
    sum += Math.min(1000, Math.hypot(Math.max(x0 - other.x[k], 0, other.x[k] - x1), Math.max(y0 - other.y[k], 0, other.y[k] - y1)));
  }
  return sum >= MEAN_DISTANCE * other.x.length;
}

const longest = (a: CourseTrack, b: CourseTrack) => Math.max(a.distanceKm, b.distanceKm);
const startsNear = (a: CourseTrack, b: CourseTrack) =>
  a.route.length > 1 && b.route.length > 1 && distanceM(a.route[0], b.route[0]) < startRadius(longest(a, b));
const distanceClose = (a: CourseTrack, b: CourseTrack) =>
  Math.abs(a.distanceKm - b.distanceKm) <= distanceTolerance(longest(a, b)) * longest(a, b);

/**
 * Même parcours dans le même sens : départs proches (300 m, plus sur un long parcours), distances à ± 5 % (8 % dès
 * 40 km), et distance moyenne de chaque tracé à
 * l'autre (projection dans l'ordre du parcours) sous 100 m, l'autre tracé étant suivi jusqu'au bout (90 %). Renvoie la
 * distance moyenne, ou null.
 */
export function sameCourse(a: CourseTrack, b: CourseTrack): number | null {
  if (!startsNear(a, b) || !distanceClose(a, b)) return null;
  const frame = frameAt(a.route[0][0], a.route[0][1]);
  const pa = toPath(frame, a.route), pb = toPath(frame, b.route);
  if (outside(pa, pb) || outside(pb, pa)) return null;
  const radius = startRadius(longest(a, b));
  const ab = follow(pa, pb, radius);
  if (ab.mean >= MEAN_DISTANCE || ab.reach < 0.9) return null;
  const ba = follow(pb, pa, radius);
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
      run = { refFrom: pick.s, refTo: pick.s, otherFrom: po.s[k], otherTo: po.s[k], refLength: 0, otherLength: 0 };
    }
  }
  close();
  const found = best as Portion | null;
  return found && found.refTo - found.refFrom >= min ? roundPortion(found, pathLength(pr), pathLength(po)) : null;
}

const roundPortion = (p: Portion, refLength: number, otherLength: number): Portion => ({
  refFrom: Math.round(p.refFrom),
  refTo: Math.round(p.refTo),
  otherFrom: Math.round(p.otherFrom),
  otherTo: Math.round(p.otherTo),
  refLength: Math.round(refLength),
  otherLength: Math.round(otherLength),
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
