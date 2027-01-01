import type { Activity, Cycle, Goal, PlanKind, PlanSession } from './models';
import { currentSessions, reachableVolume } from './plan';
import { addDays, isoDay, parseDay, startOfWeek } from './stats';

/**
 * Plan simple fait par RunStat, sans IA : reprise, endurance, 5 et 10 km sur route, sous 25 km par semaine. En minutes, tout en
 * aisance, deux ou trois séances par semaine, course et marche tant que courir 25 min d'affilée n'est pas acquis. Fonctions pures ;
 * le résultat est un plan ordinaire (mêmes séances que l'import).
 */

export const SIMPLE_MAX_KM = 25;
export const SIMPLE_REFUSAL = 'Le plan simple de RunStat couvre la reprise, l’endurance et les 5 et 10 km sur route, sous 25 km par semaine. Ici, une IA ou un coach fera mieux.';

const near = (km: number, d: number) => Math.abs(km - d) / d <= 0.05;

/** Volume réellement couru sur les 4 dernières semaines, par semaine */
function lately(acts: Activity[], today: string) {
  const since = isoDay(addDays(parseDay(today), -27));
  const runs = acts.filter((a) => a.date >= since && a.date <= today);
  return { runs, km: runs.reduce((t, a) => t + a.distanceKm, 0) / 4, min: runs.reduce((t, a) => t + a.durationSec, 0) / 240 };
}

/** Ce cas est-il couvert ? Une course qui en prépare une autre suit le plan de celle-ci */
export function simpleCovers(what: { goal: Goal; goals: Goal[] } | { cycle: Pick<Cycle, 'focus'> }, acts: Activity[], today: string): boolean {
  if ('cycle' in what && what.cycle.focus === 'restart') return true;
  if (lately(acts, today).km >= SIMPLE_MAX_KM) return false;
  if ('cycle' in what) return what.cycle.focus === 'endurance';
  const { goal: g, goals } = what;
  return g.kind === 'road' && !g.parent && !g.cycle && !goals.some((x) => x.parent === g.id) && (near(g.distanceKm, 5) || near(g.distanceKm, 10));
}

export interface SimplePlanInput {
  today: string;
  /** Premier et dernier jour possibles (jour de la course, fin du cycle) */
  start: string;
  end: string;
  /** Course ou test du dernier jour */
  race: { name: string; km: number; timed: boolean } | null;
  /** Cycle « Reprendre » : course et marche dans tous les cas */
  restart: boolean;
  acts: Activity[];
  /** Jours possibles (0 = lundi) ; vide : indifférent */
  days: number[];
  /** Allure facile habituelle (s/km) */
  easyPace: number;
  /** Gêne récente ou retour de blessure */
  sore: boolean;
  /** Longueur de l'arrêt dont on revient (`comeback`), null sinon */
  stopDays: number | null;
  /** Récupération d'une course en cours : pas de sortie longue jusque-là */
  calmUntil?: string | null;
}

export interface SimplePlan {
  sessions: PlanSession[];
  /** Ce qu'il faut savoir avant d'enregistrer, en clair */
  notes: string[];
  /** Le plan amène à courir la distance d'affilée */
  ready: boolean;
}

/** Étapes de la course et marche (min de course, min de marche), une par semaine ; ensuite, course d'affilée */
const LEVELS = [[1, 2], [2, 2], [2, 1], [3, 1], [5, 1], [8, 1], [12, 1]];
/** Course d'affilée déjà acquise */
const RUNNING = LEVELS.length + 1;
const WALK_MAX = 30;
/** Première semaine sans marcher : 12 min de suite ne préparent pas à 40 */
const FIRST_RUN = 25;
/** Plus lent que 9 min/km sur route : surtout de la marche */
const WALK_PACE = 540;
const floor5 = (x: number) => Math.floor(x / 5) * 5;
const gapDays = (a: string, b: string) => Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / 86_400_000);

/** Jours de course les plus espacés possible (la semaine boucle), un jour de week-end compris à égalité */
function pickDays(days: number[], n: number): { days: number[]; gap: number } {
  const all = days.length ? [...days].sort((a, b) => a - b) : [0, 1, 2, 3, 4, 5, 6];
  let best = { days: all, gap: 0, score: -1 };
  const walk = (from: number, set: number[]) => {
    if (set.length === n) {
      const gap = Math.min(...set.map((d, i) => (i + 1 < set.length ? set[i + 1] - d : set[0] + 7 - d)));
      const score = gap * 3 + (set.includes(6) ? 2 : set.includes(5) ? 1 : 0);
      if (score > best.score) best = { days: set, gap, score };
      return;
    }
    for (let k = from; k < all.length; k++) walk(k + 1, [...set, all[k]]);
  };
  walk(0, []);
  return n > 2 && best.gap < 2 ? pickDays(days, n - 1) : best;
}

function session(date: string, kind: PlanKind, min: number, level: number, phase: string, strides = false): PlanSession {
  if (level < LEVELS.length) {
    const [run, walk] = LEVELS[level];
    const reps = Math.max(1, Math.round(min / (run + walk)));
    return { date, kind, name: 'Course et marche', durationMin: reps * (run + walk), steps: `${reps}×(${run}' Z2 / ${walk}' Z1)`, phase };
  }
  if (strides) return { date, kind, name: 'Footing et lignes droites', durationMin: min, steps: `${min - 10}' Z2 + 4×(20 s Z5 / 1' Z1) + 5' Z2`, phase };
  return { date, kind, name: kind === 'long' ? 'Sortie longue en aisance' : 'Footing en aisance', durationMin: min, steps: `${min}' Z2`, phase };
}

function build(i: SimplePlanInput): { sessions: PlanSession[]; ready: boolean; close: boolean } {
  const ref = parseDay(i.today);
  const { runs, min: weekMin } = lately(i.acts, i.today);
  const steady = runs.some((a) => a.durationSec >= 25 * 60 && (a.kind === 'trail' || a.durationSec / a.distanceKm <= WALK_PACE));
  let level = steady && !i.restart && i.stopDays === null ? RUNNING : i.sore || (i.stopDays ?? 0) >= 30 || !runs.length ? 0 : steady ? 4 : 2;

  // Volume (min/sem) : ce qui a été couru, +10 % par semaine de construction, jusqu'à ce que la distance demande
  const first = Math.max(40, weekMin * (i.sore ? 0.8 : 1));
  const short = !!i.race && i.race.km <= 6;
  const target = Math.max(first, !i.race || i.restart ? first * 1.5 : short ? 130 : 180);
  const budget = (k: number) => Math.min(target, (reachableVolume((first * 60) / i.easyPace, k) * i.easyPace) / 60);
  const maxLong = i.race ? (short ? 50 : 80) : 75;
  const most = currentSessions(i.acts, ref) >= 2 ? 3 : 2;
  const regular = [0, 1, 2, 3].every((w) => runs.filter((a) => Math.floor(gapDays(a.date, i.today) / 7) === w).length >= 2);

  const sessions: PlanSession[] = [];
  const last: string[] = [];
  let longest = runs.reduce((m, a) => Math.max(m, floor5(a.durationSec / 60)), 20);
  let easy = 20, long = 20, n = 2, k = 0, full = first, used = level, close = false;
  let week = 0;
  // Déjà couru aujourd'hui : à partir de demain
  const from = i.start <= i.today && runs.some((a) => a.date === i.today) ? isoDay(addDays(ref, 1)) : i.start;
  for (let monday = startOfWeek(parseDay(from)); isoDay(monday) <= i.end; monday = addDays(monday, 7)) {
    // Jamais plus que ce que la dernière semaine pleine permet (course et marche : séances plafonnées)
    const b = Math.min(budget(k), full * 1.1 + 4);
    const count = most === 3 && b >= 70 ? 3 : 2;
    const picked = pickDays(i.days, count);
    const ran = runs.filter((a) => a.date >= isoDay(monday)).length;
    const dates = picked.days.slice(Math.min(ran, picked.days.length)).map((d) => isoDay(addDays(monday, d))).filter((d) => d >= from && d <= i.end);
    // Les 7 derniers jours avant la course : à part, plus bas
    last.push(...dates.filter((d) => i.race && gapDays(d, i.end) <= 7));
    const train = dates.filter((d) => !i.race || gapDays(d, i.end) > 7);
    if (!train.length) continue;
    close ||= picked.gap < 2;
    const light = week % 4 === 3;
    if (!light) {
      if (picked.days.length !== n) {
        n = picked.days.length;
        easy = 20;
        long = Math.max(20, Math.min(long, floor5(b - easy * (n - 1))));
      }
      const cap = level <= LEVELS.length ? WALK_MAX : maxLong;
      const room = Math.min(cap, longest + 10);
      for (;;) {
        const left = b - long - easy * (n - 1);
        if (long < 1.5 * easy && long + 5 <= room && left >= 5) long += 5;
        else if (easy + 5 <= Math.min(long, cap) && left >= 5 * (n - 1)) easy += 5;
        else if (long < 1.8 * easy && long + 5 <= room && left >= 5) long += 5;
        else break;
      }
      longest = Math.max(longest, long);
      full = long + easy * (n - 1);
      used = level;
    }
    const at = light && used < LEVELS.length ? Math.max(0, used - 1) : used;
    const size = (min: number) => (light ? Math.max(15, floor5(min * 0.7)) : used === LEVELS.length ? Math.min(min, FIRST_RUN) : min);
    const phase = light ? 'Semaine légère' : i.restart ? 'Reprise' : 'Foncier';
    const weekend = picked.days.filter((d) => d >= 5).at(-1) ?? picked.days.at(-1)!;
    const strides = !!i.race?.timed && !i.sore && !i.restart && !light && (regular || week >= 4) && used > LEVELS.length;
    train.forEach((d, x) => {
      const isLong = d === isoDay(addDays(monday, weekend));
      if (isLong) sessions.push(session(d, light || (i.calmUntil && d <= i.calmUntil) ? 'easy' : 'long', size(long), at, phase));
      else sessions.push(session(d, 'easy', size(easy), at, phase, strides && x === 0 && easy >= 20));
    });
    if (!light) {
      k++;
      level++;
    }
    week++;
  }
  if (!i.race) return { sessions, ready: true, close };
  const calm = last.filter((d) => gapDays(d, i.end) >= 2);
  const fresh = Math.min(30, Math.max(15, floor5((0.5 * full) / calm.length)));
  for (const d of calm) sessions.push(session(d, 'easy', fresh, used, 'Affûtage'));
  const raceMin = (i.race.km * (used < LEVELS.length ? Math.max(480, i.easyPace) : i.easyPace)) / 60;
  const ready = used >= LEVELS.length && longest >= 0.65 * raceMin;
  sessions.push({ date: i.end, kind: 'race', name: i.race.name.slice(0, 100), distanceKm: i.race.km, phase: 'Affûtage' });
  return { sessions, ready, close };
}

export function simplePlan(i: SimplePlanInput): SimplePlan {
  const { sessions, ready, close } = build(i);
  const notes: string[] = [];
  if (!sessions.some((s) => s.kind !== 'race')) return { sessions: [], ready: false, notes: [i.race ? 'La course est trop proche pour un plan : un ou deux footings très faciles, puis du repos.' : 'Aucune séance ne tient dans ces dates.'] };
  if (i.race && !ready) {
    const more = Array.from({ length: 20 }, (_, w) => w + 1).find((w) => build({ ...i, end: isoDay(addDays(parseDay(i.end), 7 * w)) }).ready);
    notes.push(`C'est court pour courir ${i.race.km.toLocaleString('fr-FR')} km d'affilée, et le plan ne force pas. Le jour J, alterne course et marche${i.race.timed ? ' sans penser au chrono' : ''}, ou choisis une course ${more ? `environ ${more} semaine${more > 1 ? 's' : ''} ` : ''}plus tard.`);
  }
  if (i.sore) notes.push('Si ça fait mal, arrête la séance et attends que la douleur parte. Si elle dure, vois un professionnel de santé.');
  if (close) notes.push('Avec ces jours, deux séances se suivent : si tu peux, ajoute un jour plus éloigné.');
  return { sessions, notes, ready };
}
