// Tours de piste dans une sortie quelconque, d'après sa trace simplifiée (un point tous les 40 m, routes.json).
// Une piste n'a pas de longueur imposée (400 m, 330 m, 200 m couverte…) : on cherche des boucles fermées qui se suivent,
// de même longueur à ± 20 %, entre 150 et 450 m (piste couverte de 200 m à piste de 400 m), dans une zone ramassée. C'est la longueur identique d'un tour à l'autre qui
// distingue une piste d'un tour de parc.

import { decodePolyline } from './polyline';

export interface TrackLaps {
  /** Nombre de tours de la plus longue suite */
  laps: number;
  /** Longueur médiane d'un tour (m) */
  lapM: number;
}

const MIN_LAP = 150;
const MAX_LAP = 450;
/** Écart toléré entre le point de départ d'un tour et celui du suivant (points tous les 40 m + bruit GPS) */
const CLOSE_M = 30;
/** Plus grande dimension de la zone parcourue par la suite de tours */
const MAX_SPAN = 260;
const SIMILAR = 0.2;
/** Rondeur d'un tour (4πA / P²) : ≈ 0,8 pour une piste, ≈ 0 pour un aller-retour (répétitions en côte) */
const MIN_ROUNDNESS = 0.3;
export const MIN_TRACK_LAPS = 3;

/** Plus longue suite de tours de piste, ou null s'il n'y en a pas trois */
export function trackLaps(polyline: string): TrackLaps | null {
  const pts = decodePolyline(polyline);
  if (pts.length < 12) return null;
  // Repère local en mètres
  const lat0 = (pts[0][0] * Math.PI) / 180;
  const xy = pts.map(([la, lo]) => [lo * 111_320 * Math.cos(lat0), la * 110_540] as const);
  const cum = [0];
  for (let i = 1; i < xy.length; i++) cum.push(cum[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
  const d = (i: number, j: number) => Math.hypot(xy[i][0] - xy[j][0], xy[i][1] - xy[j][1]);

  /** Fin du tour qui part de i : le point le plus proche de i parmi ceux qui ferment une boucle de longueur plausible */
  const lapFrom = (i: number): number | null => {
    let best: number | null = null;
    for (let j = i + 3; j < xy.length && cum[j] - cum[i] <= MAX_LAP; j++) {
      if (cum[j] - cum[i] < MIN_LAP) continue;
      const dist = d(i, j);
      if (dist <= CLOSE_M && (best === null || dist < d(i, best))) best = j;
      else if (best !== null && dist > CLOSE_M) break;
    }
    return best;
  };

  let bestRun: number[] = [];
  for (let start = 0; start < xy.length; start++) {
    const lens: number[] = [];
    let minX = xy[start][0], maxX = minX, minY = xy[start][1], maxY = minY;
    let i = start;
    let sense = 0;
    for (;;) {
      const j = lapFrom(i);
      if (j === null) break;
      const len = cum[j] - cum[i];
      const area = signedArea(xy, i, j);
      if ((4 * Math.PI * Math.abs(area)) / (len * len) < MIN_ROUNDNESS) break;
      // Tous les tours dans le même sens
      if (lens.length && Math.sign(area) !== sense) break;
      sense = Math.sign(area);
      const ref = lens.length ? median(lens) : len;
      if (Math.abs(len - ref) > SIMILAR * ref) break;
      let ok = true;
      let [a, b, c, e] = [minX, maxX, minY, maxY];
      for (let k = i; k <= j; k++) {
        a = Math.min(a, xy[k][0]); b = Math.max(b, xy[k][0]);
        c = Math.min(c, xy[k][1]); e = Math.max(e, xy[k][1]);
        if (Math.max(b - a, e - c) > MAX_SPAN) { ok = false; break; }
      }
      if (!ok) break;
      [minX, maxX, minY, maxY] = [a, b, c, e];
      lens.push(len);
      i = j;
    }
    if (lens.length > bestRun.length) bestRun = lens;
    // Une suite trouvée : on repart après elle plutôt que de recompter ses propres tours
    if (lens.length >= MIN_TRACK_LAPS) start = Math.max(start, i - 1);
  }
  return bestRun.length >= MIN_TRACK_LAPS ? { laps: bestRun.length, lapM: Math.round(median(bestRun)) } : null;
}

/** Aire signée (formule du lacet) de la boucle formée par les points i à j */
function signedArea(xy: readonly (readonly [number, number])[], i: number, j: number): number {
  let s = 0;
  for (let k = i; k < j; k++) s += xy[k][0] * xy[k + 1][1] - xy[k + 1][0] * xy[k][1];
  s += xy[j][0] * xy[i][1] - xy[i][0] * xy[j][1];
  return s / 2;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
