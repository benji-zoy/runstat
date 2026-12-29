import type { IconName } from '../ui/icon';
import type { ConditionsReport } from './conditions';
import type { RaceDebrief } from './debrief';
import { clock, num, pace } from './format';
import { Goal } from './models';
import { PlanReview } from './plan-review';
import { RaceReview } from './run-review';

export interface ResultPoint {
  icon: IconName;
  tone: 'good' | 'info' | 'fix';
  text: string;
  detail: string;
}

export interface RaceResultView {
  /** « Record battu » : seulement face à un vrai temps précédent */
  record: boolean;
  /** Ce qui a été accompli, en une phrase */
  won: string;
  stats: { value: string; label: string; good?: boolean }[];
  points: ResultPoint[];
  goal: { title: string; text: string; gap: string | null };
}

export interface RaceResultInput {
  goal: Goal;
  debrief: Pick<RaceDebrief, 'official' | 'predictedGap' | 'previousBest' | 'halves' | 'activity'>;
  review: Pick<RaceReview, 'record' | 'keep' | 'fix'> | null;
  prep: Pick<PlanReview, 'pct' | 'due' | 'done'> | null;
  conditions: Pick<ConditionsReport, 'factors'> | null;
}

/** « 48 secondes », « 2 min 05 s », « 1 h 05 min » */
export function inWords(sec: number): string {
  const s = Math.round(Math.abs(sec));
  if (s < 60) return `${s} seconde${s > 1 ? 's' : ''}`;
  if (s < 3600) return `${Math.floor(s / 60)} min${s % 60 ? ` ${String(s % 60).padStart(2, '0')} s` : ''}`;
  const m = Math.round(s / 60);
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')} min` : ''}`;
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** Séances du plan faites à ce taux ou plus : une raison du résultat */
const PREP_KEPT = 80;

/** Résultat d'une course passée : l'accompli d'abord, ce qui l'explique, puis l'écart à l'objectif */
export function raceResult({ goal, debrief: d, review, prep, conditions }: RaceResultInput): RaceResultView {
  const trail = goal.kind === 'trail';
  const sec = Math.round(d.official);
  const prevSec = review?.record?.previousSec ?? null;
  const target = goal.targetSec ?? null, cutoff = goal.cutoffSec ?? null;

  // Record : battre la meilleure course connue sur la distance et le meilleur passage mesuré dans une sortie
  const best = trail ? null : [prevSec, d.previousBest].reduce<number | null>((m, x) => (x !== null && (m === null || x < m) ? x : m), null);
  const record = best !== null && Math.round(best) > sec;
  const won = record ? `${inWords(best! - sec)} de mieux que ton ancien record`
    : target && sec <= target ? (sec === target ? 'Pile ton objectif' : `${inWords(target - sec)} de mieux que ton objectif`)
    : trail && prevSec !== null && sec < prevSec ? `${inWords(prevSec - sec)} de mieux que la dernière fois sur ce parcours`
    : cutoff && sec <= cutoff ? (sec === cutoff ? 'Finie juste à temps' : `Finie ${inWords(cutoff - sec)} avant la barrière horaire`)
    : !trail && prevSec === null && review?.record ? 'Ta première course sur cette distance'
    : d.predictedGap <= -1 ? `${inWords(d.predictedGap)} de mieux que prévu la veille`
    : `${num(goal.distanceKm, goal.distanceKm % 1 ? 1 : 0)} km${goal.elevGain ? ` et ${num(goal.elevGain)} m de montée` : ''} jusqu'à la ligne d'arrivée`;

  const stats: RaceResultView['stats'] = [{ value: pace(sec / goal.distanceKm), label: '/km' }];
  const r = d.activity.result;
  if (r?.rank) stats.push({ value: r.rank === 1 ? '1er' : `${num(r.rank)}e`, label: r.finishers ? `sur ${num(r.finishers)}` : 'au classement' });
  if (trail && goal.elevGain) stats.push({ value: `${num(goal.elevGain)} m`, label: 'de montée' });
  if (!trail && d.halves) {
    const diff = Math.round(d.halves[1] - d.halves[0]);
    stats.push({ value: `${diff > 0 ? '+' : '−'}${Math.abs(diff) < 60 ? `${Math.abs(diff)} s` : clock(Math.abs(diff))}`, label: '2de moitié', good: diff <= 0 });
  }

  // Vent et chaleur seulement : le dénivelé fait partie du parcours visé
  const weather = (conditions?.factors ?? []).filter((f) => f.key === 'wind' || f.key === 'heat');
  const worst = weather.reduce<(typeof weather)[number] | null>((w, f) => (f.pct <= -0.3 && (!w || f.pct < w.pct) ? f : w), null);
  const points: ResultPoint[] = (review?.keep ?? []).map((f) => ({ icon: 'check', tone: 'good', text: f.text, detail: cap(f.proof) }));
  if (prep && prep.pct !== null && prep.pct >= PREP_KEPT) {
    points.push({ icon: 'check', tone: 'good', text: 'Préparation tenue', detail: `${prep.done} séances faites sur ${prep.due} prévues` });
  }
  if (worst) {
    points.push({
      icon: worst.key === 'wind' ? 'wind' : 'heat', tone: 'info', text: worst.key === 'wind' ? 'Du vent' : 'De la chaleur',
      detail: `${worst.key === 'wind' ? 'Il' : 'Elle'} t'a coûté environ ${inWords((sec * -worst.pct) / 100)}`,
    });
  }
  points.push(...(review?.fix ?? []).map((f): ResultPoint => ({ icon: 'warning', tone: 'fix', text: f.text, detail: cap(f.proof) })));

  const neutral = weather.reduce((s, f) => s * (1 + f.pct / 100), sec);
  const aim = target ?? cutoff;
  const gap = aim === null ? null : sec - aim;
  const late = gap !== null && gap > 0;
  return {
    record, won, stats, points,
    goal: {
      title: target ? `Objectif : ${goal.stretchSec ? `${clock(goal.stretchSec)} à ` : ''}${clock(target)}` : cutoff ? `Barrière horaire : ${clock(cutoff)}` : 'Objectif : finir',
      text: gap === null ? 'C\'est fait.'
        : !late ? (goal.stretchSec && sec <= goal.stretchSec ? 'Atteint, même au mieux de ta fourchette.' : target ? 'Atteint.' : 'Passée à temps.')
        : `${target ? 'À' : 'Dépassée de'} ${inWords(gap)}.${neutral <= aim! ? ' Sans le vent ni la chaleur, tu y étais.' : ''}`,
      gap: gap === null ? null : `${late ? '+' : '−'}${Math.abs(gap) < 60 ? `${Math.abs(gap)} s` : clock(Math.abs(gap))}`,
    },
  };
}
