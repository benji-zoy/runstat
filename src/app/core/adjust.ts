import { type EditResult, type PlanSession, type SessionPatch, type StepPart, type TrainingPlan, editSession, formatSteps, parseDurationText, parseSteps, targetText } from '../../engine/plan/plan';
import { sessionKey } from '../../engine/plan/links';
import { weekOf } from '../../engine/plan/match';
import { duration, num } from './format';
import { hardNeighbour } from './plan';
import { COMEBACK_MIN } from './pause';
import { stepBlocks } from './plan-view';
import { addDays, isoDay, parseDay } from './stats';

/**
 * « Ajuster une séance » (pages/adjust.ts) : le plan tel qu'il serait si on décalait ou allégeait la séance. Fonctions pures,
 * rien n'est enregistré ici.
 */
export interface Adjustment {
  plan: TrainingPlan;
  /** Séances dont la clé change, pour que les liens saisis à la main les suivent */
  moved: NonNullable<EditResult['moved']>[];
}
export interface Shift extends Adjustment {
  date: string;
  /** Footing qui prend la place de la séance ; null : jour sans course */
  swap: PlanSession | null;
}
export interface Lighten extends Adjustment {
  /** « 2 × 8 min au lieu de 3 », « 35 min au lieu de 45 min » */
  what: string;
}

const keyOf = (s: PlanSession) => sessionKey(s.date, s.name);
const isRun = (s: PlanSession) => s.kind !== 'strength' && s.kind !== 'other';

function apply(plan: TrainingPlan, edits: [string, SessionPatch][]): Adjustment {
  const moved: Adjustment['moved'] = [];
  for (const [key, patch] of edits) {
    const r = editSession(plan, key, patch);
    plan = r.plan;
    if (r.moved) moved.push(r.moved);
  }
  return { plan, moved };
}

/**
 * Le meilleur autre jour de la semaine : jamais dans le passé, jamais à côté d'une autre séance dure, d'abord plus tard, le
 * plus près possible. Un jour sans course reçoit la séance ; un jour de footing l'échange. `done` : séances déjà faites ou
 * sautées. Null pour une course, ou si aucun jour ne convient.
 */
export function shiftSession(plan: TrainingPlan, key: string, today: string, end: string, done: ReadonlySet<string> = new Set()): Shift | null {
  const s = plan.sessions.find((x) => keyOf(x) === key);
  if (!s || s.kind === 'race') return null;
  const monday = parseDay(weekOf(s.date));
  const far = (d: string) => Math.abs(parseDay(d).getTime() - parseDay(s.date).getTime()) + (d < s.date ? 1e12 : 0);
  const days = Array.from({ length: 7 }, (_, i) => isoDay(addDays(monday, i)))
    .filter((d) => d !== s.date && d >= today && d <= end)
    .sort((a, b) => far(a) - far(b));
  for (const date of days) {
    const there = plan.sessions.filter((x) => x.date === date && isRun(x));
    const swap = there[0] ?? null;
    // Échange : un seul footing, pas encore fait, qui ne recule pas dans le passé ; échanger deux footings ne sert à rien
    if (swap && (there.length > 1 || swap.kind !== 'easy' || s.kind === 'easy' || done.has(keyOf(swap)) || s.date < today)) continue;
    const out = apply(plan, [[key, { date }], ...(swap ? [[keyOf(swap), { date: s.date }] as [string, SessionPatch]] : [])]);
    if (new Set(out.plan.sessions.map(keyOf)).size < out.plan.sessions.length) continue; // homonymes le même jour
    if (hardNeighbour(out.plan.sessions, date, s.kind, sessionKey(date, s.name))) continue;
    return { ...out, date, swap };
  }
  return null;
}

/** Durée et distance écrites dans le nom (« Footing 45 min », « Sortie longue 18 km ») mises à jour avec la séance */
function renamed(s: PlanSession, min: number | undefined, km: number | undefined): string {
  return s.name
    .replace(/\d+\s*h(?:\s*\d{1,2})?|\d+\s*(?:min\b|['’])/gi, (t) => (min && s.durationMin && parseDurationText(t) === s.durationMin * 60 ? duration(min * 60) : t))
    .replace(/(\d+(?:[.,]\d+)?)\s*km\b/gi, (t, n) => (km && Number(n.replace(',', '.')) === s.distanceKm ? `${num(km, 1)} km` : t));
}

/** Part gardée : deux répétitions sur trois, trois quarts de la durée */
const KEEP_REPS = 2 / 3;
const KEEP_TIME = 3 / 4;

/**
 * Séance allégée : moins de répétitions s'il y en a (qualité), sinon moins de durée, sur sa partie la plus longue. Null pour une
 * course, une séance sans durée ni distance, trop courte pour être réduite, ou aux étapes illisibles. `gentle` (feu rouge,
 * reprise) : une séance dure devient un footing facile, l'intensité baisse aussi.
 */
export function lightenSession(plan: TrainingPlan, key: string, easyPace: number, hrMax: number, gentle = false): Lighten | null {
  const s = plan.sessions.find((x) => keyOf(x) === key);
  if (!s || s.kind === 'race') return null;
  if (gentle && (s.kind === 'quality' || s.kind === 'long')) {
    const patch: SessionPatch = { kind: 'easy', name: `Footing facile ${COMEBACK_MIN} min`, durationMin: COMEBACK_MIN, distanceKm: undefined, steps: undefined };
    const out = apply(plan, [[key, patch]]);
    if (new Set(out.plan.sessions.map(keyOf)).size < out.plan.sessions.length) return null; // homonymes le même jour
    return { ...out, what: `Footing facile de ${COMEBACK_MIN} min au lieu de « ${s.name} »` };
  }
  const parts = s.steps ? parseSteps(s.steps) : null;
  if (s.steps && !parts) return null;
  const secOf = (p: StepPart[]) => stepBlocks(formatSteps(p), easyPace, hrMax)!.reduce((t, b) => t + b.sec, 0);
  const scaled = (next: StepPart[]) => {
    const r = secOf(next) / secOf(parts!);
    return {
      steps: formatSteps(next),
      ...(s.durationMin ? { durationMin: Math.round(s.durationMin * r) } : {}),
      ...(s.distanceKm ? { distanceKm: Math.round(s.distanceKm * r * 10) / 10 } : {}),
    };
  };

  // Le groupe de répétitions qui pèse le plus
  const main = s.kind === 'quality' && parts
    ? parts.map((p, i) => ({ p, i })).filter((x): x is { p: Extract<StepPart, { repeat: number }>; i: number } => 'repeat' in x.p && x.p.repeat > 1).sort((a, b) => secOf([b.p]) - secOf([a.p]))[0]
    : undefined;
  if (main) {
    const n = main.p.repeat;
    const repeat = Math.max(1, Math.round(n * KEEP_REPS));
    const patch = scaled(parts!.map((p, i) => (i === main.i ? { ...main.p, repeat } : p)));
    const name = renamed(s, patch.durationMin, patch.distanceKm).replace(new RegExp(`(?<!\\d)${n}(?=\\s*[×x*]\\s*\\(?\\d)`, 'i'), String(repeat));
    return { ...apply(plan, [[key, { ...patch, name }]]), what: `${repeat} × ${targetText(main.p.steps[0])} au lieu de ${n}` };
  }

  // Sinon la durée, par pas de 5 min (ou la distance seule, au demi-kilomètre)
  let patch: SessionPatch;
  if (parts) {
    const steps = parts.map((p, i) => ({ p, i, sec: secOf([p]) })).filter((x) => 'step' in x.p).sort((a, b) => b.sec - a.sec);
    const total = secOf(parts);
    const cut = total - Math.round((total * KEEP_TIME) / 300) * 300;
    const long = steps[0];
    if (!long || cut <= 0 || long.sec - cut < 300) return null;
    const step = (long.p as Extract<StepPart, { step: unknown }>).step;
    const keep = (long.sec - cut) / long.sec;
    const target = step.target.type === 'time' ? { type: 'time' as const, sec: Math.round((step.target.sec * keep) / 60) * 60 } : { type: 'distance' as const, m: Math.round((step.target.m * keep) / 100) * 100 };
    patch = scaled(parts.map((p, i) => (i === long.i ? { step: { ...step, target } } : p)));
  } else {
    const min = s.durationMin ? Math.round((s.durationMin * KEEP_TIME) / 5) * 5 : undefined;
    if (min !== undefined ? min < 15 || min >= s.durationMin! : !s.distanceKm || s.distanceKm < 3) return null;
    const r = min ? min / s.durationMin! : KEEP_TIME;
    patch = { ...(min ? { durationMin: min } : {}), ...(s.distanceKm ? { distanceKm: Math.round(s.distanceKm * r * (min ? 10 : 2)) / (min ? 10 : 2) } : {}) };
  }
  const what = patch.durationMin
    ? `${duration(patch.durationMin * 60)} au lieu de ${duration(s.durationMin! * 60)}`
    : patch.distanceKm ? `${num(patch.distanceKm, 1)} km au lieu de ${num(s.distanceKm!, 1)}` : `${duration(secOf(parseSteps(patch.steps!)!))} au lieu de ${duration(secOf(parts!))}`;
  return { ...apply(plan, [[key, { ...patch, name: renamed(s, patch.durationMin, patch.distanceKm) }]]), what };
}
