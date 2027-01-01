// Rapprochement des séances prévues et des sorties faites (docs/spec-rapprochement-plan.md) : la semaine est un contrat,
// pas un emploi du temps. Pour chaque semaine, meilleure association globale entre séances et sorties (nature, volume,
// décalage), confiance de chaque lien, liens saisis à la main prioritaires ; puis états, complétion et assiduité.
// Fonctions pures : les entrées sont préparées par l'appelant (classification des sorties, calendrier fusionné).

import type { PlanKind } from './plan.ts';
import { type BlockRoles, type PlanLink, normalizeName, sessionKey } from './links.ts';
import { type BlockCheck, type PlannedWork, compareStructure, doneBlocks, plannedWork } from './structure.ts';

// ---------------------------------------------------------------------------
// Entrées et sorties
// ---------------------------------------------------------------------------

/** Nature d'une sortie, telle que la classe l'appli (`classify` de science.ts) */
export type RunType = 'race' | 'interval' | 'tempo' | 'long' | 'trail' | 'recovery' | 'easy';

export interface MatchSession {
  /** AAAA-MM-JJ */
  date: string;
  name: string;
  /** Absent (calendrier COROS) : déduit du nom */
  kind?: PlanKind;
  durationSec: number | null;
  distanceKm: number | null;
  /** Étapes (« 15' Z1 + 6×(1000 m @ 4:10-4:15 / 2' Z1) + 10' Z1 ») : blocs de travail prévus */
  steps?: string | null;
}

export interface MatchRun {
  id: string;
  /** AAAA-MM-JJ */
  date: string;
  /** Départ (s depuis 1970), pour regrouper deux sorties du même jour */
  startSec?: number | null;
  durationSec: number;
  distanceKm: number;
  type: RunType;
  /** Nom de la sortie : le même que celui d'une séance prévue dit sa nature mieux que la classification */
  name?: string | null;
  /** Secondes dans les zones < 60 / 60-70 / 70-80 / 80-90 / > 90 % FCmax (FIT) */
  zones5?: number[] | null;
  /** fit.blocks de l'analyse FIT (version 7 et plus) ; absent : structure inconnue, [] : sortie régulière */
  blocks?: (number | null)[][] | null;
}

/** `paused` : tombée pendant une blessure déclarée, ni faite, ni manquée ; `unsynced` : la synchro s'est arrêtée avant qu'on puisse savoir (ni faite, ni manquée) */
export type SessionState = 'done' | 'adapted' | 'upcoming' | 'late' | 'missed' | 'skipped' | 'unsynced' | 'paused';
export type Confidence = 'sure' | 'doubt';
export type CompletionColor = 'green' | 'yellow' | 'orange';

export interface Completion {
  /** Fait / prévu (durée, sinon distance) ; null sans volume prévu */
  ratio: number | null;
  /** Notes sur 100 ; null si non mesurable */
  volume: number | null;
  intensity: number | null;
  global: number | null;
  /** Sans zones de FC : intensité inconnue */
  estimated: boolean;
  color: CompletionColor | null;
  /** Blocs faits appariés / blocs prévus, sur 100 ; null si la structure n'est pas mesurable */
  structure: number | null;
  /** Bloc par bloc (séance structurée face à une sortie analysée) */
  checks?: BlockCheck[];
  /** Blocs faits en plus des prévus */
  extra?: number;
}

export interface SessionMatch {
  key: string;
  date: string;
  name: string;
  kind: PlanKind;
  /** Séance clé : qualité, sortie longue, course */
  isKey: boolean;
  state: SessionState;
  /** Sorties liées */
  runs: string[];
  origin: 'auto' | 'manual' | null;
  confidence: Confidence | null;
  /** Ressemblance (0-1, décalage déduit) ; null pour un lien manuel sans calcul possible */
  score: number | null;
  /** Faite un autre jour que prévu */
  moved: boolean;
  completion: Completion | null;
  /** Motif d'une séance sautée */
  reason?: string;
}

/** Lien automatique incertain, à faire confirmer : la séance, ses sorties, et l'autre hypothèse */
export interface MatchDoubt {
  session: string;
  runs: string[];
  /** La même sortie irait à cette autre séance… */
  altSession: string | null;
  /** …ou cette séance prendrait ces autres sorties */
  altRuns: string[] | null;
}

export interface Ratio {
  done: number;
  due: number;
  /** null sans séance échue */
  pct: number | null;
}

export interface Adherence {
  /** 4 dernières semaines (aujourd'hui compris) */
  last4: Ratio;
  /** Toutes les séances données */
  all: Ratio;
  keyLast4: Ratio;
  key: Ratio;
  /** Séances sautées volontairement parmi les échues */
  skipped: number;
  /** Semaines complètes d'affilée */
  streak: number;
  /** Renfo et autres : à part, cochés à la main */
  strength: { done: number; due: number };
}

export interface PlanMatch {
  sessions: SessionMatch[];
  /** Sortie → clé de sa séance */
  byRun: Map<string, string>;
  /** Sorties sans séance (pendant le plan) ou déclarées non prévues */
  unplanned: string[];
  doubts: MatchDoubt[];
  /** Liens manuels qui ne trouvent plus leur séance (plan réimporté, renommé) */
  orphans: PlanLink[];
  adherence: Adherence;
}

// ---------------------------------------------------------------------------
// Réglages (spec § 5 à 9)
// ---------------------------------------------------------------------------

type Matchable = 'quality' | 'long' | 'easy' | 'race';

/** Ressemblance de nature : prévu × fait */
export const NATURE: Record<Matchable, Record<RunType, number>> = {
  quality: { interval: 1, tempo: 1, long: 0.2, easy: 0.15, recovery: 0.15, trail: 0.4, race: 0.7 },
  long: { interval: 0.1, tempo: 0.3, long: 1, easy: 0.6, recovery: 0.6, trail: 0.8, race: 0.6 },
  easy: { interval: 0.2, tempo: 0.3, long: 0.6, easy: 1, recovery: 1, trail: 0.8, race: 0.2 },
  race: { interval: 0.5, tempo: 0.6, long: 0.4, easy: 0.1, recovery: 0.1, trail: 0.6, race: 1 },
};
/**
 * Pénalité de décalage. Dans la semaine, l'ordre des séances est libre (la semaine est un contrat) : n'importe quel jour,
 * avec une pénalité minime par jour d'écart qui ne fait que départager deux séances semblables. D'une semaine à l'autre
 * (séance de fin de semaine faite le lundi suivant…), 3 jours au plus, pénalité plus forte ; au-delà, pas candidat.
 */
export const SHIFT_PENALTY_WEEK = 0.02;
export const SHIFT_PENALTY = [0, 0.05, 0.12, 0.25];
/** Sous ce score de structure, le lien est un doute : la sortie ne ressemble pas aux étapes de la séance */
export const STRUCTURE_DOUBT = 0.5;
export const MIN_SCORE = 0.35;
export const SURE_SCORE = 0.5;
export const SURE_MARGIN = 0.15;
/** Structure qui tranche un doute à elle seule, face à une autre séance sous `STRUCTURE_DOUBT` */
export const STRUCTURE_SURE = 0.8;
export const KEY_WEIGHT = 1.5;
/** Doutes posés seulement sur les sorties récentes */
export const DOUBT_DAYS = 14;
/** Deux sorties du même jour à moins de 3 h d'écart peuvent former une séance */
export const GROUP_GAP_SEC = 3 * 3600;
export const DONE_THRESHOLD = 80;
/** Footing : au-delà de 10 % du temps à 80 % de FCmax ou plus, la note d'intensité baisse */
export const EASY_HARD_SHARE = 0.1;
/** Temps (s) où la FC reste haute après un bloc de travail prévu dans un footing */
export const STRIDE_HR_SEC = 60;
/** Qualité : 15 % du temps à 80 % de FCmax ou plus suffit à la juger faite à l'intensité */
export const QUALITY_HARD_SHARE = 0.15;
const CANDIDATES_PER_SESSION = 5;

const KEY_KINDS: ReadonlySet<PlanKind> = new Set(['quality', 'long', 'race']);
const COMPLETION_WEIGHTS: Record<Matchable, { volume: number; intensity: number; structure: number }> = {
  quality: { volume: 0.3, intensity: 0.4, structure: 0.3 },
  long: { volume: 0.6, intensity: 0.4, structure: 0 },
  easy: { volume: 0.6, intensity: 0.4, structure: 0 },
  race: { volume: 1, intensity: 0, structure: 0 },
};
/** Poids du score avec structure (§ 5.4) : nature, volume, structure */
export const STRUCTURE_WEIGHTS = { nature: 0.4, volume: 0.3, structure: 0.3 };

// ---------------------------------------------------------------------------
// Dates (jours ISO, sans fuseau)
// ---------------------------------------------------------------------------

const dayNum = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000;
const isoOf = (n: number) => new Date(n * 86_400_000).toISOString().slice(0, 10);
/** Lundi de la semaine (1970-01-01 est un jeudi) */
const mondayOf = (iso: string) => {
  const n = dayNum(iso);
  return n - ((n + 3) % 7);
};

// ---------------------------------------------------------------------------
// Signatures et ressemblance
// ---------------------------------------------------------------------------

/** Nature d'une séance du calendrier COROS d'après son nom (« 10KM-S3-4-Sortie Longue », « Seuil 3x10' ») */
export function inferKind(name: string): PlanKind {
  const n = name.toLowerCase();
  if (/renfo|muscu|gainage|strength|ppg|mobilit/.test(n)) return 'strength';
  if (/sortie longue|long run|\blongue\b/.test(n)) return 'long';
  if (/seuil|tempo|vma|fraction|intervalle|répétition|threshold|interval|\d+ ?[x×] ?\d|allure|côtes?\b|hill|fartlek|spécifique|vo2/.test(n)) return 'quality';
  if (/\b(course|race|compétition|test)\b/.test(n)) return 'race';
  return 'easy';
}

export const kindOf = (s: MatchSession): PlanKind => s.kind ?? inferKind(s.name);
const isMatchable = (k: PlanKind): k is Matchable => k === 'quality' || k === 'long' || k === 'easy' || k === 'race';

/** Une sortie, ou deux du même jour additionnées */
interface Candidate {
  runs: MatchRun[];
  date: string;
  durationSec: number;
  distanceKm: number;
  type: RunType;
  blocks: (number | null)[][] | null;
  name?: string | null;
}

const single = (r: MatchRun): Candidate => ({ runs: [r], date: r.date, durationSec: r.durationSec, distanceKm: r.distanceKm, type: r.type, blocks: r.blocks ?? null, name: r.name });

/** Blocs de plusieurs sorties mis bout à bout ; inconnus si l'une n'est pas analysée */
const joinedBlocks = (runs: MatchRun[]) => (runs.every((r) => Array.isArray(r.blocks)) ? runs.flatMap((r) => r.blocks!) : null);

const workCache = new Map<string, PlannedWork[] | null>();
/** Blocs de travail prévus d'une séance (gardés en cache : les mêmes étapes reviennent souvent) */
/** Même nom, au numéro d'homonyme près (« Footing (2) ») */
const bare = (name: string) => normalizeName(name).replace(/ \(\d+\)$/, '');
const sameName = (a: string, b: string) => bare(a) === bare(b);
/**
 * La sortie porte le nom de la séance. Un nom banal (« Footing », « Sortie longue » : celui que le coureur donne à toutes
 * ses sorties) ne compte que le jour même ; un nom distinctif (chiffres, séance de qualité ou course) toute la semaine.
 */
const named = (run: { name?: string | null; date: string }, s: MatchSession) =>
  !!run.name && sameName(run.name, s.name) && (run.date === s.date || /\d/.test(s.name) || ['quality', 'race'].includes(kindOf(s)));
const NAMED_WEIGHT = 2;

function workOf(s: MatchSession): PlannedWork[] | null {
  if (!s.steps) return null;
  if (!workCache.has(s.steps)) {
    if (workCache.size > 500) workCache.clear();
    workCache.set(s.steps, plannedWork(s.steps));
  }
  return workCache.get(s.steps)!;
}

function grouped(a: MatchRun, b: MatchRun): Candidate {
  const types = [a.type, b.type];
  const durationSec = a.durationSec + b.durationSec;
  const lead = a.durationSec >= b.durationSec ? a.type : b.type;
  const type: RunType = (['race', 'interval', 'tempo'] as RunType[]).find((t) => types.includes(t))
    ?? ((lead === 'easy' || lead === 'recovery') && durationSec >= 90 * 60 ? 'long' : lead);
  return { runs: [a, b], date: a.date, durationSec, distanceKm: a.distanceKm + b.distanceKm, type, blocks: joinedBlocks([a, b]) };
}

/** Sorties seules et paires du même jour (séance coupée en deux, montre relancée) */
function candidatesOf(runs: MatchRun[]): Candidate[] {
  const out = runs.map(single);
  const byDay = new Map<string, MatchRun[]>();
  for (const r of runs) byDay.set(r.date, [...(byDay.get(r.date) ?? []), r]);
  for (const list of byDay.values()) {
    const timed = list.filter((r) => r.startSec != null).sort((x, y) => x.startSec! - y.startSec!);
    for (let i = 0; i + 1 < timed.length; i++) {
      const gap = timed[i + 1].startSec! - (timed[i].startSec! + timed[i].durationSec);
      if (gap < GROUP_GAP_SEC) out.push(grouped(timed[i], timed[i + 1]));
    }
  }
  return out;
}

/** Fait / prévu : durée, sinon distance */
function volumeRatio(s: MatchSession, durationSec: number, distanceKm: number): number | null {
  if (s.durationSec && s.durationSec > 0 && durationSec > 0) return durationSec / s.durationSec;
  if (s.distanceKm && s.distanceKm > 0 && distanceKm > 0) return distanceKm / s.distanceKm;
  return null;
}

export interface PairScore {
  /** Score final (décalage déduit) */
  score: number;
  nature: number;
  /** null sans volume prévu */
  volume: number | null;
  ratio: number | null;
  /** Jours d'écart */
  shift: number;
  /** Score de structure (0-1) ; null si les étapes ou l'analyse manquent */
  structure: number | null;
}

/** Ressemblance d'une séance et d'une sortie (ou d'un groupe), null si trop éloignées dans le temps */
export function pairScore(
  s: MatchSession,
  c: { date: string; durationSec: number; distanceKm: number; type: RunType; blocks?: (number | null)[][] | null; name?: string | null },
): PairScore | null {
  const kind = kindOf(s);
  if (!isMatchable(kind)) return null;
  const shift = Math.abs(dayNum(c.date) - dayNum(s.date));
  const sameWeek = mondayOf(c.date) === mondayOf(s.date);
  if (!sameWeek && shift >= SHIFT_PENALTY.length) return null;
  const penalty = sameWeek ? SHIFT_PENALTY_WEEK * shift : SHIFT_PENALTY[shift];
  const nature = named(c, s) ? 1 : NATURE[kind][c.type];
  const ratio = volumeRatio(s, c.durationSec, c.distanceKm);
  const volume = ratio === null ? null : Math.max(0, 1 - Math.abs(Math.log(ratio)) / Math.LN2);
  const work = workOf(s);
  const done = doneBlocks(c.blocks);
  const structure = work && done ? compareStructure(work, done).b : null;
  const W = STRUCTURE_WEIGHTS;
  const base = structure !== null
    ? volume === null
      ? (W.nature * nature + W.structure * structure) / (W.nature + W.structure)
      : W.nature * nature + W.volume * volume + W.structure * structure
    : volume === null ? nature : 0.55 * nature + 0.45 * volume;
  return { score: Math.round((base - penalty) * 1000) / 1000, nature, volume, ratio, shift, structure };
}

/** Sorties à proposer pour une séance (fenêtre « Quelle sortie correspond ? »), de la plus ressemblante à la moins */
export function rankCandidates(s: MatchSession, runs: MatchRun[]): { runs: string[]; pair: PairScore }[] {
  return candidatesOf(runs)
    .map((c) => ({ runs: c.runs.map((r) => r.id), pair: pairScore(s, c) }))
    .filter((x): x is { runs: string[]; pair: PairScore } => x.pair !== null)
    .sort((a, b) => b.pair.score - a.pair.score || a.pair.shift - b.pair.shift);
}

// ---------------------------------------------------------------------------
// Affectation d'une semaine
// ---------------------------------------------------------------------------

interface Option {
  cand: Candidate;
  pair: PairScore;
  value: number;
}

interface Solution {
  total: number;
  shifts: number;
  /** Indice de l'option choisie par séance, −1 : aucune */
  choice: number[];
}

/** Meilleure affectation (somme des scores pondérés), une sortie au plus une fois ; `forbid` = [séance, option] interdite */
function solve(options: Option[][], forbid?: [number, number]): Solution {
  const n = options.length;
  const bound = new Array(n + 1).fill(0);
  for (let i = n - 1; i >= 0; i--) bound[i] = bound[i + 1] + Math.max(0, ...options[i].map((o) => o.value));
  let best: Solution = { total: 0, shifts: 0, choice: new Array(n).fill(-1) };
  const choice = new Array(n).fill(-1);
  const used = new Set<string>();
  const walk = (i: number, total: number, shifts: number) => {
    if (total + bound[i] < best.total - 1e-9) return;
    if (i === n) {
      if (total > best.total + 1e-9 || (Math.abs(total - best.total) <= 1e-9 && shifts < best.shifts)) best = { total, shifts, choice: [...choice] };
      return;
    }
    options[i].forEach((o, k) => {
      if (forbid && forbid[0] === i && forbid[1] === k) return;
      if (o.cand.runs.some((r) => used.has(r.id))) return;
      o.cand.runs.forEach((r) => used.add(r.id));
      choice[i] = k;
      walk(i + 1, total + o.value, shifts + o.pair.shift);
      o.cand.runs.forEach((r) => used.delete(r.id));
      choice[i] = -1;
    });
    walk(i + 1, total, shifts);
  };
  walk(0, 0, 0);
  return best;
}

// ---------------------------------------------------------------------------
// Complétion
// ---------------------------------------------------------------------------

/** `roles` : blocs corrigés à la main, par sortie (`PlanLink.blocks`) */
export function completion(s: MatchSession, runs: MatchRun[], hrMax?: number, roles?: Record<string, BlockRoles>): Completion {
  const kind = kindOf(s);
  const durationSec = runs.reduce((t, r) => t + r.durationSec, 0);
  const distanceKm = runs.reduce((t, r) => t + r.distanceKm, 0);
  const ratio = volumeRatio(s, durationSec, distanceKm);
  const volume = ratio === null ? null : Math.round(100 * Math.min(ratio, 1 / ratio));
  const zoned = runs.every((r) => r.zones5?.length === 5);
  const zones = zoned ? [0, 1, 2, 3, 4].map((i) => runs.reduce((t, r) => t + r.zones5![i], 0)) : null;
  const total = zones ? zones.reduce((a, b) => a + b, 0) : 0;
  const hard = zones && total > 0 ? (zones[3] + zones[4]) / total : null;
  const work = workOf(s);
  const done = joinedBlocks(runs) && runs.flatMap((r) => doneBlocks(r.blocks, roles && (roles[r.id] ?? []))!);
  const st = work && done && kind === 'quality' ? compareStructure(work, done, hrMax) : null;
  // Footing avec du travail prévu (lignes droites, accélérations) : chaque bloc et la minute de récupération qui le suit font
  // monter la FC, ce temps-là est permis en plus en zones 4 et 5
  const plannedHardSec = (work ?? []).reduce((t, b) => t + (b.sec ?? (b.m ? (b.m / 1000) * (b.pace?.[1] ?? 240) : 0)) + STRIDE_HR_SEC, 0);
  const easyAllowance = EASY_HARD_SHARE + (durationSec > 0 ? Math.min(0.3, plannedHardSec / durationSec) : 0);
  let intensity: number | null = st?.intensity ?? null;
  if (intensity === null && hard !== null && isMatchable(kind) && kind !== 'race') {
    intensity = kind === 'quality'
      ? Math.round(Math.min(1, hard / QUALITY_HARD_SHARE) * 100)
      : hard <= easyAllowance ? 100 : Math.max(0, Math.round(100 - (hard - easyAllowance) * 300));
  }
  const w = isMatchable(kind) ? COMPLETION_WEIGHTS[kind] : { volume: 1, intensity: 0, structure: 0 };
  const parts = [
    volume !== null ? { v: volume, w: w.volume } : null,
    intensity !== null && w.intensity > 0 ? { v: intensity, w: w.intensity } : null,
    st && w.structure > 0 ? { v: st.structure, w: w.structure } : null,
  ].filter((p): p is { v: number; w: number } => p !== null && p.w > 0);
  const weight = parts.reduce((t, p) => t + p.w, 0);
  const global = weight > 0 ? Math.round(parts.reduce((t, p) => t + p.v * p.w, 0) / weight) : null;
  const color: CompletionColor | null = ratio === null ? null : ratio >= 0.8 && ratio <= 1.2 ? 'green' : ratio >= 0.5 && ratio <= 1.5 ? 'yellow' : 'orange';
  return {
    ratio: ratio === null ? null : Math.round(ratio * 100) / 100,
    volume,
    intensity,
    global,
    estimated: intensity === null && kind !== 'race',
    color,
    structure: st ? st.structure : null,
    ...(st?.checks.length ? { checks: st.checks, extra: st.extra } : {}),
  };
}

// ---------------------------------------------------------------------------
// Rapprochement complet
// ---------------------------------------------------------------------------

/**
 * Rapproche les séances prévues et les sorties. `today` : AAAA-MM-JJ ; `hrMax` : juge les blocs prévus en zone. Les sorties postérieures à aujourd'hui sont ignorées.
 * Les liens manuels passent d'abord ; les semaines sont traitées dans l'ordre, une sortie ne sert qu'une fois.
 * `known` : jour jusqu'où les données sont connues (synchro en panne) ; tout est jugé à ce jour-là, et une séance passée depuis,
 * ou encore rattrapable dans sa semaine à ce moment, est `unsynced` : elle ne compte ni comme faite ni comme manquée.
 * `injuries` : jours d'arrêt pour blessure ; une séance sans sortie y est `paused`, à venir comprises tant que la pause dure, quoi qu'on ait déclaré avant.
 */
export function matchPlan(sessionsIn: MatchSession[], runsIn: MatchRun[], links: PlanLink[], today: string, hrMax?: number, known = today, injuries: readonly { since: string; until?: string }[] = []): PlanMatch {
  const tDay = dayNum(known);
  const now = dayNum(today);
  const sessions = [...sessionsIn].sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  const runs = runsIn.filter((r) => r.date <= today).sort((a, b) => a.date.localeCompare(b.date) || (a.startSec ?? 0) - (b.startSec ?? 0));
  const runById = new Map(runs.map((r) => [r.id, r]));
  const keys = sessions.map((s) => sessionKey(s.date, s.name));
  const indexByKey = new Map(keys.map((k, i) => [k, i]));

  type Slot = { runs: MatchRun[]; origin: 'auto' | 'manual'; score: number | null; confidence: Confidence | null } | null;
  const slots: Slot[] = sessions.map(() => null);
  const manual = new Map<number, PlanLink>();
  const consumed = new Set<string>();
  const unplannedManual = new Set<string>();
  const orphans: PlanLink[] = [];

  // Liens manuels (le plus récent l'emporte si deux visent la même séance)
  for (const l of [...links].sort((a, b) => a.at.localeCompare(b.at))) {
    if (l.unplanned && l.activity) {
      unplannedManual.add(l.activity);
      continue;
    }
    if (!l.session) continue;
    let i = indexByKey.get(l.session);
    if (i === undefined) {
      // Séance renommée ou plan réimporté : la seule séance du même jour (et de même nature pour un renfo) reprend le lien
      const date = l.session.slice(0, 10);
      const same = sessions.map((s, k) => ({ s, k })).filter(({ s }) => s.date === date && (isMatchable(kindOf(s)) === !l.done));
      if (same.length !== 1) {
        orphans.push(l);
        continue;
      }
      i = same[0].k;
    }
    const ids = (l.activities ?? []).filter((id) => runById.has(id));
    if (l.activities?.length && !ids.length && !l.missed) continue; // sorties disparues : lien sans objet
    manual.set(i, l);
    slots[i] = ids.length
      ? { runs: ids.map((id) => runById.get(id)!), origin: 'manual', score: null, confidence: null }
      : null;
  }
  for (const l of manual.values()) for (const id of l.activities ?? []) if (runById.has(id)) consumed.add(id);
  for (const id of unplannedManual) consumed.add(id);

  // Affectation automatique, semaine par semaine
  const doubts: MatchDoubt[] = [];
  const weeks = new Map<number, number[]>();
  sessions.forEach((s, i) => {
    if (manual.has(i) || !isMatchable(kindOf(s))) return;
    const m = mondayOf(s.date);
    if (m > tDay + 1) return;
    weeks.set(m, [...(weeks.get(m) ?? []), i]);
  });
  for (const [monday, idx] of [...weeks].sort((a, b) => a[0] - b[0])) {
    const free = runs.filter((r) => !consumed.has(r.id) && dayNum(r.date) >= monday - 1 && dayNum(r.date) <= monday + 7);
    const cands = candidatesOf(free);
    const options: Option[][] = idx.map((i) => {
      const w = KEY_KINDS.has(kindOf(sessions[i])) ? KEY_WEIGHT : 1;
      return cands
        .map((cand) => ({ cand, pair: pairScore(sessions[i], cand) }))
        .filter((o): o is { cand: Candidate; pair: PairScore } => o.pair !== null && o.pair.score >= MIN_SCORE)
        .sort((a, b) => b.pair.score - a.pair.score || a.pair.shift - b.pair.shift || a.cand.date.localeCompare(b.cand.date))
        .slice(0, CANDIDATES_PER_SESSION)
        // Sortie au nom de la séance (la montre nomme ainsi une séance suivie) : lien presque sûr, qui l'emporte sur le poids d'une séance clé
        .map((o) => ({ ...o, value: o.pair.score * w * (o.cand.runs.some((r) => named(r, sessions[i])) ? NAMED_WEIGHT : 1) }));
    });
    const best = solve(options);
    best.choice.forEach((k, j) => {
      if (k < 0) return;
      const i = idx[j];
      const o = options[j][k];
      const without = solve(options, [j, k]);
      const margin = (best.total - without.total) / (o.value / o.pair.score);
      const structureOk = o.pair.structure === null || o.pair.structure >= STRUCTURE_DOUBT;
      const ids = new Set(o.cand.runs.map((r) => r.id));
      const elsewhere = without.choice.findIndex((kk, jj) => jj !== j && kk >= 0 && options[jj][kk].cand.runs.some((r) => ids.has(r.id)));
      // Deux séances interchangeables (même nature, hors qualité : deux footings de la semaine) : peu importe laquelle
      // est cochée, l'ordre est libre ; la question n'est posée que si la réponse change quelque chose
      const kind = kindOf(sessions[i]);
      const interchangeable = elsewhere >= 0 && kind !== 'quality' && kindOf(sessions[idx[elsewhere]]) === kind;
      // La structure tranche : les blocs collent à cette séance et pas du tout à l'autre (seuil 3 × 8' face à 8 × 120 m en côte)
      const alt = elsewhere >= 0 ? options[elsewhere][without.choice[elsewhere]].pair.structure : null;
      const decisive = elsewhere >= 0 && o.pair.structure !== null && o.pair.structure >= STRUCTURE_SURE && alt !== null && alt < STRUCTURE_DOUBT;
      const sure = o.pair.score >= SURE_SCORE && structureOk && (margin >= SURE_MARGIN || interchangeable || decisive);
      slots[i] = { runs: o.cand.runs, origin: 'auto', score: o.pair.score, confidence: sure ? 'sure' : 'doubt' };
      o.cand.runs.forEach((r) => consumed.add(r.id));
      const last = o.cand.runs.at(-1)!.date;
      if (!sure && tDay - dayNum(last) <= DOUBT_DAYS) {
        const other = without.choice[j] >= 0 ? options[j][without.choice[j]].cand.runs.map((r) => r.id) : null;
        doubts.push({
          session: keys[i],
          runs: [...ids],
          altSession: elsewhere >= 0 ? keys[idx[elsewhere]] : null,
          altRuns: elsewhere >= 0 ? null : other,
        });
      }
    });
  }

  // États et complétion
  const out: SessionMatch[] = sessions.map((s, i) => {
    const kind = kindOf(s);
    const slot = slots[i];
    const l = manual.get(i);
    const base = { key: keys[i], date: s.date, name: s.name, kind, isKey: KEY_KINDS.has(kind) };
    const sunday = mondayOf(s.date) + 6;
    const paused = injuries.some((p) => s.date >= p.since && (!p.until || s.date <= p.until));
    if (!isMatchable(kind)) {
      const done = !!l?.done;
      return { ...base, state: done ? 'done' : paused ? 'paused' : dayNum(s.date) >= now ? 'upcoming' : dayNum(s.date) >= tDay ? 'unsynced' : 'missed', runs: [], origin: done ? 'manual' : null, confidence: null, score: null, moved: false, completion: null };
    }
    if (slot) {
      const c = completion(s, slot.runs, hrMax, l?.blocks);
      return {
        ...base,
        state: c.global === null || c.global >= DONE_THRESHOLD ? 'done' : 'adapted',
        runs: slot.runs.map((r) => r.id),
        origin: slot.origin,
        confidence: slot.confidence,
        score: slot.score,
        moved: slot.runs.some((r) => r.date !== s.date),
        completion: c,
      };
    }
    const state: SessionState = paused ? 'paused' : l?.skipped ? 'skipped' : l?.missed ? 'missed' : dayNum(s.date) >= now ? 'upcoming' : sunday >= tDay ? (now > tDay ? 'unsynced' : 'late') : 'missed';
    return { ...base, state, runs: [], origin: l ? 'manual' : null, confidence: null, score: null, moved: false, completion: null, ...(l?.reason ? { reason: l.reason } : {}) };
  });

  const byRun = new Map<string, string>();
  for (const m of out) for (const id of m.runs) byRun.set(id, m.key);
  const first = sessions[0] ? mondayOf(sessions[0].date) : Infinity;
  const unplanned = runs.filter((r) => !byRun.has(r.id) && (unplannedManual.has(r.id) || dayNum(r.date) >= first)).map((r) => r.id);

  return { sessions: out, byRun, unplanned, doubts, orphans, adherence: adherence(out, tDay) };
}

// ---------------------------------------------------------------------------
// Assiduité
// ---------------------------------------------------------------------------

const DONE: ReadonlySet<SessionState> = new Set(['done', 'adapted']);
const DUE: ReadonlySet<SessionState> = new Set(['done', 'adapted', 'missed', 'skipped']);

function ratio(list: SessionMatch[]): Ratio {
  const due = list.filter((m) => DUE.has(m.state)).length;
  const done = list.filter((m) => DONE.has(m.state)).length;
  return { done, due, pct: due ? Math.round((done / due) * 100) : null };
}

function adherence(all: SessionMatch[], tDay: number): Adherence {
  const running = all.filter((m) => isMatchable(m.kind) && m.state !== 'paused');
  const recent = running.filter((m) => dayNum(m.date) > tDay - 28);
  const strength = all.filter((m) => !isMatchable(m.kind) && m.state !== 'paused' && dayNum(m.date) <= tDay);

  // Série : semaines complètes d'affilée (séances clés faites, 80 % des autres), de la plus récente à la plus ancienne
  const weeks = new Map<number, SessionMatch[]>();
  for (const m of running) weeks.set(mondayOf(m.date), [...(weeks.get(mondayOf(m.date)) ?? []), m]);
  let streak = 0;
  for (const [monday, list] of [...weeks].sort((a, b) => b[0] - a[0])) {
    if (monday > tDay) continue;
    const keys = list.filter((m) => m.isKey);
    const others = list.filter((m) => !m.isKey);
    const complete = keys.every((m) => DONE.has(m.state)) && (!others.length || others.filter((m) => DONE.has(m.state)).length >= 0.8 * others.length);
    if (monday + 6 >= tDay) {
      if (complete) streak++; // semaine en cours : comptée seulement une fois complète, sans casser la série sinon
      continue;
    }
    if (!complete) break;
    streak++;
  }

  return {
    last4: ratio(recent),
    all: ratio(running),
    keyLast4: ratio(recent.filter((m) => m.isKey)),
    key: ratio(running.filter((m) => m.isKey)),
    skipped: running.filter((m) => m.state === 'skipped').length,
    streak,
    strength: { done: strength.filter((m) => m.state === 'done').length, due: strength.length },
  };
}

/** Lundi (AAAA-MM-JJ) de la semaine d'un jour, pour regrouper l'affichage */
export const weekOf = (iso: string) => isoOf(mondayOf(iso));
