import { kindOf } from '../../engine/plan/match';
import type { Pain, Pause } from '../../engine/journal';
import { daysBetween } from './freshness';
import type { Activity, Cycle, PlannedSession } from './models';
import { cycleLastDay } from './plan';
import { addDays, isoDay, parseDay } from './stats';

/**
 * Blessure, coupure et reprise (data-raw/pause.json) : fonctions pures. Une blessure en cours met tout en pause ; une coupure est
 * une réponse à « N jours sans courir », déjà terminée, qui ne change que la reprise.
 */

/** Jours sans courir à partir desquels on pose la question, et à partir desquels on reprend en douceur */
export const STOP_DAYS = 14;
/** Durée (min) d'un footing de reprise */
export const COMEBACK_MIN = 30;
/** La reprise douce dure la moitié de l'arrêt, deux semaines au plus */
const COMEBACK_DAYS = 14;

const gap = (from: string, to: string) => daysBetween(parseDay(from), parseDay(to));
const runDays = (acts: Activity[], iso: string) => acts.map((a) => a.date.slice(0, 10)).filter((d) => d <= iso);

export const activePause = (pauses: readonly Pause[]): Pause | null => pauses.find((p) => !p.until) ?? null;
export const injuriesOf = (pauses: readonly Pause[]): Pause[] => pauses.filter((p) => p.kind === 'injury');

/** Jours depuis la dernière sortie, si l'arrêt n'a pas encore été expliqué ; null sinon */
export function unexplainedStop(acts: Activity[], pauses: readonly Pause[], today: Date): number | null {
  const iso = isoDay(today);
  const last = runDays(acts, iso).at(-1);
  if (!last || activePause(pauses)) return null;
  const since = [last, ...pauses.map((p) => p.until!)].sort().at(-1)!;
  return gap(since, iso) >= STOP_DAYS ? gap(last, iso) : null;
}

/** Reprise en cours : longueur de l'arrêt qui finit (ou n'est pas fini) ; null une fois la reprise douce passée */
export function comeback(acts: Activity[], pauses: readonly Pause[], today: Date): { days: number } | null {
  const iso = isoDay(today);
  const runs = runDays(acts, iso);
  const last = runs.at(-1);
  if (last && gap(last, iso) >= STOP_DAYS) return { days: gap(last, iso) };
  const stops = injuriesOf(pauses).filter((p) => p.until).map((p) => ({ end: p.until!, days: gap(p.since, p.until!) + 1 }));
  for (let k = runs.length - 1; k > 0 && gap(runs[k], iso) <= COMEBACK_DAYS; k--) {
    const days = gap(runs[k - 1], runs[k]);
    if (days >= STOP_DAYS) stops.push({ end: runs[k], days });
  }
  const live = stops.filter((s) => gap(s.end, iso) <= Math.min(COMEBACK_DAYS, Math.ceil(s.days / 2))).sort((a, b) => b.days - a.days)[0];
  return live ? { days: live.days } : null;
}

/** Arrêt déclaré aujourd'hui : il remonte au lendemain de la dernière sortie (ou de la pause d'avant) ; une coupure est déjà finie */
export function declare(pauses: readonly Pause[], acts: Activity[], today: Date, kind: Pause['kind'], zone?: Pain): Pause[] {
  const iso = isoDay(today);
  const before = [runDays(acts, iso).at(-1), pauses.at(-1)?.until].filter((d): d is string => !!d).sort().at(-1);
  const next = before ? isoDay(addDays(parseDay(before), 1)) : iso;
  const since = next < iso ? next : iso;
  const past = pauses.filter((p) => p.until && p.until < since);
  return [...past, { kind, since, ...(kind === 'break' ? { until: isoDay(addDays(today, -1)) } : {}), ...(zone ? { zone } : {}) }];
}

/** « Je reprends » : la pause s'est finie hier ; commencée aujourd'hui, elle disparaît */
export function resume(pauses: readonly Pause[], today: Date): Pause[] {
  const until = isoDay(addDays(today, -1));
  return pauses.flatMap((p) => (p.until ? [p] : p.since <= until ? [{ ...p, until }] : []));
}

/** Cycle « Reprendre » en cours : il passe avant le plan de course */
export const restartCycle = (cycles: readonly Cycle[], today: string): Cycle | null =>
  cycles.find((c) => c.focus === 'restart' && c.start <= today && cycleLastDay(c) >= today) ?? null;

/** Séance remplacée pendant la reprise : ni séance dure, ni sortie de plus de 30 min ; null si elle convient telle quelle (course comprise) */
export function softened(p: PlannedSession): PlannedSession | null {
  const kind = kindOf(p);
  const hard = kind === 'quality' || kind === 'long';
  if (!hard && !(kind === 'easy' && (p.durationSec ?? 0) > COMEBACK_MIN * 60)) return null;
  const { steps, phase, ...rest } = p;
  return { ...rest, name: 'Footing facile', kind: 'easy', durationSec: COMEBACK_MIN * 60, distanceKm: null, load: 0 };
}
