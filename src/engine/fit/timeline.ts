// Chronologie compacte d'une sortie : un point tous les 10 m, [distance m, temps s, lat, lon, altitude m, FC].
// Produite par analyse() (fit/analyse.ts) depuis les enregistrements seconde par seconde, cachée à part dans
// fit-derived/<clé>.timeline.json.gz (pipeline/build-fit.ts), copiée dans la zone snapshot timelines/<clé>.json.gz par
// writeSnapshot (snapshot/build.ts). Sert à comparer des tracés (compare/) : ≈ 40 Ko gz pour un marathon.

/** [distance m, temps s (chronomètre), latitude, longitude, altitude lissée m, FC] */
export type TimelinePoint = [number, number, number | null, number | null, number | null, number | null];

/** Pas de la chronologie, en mètres */
export const TIMELINE_STEP = 10;

export interface TimelineInput {
  dist: number[];
  time: number[];
  lat: (number | null)[];
  lon: (number | null)[];
  /** Altitude lissée, ou null sans altimètre */
  alt: number[] | null;
  hr: (number | null)[];
}

/** Valeurs absentes comblées par interpolation (selon la distance) entre les deux voisins connus, prolongées aux bords */
function fillGaps(values: (number | null)[], dist: number[]): (number | null)[] {
  const out = values.slice();
  let prev = -1;
  for (let k = 0; k <= out.length; k++) {
    if (k < out.length && out[k] == null) continue;
    if (k - prev > 1) {
      const a = prev >= 0 ? out[prev] : null;
      const b = k < out.length ? out[k] : null;
      for (let q = prev + 1; q < k; q++) {
        if (a != null && b != null) {
          const span = dist[k] - dist[prev];
          out[q] = span > 0 ? a + ((b - a) * (dist[q] - dist[prev])) / span : a;
        } else out[q] = a ?? b;
      }
    }
    prev = k;
  }
  return out;
}

const round = (v: number | null, f: number) => (v == null ? null : Math.round(v * f) / f);

/**
 * Rééchantillonnage tous les 10 m par interpolation linéaire. Null sans GPS (moins de la moitié des points positionnés) :
 * une sortie sur tapis ne se compare pas sur une carte.
 */
export function buildTimeline({ dist, time, lat, lon, alt, hr }: TimelineInput): TimelinePoint[] | null {
  const n = dist.length;
  if (n < 2 || lat.filter((v) => v != null).length < n / 2) return null;
  const la = fillGaps(lat, dist), lo = fillGaps(lon, dist), h = fillGaps(hr, dist);
  const out: TimelinePoint[] = [];
  const total = dist[n - 1];
  let k = 1;
  for (let d = 0; d <= total; d += TIMELINE_STEP) {
    while (k < n - 1 && dist[k] < d) k++;
    const span = dist[k] - dist[k - 1];
    const f = span > 0 ? Math.max(0, Math.min(1, (d - dist[k - 1]) / span)) : 1;
    const at = (v: (number | null)[]) => {
      const a = v[k - 1], b = v[k];
      return a == null || b == null ? (a ?? b) : a + (b - a) * f;
    };
    out.push([
      d,
      round(time[k - 1] + (time[k] - time[k - 1]) * f, 10)!,
      round(at(la), 1e5),
      round(at(lo), 1e5),
      alt ? round(at(alt), 10) : null,
      round(at(h), 1),
    ]);
  }
  // Dernier point exact (arrivée), sauf s'il tombe déjà sur la grille
  const last = out.at(-1)!;
  if (total - last[0] >= 1) {
    out.push([Math.round(total), round(time[n - 1], 10)!, round(la[n - 1], 1e5), round(lo[n - 1], 1e5), alt ? round(alt[n - 1], 10) : null, round(h[n - 1], 1)]);
  }
  return out.length >= 2 ? out : null;
}
