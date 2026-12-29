import type { PlanKind } from '../../engine/plan/plan';
import { km } from './format';
import type { Activity } from './models';
import type { SessionType } from './science';
import { addDays, isoDay, parseDay, startOfWeek, summarize } from './stats';

/** Courir sans plan : la semaine en cours face à ses habitudes, et une idée pour aujourd'hui. Rien n'y est prévu ni manqué. */

export const RUN_KIND: Record<SessionType, PlanKind> = { race: 'race', interval: 'quality', tempo: 'quality', long: 'long', trail: 'long', recovery: 'easy', easy: 'easy' };

const upTo = (acts: Activity[], from: Date, to: Date) => acts.filter((a) => a.date.slice(0, 10) >= isoDay(from) && a.date.slice(0, 10) <= isoDay(to));

export interface FreeWeek {
  monday: Date;
  runs: Activity[];
  km: number;
  /** Moyenne des 4 semaines précédentes ; null sans sortie sur cette période */
  avgKm: number | null;
}

export function freeWeek(acts: Activity[], today: Date): FreeWeek {
  const monday = startOfWeek(today);
  const runs = upTo(acts, monday, today);
  const before = summarize(upTo(acts, addDays(monday, -28), addDays(monday, -1)));
  return { monday, runs, km: summarize(runs).km, avgKm: before.count ? before.km / 4 : null };
}

/** « 12 km de moins que ta moyenne » : dit seulement une fois la semaine finie */
export function weekTitleFree(w: FreeWeek): string {
  if (w.avgKm === null) return `${w.runs.length} sortie${w.runs.length > 1 ? 's' : ''} cette semaine`;
  const diff = w.km - w.avgKm;
  if (Math.abs(diff) <= w.avgKm * 0.1) return 'Une semaine comme d’habitude';
  return diff > 0 ? 'Plus que d’habitude' : 'Semaine plus légère';
}

/** Idée du jour, jamais une séance prévue : souffler après une séance dure ou longue, sinon l'habitude */
export function dayIdea(acts: Activity[], types: Map<string, SessionType>, today: Date, tired: boolean): string {
  const iso = isoDay(today);
  const past = acts.filter((a) => a.date.slice(0, 10) < iso);
  const last = past.at(-1);
  if (!last) return 'Cours à l’envie : ta sortie apparaîtra ici.';
  const days = Math.round((parseDay(iso).getTime() - parseDay(last.date.slice(0, 10)).getTime()) / 86_400_000);
  const kind = RUN_KIND[types.get(last.id) ?? 'easy'];
  if (tired) return 'Une idée : repos, ou un footing très facile.';
  if (days === 1 && kind !== 'easy') return `Une idée : repos ou footing facile, après ${{ race: 'ta course', quality: 'ta séance', long: 'ta sortie longue' }[kind as 'race' | 'quality' | 'long']} d’hier.`;
  const easy = past.slice(-30).filter((a) => RUN_KIND[types.get(a.id) ?? 'easy'] === 'easy').map((a) => a.distanceKm).sort((a, b) => a - b);
  return easy.length >= 5 ? `Une idée : un footing comme d’habitude, autour de ${km(Math.round(easy[easy.length >> 1]))}.` : 'Cours à l’envie : ta sortie apparaîtra ici.';
}
