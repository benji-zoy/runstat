import { BEST_DISTANCES, type Challenge, type Metric, progressOf, rank } from '../../engine/social/challenge';
import type { FriendCard } from '../../engine/social/card';
import { clock, km, num } from './format';
import { FFA_DISTANCE_LABELS } from './ffa';
import { parseDay } from './stats';

export const METRIC_LABELS: Record<string, string> = { km: 'Kilomètres', dplus: 'Dénivelé positif', hours: 'Heures de course', days: 'Jours courus' };
export const metricLabel = (m: Metric): string => (m.startsWith('best:') ? `Meilleur ${FFA_DISTANCE_LABELS[Number(m.slice(5))]?.toLowerCase() ?? km(Number(m.slice(5)) / 1000)}` : METRIC_LABELS[m]);
export const BEST_OPTIONS = BEST_DISTANCES.map((d) => ({ value: `best:${d}` as Metric, label: metricLabel(`best:${d}`) }));

/** Valeur lisible d'une progression (chrono pour « best: », sinon unité de la mesure) */
export function formatProgress(metric: Metric, v: number | null): string {
  if (v == null) return '–';
  if (metric.startsWith('best:')) return v > 0 ? clock(v) : 'pas de course';
  if (metric === 'km') return `${num(v, 1)} km`;
  if (metric === 'dplus') return `${num(v, 0)} m`;
  if (metric === 'hours') return `${num(v, 1)} h`;
  return `${num(v, 0)} j`;
}

export interface Standing {
  id: string;
  name: string;
  value: number | null;
  rank: number | null;
}

/** Classement d'un ensemble de personnes (moi compris) sur une fenêtre : la valeur vient de la carte de chacun */
export function standings(people: { id: string; name: string; card: FriendCard | null | undefined }[], metric: Metric, start: string, end: string): Standing[] {
  const ranked = rank(people.map((p) => ({ id: p.id, value: progressOf(p.card, metric, start, end) })), metric);
  const names = new Map(people.map((p) => [p.id, p.name]));
  return ranked.map((r) => ({ ...r, name: names.get(r.id)! }));
}

/** Défi réussi : objectif atteint dans la fenêtre (sans objectif, jamais « réussi » : rien à atteindre) */
export function succeeded(c: Pick<Challenge, 'metric' | 'start' | 'end' | 'target'>, card: FriendCard | null | undefined): boolean {
  if (!c.target || c.metric.startsWith('best:')) return false;
  const v = progressOf(card, c.metric, c.start, c.end);
  return v != null && v >= c.target;
}

/** Élément encouragé, dit à celui qui le reçoit (« ta course 10 km du 1 mai ») */
export function describeItem(item: string): string {
  const [kind, a, b] = item.split(':');
  const when = (d: string | undefined) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' }).format(parseDay(d)) : '');
  const dist = (d: string) => FFA_DISTANCE_LABELS[Number(d)] ?? km(Number(d) / 1000);
  switch (kind) {
    case 'race': return `ta course ${dist(a)} du ${when(b)}`;
    case 'effort': return `ton meilleur ${dist(a).toLowerCase()} du ${when(b)}`;
    case 'week': return `ta semaine du ${when(a)}`;
    case 'trace': return 'ta course partagée';
    default: return 'ton défi';
  }
}
