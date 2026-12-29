// Défis entre amis et encouragements : validation (serveur et client) et progression, calculées par chaque client depuis les
// cartes d'ami (volume par jour sur 90 jours, meilleures courses) : le serveur ne garde que la définition d'un défi et ses
// participants, jamais un résultat. Un défi dure 90 jours au plus (la fenêtre des cartes).
import type { FriendCard } from './card.ts';

export const MAX_CHALLENGE_DAYS = 90;
/** Défis en cours ou récents lancés par un même compte */
export const MAX_CHALLENGES_OWNED = 10;
export const MAX_REACTIONS = 600;

export const METRICS = ['km', 'dplus', 'hours', 'days'] as const;
export type SumMetric = (typeof METRICS)[number];
/** Distances d'un défi « meilleur chrono » (barème FFA route) */
export const BEST_DISTANCES = [5000, 10000, 15000, 20000, 21097, 42195] as const;
export type Metric = SumMetric | `best:${number}`;

export interface ChallengeInput {
  title: string;
  metric: Metric;
  start: string;
  end: string;
  /** Objectif à atteindre pour « réussir » le défi (facultatif ; sans objet pour un meilleur chrono) */
  target?: number;
  /** Défi pour soi seul : jamais montré aux amis, personne ne peut le rejoindre */
  solo?: boolean;
  /** « Tous ensemble » : `target` est un total à atteindre à plusieurs, sans classement (absent des anciens défis) */
  together?: boolean;
}
export interface Challenge extends ChallengeInput {
  id: string;
  owner: string;
  /** Participants : le créateur et les amis qui ont rejoint */
  members: string[];
  createdAt: string;
}

/** Encouragements : quatre réactions fixes, une par personne et par élément */
export const REACTIONS = ['heart', 'flame', 'bolt', 'trophy'] as const;
export type Reaction = (typeof REACTIONS)[number];
export const REACTION_LABELS: Record<Reaction, string> = { heart: 'J’aime', flame: 'En feu', bolt: 'Bravo', trophy: 'Champion' };
/** Élément encouragé : « race:10000:2026-05-01 », « effort:5000:2026-06-01 », « trace:<id> », « week:2026-11-24 », « challenge:<id> » */
export const ITEM = /^(race|effort|trace|week|challenge):[A-Za-z0-9:_-]{1,48}$/;

export class InvalidChallenge extends Error {}
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const fail = (path: string): never => {
  throw new InvalidChallenge(`défi : ${path} invalide`);
};
const dayMs = (d: string) => Date.parse(`${d}T00:00:00Z`);

export function isMetric(m: unknown): m is Metric {
  return typeof m === 'string' && ((METRICS as readonly string[]).includes(m) || (m.startsWith('best:') && (BEST_DISTANCES as readonly number[]).includes(Number(m.slice(5)))));
}

/** Copie stricte d'un défi à créer ; lève InvalidChallenge */
export function validateChallenge(input: unknown): ChallengeInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return fail('corps');
  const o = input as Record<string, unknown>;
  // eslint-disable-next-line no-control-regex
  const title = typeof o['title'] === 'string' ? o['title'].replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  if (!title || title.length > 60) fail('titre');
  if (!isMetric(o['metric'])) fail('mesure');
  const start = o['start'], end = o['end'];
  if (typeof start !== 'string' || !DAY.test(start) || Number.isNaN(dayMs(start))) fail('début');
  if (typeof end !== 'string' || !DAY.test(end) || Number.isNaN(dayMs(end))) fail('fin');
  const span = (dayMs(end as string) - dayMs(start as string)) / 86_400_000;
  if (span < 0 || span + 1 > MAX_CHALLENGE_DAYS) throw new InvalidChallenge(`défi : ${MAX_CHALLENGE_DAYS} jours au plus`);
  const out: ChallengeInput = { title, metric: o['metric'] as Metric, start: start as string, end: end as string };
  if (o['solo'] != null) {
    if (typeof o['solo'] !== 'boolean') fail('solo');
    if (o['solo']) out.solo = true;
  }
  if (o['target'] != null) {
    const t = o['target'];
    if (typeof t !== 'number' || !Number.isFinite(t) || t <= 0 || t > 100_000) fail('objectif');
    if ((o['metric'] as string).startsWith('best:')) fail('objectif (sans objet pour un chrono)');
    out.target = Math.round((t as number) * 10) / 10;
  }
  if (o['together'] != null) {
    if (typeof o['together'] !== 'boolean') fail('tous ensemble');
    if (o['together']) {
      if (out.solo) fail('tous ensemble (pas pour toi seul)');
      if (!out.target) throw new InvalidChallenge('défi : un total à atteindre est nécessaire pour un défi tous ensemble');
      out.together = true;
    }
  }
  return out;
}

/**
 * Progression d'une personne dans une fenêtre de jours [start, end], depuis sa carte : kilomètres, dénivelé, heures, jours
 * courus, ou meilleur chrono (secondes, plus petit = mieux) d'une course de la distance dans la fenêtre. Null : la carte ne
 * montre pas ce qu'il faut (volume ou records non partagés).
 */
export function progressOf(card: FriendCard | null | undefined, metric: Metric, start: string, end: string): number | null {
  if (!card) return null;
  if (metric.startsWith('best:')) {
    if (!card.records) return null;
    const dist = Number(metric.slice(5));
    const times = card.records.races.filter((r) => r.distM === dist && r.date >= start && r.date <= end).map((r) => r.sec);
    return times.length ? Math.min(...times) : 0;
  }
  if (!card.volume) return null;
  const days = card.volume.days.filter((d) => d.d >= start && d.d <= end);
  switch (metric) {
    case 'km': return days.reduce((s, d) => s + d.km, 0);
    case 'dplus': return days.reduce((s, d) => s + d.dplus, 0);
    case 'hours': return days.reduce((s, d) => s + d.min, 0) / 60;
    default: return days.filter((d) => d.runs > 0).length;
  }
}

export interface Ranked {
  id: string;
  /** Valeur (null : ne partage pas ce qu'il faut ; 0 en chrono : pas de course dans la fenêtre) */
  value: number | null;
  rank: number | null;
}

/** Classement : plus grand = mieux (plus petit pour un chrono), à égalité même rang ; sans valeur, pas de rang */
export function rank(entries: { id: string; value: number | null }[], metric: Metric): Ranked[] {
  const best = metric.startsWith('best:');
  const ok = (v: number | null): v is number => v != null && (best ? v > 0 : true);
  const sorted = entries.filter((e) => ok(e.value)).sort((a, b) => (best ? a.value! - b.value! : b.value! - a.value!));
  return entries
    .map((e) => ({ id: e.id, value: e.value, rank: ok(e.value) ? sorted.findIndex((s) => s.value === e.value) + 1 : null }))
    .sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9));
}

/** Premier et dernier jour du mois de `today` (AAAA-MM-JJ) */
export function monthWindow(today: Date): { start: string; end: string } {
  const y = today.getFullYear(), m = today.getMonth();
  const pad = (n: number) => String(n).padStart(2, '0');
  const last = new Date(y, m + 1, 0).getDate();
  return { start: `${y}-${pad(m + 1)}-01`, end: `${y}-${pad(m + 1)}-${pad(last)}` };
}
