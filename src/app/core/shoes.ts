import type { Shoe, ShoeUse } from '../../engine/journal';
import { inferKind } from '../../engine/plan/match';
import type { Activity, Goal, PlanKind, PlannedSession } from './models';

/** Usages d'une paire, dans l'ordre du formulaire : libellé et séances pour lesquelles elle est conseillée */
export const SHOE_USE_LABELS: Record<ShoeUse, { label: string; hint: string }> = {
  daily: { label: 'Tous les jours', hint: 'Footings et sorties longues' },
  speed: { label: 'Vitesse', hint: 'Seuil et fractionné' },
  race: { label: 'Course', hint: 'Courses' },
  trail: { label: 'Trail', hint: 'Chemins' },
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

/** Paire d'une sortie : choisie à la main, sinon celle de la montre ; un choix qui vise une paire supprimée ne compte plus */
export function shoeOf(a: Pick<Activity, 'journal' | 'gear'>, shoes: Shoe[]): Shoe | undefined {
  return shoes.find((s) => s.id === a.journal?.shoe) ?? (a.gear ? shoes.find((s) => s.gear === a.gear) : undefined);
}

export const isWorn = (km: number, limitKm: number): boolean => km >= limitKm - WEAR_MARGIN_KM;

/** Kilomètres et dernière sortie de chaque paire */
export function shoeWear(shoes: Shoe[], acts: Activity[]): Map<string, ShoeWear> {
  const out = new Map<string, ShoeWear>(shoes.map((s) => [s.id, { km: s.startKm ?? 0, runs: 0, runKm: 0, last: '', worn: false }]));
  for (const a of acts) {
    const w = out.get(shoeOf(a, shoes)?.id ?? '');
    if (!w) continue;
    w.runs++;
    w.runKm += a.distanceKm;
    w.km += a.distanceKm;
    if (a.date > w.last) w.last = a.date;
  }
  for (const s of shoes) out.get(s.id)!.worn = isWorn(out.get(s.id)!.km, s.limitKm);
  return out;
}

/** Paires reçues de COROS qu'aucune paire enregistrée ne reprend, la plus récente d'abord */
export function newGears(shoes: Shoe[], acts: Activity[]): { gear: string; runs: number; km: number }[] {
  const out = new Map<string, { gear: string; runs: number; km: number; last: string }>();
  for (const a of acts) {
    if (!a.gear || shoeOf(a, shoes) || shoes.some((s) => s.gear === a.gear)) continue;
    const g = out.get(a.gear) ?? { gear: a.gear, runs: 0, km: 0, last: '' };
    g.runs++;
    g.km += a.distanceKm;
    if (a.date > g.last) g.last = a.date;
    out.set(a.gear, g);
  }
  return [...out.values()].sort((a, b) => b.last.localeCompare(a.last)).map(({ last, ...g }) => g);
}

const USES: Record<PlanKind, ShoeUse[]> = { easy: ['daily'], long: ['daily'], quality: ['speed'], race: ['race', 'speed'], strength: [], other: [] };
const TRAIL = /trail|sentier|montagne|chemin/i;

/**
 * Paire conseillée : premier usage de la séance pour lequel il y a une paire, la moins portée récemment d'abord. Une paire à
 * remplacer ne l'est plus, sauf s'il n'y en a pas d'autre. Trail d'après le nom de la séance, ou l'objectif trail du jour : jamais
 * une chaussure de route.
 */
export function recommendShoe(s: PlannedSession, shoes: Shoe[], acts: Activity[], goals: Pick<Goal, 'date' | 'kind'>[] = []): ShoeHint | null {
  const uses = USES[s.kind ?? inferKind(s.name)];
  if (!uses.length || !shoes.length) return null;
  const trail = TRAIL.test(s.name) || (uses[0] === 'race' && goals.some((g) => g.date === s.date && g.kind === 'trail'));
  const active = shoes.filter((x) => !x.retired);
  const pool = (trail ? (['trail'] as ShoeUse[]) : uses).map((u) => active.filter((x) => x.use === u)).find((l) => l.length);
  if (!pool) return null;
  const wear = shoeWear(shoes, acts);
  const [best] = pool.sort((a, b) => {
    const [x, y] = [wear.get(a.id)!, wear.get(b.id)!];
    return Number(x.worn) - Number(y.worn) || x.last.localeCompare(y.last) || x.km - y.km;
  });
  return { id: best.id, name: best.name, worn: wear.get(best.id)!.worn };
}
