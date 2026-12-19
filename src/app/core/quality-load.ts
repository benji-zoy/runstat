// Qualités acquises et ce que demande une course (spec : docs/spec-qualites.md, lot 3, § 4 et 5).
//
// Mémoire : chaque dose de séance (core/qualities.ts), plafonnée (`SESSION_CAP`), compte entièrement le jour même, puis s'efface en exp(−jours / τ),
// τ propre à chaque qualité (études de désentraînement : la VO₂max se perd plus vite que la base). Ce que demande une course :
// poids fixes par qualité (somme 1), interpolés selon la distance ; repères en dose hebdomadaire, proportionnés à
// l'ambition (`goalDemand`). Niveau d'une qualité : rendements décroissants face au repère, 100 % quand l'acquis atteint ce
// que donne le repère tenu chaque semaine. Dans la confiance (lot 4) : `qualityItems` de goals.ts, à la place des anciens
// critères de préparation (sortie longue, D+, km et bloc à l'allure).

import { Activity, Goal } from './models';
import { QUALITIES, Quality } from './qualities';

/** Constante de temps de la mémoire (jours) : une séance compte pour moitié au bout de τ × ln 2 */
export const TAU: Record<Quality, number> = {
  base: 42, threshold: 28, vo2: 21, durability: 35, specific: 21, climb: 28, descent: 21, economy: 21,
};

/**
 * Plafond d'une seule séance (minutes équivalentes) : au-delà, un quart seulement. Une sortie de 10 h ne vaut pas dix
 * semaines de footing (rendements décroissants dans la séance : la charge interne monte plus vite que le bénéfice).
 */
export const SESSION_CAP: Record<Quality, number> = {
  base: 150, threshold: 60, vo2: 40, durability: 120, specific: 60, climb: 90, descent: 60, economy: 30,
};
/** Dose retenue d'une séance, une fois le plafond passé */
export const effectiveDose = (q: Quality, dose: number) => (dose <= SESSION_CAP[q] ? dose : SESSION_CAP[q] + 0.25 * (dose - SESSION_CAP[q]));

type Row = Record<Quality, number>;
const row = (base: number, threshold: number, vo2: number, durability: number, specific: number, climb: number, descent: number, economy: number): Row =>
  ({ base, threshold, vo2, durability, specific, climb, descent, economy });

/**
 * Poids des qualités (somme 1), d'après la littérature (part aérobie / anaérobie de Gastin 2001, durabilité de Maunder
 * 2021 et Jones 2023, volume facile de Casado 2021) ; repères hebdomadaires hors base (minutes équivalentes), d'après les
 * séances type des plans de Daniels et Pfitzinger ; économie : deux séances de renfo, le seuil et les intervalles longs, des
 * lignes droites (≈ 50 min équivalentes sur 10 km). Route : selon la distance (log).
 */
const ROAD: { km: number; w: Row; weekly: Row }[] = [
  { km: 5, w: row(0.2, 0.2, 0.3, 0, 0.15, 0.05, 0, 0.1), weekly: row(0, 20, 20, 5, 15, 6, 0, 50) },
  { km: 10, w: row(0.25, 0.3, 0.15, 0.05, 0.1, 0.05, 0, 0.1), weekly: row(0, 30, 15, 10, 15, 6, 0, 50) },
  { km: 21.1, w: row(0.3, 0.3, 0.05, 0.1, 0.1, 0.05, 0, 0.1), weekly: row(0, 35, 8, 25, 20, 6, 0, 45) },
  { km: 42.2, w: row(0.3, 0.2, 0.05, 0.25, 0.1, 0, 0, 0.1), weekly: row(0, 30, 5, 60, 35, 4, 0, 40) },
];
const TRAIL = { w: row(0.25, 0.15, 0.05, 0.15, 0.05, 0.2, 0.1, 0.05), weekly: row(0, 20, 5, 60, 10, 0, 0, 40) };
const ULTRA = { w: row(0.3, 0.05, 0, 0.3, 0, 0.2, 0.1, 0.05), weekly: row(0, 10, 3, 120, 5, 0, 0, 30) };
/** Dénivelé par km de référence des trails des tableaux : montée et descente pèsent plus au-delà, moins en deçà */
const VERT_REF = 40;

export interface RaceDemand {
  /** Poids de chaque qualité (somme 1) */
  weights: Row;
  /** Repère : dose par semaine (minutes équivalentes) */
  weekly: Row;
  /** Profil employé, pour le dire (« 10 km », « trail », « ultra ») */
  profile: string;
}

const lerp = (a: Row, b: Row, t: number): Row => Object.fromEntries(QUALITIES.map((q) => [q, a[q] + (b[q] - a[q]) * t])) as Row;
const scale = (r: Row, k: number): Row => Object.fromEntries(QUALITIES.map((q) => [q, r[q] * k])) as Row;
const normalize = (r: Row): Row => {
  const s = QUALITIES.reduce((t, q) => t + r[q], 0);
  return s > 0 ? scale(r, 1 / s) : r;
};

/**
 * Ce que demande une course : poids et repères hebdomadaires. `category` : `raceCategory` de goals.ts ; `factor` : ambition
 * (`goalDemand`, 0,75 à 1,5) ; `easyPaceSec` : allure de tes footings (s/km), pour ramener le volume conseillé (km par semaine,
 * comme la préparation : 1,7 × la distance sur route entre 25 et 80 km, ¾ de la distance en trail jusqu'à 100) en minutes.
 */
export function raceDemand(goal: Goal, category: 'road' | 'trail' | 'ultra', factor = 1, easyPaceSec = 360): RaceDemand {
  let w: Row, weekly: Row, profile: string;
  if (category === 'road') {
    const km = Math.max(ROAD[0].km, Math.min(ROAD[ROAD.length - 1].km, goal.distanceKm));
    const i = Math.max(0, ROAD.findIndex((r) => r.km >= km) - 1);
    const a = ROAD[i], b = ROAD[Math.min(i + 1, ROAD.length - 1)];
    const t = b.km > a.km ? Math.log(km / a.km) / Math.log(b.km / a.km) : 0;
    w = lerp(a.w, b.w, t);
    weekly = lerp(a.weekly, b.weekly, t);
    profile = goal.distanceKm < 7.5 ? '5 km' : goal.distanceKm < 15 ? '10 km' : goal.distanceKm < 31 ? 'semi' : 'marathon';
  } else {
    const p = category === 'ultra' ? ULTRA : TRAIL;
    const up = (goal.elevGain ?? 0) / goal.distanceKm, down = (goal.elevLoss ?? goal.elevGain ?? 0) / goal.distanceKm;
    const k = (v: number) => Math.max(0.5, Math.min(1.5, v / VERT_REF));
    w = normalize({ ...p.w, climb: p.w.climb * k(up), descent: p.w.descent * k(down) });
    // Montée et descente : repère d'après le dénivelé de la course (1 500 m de D+ → 60 min de montée par semaine)
    weekly = {
      ...p.weekly,
      climb: Math.max(20, Math.min(120, (goal.elevGain ?? 0) / 25)),
      descent: Math.max(10, Math.min(80, (goal.elevLoss ?? goal.elevGain ?? 0) / 40)),
    };
    profile = category === 'ultra' ? 'ultra' : 'trail';
  }
  const volume = category === 'road' ? Math.min(80, Math.max(25, 1.7 * goal.distanceKm)) : Math.min(100, 0.75 * goal.distanceKm);
  weekly = scale({ ...weekly, base: (volume * easyPaceSec) / 60 }, factor);
  return { weights: w, weekly, profile };
}

/** Acquis qui équivaut à tenir `weekly` chaque semaine (régime établi de la mémoire exponentielle) */
export const targetOf = (q: Quality, weekly: number) => (weekly * TAU[q]) / 7;

/**
 * Niveau d'une qualité (0 à 1) : rendements décroissants, 1 − exp(−acquis / repère), ramené à 1 quand l'acquis atteint le
 * repère : doubler les footings ne double pas la base, et la moitié du repère vaut déjà 61 %.
 */
export function levelOf(acquired: number, target: number): number {
  if (target <= 0) return acquired > 0 ? 1 : 0;
  return Math.min(1, (1 - Math.exp(-acquired / target)) / (1 - Math.exp(-1)));
}

/** Doses d'une séance, datées */
export interface DatedDoses {
  activity: Activity;
  doses: Row;
}

/** Doses d'une séance prévue (pas encore de sortie) */
export interface DayDoses {
  date: string;
  doses: Row;
}

const DAY = 86_400_000;
const dayOf = (iso: string) => Date.parse(iso.slice(0, 10) + 'T00:00:00Z');

/** Acquis de chaque qualité au jour `at` (séances de ce jour comprises, aucune postérieure) */
export function acquiredAt(sessions: (DatedDoses | DayDoses)[], at: string): Row {
  const t = dayOf(at);
  const out = row(0, 0, 0, 0, 0, 0, 0, 0);
  for (const s of sessions) {
    const age = (t - dayOf('date' in s ? s.date : s.activity.date)) / DAY;
    if (age < 0) continue;
    for (const q of QUALITIES) if (s.doses[q]) out[q] += effectiveDose(q, s.doses[q]) * Math.exp(-age / TAU[q]);
  }
  return out;
}

/**
 * Acquis au bout de `days` jours en tenant `weekly` chaque semaine (doses étalées), en partant de `acquired` : ce que
 * donnerait le conseil suivi d'ici le début de l'affûtage (leviers).
 */
export function acquiredHolding(q: Quality, acquired: number, weekly: number, days: number): number {
  const k = Math.exp(-Math.max(0, days) / TAU[q]);
  return acquired * k + ((weekly / 7) * TAU[q]) * (1 - k);
}

/** Séances qui pèsent le plus aujourd'hui dans une qualité (dose effacée par la mémoire), `n` au plus */
export function topContributors(sessions: DatedDoses[], q: Quality, at: string, n = 3): { activity: Activity; weight: number }[] {
  const t = dayOf(at);
  return sessions
    .map((s) => ({ activity: s.activity, age: (t - dayOf(s.activity.date)) / DAY, dose: s.doses[q] }))
    .filter((x) => x.age >= 0 && x.dose > 0)
    .map((x) => ({ activity: x.activity, weight: effectiveDose(q, x.dose) * Math.exp(-x.age / TAU[q]) }))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, n);
}

export interface QualityStatus {
  quality: Quality;
  weight: number;
  /** Repère hebdomadaire */
  weekly: number;
  /** Acquis ramené à une dose hebdomadaire équivalente (acquis × 7 / τ), comparable au repère */
  weeklyNow: number;
  level: number;
  /** Niveau quatre semaines plus tôt */
  levelBefore: number;
}

export interface QualityReport {
  demand: RaceDemand;
  qualities: QualityStatus[];
  /** Σ poids × niveau : préparation des qualités, de 0 à 1 */
  overall: number;
  overallBefore: number;
}

/** Bilan des qualités au jour `at` face à une course, et quatre semaines plus tôt */
export function qualityReport(sessions: (DatedDoses | DayDoses)[], demand: RaceDemand, at: string): QualityReport {
  const before = new Date(dayOf(at) - 28 * DAY).toISOString().slice(0, 10);
  const now = acquiredAt(sessions, at), then = acquiredAt(sessions, before);
  const qualities = QUALITIES.map((q): QualityStatus => {
    const target = targetOf(q, demand.weekly[q]);
    return {
      quality: q,
      weight: demand.weights[q],
      weekly: demand.weekly[q],
      weeklyNow: (now[q] * 7) / TAU[q],
      level: levelOf(now[q], target),
      levelBefore: levelOf(then[q], target),
    };
  });
  const sum = (k: 'level' | 'levelBefore') => qualities.reduce((s, x) => s + x.weight * x[k], 0);
  return { demand, qualities, overall: sum('level'), overallBefore: sum('levelBefore') };
}

/** Apport d'une sortie pour une course : part de ce que la course demande en une semaine, qualité par qualité */
export interface RaceContribution {
  /** Σ poids × min(1, dose / repère de la semaine) : de 0 à 1 (une sortie qui couvrirait toute la semaine) */
  share: number;
  /** ★ dès 4 %, ★★ dès 12 %, ★★★ dès 25 % */
  stars: 0 | 1 | 2 | 3;
  /** Qualités qui apportent, de la plus utile à la moins utile */
  parts: { quality: Quality; dose: number; weekly: number; share: number }[];
}

/** Seuils des étoiles de l'apport : une séance clé bien faite en vaut trois, un footing une */
export const CONTRIBUTION_STARS = [0.04, 0.12, 0.25];

/**
 * Apport d'une sortie pour une course (spec § 7, « apport ★★☆ ») : chaque qualité compte pour son poids dans la course, au prorata
 * de la dose face au repère de la semaine (au plus le repère entier) ; la somme dit quelle part des besoins de la semaine la
 * sortie couvre.
 */
export function raceContribution(doses: Row, demand: RaceDemand): RaceContribution {
  const parts = QUALITIES.filter((q) => demand.weights[q] > 0 && demand.weekly[q] > 0 && doses[q] > 0)
    .map((q) => ({ quality: q, dose: doses[q], weekly: demand.weekly[q], share: demand.weights[q] * Math.min(1, doses[q] / demand.weekly[q]) }))
    .sort((a, b) => b.share - a.share);
  const share = parts.reduce((s, p) => s + p.share, 0);
  const stars = CONTRIBUTION_STARS.filter((t) => share >= t).length as RaceContribution['stars'];
  return { share, stars, parts };
}
