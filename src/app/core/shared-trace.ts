import type { Activity, Goal } from './models';
import { goalResult } from './goals';

/** Ce qui fait d'une sortie une course déclarée : le nom de l'épreuve et le temps officiel, s'ils sont connus */
export interface DeclaredRace {
  event: string;
  officialSec: number | null;
}

/**
 * Course déclarée par la personne : classement saisi (même « à compléter ») ou sortie d'un objectif passé. Une sortie classée
 * course par son seul nom (« Corrida 2026 ») ou marquée « course » dans Strava ne l'est pas : seul ce que la personne a dit
 * ouvre le partage du tracé avec les amis.
 */
export function declaredRace(a: Activity, goals: Goal[], acts: Activity[]): DeclaredRace | null {
  // Type corrigé à la main : ce n'était pas une course
  if (a.journal?.type && a.journal.type !== 'race') return null;
  if (a.result) return { event: a.result.event || a.name, officialSec: a.result.officialSec ?? null };
  for (const g of goals) {
    if (goalResult(g, acts)?.id === a.id) return { event: g.name, officialSec: g.debrief?.chipSec ?? null };
  }
  return null;
}

/** Identifiant d'un tracé sur le serveur : empreinte de l'identifiant de la sortie, jamais l'identifiant lui-même */
export async function traceIdOf(activityId: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`runstat-trace|${activityId}`)));
  return 't' + [...bytes.slice(0, 10)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
