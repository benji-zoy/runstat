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
  /** Barrière à ce point : temps maximal depuis le départ */
  cutoffSec?: number;
  /** D+ / D− depuis le point précédent, avec un tracé GPX */
  gain?: number;
  loss?: number;
}

export interface RaceDayPlan {
  name: string;
  /** Dans l'ordre, l'arrivée en dernier */
  points: RacePoint[];
  gels: RacePoint[];
  gelEverySec: number | null;
  cutoffSec: number | null;
  /** Jour et heure de départ (minutes), absents d'une course partie avec une version précédente */
  date?: string;
  startMin?: number | null;
}

/** Course partie : départ et passages réels (ms), par rang du point */
export interface RaceRun {
  start: number;
  passed: Record<number, number>;
  plan: RaceDayPlan;
  /** « J'arrête la course » (ms) */
  stopped?: number;
  /** Dernier gel pris : son km, ou son heure (s) quand ils sont réguliers */
  gelDone?: number;
}

type Evaluated = Pick<GoalEvaluation, 'goal' | 'plan' | 'predicted'>;

export function raceDayPlan({ goal, plan }: Evaluated): RaceDayPlan {
  const last = plan.checkpoints.length - 1;
  return {
    name: goal.name,
    points: plan.checkpoints.map((c, i) => ({
      km: c.km,
      label: i === last ? 'Arrivée' : c.name ?? `Km ${num(c.km)}`,
      sec: c.target ?? c.realistic,
      ...(c.cutoffSec ? { cutoffSec: c.cutoffSec } : {}),
      ...(c.gain !== undefined ? { gain: c.gain, loss: c.loss } : {}),
    })),
    date: goal.date,
    startMin: goal.startTime ? Number(goal.startTime.slice(0, 2)) * 60 + Number(goal.startTime.slice(3, 5)) : null,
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
  rows: { km: string; label: string; time: string; barrier: string | null; gain: number | null }[];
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
  // La colonne des km dit déjà « Km 10 » : pas de nom pour un point sans nom
  const named = day.points.map((p) => (p.label === `Km ${num(p.km)}` ? { ...p, label: '' } : p));
  const points = named.map((p) => (day.gels.some((g) => near(g, p)) ? { ...p, label: p.label ? `${p.label} · gel` : 'gel' } : p));
  const extra = day.gels.filter((g) => !day.points.some((p) => near(g, p)));
  // Trop de points de passage (GPX) : répartis régulièrement, l'arrivée toujours gardée
  const n = points.length;
  const room = MAX_ROWS - extra.length;
  let kept = points;
  if (n > room) {
    // Les barrières restent toujours
    const must = points.slice(0, -1).filter((p) => p.cutoffSec);
    const others = points.filter((p) => !must.includes(p));
    const free = Math.max(1, room - must.length);
    kept = [...must, ...Array.from({ length: Math.min(free, others.length) }, (_, i) => others[Math.ceil(((i + 1) * others.length) / Math.min(free, others.length)) - 1])];
  }
  return {
    name: goal.name,
    facts,
    rows: [...kept, ...extra].sort((a, b) => a.km - b.km).map((p) => ({
      km: num(p.km, 1), label: p.label, time: time(p.sec), barrier: p.cutoffSec ? time(p.cutoffSec) : null, gain: p.gain ?? null,
    })),
    hidden: n - kept.length,
  };
}

/** « À emporter » : ce qu'on relit la veille en trente secondes */
export function takeaway(e: Evaluated): { title: string; text: string }[] {
  const { goal, plan } = e;
  const day = raceDayPlan(e);
  const finish = day.points.at(-1)!;
  const time = (sec: number) => (day.startMin == null ? clock(sec) : hourLabel(day.startMin + sec / 60));
  const mid = day.points.slice(0, -1).reduce<RacePoint | null>((m, p) => (!m || Math.abs(p.km - goal.distanceKm / 2) < Math.abs(m.km - goal.distanceKm / 2) ? p : m), null);
  const at = day.startMin == null ? ' en ' : ' vers ';
  const count = day.gelEverySec ? Math.max(1, Math.floor((e.predicted - 900) / day.gelEverySec)) : 0;
  const barriers = day.points.filter((p) => p.cutoffSec).map((p) => `${p === finish ? 'arrivée' : `km ${num(p.km, 1)}`} : ${time(p.cutoffSec!)}`);
  return [
    { title: 'Chrono', text: `${goal.targetSec ? clock(goal.targetSec) : `≈ ${clock(e.predicted)}`}${goal.kind === 'road' ? ` · ${pace((goal.targetSec ?? e.predicted) / goal.distanceKm)} /km` : ''}` },
    { title: 'Repères', text: [
      day.startMin == null ? null : `départ ${hourLabel(day.startMin)}`,
      mid ? `km ${num(mid.km, 1)}${at}${time(mid.sec)}` : null,
      `arrivée${at}${time(finish.sec)}`,
    ].filter(Boolean).join(' · ') },
    { title: 'Gels', text: day.gelEverySec ? `1 toutes les ${day.gelEverySec / 60} min, ${count} au moins à emporter`
      : day.gels.length ? `1 avant le départ, puis km ${day.gels.map((g) => num(g.km)).join(' et ')}` : 'aucun pendant la course' },
    { title: 'Eau', text: plan.water },
    { title: 'Tenue', text: plan.outfit ?? 'à choisir avec la météo, 15 jours avant' },
    ...(barriers.length ? [{ title: 'Barrières', text: barriers.join(' · ') }] : []),
  ];
}

// --- Pendant la course --------------------------------------------------------

export function raceState(run: RaceRun, now: number) {
  const { points, gels, gelEverySec, cutoffSec } = run.plan;
  const at = (i: number): number | null => (run.passed[i] === undefined ? null : (run.passed[i] - run.start) / 1000);
  const last = points.reduce((m, _, i) => (at(i) === null ? m : i), -1);
  const arrived = last >= 0 && last === points.length - 1;
  const abandoned = !arrived && run.stopped !== undefined;
  const finished = arrived || abandoned;
  const elapsed = arrived ? at(last)! : Math.max(0, ((abandoned ? run.stopped! : now) - run.start) / 1000);
  const measured = last < 0 ? null : at(last)! - points[last].sec;
  const coming = finished ? undefined : points[last + 1];
  // Un point attendu et pas validé est déjà un retard : la marge doit baisser tant qu'on n'y est pas
  const overdue = coming ? Math.max(0, elapsed - coming.sec - (measured ?? 0)) : 0;
  const delay = overdue > 0 ? elapsed - coming!.sec : measured;
  const rows = points.map((p, i) => ({ ...p, i, passed: at(i), ahead: i > last, probable: p.sec + (delay ?? 0) }));
  const finish = rows.at(-1)?.probable ?? null;

  const done = run.gelDone ?? 0;
  let gel: { sec: number; km: number | null } | null = null;
  if (!finished && gelEverySec) {
    // Le dernier dû, tant qu'il n'est pas pris ; sinon le prochain. Plus de gel dans le dernier quart d'heure
    const sec = Math.max(gelEverySec, Math.floor(elapsed / gelEverySec) * gelEverySec, (Math.floor(done / gelEverySec) + 1) * gelEverySec);
    if (finish === null || sec < Math.max(finish, elapsed) - 900) gel = { sec, km: null };
  } else if (!finished) {
    // Sur le dernier passage noté seulement : sans « Passé », un gel doit quand même finir par être dû
    const left = gels.map((x) => ({ km: x.km, sec: x.sec + (measured ?? 0) }))
      .filter((x) => x.km > done && (last < 0 || x.km >= points[last].km));
    gel = left.filter((x) => x.sec <= elapsed).at(-1) ?? left[0] ?? null;
  }

  const limit = rows.map((r) => ({ ...r, cutoffSec: r.cutoffSec ?? (r.i === points.length - 1 ? cutoffSec ?? undefined : undefined) }))
    .find((r) => r.ahead && r.cutoffSec);

  return {
    elapsed,
    finished,
    abandoned,
    /** Retard (+) ou avance (−) : au dernier point passé, ou face au point attendu et pas validé ; null avant */
    delay,
    /** Temps écoulé depuis l'heure à laquelle le prochain point était attendu (s) */
    overdue,
    rows,
    next: finished ? null : rows[last + 1] ?? null,
    gel,
    /** Prochaine barrière : temps qui reste, et marge à l'heure probable */
    cutoff: limit ? {
      km: limit.km, label: limit.label, final: limit.i === points.length - 1,
      left: limit.cutoffSec! - elapsed, margin: limit.cutoffSec! - limit.probable, limit: limit.cutoffSec!,
    } : null,
  };
}

/** Le passage noté maintenant au point `i` demande une confirmation : l'arrivée, ou bien plus tôt que possible (poche, gant) */
export function doubtfulPass(run: RaceRun, i: number, now: number): 'finish' | 'early' | null {
  const { points } = run.plan;
  if (i === points.length - 1) return 'finish';
  const prev = points.reduce((m, _, j) => (j < i && run.passed[j] !== undefined ? j : m), -1);
  const since = (now - (prev < 0 ? run.start : run.passed[prev])) / 1000;
  // Moins de 60 % du temps prévu depuis le dernier point : personne ne va 40 % plus vite que son plan
  return since < 0.6 * (points[i].sec - (prev < 0 ? 0 : points[prev].sec)) ? 'early' : null;
}

/** Temps relevés face au plan figé au départ, tronçon par tronçon (un point non noté rejoint le suivant) */
export function raceSplits(run: RaceRun) {
  let km = 0, total = 0, planned = 0;
  return run.plan.points.flatMap((p, i) => {
    if (run.passed[i] === undefined) return [];
    const t = (run.passed[i] - run.start) / 1000;
    const row = { from: km, km: p.km, label: p.label, total: t, split: t - total, planned: p.sec - planned, gap: t - p.sec };
    [km, total, planned] = [p.km, t, p.sec];
    return [row];
  });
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

/** Course partie, ni arrivée ni arrêtée ; un départ de plus de trois jours est un oubli */
export function raceRunning(goalId: string, now = Date.now()): boolean {
  const r = loadRace(goalId);
  return !!r && now - r.start < 72 * 3_600_000 && !raceState(r, now).finished;
}
