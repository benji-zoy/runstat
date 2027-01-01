// Mes parcours : sorties qui suivent le même parcours dans le même sens (engine/compare/course.ts), et ce que vaut chaque
// passage une fois la météo, le dénivelé et le cardio mis de côté. Jamais un nom de lieu ni de sortie.
import { distanceTolerance, sameCourse, type CourseTrack } from '../../engine/compare/course';
import { ConditionsReport, median } from './conditions';
import { Activity } from './models';
import { decodePolyline } from './polyline';
import { SessionType, theilSen } from './science';
import { parseDay } from './stats';

/** En dessous, ce n'est pas une habitude : pas de parcours */
export const MIN_PASSES = 3;
/** Passages comparables et étendue (jours) nécessaires pour parler de tendance */
export const MIN_TREND_PASSES = 6;
const MIN_TREND_DAYS = 42;
/** Variation d'allure en dessous de laquelle on ne conclut jamais (%) */
const MIN_CHANGE_PCT = 2;

export interface MyCourse {
  /** Identifiant de la sortie la plus ancienne, qui sert aussi de tracé de référence */
  id: string;
  route: [number, number][];
  distanceKm: number;
  elevGain: number | null;
  /** Du plus ancien au plus récent */
  passes: Activity[];
}

const byTime = (a: Activity, b: Activity) =>
  a.date.localeCompare(b.date) || (a.start ?? 0) - (b.start ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Regroupe les sorties par parcours, de la plus ancienne à la plus récente : chacune rejoint le parcours dont la *première*
 * sortie lui ressemble le plus, sinon en ouvre un. Toujours comparée à cette première sortie, jamais à la dernière
 * arrivée : pas de dérive de proche en proche. Générateur : rend la main après chaque sortie (voir MyCoursesService).
 */
export function* groupCourses(acts: readonly Activity[], routes: Record<string, string>): Generator<void, MyCourse[]> {
  const groups: { ref: CourseTrack; passes: Activity[] }[] = [];
  for (const a of [...acts].sort(byTime)) {
    if (a.kind === 'indoor' || !routes[a.id] || !(a.distanceKm > 0)) continue;
    const track: CourseTrack = { id: a.id, distanceKm: a.distanceKm, route: decodePolyline(routes[a.id]) };
    if (track.route.length < 2) continue;
    let best: { passes: Activity[] } | null = null;
    let bestMean = Infinity;
    for (const g of groups) {
      const longest = Math.max(g.ref.distanceKm, a.distanceKm);
      if (Math.abs(g.ref.distanceKm - a.distanceKm) > distanceTolerance(longest) * longest) continue;
      const mean = sameCourse(g.ref, track);
      if (mean !== null && mean < bestMean) (best = g), (bestMean = mean);
    }
    if (best) best.passes.push(a);
    else groups.push({ ref: track, passes: [a] });
    yield;
  }
  return groups
    .filter((g) => g.passes.length >= MIN_PASSES)
    .map(({ ref, passes }) => {
      const gains = passes.map((p) => p.elevGain).filter((x): x is number => x != null);
      return { id: ref.id, route: ref.route, distanceKm: median(passes.map((p) => p.distanceKm)), elevGain: gains.length ? median(gains) : null, passes };
    })
    .sort((a, b) => b.passes.length - a.passes.length || byTime(b.passes.at(-1)!, a.passes.at(-1)!));
}

/** Parcours d'une sortie et rang de ce passage (1 = le premier) */
export function passOf(courses: readonly MyCourse[], id: string): { course: MyCourse; rank: number } | null {
  for (const course of courses) {
    const i = course.passes.findIndex((p) => p.id === id);
    if (i >= 0) return { course, rank: i + 1 };
  }
  return null;
}

/** Nom d'un parcours : cherché sur toutes ses sorties, il survit à un passage plus ancien ajouté après coup */
export const courseName = (c: MyCourse, names: Record<string, string> | undefined): string | null =>
  c.passes.map((p) => names?.[p.id]).find(Boolean) ?? null;

/** Passage à l'allure la plus rapide (la distance mesurée varie d'un passage à l'autre : le temps seul tromperait) */
export const bestPass = (c: MyCourse): Activity =>
  c.passes.reduce((best, p) => (p.durationSec / p.distanceKm < best.durationSec / best.distanceKm ? p : best));

export interface CourseTrend {
  /** FC commune à laquelle les allures sont ramenées (médiane des passages comparables) */
  hr: number | null;
  /** Passages comparables : allure (s/km) en conditions standard, ramenée à `hr` */
  points: { activity: Activity; pace: number }[];
  /** Droite de tendance aux deux extrémités (s/km) ; null sans assez de passages comparables */
  line: [number, number] | null;
  /** « flat » : pas d'évolution qui dépasse la variation d'un jour à l'autre */
  verdict: 'faster' | 'slower' | 'flat' | null;
  /** Sorties d'endurance avec cardio écartées faute de météo */
  noWeather: number;
}

/**
 * Tendance à conditions égales : seulement les sorties d'endurance (ou trail) avec cardio et météo, sur leur allure en
 * conditions standard (core/conditions.ts) ramenée à la même FC. C'est l'inverse de l'efficacité (vitesse ajustée / FC) dite en
 * min/km : un footing plus lent parce que plus tranquille ne compte pas comme une baisse de forme.
 */
export function courseTrend(passes: readonly Activity[], types: Map<string, SessionType>, conditions: (a: Activity) => ConditionsReport | null): CourseTrend {
  const steady = passes.filter((a) => a.avgHr && ['easy', 'long', 'recovery', 'trail'].includes(types.get(a.id) ?? ''));
  const known = steady.flatMap((activity) => {
    const report = activity.weather ? conditions(activity) : null;
    return report ? [{ activity, pace: report.standardPace }] : [];
  });
  const noWeather = steady.filter((a) => !a.weather).length;
  if (!known.length) return { hr: null, points: [], line: null, verdict: null, noWeather };
  const hr = Math.round(median(known.map((p) => p.activity.avgHr!)));
  const points = known.map((p) => ({ ...p, pace: (p.pace * p.activity.avgHr!) / hr }));
  const xs = points.map((p) => parseDay(p.activity.date).getTime() / 86_400_000);
  const span = xs.at(-1)! - xs[0];
  if (points.length < MIN_TREND_PASSES || span < MIN_TREND_DAYS) return { hr, points, line: null, verdict: null, noWeather };
  const slope = theilSen(points.map((p, i) => ({ x: xs[i], y: p.pace })));
  const start = median(points.map((p, i) => p.pace - slope * (xs[i] - xs[0])));
  const change = slope * span;
  // Écart-type robuste autour de la droite → deux erreurs types de la variation totale (pente d'une régression régulière)
  const noise = 1.4826 * median(points.map((p, i) => Math.abs(p.pace - start - slope * (xs[i] - xs[0]))));
  const limit = Math.max((MIN_CHANGE_PCT / 100) * start, 2 * noise * Math.sqrt(12 / points.length));
  return { hr, points, line: [start, start + change], verdict: Math.abs(change) < limit ? 'flat' : change < 0 ? 'faster' : 'slower', noWeather };
}
