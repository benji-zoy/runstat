import { distanceTolerance, findSameCourse, type CourseMatch, type CourseTrack } from '../../engine/compare/course';
import type { SharedTrace } from '../../engine/social/trace';
import type { Activity } from './models';
import { decodePolyline } from './polyline';

/** Tracé d'un ami (chronologie à 10 m) ramené à un point tous les 40 m, comme routes.json */
export function traceCourse(id: string, t: Pick<SharedTrace, 'distanceKm' | 'timeline'>): CourseTrack {
  return { id, distanceKm: t.distanceKm, route: t.timeline.filter((_, i) => i % 4 === 0).map((p) => [p[2], p[3]] as [number, number]) };
}

/**
 * Mes sorties qui suivent le parcours d'un tracé d'ami (même parcours, ou portions communes), toutes dates, triées par
 * ressemblance. Préfiltre sur la distance et le lieu de départ avant de décoder les tracés (routes.json).
 */
export function myRunsOnCourse(ref: CourseTrack, acts: Activity[], routes: Record<string, string>, portions = false): { activity: Activity; match: CourseMatch }[] {
  if (ref.route.length < 2) return [];
  const start = ref.route[0];
  const cos = Math.cos((start[0] * Math.PI) / 180);
  const candidates: CourseTrack[] = [];
  const byId = new Map<string, Activity>();
  for (const b of acts) {
    const poly = routes[b.id];
    if (!poly || b.lat == null || b.lon == null) continue;
    const longest = Math.max(ref.distanceKm, b.distanceKm);
    const closeDistance = Math.abs(b.distanceKm - ref.distanceKm) <= distanceTolerance(longest) * longest;
    const apart = Math.hypot(b.lat - start[0], (b.lon - start[1]) * cos) * 111;
    if (portions ? apart > ref.distanceKm + b.distanceKm : !closeDistance || apart > 30) continue;
    candidates.push({ id: b.id, distanceKm: b.distanceKm, route: decodePolyline(poly) });
    byId.set(b.id, b);
  }
  return findSameCourse(ref, candidates, { portions }).map((m) => ({ activity: byId.get(m.id)!, match: m }));
}
