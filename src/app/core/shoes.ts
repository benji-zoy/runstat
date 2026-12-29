import { NO_SHOE, usesOf, type Shoe, type ShoeUse } from '../../engine/journal';
import { inferKind } from '../../engine/plan/match';
import { RUN_KIND } from './free-week';
import { HILL_NAME } from './qualities';
import type { Activity, Goal, PlanKind, PlannedSession } from './models';
import type { SessionType } from './science';

export type RunTypes = ReadonlyMap<string, SessionType>;

/** Usages d'une paire (plusieurs possibles) */
export const SHOE_USE_LABELS: Record<ShoeUse, string> = {
  daily: 'Tous les jours', recovery: 'Récupération', long: 'Sortie longue', speed: 'Vitesse', hills: 'Côte', race: 'Course', trail: 'Trail',
};
export const DEFAULT_LIMIT_KM = 700;
/** Une paire est « à remplacer » un peu avant sa limite */
export const WEAR_MARGIN_KM = 50;

/** Paire conseillée pour une séance ; `worn` : à remplacer, mais seule paire pour cet usage */
export interface ShoeHint {
  id: string;
  name: string;
  worn: boolean;
}

export interface ShoeWear {
  /** Kilomètres de départ compris */
  km: number;
  runs: number;
  runKm: number;
  /** Jour de la dernière sortie (AAAA-MM-JJ), '' si jamais portée */
  last: string;
  worn: boolean;
}

/** Usages cherchés pour une séance, dans l'ordre : le plus précis, puis le plus général */
const USES: Record<PlanKind, ShoeUse[]> = { easy: ['daily'], long: ['long', 'daily'], quality: ['speed'], race: ['race', 'speed'], strength: [], other: [] };
const RECOVERY = /récup|recovery/i;

function usesFor(kind: PlanKind, name: string, recovery = RECOVERY.test(name)): ShoeUse[] {
  if (kind === 'easy' && recovery) return ['recovery', 'daily'];
  if (kind === 'quality' && HILL_NAME.test(name)) return ['hills', 'speed'];
  return USES[kind];
}

/** Seule paire possible pour une sortie que personne n'a renseignée, depuis son ajout ; deux paires pour cet usage : on ne devine pas */
function defaultShoe(a: Pick<Activity, 'id' | 'date' | 'kind' | 'name'>, shoes: Shoe[], types: RunTypes): Shoe | undefined {
  const type = types.get(a.id) ?? 'easy';
  const day = a.date.slice(0, 10);
  const uses: ShoeUse[] = a.kind === 'trail' || type === 'trail' ? ['trail'] : usesFor(RUN_KIND[type], a.name ?? '', type === 'recovery');
  const usable = shoes.filter((s) => (!s.since || s.since <= day) && (!s.retired || (s.until ?? '') >= day));
  const pool = uses.map((u) => usable.filter((s) => usesOf(s).includes(u))).find((l) => l.length) ?? [];
  return pool.length === 1 && pool[0].since ? pool[0] : undefined;
}

/**
 * Paire d'une sortie : choisie à la main (« aucune » compris), sinon celle de la montre, sinon la seule possible (`types` donné) ;
 * un choix qui vise une paire supprimée ne compte plus.
 */
export function shoeOf(a: Pick<Activity, 'id' | 'date' | 'kind' | 'name' | 'journal' | 'gear'>, shoes: Shoe[], types?: RunTypes): Shoe | undefined {
  if (a.journal?.shoe === NO_SHOE) return undefined;
  const chosen = shoes.find((s) => s.id === a.journal?.shoe);
  if (chosen) return chosen;
  return a.gear ? shoes.find((s) => s.gear === a.gear) : types && defaultShoe(a, shoes, types);
}

export const isWorn = (km: number, limitKm: number): boolean => km >= limitKm - WEAR_MARGIN_KM;

/** Kilomètres et dernière sortie de chaque paire */
export function shoeWear(shoes: Shoe[], acts: Activity[], types?: RunTypes): Map<string, ShoeWear> {
  const out = new Map<string, ShoeWear>(shoes.map((s) => [s.id, { km: s.startKm ?? 0, runs: 0, runKm: 0, last: '', worn: false }]));
  for (const a of acts) {
    const w = out.get(shoeOf(a, shoes, types)?.id ?? '');
    if (!w) continue;
    w.runs++;
    w.runKm += a.distanceKm;
    w.km += a.distanceKm;
    if (a.date > w.last) w.last = a.date;
  }
  for (const s of shoes) out.get(s.id)!.worn = isWorn(out.get(s.id)!.km, s.limitKm);
  return out;
}

/** Paires reçues de la source (COROS, Strava) qu'aucune paire enregistrée ne reprend, la plus récente d'abord */
export function newGears(shoes: Shoe[], acts: Activity[]): { gear: string; runs: number; km: number }[] {
  const out = new Map<string, { gear: string; runs: number; km: number; last: string }>();
  for (const a of acts) {
    if (!a.gear || a.journal?.shoe === NO_SHOE || shoeOf(a, shoes) || shoes.some((s) => s.gear === a.gear)) continue;
    const g = out.get(a.gear) ?? { gear: a.gear, runs: 0, km: 0, last: '' };
    g.runs++;
    g.km += a.distanceKm;
    if (a.date > g.last) g.last = a.date;
    out.set(a.gear, g);
  }
  return [...out.values()].sort((a, b) => b.last.localeCompare(a.last)).map(({ last, ...g }) => g);
}

const TRAIL = /trail|sentier|montagne|chemin/i;

/**
 * Paire conseillée : premier usage de la séance pour lequel il y a une paire, la moins portée récemment d'abord. Une paire à
 * remplacer ne l'est plus, sauf s'il n'y en a pas d'autre. Trail d'après le nom de la séance, ou l'objectif trail du jour : jamais
 * une chaussure de route.
 */
export function recommendShoe(s: PlannedSession, shoes: Shoe[], acts: Activity[], goals: Pick<Goal, 'date' | 'kind'>[] = [], types?: RunTypes): ShoeHint | null {
  const uses = usesFor(s.kind ?? inferKind(s.name), s.name);
  if (!uses.length || !shoes.length) return null;
  const trail = TRAIL.test(s.name) || (uses[0] === 'race' && goals.some((g) => g.date === s.date && g.kind === 'trail'));
  const active = shoes.filter((x) => !x.retired);
  const pool = (trail ? (['trail'] as ShoeUse[]) : uses).map((u) => active.filter((x) => usesOf(x).includes(u))).find((l) => l.length);
  if (!pool) return null;
  const wear = shoeWear(shoes, acts, types);
  const [best] = pool.sort((a, b) => {
    const [x, y] = [wear.get(a.id)!, wear.get(b.id)!];
    return Number(x.worn) - Number(y.worn) || x.last.localeCompare(y.last) || x.km - y.km;
  });
  return { id: best.id, name: best.name, worn: wear.get(best.id)!.worn };
}
