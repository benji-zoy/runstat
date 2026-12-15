// Structure d'une séance : blocs de travail prévus (étapes du plan) face aux blocs faits (fit.blocks de l'analyse FIT).
// Spec : docs/spec-rapprochement-plan.md § 5.3 (score de structure) et § 8 (complétion bloc par bloc).

import { Step, StepPart, parseSteps } from './plan.ts';

/** Bloc de travail prévu : durée ou distance, cible d'allure (s/km) ou de FC facultative */
export interface PlannedWork {
  sec: number | null;
  m: number | null;
  pace?: [number, number];
  hr?: [number, number];
  /** Libellé lisible (« 1000 m @ 4:10-4:15 ») */
  label: string;
}

/** Bloc fait, tel que l'écrit l'analyse FIT : [début m, distance m, durée s, vitesse m/s, FC moyenne | null] */
export interface DoneBlock {
  startM: number;
  m: number;
  sec: number;
  /** Allure (s/km) */
  pace: number;
  hr: number | null;
}

export type BlockStatus = 'ok' | 'fast' | 'slow' | 'missing' | 'free';

export interface BlockCheck {
  planned: PlannedWork;
  /** Bloc fait apparié dans l'ordre, null s'il manque */
  done: DoneBlock | null;
  /** ok : dans la cible ; fast / slow : hors cible ; missing : pas fait ; free : sans cible mesurable */
  status: BlockStatus;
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
    label: what + how,
  };
}

/**
 * Blocs de travail d'une séance d'après ses étapes : dans une répétition, la première étape de chaque tour ; hors répétition,
 * une étape en zone 3 ou plus, ou à une allure visée (tempo). Échauffement, retour au calme, endurance à la FC : pas de bloc.
 * [] : séance sans bloc (footing) ; null : étapes absentes ou illisibles (structure inconnue).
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
      for (let r = 0; r < p.repeat; r++) out.push(workOf(p.steps[0]));
    }
  }
  return out;
}

/** Blocs faits lus dans fit.blocks ; null si la sortie n'a pas d'analyse récente (structure inconnue) */
export function doneBlocks(raw: (number | null)[][] | null | undefined): DoneBlock[] | null {
  if (!Array.isArray(raw)) return null;
  return raw
    .filter((b) => typeof b[1] === 'number' && typeof b[2] === 'number' && typeof b[3] === 'number' && b[3]! > 0)
    .map((b) => ({ startM: b[0] ?? 0, m: b[1]!, sec: b[2]!, pace: 1000 / b[3]!, hr: b[4] ?? null }));
}

/** Ressemblance de deux volumes : 1 à l'identique, 0 à moitié ou au double (même formule que le volume, § 5.2) */
const likeness = (done: number, planned: number) => (done > 0 && planned > 0 ? Math.max(0, 1 - Math.abs(Math.log(done / planned)) / Math.LN2) : 0);

function statusOf(p: PlannedWork, d: DoneBlock): BlockStatus {
  if (p.pace) {
    if (d.pace < p.pace[0] - PACE_TOLERANCE) return 'fast';
    if (d.pace > p.pace[1] + PACE_TOLERANCE) return 'slow';
    return 'ok';
  }
  if (p.hr && d.hr !== null) {
    if (d.hr > p.hr[1] * (1 + HR_TOLERANCE)) return 'fast';
    if (d.hr < p.hr[0] * (1 - HR_TOLERANCE)) return 'slow';
    return 'ok';
  }
  return 'free';
}

/** Note d'un bloc au regard de sa cible : 1 dans la cible, ½ beaucoup trop vite, ¾ un peu trop vite, 0 trop lent ou manquant */
function hitOf(c: BlockCheck): number | null {
  if (c.status === 'missing') return 0;
  if (c.status === 'free') return null;
  if (c.status === 'ok') return 1;
  if (c.status === 'slow') return 0;
  return c.planned.pace && c.done!.pace < c.planned.pace[0] - TOO_FAST ? 0.5 : 0.75;
}

/** Compare les blocs prévus et les blocs faits, appariés dans l'ordre */
export function compareStructure(planned: PlannedWork[], done: DoneBlock[]): StructureResult {
  if (!planned.length) {
    return { b: done.length ? EASY_WITH_BLOCKS : 1, intensity: null, structure: 100, checks: [], extra: done.length };
  }
  const n = Math.max(planned.length, done.length);
  const bn = 1 - Math.abs(done.length - planned.length) / n;
  const paired = Math.min(planned.length, done.length);
  let bd = 0;
  for (let i = 0; i < paired; i++) {
    const p = planned[i];
    bd += p.sec ? likeness(done[i].sec, p.sec) : p.m ? likeness(done[i].m, p.m) : 1;
  }
  bd = paired ? bd / paired : 0;
  const checks: BlockCheck[] = planned.map((p, i) => {
    const d = done[i] ?? null;
    return { planned: p, done: d, status: d ? statusOf(p, d) : 'missing' };
  });
  const hits = checks.map(hitOf).filter((h): h is number => h !== null);
  const measurable = checks.some((c) => c.status !== 'missing' && c.status !== 'free');
  return {
    b: Math.round((0.6 * bn + 0.4 * bd) * 1000) / 1000,
    intensity: measurable ? Math.round((100 * hits.reduce((a, b) => a + b, 0)) / hits.length) : null,
    structure: Math.round((100 * paired) / planned.length),
    checks,
    extra: Math.max(0, done.length - planned.length),
  };
}
