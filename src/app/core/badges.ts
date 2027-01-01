import { Activity, Goal } from './models';
import { addDays, isoDay, parseDay, startOfWeek } from './stats';
import { eddington, effortIn, startHour, startPlaces } from './insights';
import { goalResult } from './goals';
import { trackLaps, type TrackLaps } from './track-laps';
import { C } from '../ui/palette';
import type { IconName } from '../ui/icon';

// ---------------------------------------------------------------------------
// Niveaux par distance cumulée (inspirés des niveaux Nike Run Club)
// ---------------------------------------------------------------------------

export interface Level {
  name: string;
  min: number;
  color: string;
}

export const LEVELS: Level[] = [
  { name: 'Jaune', min: 0, color: '#f5d300' },
  { name: 'Orange', min: 50, color: '#ff8a00' },
  { name: 'Vert', min: 250, color: '#2fbf4a' },
  { name: 'Bleu', min: 1000, color: C.s1 },
  { name: 'Violet', min: 2500, color: '#9b6bff' },
  { name: 'Noir', min: 5000, color: 'var(--text-primary)' },
  { name: 'Volt', min: 15000, color: '#d4ff3a' },
];

export function levelFor(km: number): { level: Level; next: Level | null; progress: number } {
  let i = 0;
  while (i + 1 < LEVELS.length && km >= LEVELS[i + 1].min) i++;
  const level = LEVELS[i];
  const next = LEVELS[i + 1] ?? null;
  const progress = next ? (km - level.min) / (next.min - level.min) : 1;
  return { level, next, progress };
}

// ---------------------------------------------------------------------------
// Badges
// ---------------------------------------------------------------------------

export interface BadgeResult {
  /** Date (YYYY-MM-DD) à laquelle le badge a été obtenu */
  earned: string | null;
  /** Nombre de fois obtenu (badges répétables) */
  times?: number;
  /** Avancement 0..1 si pas encore obtenu */
  progress: number;
  /** Texte d'avancement : « 7 / 10 sorties » */
  hint: string;
}

/** Ce que certains badges lisent en plus des sorties : objectifs (courses déclarées, objectif tenu), traces GPS (piste) */
export interface BadgeContext {
  goals?: Goal[];
  /** routes.json, chargé à la demande : null tant qu'il ne l'est pas */
  routes?: Record<string, string> | null;
}

export interface Badge {
  id: string;
  family: string;
  icon: IconName;
  name: string;
  description: string;
  eval: (acts: Activity[], ctx?: BadgeContext) => BadgeResult;
}

/** Badge obtenu quand une valeur cumulée atteint un seuil (sorties triées par date) */
function cumulative(target: number, value: (a: Activity) => number, unit: (n: number) => string) {
  return (acts: Activity[]): BadgeResult => {
    let total = 0;
    for (const a of acts) {
      total += value(a);
      if (total >= target) return { earned: a.date, progress: 1, hint: '' };
    }
    return { earned: null, progress: total / target, hint: `${unit(total)} / ${unit(target)}` };
  };
}

/** Badge obtenu à la N-ième sortie qui satisfait un critère */
function countOf(target: number, pred: (a: Activity) => boolean, noun = 'sorties') {
  return (acts: Activity[]): BadgeResult => {
    let n = 0;
    for (const a of acts) {
      if (pred(a) && ++n >= target) return { earned: a.date, progress: 1, hint: '', times: Math.floor(acts.filter(pred).length / target) };
    }
    return { earned: null, progress: n / target, hint: `${n} / ${target} ${noun}` };
  };
}

/** Badge « une sortie au moins égale à » avec le meilleur résultat comme avancement */
function single(target: number, value: (a: Activity) => number | null, unit: (n: number) => string) {
  return (acts: Activity[]): BadgeResult => {
    let best = 0;
    let times = 0;
    let earned: string | null = null;
    for (const a of acts) {
      const v = value(a) ?? 0;
      best = Math.max(best, v);
      if (v >= target) {
        times++;
        earned ??= a.date;
      }
    }
    return earned
      ? { earned, times, progress: 1, hint: '' }
      : { earned: null, progress: best / target, hint: `Meilleur : ${unit(best)} / ${unit(target)}` };
  };
}

/** Totaux par clé de regroupement (semaine, mois…) ; badge à la première clé qui atteint le seuil */
function bucketed(target: number, key: (a: Activity) => string, value: (a: Activity) => number, unit: (n: number) => string) {
  return (acts: Activity[]): BadgeResult => {
    const totals = new Map<string, number>();
    let earned: string | null = null;
    let best = 0;
    for (const a of acts) {
      const k = key(a);
      const t = (totals.get(k) ?? 0) + value(a);
      totals.set(k, t);
      best = Math.max(best, t);
      if (t >= target && !earned) earned = a.date;
    }
    const times = [...totals.values()].filter((t) => t >= target).length;
    return earned
      ? { earned, times, progress: 1, hint: '' }
      : { earned: null, progress: best / target, hint: `Meilleur : ${unit(best)} / ${unit(target)}` };
  };
}

/** Plus longue série de jours consécutifs, avec la date où la série atteint `target` */
function dayStreak(target: number) {
  return (acts: Activity[]): BadgeResult => {
    const days = [...new Set(acts.map((a) => a.date))].sort();
    let run = 0, best = 0, prev: string | null = null;
    for (const d of days) {
      run = prev && isoDay(addDays(parseDay(prev), 1)) === d ? run + 1 : 1;
      best = Math.max(best, run);
      if (run >= target) return { earned: d, progress: 1, hint: '' };
      prev = d;
    }
    return { earned: null, progress: best / target, hint: `Record : ${best} / ${target} jours` };
  };
}

function weekStreak(target: number) {
  return (acts: Activity[]): BadgeResult => {
    const weeks = [...new Set(acts.map((a) => isoDay(startOfWeek(parseDay(a.date)))))].sort();
    let run = 0, best = 0, prev: string | null = null;
    for (const w of weeks) {
      run = prev && isoDay(addDays(parseDay(prev), 7)) === w ? run + 1 : 1;
      best = Math.max(best, run);
      if (run >= target) return { earned: isoDay(addDays(parseDay(w), 6)), progress: 1, hint: '' };
      prev = w;
    }
    return { earned: null, progress: best / target, hint: `Record : ${best} / ${target} semaines` };
  };
}

/** Le total mensuel augmente `target` mois de suite */
function monthlyStairs(target: number, value: (acts: Activity[]) => number, label: string) {
  return (acts: Activity[]): BadgeResult => {
    const byMonth = new Map<string, Activity[]>();
    for (const a of acts) {
      const k = a.date.slice(0, 7);
      if (!byMonth.has(k)) byMonth.set(k, []);
      byMonth.get(k)!.push(a);
    }
    const months = [...byMonth.keys()].sort();
    let run = 0, best = 0, prevVal = -Infinity, prevKey: string | null = null;
    for (const m of months) {
      const v = value(byMonth.get(m)!);
      const consecutive = prevKey !== null && nextMonth(prevKey) === m;
      run = consecutive && v > prevVal ? run + 1 : 0;
      best = Math.max(best, run);
      if (run >= target) return { earned: byMonth.get(m)!.at(-1)!.date, progress: 1, hint: '' };
      prevVal = v;
      prevKey = m;
    }
    return { earned: null, progress: best / target, hint: `Record : ${best} / ${target} mois de hausse ${label}` };
  };
}

function nextMonth(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** Une sortie un jour précis de l'année (MM-DD) */
function onDay(mmdd: string[]) {
  return (acts: Activity[]): BadgeResult => {
    const hits = acts.filter((a) => mmdd.includes(a.date.slice(5)));
    return hits.length
      ? { earned: hits[0].date, times: new Set(hits.map((a) => a.date)).size, progress: 1, hint: '' }
      : { earned: null, progress: 0, hint: 'Rendez-vous le jour J' };
  };
}

/** Badge obtenu à la première sortie qui satisfait un critère ; « times » = nombre de jours différents */
function whenever(pred: (a: Activity) => boolean, hint = 'Pas encore') {
  return (acts: Activity[]): BadgeResult => {
    const hits = acts.filter(pred);
    return hits.length
      ? { earned: hits[0].date, times: new Set(hits.map((a) => a.date)).size, progress: 1, hint: '' }
      : { earned: null, progress: 0, hint };
  };
}

/** Une sortie où la valeur descend jusqu'au seuil (froid) ; avancement mesuré depuis `from` */
function lowest(target: number, from: number, value: (a: Activity) => number | null | undefined, unit: (n: number) => string) {
  return (acts: Activity[]): BadgeResult => {
    let best = Infinity;
    let times = 0;
    let earned: string | null = null;
    for (const a of acts) {
      const v = value(a);
      if (v == null) continue;
      best = Math.min(best, v);
      if (v <= target) {
        times++;
        earned ??= a.date;
      }
    }
    if (earned) return { earned, times, progress: 1, hint: '' };
    if (best === Infinity) return { earned: null, progress: 0, hint: 'Pas encore de météo' };
    return { earned: null, progress: Math.max(0, Math.min(1, (from - best) / (from - target))), hint: `Record : ${unit(best)} / ${unit(target)}` };
  };
}

/** Par groupe (semaine, mois, année) : obtenu le jour où un groupe remplit `done` pour la première fois */
function groupedUntil(key: (a: Activity) => string, done: (as: Activity[]) => boolean, hint: (best: number) => string, score: (as: Activity[]) => number) {
  return (acts: Activity[]): BadgeResult => {
    const groups = new Map<string, Activity[]>();
    let earned: string | null = null;
    let best = 0;
    const reached = new Set<string>();
    for (const a of acts) {
      const k = key(a);
      const g = groups.get(k) ?? [];
      g.push(a);
      groups.set(k, g);
      best = Math.max(best, score(g));
      if (!reached.has(k) && done(g)) {
        reached.add(k);
        earned ??= a.date;
      }
    }
    return earned ? { earned, times: reached.size, progress: 1, hint: '' } : { earned: null, progress: best, hint: hint(best) };
  };
}

/** Eddington n : n jours différents à n km ou plus */
function eddingtonOf(target: number) {
  return (acts: Activity[]): BadgeResult => {
    const { e } = eddington(acts);
    const days = new Map<string, number>();
    for (const a of acts) days.set(a.date, (days.get(a.date) ?? 0) + a.distanceKm);
    const n = [...days.values()].filter((d) => d >= target).length;
    if (e >= target) {
      let count = 0;
      const hit = [...days.entries()].sort().find(([, v]) => v >= target && ++count >= target);
      return { earned: hit?.[0] ?? null, progress: 1, hint: '' };
    }
    return { earned: null, progress: n / target, hint: `${n} / ${target} jours à ${target} km` };
  };
}

/** Temps de chaque km complet : splits, sinon tours au km */
function kmTimes(a: Activity): number[] {
  return a.splits?.length ? a.splits : (a.km?.filter((k) => k[0] >= 990).map((k) => k[1]) ?? []);
}

/** Chrono le plus rapide sur une distance (meilleur effort FIT, allure d'une sortie de la distance, temps officiel) */
function bestOn(a: Activity, key: string, meters: number): number | null {
  const t = effortIn(a, { key, m: meters })?.time ?? null;
  const r = a.result;
  const official = r?.officialSec && r.distanceKm && Math.abs(r.distanceKm * 1000 - meters) <= meters * 0.01 ? r.officialSec : null;
  if (t == null) return official;
  return official == null ? t : Math.min(t, official);
}

/** Passer sous un chrono sur une distance */
function under(key: string, meters: number, targetSec: number) {
  return (acts: Activity[]): BadgeResult => {
    let best = Infinity;
    let times = 0;
    let earned: string | null = null;
    for (const a of acts) {
      const t = bestOn(a, key, meters);
      if (t == null) continue;
      best = Math.min(best, t);
      if (t < targetSec) {
        times++;
        earned ??= a.date;
      }
    }
    if (earned) return { earned, times, progress: 1, hint: '' };
    if (best === Infinity) return { earned: null, progress: 0, hint: 'Pas encore de chrono sur la distance' };
    return { earned: null, progress: Math.min(0.99, targetSec / best), hint: `Meilleur : ${clock(best)} / ${clock(targetSec)}` };
  };
}

function clock(sec: number): string {
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}

/** Chrono qui se lit dans les deux sens, tel qu'affiché (45:54 → 4554, 1:23:21 → 12321) */
export function palindromeTime(sec: number): boolean {
  if (sec < 600) return false;
  const digits = clock(sec).replace(/:/g, '');
  return digits === [...digits].reverse().join('');
}

/**
 * Identifiants des courses déclarées (classement saisi, sortie d'un objectif passé ou type « course » choisi à la main), calculés une fois par
 * liste de sorties : `goalResult` parcourt toutes les sorties, l'appeler pour chaque sortie et chaque badge prenait des secondes.
 */
const racesCache = new WeakMap<Activity[], { goals: Goal[]; ids: Set<string> }>();
function declaredRaceIds(acts: Activity[], goals: Goal[]): Set<string> {
  const hit = racesCache.get(acts);
  if (hit && hit.goals === goals) return hit.ids;
  const ids = new Set(acts.filter((a) => a.result).map((a) => a.id));
  for (const g of goals) {
    const a = goalResult(g, acts);
    if (a) ids.add(a.id);
  }
  for (const a of acts) if (a.journal?.type) a.journal.type === 'race' ? ids.add(a.id) : ids.delete(a.id);
  racesCache.set(acts, { goals, ids });
  return ids;
}

/** Tours de piste par sortie, gardés tant que routes.json ne change pas */
const lapsCache = new WeakMap<object, Map<string, TrackLaps | null>>();
function lapsOf(a: Activity, routes: Record<string, string>): TrackLaps | null {
  let cache = lapsCache.get(routes);
  if (!cache) lapsCache.set(routes, (cache = new Map()));
  if (!cache.has(a.id)) cache.set(a.id, routes[a.id] ? trackLaps(routes[a.id]) : null);
  return cache.get(a.id)!;
}

const km = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} km`;
const m = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} m`;
const h = (n: number) => `${Math.floor(n / 3600).toLocaleString('fr-FR')} h`;
const weekKey = (a: Activity) => isoDay(startOfWeek(parseDay(a.date)));
const monthKey = (a: Activity) => a.date.slice(0, 7);
/** Même tableau vide d'un appel à l'autre, pour que le cache des courses déclarées serve */
const NO_GOALS: Goal[] = [];
const yearKey = (a: Activity) => a.date.slice(0, 4);
const hourIn = (from: number, to: number) => (a: Activity) => {
  const hr = startHour(a);
  return hr !== null && hr >= from && hr < to;
};
const temp = (a: Activity) => a.weather?.temp;
const deg = (n: number) => `${Math.round(n)} °C`;

export const BADGES: Badge[] = [
  // Distance d'une sortie
  { id: 'd5', family: 'Distance', icon: 'medal', name: '5 km', description: 'Courir 5 km d\'une traite', eval: single(5, (a) => a.distanceKm, km) },
  { id: 'd10', family: 'Distance', icon: 'hash', name: '10 km', description: 'Courir 10 km d\'une traite', eval: single(10, (a) => a.distanceKm, km) },
  { id: 'd21', family: 'Distance', icon: 'medal', name: 'Semi', description: 'Courir 21,1 km d\'une traite', eval: single(21.0975, (a) => a.distanceKm, km) },
  { id: 'd30', family: 'Distance', icon: 'dumbbell', name: '30 km', description: 'Courir 30 km d\'une traite', eval: single(30, (a) => a.distanceKm, km) },
  { id: 'd42', family: 'Distance', icon: 'medal', name: 'Marathon', description: 'Courir 42,195 km d\'une traite', eval: single(42.195, (a) => a.distanceKm, km) },
  { id: 'd50', family: 'Distance', icon: 'star', name: 'Ultra', description: 'Courir 50 km d\'une traite', eval: single(50, (a) => a.distanceKm, km) },

  // Cumul
  { id: 'c500', family: 'Cumul', icon: 'road', name: '500 km', description: '500 km au total', eval: cumulative(500, (a) => a.distanceKm, km) },
  { id: 'c1000', family: 'Cumul', icon: 'flag', name: 'La France', description: '1 000 km au total, la longueur de la France', eval: cumulative(1000, (a) => a.distanceKm, km) },
  { id: 'c2500', family: 'Cumul', icon: 'wind', name: 'Le Danube', description: '2 500 km au total', eval: cumulative(2500, (a) => a.distanceKm, km) },
  { id: 'c3500', family: 'Cumul', icon: 'road', name: 'Le Tour de France', description: '3 500 km au total, la longueur du Tour', eval: cumulative(3500, (a) => a.distanceKm, km) },
  { id: 'c5000', family: 'Cumul', icon: 'wall', name: '5 000 km', description: '5 000 km au total', eval: cumulative(5000, (a) => a.distanceKm, km) },
  { id: 'c10000', family: 'Cumul', icon: 'globe', name: 'Un quart de Terre', description: '10 000 km au total', eval: cumulative(10000, (a) => a.distanceKm, km) },
  { id: 'c40075', family: 'Cumul', icon: 'globe', name: 'Le tour du monde', description: '40 075 km au total, la longueur de l\'équateur', eval: cumulative(40075, (a) => a.distanceKm, km) },
  { id: 't24', family: 'Cumul', icon: 'clock', name: 'Une journée', description: '24 h de course cumulées', eval: cumulative(24 * 3600, (a) => a.durationSec, h) },
  { id: 't168', family: 'Cumul', icon: 'calendar', name: 'Une semaine', description: '168 h de course cumulées', eval: cumulative(168 * 3600, (a) => a.durationSec, h) },
  { id: 't750', family: 'Cumul', icon: 'calendar', name: 'Un mois', description: '750 h de course cumulées', eval: cumulative(750 * 3600, (a) => a.durationSec, h) },

  // Volume
  { id: 'w30', family: 'Volume', icon: 'trend', name: 'Semaine solide', description: '30 km dans une semaine', eval: bucketed(30, weekKey, (a) => a.distanceKm, km) },
  { id: 'w50', family: 'Volume', icon: 'bolt', name: 'Grosse semaine', description: '50 km dans une semaine', eval: bucketed(50, weekKey, (a) => a.distanceKm, km) },
  { id: 'w80', family: 'Volume', icon: 'flame', name: 'Semaine de folie', description: '80 km dans une semaine', eval: bucketed(80, weekKey, (a) => a.distanceKm, km) },
  { id: 'm100', family: 'Volume', icon: 'target', name: 'Mois à 100', description: '100 km dans un mois', eval: bucketed(100, monthKey, (a) => a.distanceKm, km) },
  { id: 'm200', family: 'Volume', icon: 'bolt', name: 'Mois à 200', description: '200 km dans un mois', eval: bucketed(200, monthKey, (a) => a.distanceKm, km) },
  { id: 'm300', family: 'Volume', icon: 'altitude', name: 'Mois à 300', description: '300 km dans un mois', eval: bucketed(300, monthKey, (a) => a.distanceKm, km) },

  // Régularité
  { id: 's5', family: 'Régularité', icon: 'link', name: '5 d\'affilée', description: '5 jours de course consécutifs', eval: dayStreak(5) },
  { id: 's10', family: 'Régularité', icon: 'link', name: '10 d\'affilée', description: '10 jours de course consécutifs', eval: dayStreak(10) },
  { id: 's21', family: 'Régularité', icon: 'repeat', name: 'Une habitude', description: '21 jours consécutifs, le temps d\'ancrer une habitude', eval: dayStreak(21) },
  { id: 'ws12', family: 'Régularité', icon: 'calendar', name: 'Un trimestre', description: '12 semaines de suite avec au moins une sortie', eval: weekStreak(12) },
  { id: 'ws26', family: 'Régularité', icon: 'calendar', name: 'Un semestre', description: '26 semaines de suite avec au moins une sortie', eval: weekStreak(26) },
  { id: 'ws52', family: 'Régularité', icon: 'trophy', name: 'Une année pleine', description: '52 semaines de suite avec au moins une sortie', eval: weekStreak(52) },
  { id: 'stairs', family: 'Régularité', icon: 'elevation', name: 'Escalier', description: 'Distance mensuelle en hausse 4 mois de suite', eval: monthlyStairs(4, (as) => as.reduce((s, a) => s + a.distanceKm, 0), 'de distance') },
  { id: 'further', family: 'Régularité', icon: 'arrow', name: 'Toujours plus loin', description: 'Plus longue sortie du mois en hausse 4 mois de suite', eval: monthlyStairs(4, (as) => Math.max(...as.map((a) => a.distanceKm)), 'de la plus longue sortie') },

  // Moments
  { id: 'early', family: 'Moments', icon: 'sun', name: 'Lève-tôt', description: '10 sorties parties avant 7 h', eval: countOf(10, hourIn(0, 7)) },
  { id: 'night', family: 'Moments', icon: 'moon', name: 'Oiseau de nuit', description: '10 sorties parties après 21 h', eval: countOf(10, hourIn(21, 24)) },
  { id: 'lunch', family: 'Moments', icon: 'clock', name: 'Pause déj', description: '10 sorties parties entre 12 h et 14 h', eval: countOf(10, hourIn(12, 14)) },
  { id: 'sunday', family: 'Moments', icon: 'calendar', name: 'Messe du dimanche', description: '50 sorties le dimanche', eval: countOf(50, (a) => parseDay(a.date).getDay() === 0) },
  { id: 'double', family: 'Moments', icon: 'repeat', name: 'Double ration', description: 'Deux sorties le même jour', eval: (acts) => {
      const seen = new Set<string>();
      const hit = acts.find((a) => (seen.has(a.date) ? true : (seen.add(a.date), false)));
      return hit ? { earned: hit.date, progress: 1, hint: '' } : { earned: null, progress: 0, hint: 'Pas encore' };
    } },
  { id: 'ny', family: 'Moments', icon: 'star', name: 'Bonne résolution', description: 'Courir le 1er janvier', eval: onDay(['01-01']) },
  { id: 'nye', family: 'Moments', icon: 'star', name: 'Saint-Sylvestre', description: 'Courir le 31 décembre', eval: onDay(['12-31']) },
  { id: 'summer', family: 'Moments', icon: 'sun', name: 'Solstice d\'été', description: 'Courir le 21 juin', eval: onDay(['06-21']) },
  { id: 'xmas', family: 'Moments', icon: 'star', name: 'Footing de Noël', description: 'Courir le 25 décembre', eval: onDay(['12-25']) },

  // Dénivelé
  { id: 'e330', family: 'Dénivelé', icon: 'altitude', name: 'Tour Eiffel', description: '330 m de D+ en une sortie', eval: single(330, (a) => a.elevGain ?? null, m) },
  { id: 'e828', family: 'Dénivelé', icon: 'elevation', name: 'Burj Khalifa', description: '828 m de D+ en une sortie', eval: single(828, (a) => a.elevGain ?? null, m) },
  { id: 'e1500', family: 'Dénivelé', icon: 'altitude', name: 'Grimpeur', description: '1 500 m de D+ en une sortie', eval: single(1500, (a) => a.elevGain ?? null, m) },
  { id: 'kv', family: 'Dénivelé', icon: 'elevation', name: 'Kilomètre vertical', description: '1 000 m de D+ en moins de 5 km', eval: whenever((a) => (a.elevGain ?? 0) >= 1000 && a.distanceKm <= 5) },
  { id: 'down', family: 'Dénivelé', icon: 'altitude', name: 'Descendeur', description: '1 500 m de D− en une sortie', eval: single(1500, (a) => a.elevLoss ?? null, m) },
  { id: 'emb', family: 'Dénivelé', icon: 'altitude', name: 'Mont Blanc du mois', description: '4 806 m de D+ dans un mois', eval: bucketed(4806, monthKey, (a) => a.elevGain ?? 0, m) },
  { id: 'eev', family: 'Dénivelé', icon: 'altitude', name: 'Everest cumulé', description: '8 849 m de D+ au total', eval: cumulative(8849, (a) => a.elevGain ?? 0, m) },
  { id: 'eev5', family: 'Dénivelé', icon: 'altitude', name: '5 Everest', description: '44 245 m de D+ au total', eval: cumulative(44245, (a) => a.elevGain ?? 0, m) },

  // Vitesse & intensité
  { id: 'km4', family: 'Vitesse', icon: 'bolt', name: 'Sub 4', description: 'Un kilomètre en moins de 4:00', eval: single(1, (a) => (a.bestKmSec ? 240 / a.bestKmSec : null), (n) => (n ? `${Math.floor(240 / n / 60)}:${String(Math.round((240 / n) % 60)).padStart(2, '0')}` : '–')) },
  { id: 'p10', family: 'Vitesse', icon: 'wind', name: '10 km sub 5', description: 'Une sortie de 10 km ou plus sous 5:00 /km', eval: single(1, (a) => (a.distanceKm >= 10 ? 300 / (a.durationSec / a.distanceKm) : null), (n) => (n ? `${Math.floor(300 / n / 60)}:${String(Math.round((300 / n) % 60)).padStart(2, '0')} /km` : '–')) },
  { id: 'ana', family: 'Vitesse', icon: 'heart', name: 'Dans le rouge', description: 'Une séance avec un TE anaérobie de 4 ou plus', eval: single(4, (a) => a.anaerobicTE ?? null, (n) => n.toFixed(1)) },
  { id: 'load300', family: 'Vitesse', icon: 'dumbbell', name: 'Grosse charge', description: 'Une sortie avec une charge d\'entraînement de 300 ou plus', eval: single(300, (a) => a.trainingLoad ?? null, (n) => String(Math.round(n))) },

  // Exploration
  { id: 'places10', family: 'Exploration', icon: 'compass', name: 'Explorateur', description: '10 lieux de départ différents (à plus de 1 km)', eval: (acts) => {
      const n = startPlaces(acts).length;
      if (n < 10) return { earned: null, progress: n / 10, hint: `${n} / 10 lieux` };
      const sorted = startPlaces(acts).sort((a, b) => a.first.localeCompare(b.first));
      return { earned: sorted[9].first, progress: 1, hint: '' };
    } },
  { id: 'trail10', family: 'Exploration', icon: 'tree', name: 'Traileur', description: '10 sorties trail', eval: countOf(10, (a) => a.kind === 'trail') },
  { id: 'edd30', family: 'Exploration', icon: 'ruler', name: 'Eddington 30', description: '30 jours différents à 30 km ou plus', eval: eddingtonOf(30) },
  { id: 'edd40', family: 'Exploration', icon: 'ruler', name: 'Eddington 40', description: '40 jours différents à 40 km ou plus', eval: eddingtonOf(40) },
  { id: 'edd50', family: 'Exploration', icon: 'ruler', name: 'Eddington 50', description: '50 jours différents à 50 km ou plus', eval: eddingtonOf(50) },
  { id: 'hamster', family: 'Exploration', icon: 'repeat', name: 'Hamster', description: '10 sorties sur tapis', eval: countOf(10, (a) => a.sportType === 101 || a.kind === 'indoor', 'sorties sur tapis') },
  { id: 'track10', family: 'Exploration', icon: 'track', name: 'Tourniquet', description: '10 sorties avec au moins 3 tours de piste, quelle que soit sa longueur (repérés sur le tracé)', eval: (acts, ctx) => {
      const routes = ctx?.routes;
      const onTrack = (a: Activity) => a.kind === 'track' || (!!routes && !!lapsOf(a, routes));
      const r = countOf(10, onTrack, 'sorties sur piste')(acts);
      return r.earned || routes ? r : { ...r, hint: 'Lecture des tracés…' };
    } },

  // Météo
  { id: 'cold', family: 'Météo', icon: 'snow', name: 'Bonhomme de neige', description: 'Courir par 0 °C ou moins', eval: lowest(0, 15, temp, deg) },
  { id: 'hot', family: 'Météo', icon: 'heat', name: 'Four à pain', description: 'Courir par 28 °C ou plus', eval: single(28, (a) => temp(a) ?? null, deg) },
  { id: 'storm', family: 'Météo', icon: 'wind', name: 'Tempête', description: 'Courir avec un vent de 40 km/h ou plus', eval: single(40, (a) => a.weather?.wind ?? null, (n) => `${Math.round(n)} km/h`) },
  { id: 'seasons', family: 'Météo', icon: 'sun', name: 'Quatre saisons', description: 'Courir sous 5 °C et au-dessus de 25 °C la même année', eval: groupedUntil(
      yearKey,
      (as) => as.some((a) => (temp(a) ?? 99) <= 5) && as.some((a) => (temp(a) ?? -99) >= 25),
      () => 'Il manque le froid ou le chaud cette année',
      (as) => ((as.some((a) => (temp(a) ?? 99) <= 5) ? 1 : 0) + (as.some((a) => (temp(a) ?? -99) >= 25) ? 1 : 0)) / 2,
    ) },

  // Clins d'œil
  { id: 'palin', family: 'Clins d\'œil', icon: 'repeat', name: 'Palindrome', description: 'Un chrono qui se lit dans les deux sens (45:54, 1:23:21)', eval: whenever((a) => palindromeTime(Math.round(a.durationSec))) },
  { id: 'pi', family: 'Clins d\'œil', icon: 'pi', name: 'π', description: 'Une sortie de 3,14 km (à 20 m près)', eval: whenever((a) => Math.abs(a.distanceKm - 3.14) <= 0.02) },
  { id: 'answer', family: 'Clins d\'œil', icon: 'star', name: 'La réponse', description: 'Une sortie de 42 minutes tout rond (42:00 à 42:59) : la réponse à la grande question sur la vie, l\'univers et le reste', eval: whenever((a) => Math.round(a.durationSec) >= 2520 && Math.round(a.durationSec) < 2580) },
  { id: 'round', family: 'Clins d\'œil', icon: 'ruler', name: 'Pile poil', description: 'Une sortie de 5 km ou plus qui tombe sur un nombre rond (10,00 km)', eval: whenever((a) => a.distanceKm >= 5 && Math.abs(a.distanceKm - Math.round(a.distanceKm)) < 0.005) },
  { id: 'fri13', family: 'Clins d\'œil', icon: 'moon', name: 'Vendredi 13', description: 'Courir un vendredi 13', eval: whenever((a) => a.date.endsWith('-13') && parseDay(a.date).getDay() === 5, 'Rendez-vous le jour J') },
  { id: 'valentine', family: 'Clins d\'œil', icon: 'heart', name: 'Saint-Valentin', description: 'Courir le 14 février', eval: onDay(['02-14']) },
  { id: 'halloween', family: 'Clins d\'œil', icon: 'moon', name: 'Halloween', description: 'Courir le 31 octobre', eval: onDay(['10-31']) },
  { id: 'leap', family: 'Clins d\'œil', icon: 'calendar', name: 'Année bissextile', description: 'Courir un 29 février', eval: onDay(['02-29']) },
  { id: 'insomnia', family: 'Clins d\'œil', icon: 'moon', name: 'Insomniaque', description: 'Une sortie partie entre minuit et 4 h', eval: whenever(hourIn(0, 4)) },
  { id: 'owl', family: 'Clins d\'œil', icon: 'clock', name: 'Chouette et alouette', description: 'Une sortie avant 6 h et une autre après 21 h la même semaine', eval: groupedUntil(
      weekKey,
      (as) => as.some(hourIn(0, 6)) && as.some(hourIn(21, 24)),
      () => 'Pas encore',
      (as) => ((as.some(hourIn(0, 6)) ? 1 : 0) + (as.some(hourIn(21, 24)) ? 1 : 0)) / 2,
    ) },
  { id: 'week7', family: 'Clins d\'œil', icon: 'calendar', name: 'Sept sur sept', description: 'Courir chaque jour de la semaine (lundi… dimanche) au moins une fois dans le même mois', eval: groupedUntil(
      monthKey,
      (as) => new Set(as.map((a) => parseDay(a.date).getDay())).size === 7,
      (best) => `Record : ${Math.round(best * 7)} / 7 jours`,
      (as) => new Set(as.map((a) => parseDay(a.date).getDay())).size / 7,
    ) },

  // Progrès
  { id: 'negsplit', family: 'Progrès', icon: 'trend', name: 'Negative split', description: 'Seconde moitié plus rapide que la première sur une course déclarée sur route (5 km ou plus)', eval: (acts, ctx) => {
      const races = declaredRaceIds(acts, ctx?.goals ?? NO_GOALS);
      return whenever((a) => {
        const t = kmTimes(a);
        // Courses seulement : à l'entraînement, fractionné et sorties progressives finissent souvent plus vite ; trail exclu (le dénivelé fausse les moitiés)
        if (a.distanceKm < 5 || t.length < 5 || a.kind === 'trail' || !races.has(a.id)) return false;
        const half = Math.floor(t.length / 2);
        const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
        return sum(t.slice(t.length - half)) < sum(t.slice(0, half));
      }, 'Pas encore sur une course')(acts);
    } },
  { id: 'metronome', family: 'Progrès', icon: 'clock', name: 'Métronome', description: '10 km ou plus avec chaque kilomètre à 5 s près de l\'allure moyenne', eval: (acts) => {
      const spread = (a: Activity) => {
        const t = kmTimes(a);
        if (a.distanceKm < 10 || t.length < 10) return null;
        const mean = t.reduce((s, x) => s + x, 0) / t.length;
        return Math.max(...t.map((x) => Math.abs(x - mean)));
      };
      const r = whenever((a) => (spread(a) ?? Infinity) <= 5)(acts);
      if (r.earned) return r;
      const best = Math.min(...acts.map((a) => spread(a) ?? Infinity));
      return best === Infinity
        ? { ...r, hint: 'Pas encore de 10 km au km près' }
        : { ...r, progress: Math.min(0.99, 5 / best), hint: `Meilleur : ± ${Math.round(best)} s / ± 5 s` };
    } },
  { id: 'pr', family: 'Progrès', icon: 'trophy', name: 'Record battu', description: 'Battre son record sur 5 km, 10 km ou semi', eval: (acts) => {
      const dists = [['5000', 5000], ['10000', 10000], ['21097', 21097]] as const;
      const best = new Map<string, number>();
      let earned: string | null = null;
      let times = 0;
      for (const a of acts) {
        for (const [key, m] of dists) {
          const t = bestOn(a, key, m);
          if (t == null) continue;
          const prev = best.get(key);
          if (prev !== undefined && t < prev) {
            times++;
            earned ??= a.date;
          }
          if (prev === undefined || t < prev) best.set(key, t);
        }
      }
      return earned ? { earned, times, progress: 1, hint: '' } : { earned: null, progress: best.size ? 0.5 : 0, hint: best.size ? 'Un premier chrono, reste à le battre' : 'Pas encore de chrono' };
    } },
  { id: 'sub20', family: 'Progrès', icon: 'bolt', name: 'Sub 20', description: '5 km en moins de 20 minutes', eval: under('5000', 5000, 1200) },
  { id: 'sub40', family: 'Progrès', icon: 'bolt', name: 'Sub 40', description: '10 km en moins de 40 minutes', eval: under('10000', 10000, 2400) },
  { id: 'sub90', family: 'Progrès', icon: 'bolt', name: 'Semi sub 1 h 30', description: 'Semi-marathon en moins d\'1 h 30', eval: under('21097', 21097, 5400) },
  { id: 'sub3', family: 'Progrès', icon: 'bolt', name: 'Marathon sub 3', description: 'Marathon en moins de 3 h', eval: under('42195', 42195, 10800) },

  // Courses
  ...([1, 5, 10] as const).map((n): Badge => ({
    id: `bib${n}`, family: 'Courses', icon: n === 1 ? 'flag' : 'medal', name: n === 1 ? 'Dossard' : `${n} dossards`,
    description: n === 1 ? 'Première course déclarée (classement saisi ou objectif couru)' : `${n} courses déclarées`,
    eval: (acts, ctx) => {
      const races = declaredRaceIds(acts, ctx?.goals ?? NO_GOALS);
      return countOf(n, (a) => races.has(a.id), 'courses')(acts);
    },
  })),
  { id: 'podium', family: 'Courses', icon: 'trophy', name: 'Podium caté', description: 'Finir dans les 3 premiers de sa catégorie', eval: whenever((a) => !!a.result?.catRank && a.result.catRank <= 3) },
  { id: 'quarter', family: 'Courses', icon: 'target', name: 'Premier quart', description: 'Finir dans le premier quart du classement général', eval: whenever((a) => !!a.result?.rank && !!a.result.finishers && a.result.rank <= a.result.finishers / 4) },
  { id: 'goal', family: 'Courses', icon: 'target', name: 'Objectif tenu', description: 'Faire le chrono visé d\'un objectif', eval: (acts, ctx) => {
      const hits: string[] = [];
      let tried = 0;
      for (const g of ctx?.goals ?? []) {
        if (!g.targetSec) continue;
        const a = goalResult(g, acts);
        if (!a) continue;
        tried++;
        const time = g.debrief?.chipSec ?? a.result?.officialSec ?? a.durationSec;
        if (time <= g.targetSec) hits.push(a.date);
      }
      hits.sort();
      return hits.length
        ? { earned: hits[0], times: hits.length, progress: 1, hint: '' }
        : { earned: null, progress: 0, hint: tried ? `${tried} objectif${tried > 1 ? 's' : ''} couru${tried > 1 ? 's' : ''}, pas encore tenu` : 'Pas encore d\'objectif couru avec un chrono visé' };
    } },
];

/**
 * Badges gagnés sur une sortie : obtenus, ou obtenus une fois de plus, en l'ajoutant à celles d'avant (`acts` triées par date).
 * `times` = nombre de fois à ce jour. Première fois d'abord, puis du plus dur au plus facile.
 */
export function runBadges(acts: Activity[], id: string, ctx?: BadgeContext): { badge: Badge; times: number; isNew: boolean }[] {
  const i = acts.findIndex((a) => a.id === id);
  if (i < 0) return [];
  const before = acts.slice(0, i), after = acts.slice(0, i + 1);
  const count = (r: BadgeResult) => (r.earned ? Math.max(1, r.times ?? 1) : 0);
  return BADGES.map((badge) => {
    const was = count(badge.eval(before, ctx)), times = count(badge.eval(after, ctx));
    return { badge, times, isNew: !was, gained: times > was };
  })
    .filter((b) => b.gained)
    .reverse()
    .sort((a, b) => Number(b.isNew) - Number(a.isNew));
}
