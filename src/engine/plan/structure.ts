// Structure d'une séance : blocs de travail prévus (étapes du plan) face aux blocs faits (fit.blocks de l'analyse FIT).
// Spec : docs/spec-rapprochement-plan.md § 5.3 (score de structure) et § 8 (complétion bloc par bloc).

import type { BlockRoles } from './links.ts';
import { type Step, type StepPart, isEasy, parseSteps } from './plan.ts';

/** Bloc de travail prévu : durée ou distance, cible d'allure (s/km) ou de FC facultative */
export interface PlannedWork {
  sec: number | null;
  m: number | null;
  pace?: [number, number];
  hr?: [number, number];
  /** Zone visée (3 à 5), traduite en FC par `ZONE_HR` */
  zone?: number;
  /** Libellé lisible (« 1000 m @ 4:10-4:15 ») */
  label: string;
}

/** Bloc fait, tel que l'écrit l'analyse FIT (`FitDerived.blocks`) */
export interface DoneBlock {
  startM: number;
  /** Chrono au début du bloc (s depuis le départ) ; null pour une analyse d'avant FIT_VERSION 9 */
  startSec: number | null;
  m: number;
  sec: number;
  /** Allure (s/km) */
  pace: number;
  hr: number | null;
  /** Pic de FC, et FC moyenne sans la première minute ; null pour une analyse d'avant FIT_VERSION 11 */
  hrPeak: number | null;
  hrSettled: number | null;
  /** Corrigé à la main : répétition prévue (à partir de 1), 0 ignoré, null aucune ; absent : appariement automatique */
  rep?: number | null;
  /** Blocs additionnés à la main dans celui-ci */
  pieces?: DoneBlock[];
}

/** FC qui a servi à juger un bloc : pic, moyenne sans la première minute, moyenne */
export interface JudgedHr {
  bpm: number;
  by: 'peak' | 'settled' | 'mean';
}

export type BlockStatus = 'ok' | 'fast' | 'slow' | 'missing' | 'free';

export interface BlockCheck {
  planned: PlannedWork;
  /** Bloc fait apparié dans l'ordre, null s'il manque */
  done: DoneBlock | null;
  /** ok : dans la cible ; fast / slow : hors cible ; missing : pas fait ; free : sans cible mesurable */
  status: BlockStatus;
  /** Bloc jugé à la FC : la valeur retenue */
  hr?: JudgedHr;
}

export interface StructureResult {
  /** Score de structure (0-1) : 0,6 nombre + 0,4 durées */
  b: number;
  /** Note d'intensité sur 100 d'après les cibles des blocs ; null sans cible mesurable */
  intensity: number | null;
  /** Blocs faits appariés / blocs prévus, sur 100 */
  structure: number;
  checks: BlockCheck[];
  /** Blocs faits en plus des prévus */
  extra: number;
}

/** Tolérance d'allure (s/km) dans un bloc */
export const PACE_TOLERANCE = 5;
/** Au-delà de cet écart (s/km) plus vite que la cible, le bloc ne compte que pour moitié */
export const TOO_FAST = 10;
/** Tolérance de FC : ± 3 % */
export const HR_TOLERANCE = 0.03;
/** Un peu sous la FC visée (jusqu'à 8 %) : le bloc compte pour moitié, le capteur et l'inertie du cœur ne disent pas mieux */
const HR_NEAR = 0.08;
/** Début de chaque zone, en part de la FC max : Z2, Z3, Z4, Z5 */
export const ZONE_HR = [0.7, 0.78, 0.84, 0.9];
/** Le cœur met une à deux minutes à monter : pic jusqu'à 2 min d'effort, moyenne sans la première minute jusqu'à 4 min */
const HR_PEAK_MAX_SEC = 120;
const HR_SETTLED_MAX_SEC = 240;
/** Sous 20 s (lignes droites), la FC ne dit rien de l'effort */
const HR_MIN_SEC = 20;
/** Score de structure d'une séance sans bloc face à une sortie qui en a (§ 5.3) */
export const EASY_WITH_BLOCKS = 0.2;

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

function workOf(s: Step): PlannedWork {
  const it = s.intensity;
  const what = s.target.type === 'time' ? `${Math.round(s.target.sec / 60)} min` : s.target.m >= 1000 ? `${s.target.m / 1000} km` : `${s.target.m} m`;
  const how = !it ? '' : it.type === 'zone' ? ` Z${it.zone}` : it.type === 'pace' ? ` @ ${mmss(it.from)}-${mmss(it.to)}` : ` @ FC ${it.from}-${it.to}`;
  return {
    sec: s.target.type === 'time' ? s.target.sec : null,
    m: s.target.type === 'distance' ? s.target.m : null,
    ...(it?.type === 'pace' ? { pace: [Math.min(it.from, it.to), Math.max(it.from, it.to)] as [number, number] } : {}),
    ...(it?.type === 'hr' ? { hr: [Math.min(it.from, it.to), Math.max(it.from, it.to)] as [number, number] } : {}),
    ...(it?.type === 'zone' && it.zone >= 3 ? { zone: Math.min(5, it.zone) } : {}),
    label: what + how,
  };
}

/**
 * Blocs de travail d'une séance d'après ses étapes : dans une répétition, la première étape de chaque tour ; hors répétition,
 * une étape en zone 3 ou plus, ou à une allure visée (tempo). Échauffement, retour au calme, endurance à la FC : pas de bloc.
 * [] : séance sans bloc (footing) ; null : étapes absentes ou illisibles (structure inconnue), ou course et marche alternées (la
 * montre y voit des blocs ou non selon la personne : rien à en conclure).
 */
export function plannedWork(steps: string | null | undefined): PlannedWork[] | null {
  const parts: StepPart[] | null = steps ? parseSteps(steps) : null;
  if (!parts?.length) return null;
  const out: PlannedWork[] = [];
  for (const p of parts) {
    if ('step' in p) {
      const it = p.step.intensity;
      if ((it?.type === 'zone' && it.zone >= 3) || it?.type === 'pace') out.push(workOf(p.step));
    } else if (p.steps.length) {
      if (p.steps.every(isEasy)) return null;
      for (let r = 0; r < p.repeat; r++) out.push(workOf(p.steps[0]));
    }
  }
  return out;
}

/** Blocs faits lus dans fit.blocks, avec leur rôle corrigé à la main (`roles`) ; null si la sortie n'a pas d'analyse récente (structure inconnue) */
export function doneBlocks(raw: (number | null)[][] | null | undefined, roles?: BlockRoles): DoneBlock[] | null {
  if (!Array.isArray(raw)) return null;
  return raw
    .filter((b) => typeof b[1] === 'number' && typeof b[2] === 'number' && typeof b[3] === 'number' && b[3]! > 0)
    .map((b) => ({ startM: b[0] ?? 0, startSec: typeof b[5] === 'number' ? b[5] : null, m: b[1]!, sec: b[2]!, pace: 1000 / b[3]!, hr: b[4] ?? null, hrPeak: b[8] ?? null, hrSettled: b[9] ?? null,
      ...(roles ? { rep: roles.find((r) => r[0] === b[5])?.[1] ?? null } : {}) }));
}

/** Ressemblance de deux volumes : 1 à l'identique, 0 à moitié ou au double (même formule que le volume, § 5.2) */
const likeness = (done: number, planned: number) => (done > 0 && planned > 0 ? Math.max(0, 1 - Math.abs(Math.log(done / planned)) / Math.LN2) : 0);

/**
 * Tolérance d'allure d'un bloc (s/km) : 5 s/km, plus l'erreur de mesure d'un bloc court (la montre compte le tour à la
 * seconde, le GPS se trompe de quelques mètres) : ±1,5 s sur le bloc, soit 15 s/km sur une ligne droite de 100 m.
 */
export const paceTolerance = (m: number) => Math.max(PACE_TOLERANCE, m > 0 ? 1500 / m : PACE_TOLERANCE);

/** FC à comparer à la cible, selon la durée du bloc ; null si elle n'est pas mesurable */
function judgedHr(d: DoneBlock): JudgedHr | null {
  const [bpm, by] = d.sec <= HR_PEAK_MAX_SEC ? [d.hrPeak, 'peak' as const] : d.sec <= HR_SETTLED_MAX_SEC ? [d.hrSettled, 'settled' as const] : [d.hr, 'mean' as const];
  return bpm === null || d.sec < HR_MIN_SEC ? null : { bpm, by };
}

/** FC visée par un bloc : la sienne, sinon celle de sa zone (Z5 : pas de plafond) */
export function hrTarget(p: PlannedWork, hrMax: number | undefined): [number, number] | null {
  if (p.hr) return p.hr;
  if (!p.zone || !hrMax) return null;
  return [Math.round(ZONE_HR[p.zone - 2] * hrMax), p.zone < 5 ? Math.round(ZONE_HR[p.zone - 1] * hrMax) : Infinity];
}

function judge(p: PlannedWork, d: DoneBlock, hrMax: number | undefined): Pick<BlockCheck, 'status' | 'hr'> {
  if (p.pace) {
    const tol = paceTolerance(d.m);
    return { status: d.pace < p.pace[0] - tol ? 'fast' : d.pace > p.pace[1] + tol ? 'slow' : 'ok' };
  }
  const target = hrTarget(p, hrMax);
  const hr = target && judgedHr(d);
  if (!hr) return { status: 'free' };
  return { status: hr.bpm > target[1] * (1 + HR_TOLERANCE) ? 'fast' : hr.bpm < target[0] * (1 - HR_TOLERANCE) ? 'slow' : 'ok', hr };
}

/** Note d'un bloc au regard de sa cible : 1 dans la cible, ½ beaucoup trop vite ou FC un peu basse, ¾ un peu trop vite, 0 trop lent ou manquant */
function hitOf(c: BlockCheck, hrMax: number | undefined): number | null {
  if (c.status === 'missing') return 0;
  if (c.status === 'free') return null;
  if (c.status === 'ok') return 1;
  if (c.status === 'slow') return c.hr && c.hr.bpm >= hrTarget(c.planned, hrMax)![0] * (1 - HR_NEAR) ? 0.5 : 0;
  return c.planned.pace && c.done!.pace < c.planned.pace[0] - TOO_FAST ? 0.5 : 0.75;
}

/** Un bloc fait de plus 10 % plus lent que la plus lente des répétitions appariées : échauffement ou retour au calme */
const WARMUP_SLOWER = 1.1;

/** Gain d'un appariement : toujours positif (apparier vaut mieux que sauter), plus fort quand durée ou distance se ressemblent */
const PAIR_BASE = 0.1;
/** 20 % plus lent que l'allure visée : un échauffement ou un retour au calme, même de la bonne durée */
const TOO_SLOW = 1.2;
const pairGain = (p: PlannedWork, d: DoneBlock) => PAIR_BASE + (p.pace && d.pace > p.pace[1] * TOO_SLOW ? 0 : p.sec ? likeness(d.sec, p.sec) : p.m ? likeness(d.m, p.m) : 1);

/**
 * Appariement dans l'ordre, avec des blocs sautés de part et d'autre (alignement pondéré) : un bloc fait en trop
 * (échauffement trop vif, relance) ne décale pas toutes les répétitions, un bloc prévu non fait reste « manquant ».
 * `pairs[i]` = indice du bloc fait apparié au bloc prévu i, ou −1.
 */
function align(planned: PlannedWork[], done: DoneBlock[]): number[] {
  const P = planned.length, D = done.length;
  const dp = Array.from({ length: P + 1 }, () => new Array<number>(D + 1).fill(0));
  for (let i = 1; i <= P; i++) {
    for (let j = 1; j <= D; j++) {
      dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1] + pairGain(planned[i - 1], done[j - 1]));
    }
  }
  const pairs = new Array<number>(P).fill(-1);
  // En remontant, à égalité : sauter d'abord ce qui est en fin de séance (le manque ou l'excès est plutôt à la fin)
  const eq = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  for (let i = P, j = D; i > 0 && j > 0; ) {
    if (eq(dp[i][j], dp[i - 1][j])) i--;
    else if (eq(dp[i][j], dp[i][j - 1])) j--;
    else (pairs[i - 1] = j - 1), i--, j--;
  }
  return pairs;
}

/** Plusieurs blocs faits pour une même répétition : durées et distances additionnées, FC pondérée par la durée, pic le plus haut */
function merge(list: DoneBlock[]): DoneBlock {
  if (list.length === 1) return list[0];
  const sum = (f: (d: DoneBlock) => number) => list.reduce((t, d) => t + f(d), 0);
  const mean = (f: (d: DoneBlock) => number | null) => {
    const known = list.filter((d) => f(d) !== null);
    return known.length ? Math.round(known.reduce((t, d) => t + f(d)! * d.sec, 0) / known.reduce((t, d) => t + d.sec, 0)) : null;
  };
  const peaks = list.map((d) => d.hrPeak).filter((h): h is number => h !== null);
  const m = sum((d) => d.m), sec = sum((d) => d.sec);
  // FC stable : un bloc court n'en a pas, sa moyenne la remplace
  return { ...list[0], m, sec, pace: sec / (m / 1000), hr: mean((d) => d.hr), hrPeak: peaks.length ? Math.max(...peaks) : null, hrSettled: mean((d) => d.hrSettled ?? d.hr), pieces: list };
}

/**
 * Compare les blocs prévus et les blocs faits, appariés dans l'ordre (voir `align`), ou selon les rôles corrigés à la main (`rep`).
 * Sans `hrMax`, une cible en zone n'est pas jugée.
 */
export function compareStructure(planned: PlannedWork[], doneIn: DoneBlock[], hrMax?: number): StructureResult {
  const fixed = doneIn.some((d) => d.rep !== undefined);
  let done = doneIn.filter((d) => d.rep !== 0);
  if (!planned.length) {
    return { b: done.length ? EASY_WITH_BLOCKS : 1, intensity: null, structure: 100, checks: [], extra: done.length };
  }
  let pairs: number[];
  if (fixed) {
    const reps = planned.map((_, i) => done.filter((d) => d.rep === i + 1));
    const loose = done.filter((d) => !d.rep || d.rep > planned.length);
    let n = 0;
    pairs = reps.map((r) => (r.length ? n++ : -1));
    done = [...reps.filter((r) => r.length).map(merge), ...loose];
  } else pairs = align(planned, done);
  const paired = pairs.filter((j) => j >= 0).length;
  // Bloc fait non apparié nettement plus lent que les répétitions (échauffement, retour au calme lus comme un bloc) :
  // ni compté en trop, ni pénalisé
  const pairedSet = new Set(pairs.filter((j) => j >= 0));
  const slowest = Math.max(...[...pairedSet].map((j) => done[j].pace));
  const ignored = done.filter((d, j) => !pairedSet.has(j) && paired > 0 && d.pace > slowest * WARMUP_SLOWER).length;
  const doneCount = done.length - ignored;
  const n = Math.max(planned.length, doneCount);
  const bn = 1 - Math.abs(doneCount - planned.length) / n;
  let bd = 0;
  pairs.forEach((j, i) => {
    if (j >= 0) bd += pairGain(planned[i], done[j]) - PAIR_BASE;
  });
  bd = paired ? bd / paired : 0;
  const checks: BlockCheck[] = planned.map((p, i) => {
    const d = pairs[i] >= 0 ? done[pairs[i]] : null;
    return { planned: p, done: d, ...(d ? judge(p, d, hrMax) : { status: 'missing' as const }) };
  });
  const hits = checks.map((c) => hitOf(c, hrMax)).filter((h): h is number => h !== null);
  const measurable = checks.some((c) => c.status !== 'missing' && c.status !== 'free');
  return {
    // Le bon nombre de blocs ne vaut que s'ils ressemblent à ceux prévus : 5 blocs de 1,8 km face à 8 × 120 m ne font pas une côte
    b: Math.round(bn * (0.4 + 0.6 * bd) * 1000) / 1000,
    intensity: measurable ? Math.round((100 * hits.reduce((a, b) => a + b, 0)) / hits.length) : null,
    structure: Math.round((100 * paired) / planned.length),
    checks,
    extra: Math.max(0, doneCount - paired),
  };
}
