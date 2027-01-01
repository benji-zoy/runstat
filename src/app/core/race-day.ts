/**
 * Jour de course : bracelet d'allures et suivi pendant la course. Tous les temps viennent de la stratégie (`racePlan`), jamais
 * d'un second calcul : après un point « Passé », l'écart constaté est reporté tel quel sur les suivants. Le départ et les
 * passages restent sur l'appareil, avec le plan du départ (une synchro ou minuit ne le changent pas en pleine course).
 */
import { clock, num, pace } from './format';
import { GoalEvaluation } from './goals';
import { hourLabel } from './race-plan';

export interface RacePoint {
  km: number;
  label: string;
  /** Temps écoulé visé (probable sans chrono visé), en secondes depuis le départ */
  sec: number;
}

export interface RaceDayPlan {
  name: string;
  /** Dans l'ordre, l'arrivée en dernier */
  points: RacePoint[];
  gels: RacePoint[];
  gelEverySec: number | null;
  cutoffSec: number | null;
}

/** Course partie : départ et passages réels (ms), par rang du point */
export interface RaceRun {
  start: number;
  passed: Record<number, number>;
  plan: RaceDayPlan;
}

type Evaluated = Pick<GoalEvaluation, 'goal' | 'plan' | 'predicted'>;

export function raceDayPlan({ goal, plan }: Evaluated): RaceDayPlan {
  const last = plan.checkpoints.length - 1;
  return {
    name: goal.name,
    points: plan.checkpoints.map((c, i) => ({
      km: c.km,
      label: i === last ? 'Arrivée' : c.name ?? plan.segments.find((s) => c.km <= s.to)?.label ?? '',
      sec: c.target ?? c.realistic,
    })),
    gels: plan.gels.map((g) => ({ km: g.km, label: 'Gel', sec: g.target ?? g.realistic })),
    gelEverySec: plan.gelEverySec,
    cutoffSec: goal.cutoffSec ?? null,
  };
}

// --- Bracelet ---------------------------------------------------------------

/** Lignes lisibles d'un coup d'œil sur un écran verrouillé */
const MAX_ROWS = 16;

export interface PaceBand {
  name: string;
  facts: string;
  rows: { km: string; label: string; time: string }[];
  /** Points du parcours absents de l'image, faute de place */
  hidden: number;
}

export function paceBand(e: Evaluated): PaceBand {
  const { goal, plan } = e;
  const day = raceDayPlan(e);
  const time = (sec: number) => (plan.startMin === null ? clock(sec) : hourLabel(plan.startMin + sec / 60));
  const cruise = plan.segments.find((s) => s.label === 'Croisière');
  const facts = [
    goal.targetSec ? clock(goal.targetSec) : `≈ ${clock(e.predicted)}`,
    goal.kind !== 'road' ? null : plan.watch ? `${pace(plan.watch.shown)} à la montre` : cruise ? `${pace(cruise.target ?? cruise.realistic)} /km` : null,
    day.gels.length ? `gel${day.gels.length > 1 ? 's' : ''} au ${day.gels.map((g) => num(g.km)).join(', ')}` : null,
    day.gelEverySec ? `gel toutes les ${day.gelEverySec / 60} min` : null,
    day.cutoffSec ? `barrière ${time(day.cutoffSec)}` : null,
  ].filter(Boolean).join(' · ');

  const near = (a: RacePoint, b: RacePoint) => Math.abs(a.km - b.km) < 0.3;
  const points = day.points.map((p) => (day.gels.some((g) => near(g, p)) ? { ...p, label: `${p.label} · gel` } : p));
  const extra = day.gels.filter((g) => !day.points.some((p) => near(g, p)));
  // Trop de points de passage (GPX) : répartis régulièrement, l'arrivée toujours gardée
  const room = MAX_ROWS - extra.length, n = points.length;
  const kept = n <= room ? points : Array.from({ length: room }, (_, i) => points[Math.ceil(((i + 1) * n) / room) - 1]);
  return {
    name: goal.name,
    facts,
    rows: [...kept, ...extra].sort((a, b) => a.km - b.km).map((p) => ({ km: num(p.km, 1), label: p.label, time: time(p.sec) })),
    hidden: n - kept.length,
  };
}

// --- Pendant la course --------------------------------------------------------

/** Un gel reste affiché « maintenant » ce temps-là après son heure (s) */
const GEL_HOLD = 120;

export function raceState(run: RaceRun, now: number) {
  const { points, gels, gelEverySec, cutoffSec } = run.plan;
  const at = (i: number): number | null => (run.passed[i] === undefined ? null : (run.passed[i] - run.start) / 1000);
  const last = points.reduce((m, _, i) => (at(i) === null ? m : i), -1);
  const delay = last < 0 ? null : at(last)! - points[last].sec;
  const finished = last >= 0 && last === points.length - 1;
  const elapsed = finished ? at(last)! : Math.max(0, (now - run.start) / 1000);
  const rows = points.map((p, i) => ({ ...p, i, passed: at(i), ahead: i > last, probable: p.sec + (delay ?? 0) }));
  const finish = rows.at(-1)?.probable ?? null;

  let gel: { sec: number; km: number | null } | null = null;
  if (!finished && gelEverySec) {
    const sec = Math.max(1, Math.ceil((elapsed - GEL_HOLD) / gelEverySec)) * gelEverySec;
    // Plus de gel dans le dernier quart d'heure
    if (finish === null || sec < Math.max(finish, elapsed) - 900) gel = { sec, km: null };
  } else if (!finished) {
    const g = gels.map((x) => ({ km: x.km, sec: x.sec + (delay ?? 0) }))
      .find((x) => (last < 0 || x.km >= points[last].km) && x.sec + GEL_HOLD > elapsed);
    gel = g ?? null;
  }

  return {
    elapsed,
    finished,
    /** Retard (+) ou avance (−) au dernier point passé, en secondes ; null avant le premier */
    delay,
    rows,
    next: rows[last + 1] ?? null,
    gel,
    cutoff: cutoffSec ? { left: cutoffSec - elapsed, margin: finish === null ? null : cutoffSec - finish } : null,
  };
}

export type RaceState = ReturnType<typeof raceState>;

/** « 2:10 de retard », « 0:40 d'avance » */
export function delayText(sec: number): string {
  if (Math.abs(sec) < 5) return 'Pile dans les temps';
  return `${clock(Math.abs(sec))} ${sec > 0 ? 'de retard' : 'd’avance'}`;
}

/** Départ corrigé à « HH:MM[:SS] », le jour le plus proche du départ noté ; null si illisible ou pas encore arrivé */
export function correctStart(run: RaceRun, time: string, now: number): RaceRun | null {
  const m = time.match(/^(\d\d):(\d\d)(?::(\d\d))?/);
  if (!m) return null;
  const start = [-1, 0, 1].map((k) => {
    const d = new Date(run.start);
    d.setDate(d.getDate() + k);
    return d.setHours(+m[1], +m[2], +(m[3] ?? 0), 0);
  }).reduce((a, b) => (Math.abs(b - run.start) < Math.abs(a - run.start) ? b : a));
  if (start > now) return null;
  return { ...run, start, passed: Object.fromEntries(Object.entries(run.passed).filter(([, t]) => t >= start)) };
}

// --- Stockage -----------------------------------------------------------------

const key = (goalId: string) => `runstat-jour-j-${goalId}`;

export function loadRace(goalId: string): RaceRun | null {
  try {
    const r = JSON.parse(localStorage.getItem(key(goalId)) ?? 'null') as RaceRun | null;
    return r && Number.isFinite(r.start) && r.passed && Array.isArray(r.plan?.points) && Array.isArray(r.plan.gels) ? r : null;
  } catch {
    return null;
  }
}

/** Faux si l'appareil refuse d'écrire (navigation privée, stockage plein) : la course ne survivrait pas à un rechargement */
export function saveRace(goalId: string, run: RaceRun | null): boolean {
  try {
    if (run) localStorage.setItem(key(goalId), JSON.stringify(run));
    else localStorage.removeItem(key(goalId));
    return true;
  } catch {
    return false;
  }
}

/** Course partie et pas arrivée ; un départ de plus de trois jours est un oubli */
export function raceRunning(goalId: string, now = Date.now()): boolean {
  const r = loadRace(goalId);
  return !!r && now - r.start < 72 * 3_600_000 && !raceState(r, now).finished;
}
