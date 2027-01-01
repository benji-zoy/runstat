// Géométrie plane locale pour la comparaison de tracés : projection équirectangulaire autour d'un point (moins de 0,1 %
// d'erreur sur une centaine de kilomètres), polylignes avec abscisse curviligne, projection d'un point sur un segment,
// projection monotone d'une suite de points sur une polyligne (aller-retour, boucles) et index en grille.

const R = 6_371_000;
const RAD = Math.PI / 180;

export type LatLon = [number, number];

export interface Frame {
  lat0: number;
  lon0: number;
  kx: number;
  ky: number;
}

export const frameAt = (lat0: number, lon0: number): Frame => ({ lat0, lon0, kx: R * RAD * Math.cos(lat0 * RAD), ky: R * RAD });

/** Polyligne dans le repère local : x, y (m) et abscisse `s` (m) de chaque sommet */
export interface Path {
  x: number[];
  y: number[];
  s: number[];
}

/**
 * Polyligne d'une suite de points ; `s` : abscisses imposées (distance de la montre, chronologie) ou, à défaut,
 * longueur géométrique cumulée.
 */
export function toPath(frame: Frame, pts: LatLon[], s?: number[]): Path {
  const x = pts.map((p) => (p[1] - frame.lon0) * frame.kx);
  const y = pts.map((p) => (p[0] - frame.lat0) * frame.ky);
  if (s) return { x, y, s };
  const cum = [0];
  for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(x[k] - x[k - 1], y[k] - y[k - 1]));
  return { x, y, s: cum };
}

export const pathLength = (p: Path): number => p.s[p.s.length - 1] - p.s[0];

/** Distance d'un point au segment i (sommets i et i + 1) et position `f` (0 → 1) de son projeté */
export function toSegment(p: Path, i: number, px: number, py: number): { d: number; f: number } {
  const ax = p.x[i], ay = p.y[i];
  const dx = p.x[i + 1] - ax, dy = p.y[i + 1] - ay;
  const l2 = dx * dx + dy * dy;
  const f = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return { d: Math.hypot(px - ax - f * dx, py - ay - f * dy), f };
}

const sAt = (p: Path, i: number, f: number) => p.s[i] + f * (p.s[i + 1] - p.s[i]);

export interface Projection {
  /** Abscisse sur la polyligne de référence (m), jamais décroissante */
  s: number[];
  /** Distance au tracé de référence (m) */
  d: number[];
}

export interface MonotoneOptions {
  /** Abscisse de départ de la recherche du premier point (défaut : début) */
  from?: number;
  /** Étendue de la recherche du premier point (m, défaut 1 000) */
  startSpan?: number;
  /** Somme des distances (1 km au plus par point) au-delà de laquelle on s'arrête : suite trop éloignée, résultat tronqué */
  maxSum?: number;
}

/**
 * Projection monotone : chaque point est projeté sur le tracé de référence près de la position précédente (fenêtre
 * glissante vers l'avant), si bien qu'un aller-retour ou une boucle parcourue plusieurs fois se suit dans l'ordre au lieu
 * de sauter sur l'autre sens ou le tour suivant. Hors du tracé (détour), la position reste en place jusqu'à ce que
 * le point rejoigne le tracé plus loin (3 km au plus).
 */
export function projectMonotone(ref: Path, xs: number[], ys: number[], { from = ref.s[0], startSpan = 1000, maxSum = Infinity }: MonotoneOptions = {}): Projection {
  const nSeg = ref.x.length - 1;
  const s: number[] = [], d: number[] = [];
  if (nSeg < 1) return { s: xs.map(() => ref.s[0]), d: xs.map(() => Infinity) };
  let seg = 0;
  while (seg < nSeg - 1 && ref.s[seg + 1] < from) seg++;
  let prev = from;
  let sum = 0;
  for (let k = 0; k < xs.length; k++) {
    const px = xs[k], py = ys[k];
    const first = k === 0;
    const lower = first ? from : prev - 20;
    const upper = first ? from + startSpan : prev + 250;
    let lo = seg;
    while (lo > 0 && ref.s[lo] > lower) lo--;
    let best = { d: Infinity, i: seg, f: 0 };
    for (let i = lo; i < nSeg && ref.s[i] <= upper; i++) {
      if (ref.s[i + 1] < lower) continue;
      const r = toSegment(ref, i, px, py);
      if (r.d < best.d) best = { d: r.d, i, f: r.f };
    }
    if (!first && best.d > 50) {
      // Détour ou trou du GPS : premier passage à moins de 30 m plus loin, sinon on reste sur place
      for (let i = lo; i < nSeg && ref.s[i] <= prev + 3000; i++) {
        if (ref.s[i + 1] <= upper) continue;
        const r = toSegment(ref, i, px, py);
        if (r.d < 30) {
          best = { d: r.d, i, f: r.f };
          break;
        }
      }
    }
    const at = sAt(ref, best.i, best.f);
    const moved = first || best.d <= 50 || at > upper;
    if (moved && at >= prev - 20) {
      prev = Math.max(first ? at : prev, at);
      seg = best.i;
    }
    s.push(prev);
    d.push(best.d);
    sum += Math.min(best.d, 1000);
    if (sum > maxSum) break;
  }
  return { s, d };
}

/** Index en grille des segments d'une polyligne (cellules de `cell` m) : segments proches d'un point en temps constant */
export interface Grid {
  cell: number;
  cells: Map<string, number[]>;
}

export function gridOf(p: Path, cell = 50): Grid {
  const cells = new Map<string, number[]>();
  for (let i = 0; i < p.x.length - 1; i++) {
    const x0 = Math.floor(Math.min(p.x[i], p.x[i + 1]) / cell), x1 = Math.floor(Math.max(p.x[i], p.x[i + 1]) / cell);
    const y0 = Math.floor(Math.min(p.y[i], p.y[i + 1]) / cell), y1 = Math.floor(Math.max(p.y[i], p.y[i + 1]) / cell);
    for (let gx = x0; gx <= x1; gx++) {
      for (let gy = y0; gy <= y1; gy++) {
        const key = `${gx}:${gy}`;
        const list = cells.get(key);
        if (list) list.push(i);
        else cells.set(key, [i]);
      }
    }
  }
  return { cell, cells };
}

/** Segments à moins d'une cellule du point : indice, distance, abscisse du projeté */
export function near(p: Path, g: Grid, px: number, py: number, max: number): { i: number; d: number; s: number }[] {
  const gx = Math.floor(px / g.cell), gy = Math.floor(py / g.cell);
  const seen = new Set<number>();
  const out: { i: number; d: number; s: number }[] = [];
  for (let ox = -1; ox <= 1; ox++) {
    for (let oy = -1; oy <= 1; oy++) {
      for (const i of g.cells.get(`${gx + ox}:${gy + oy}`) ?? []) {
        if (seen.has(i)) continue;
        seen.add(i);
        const r = toSegment(p, i, px, py);
        if (r.d <= max) out.push({ i, d: r.d, s: sAt(p, i, r.f) });
      }
    }
  }
  return out;
}

/** Distance (m) entre deux points, haversine */
export function distanceM(a: LatLon, b: LatLon): number {
  const h = Math.sin(((b[0] - a[0]) * RAD) / 2) ** 2 + Math.cos(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.sin(((b[1] - a[1]) * RAD) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
