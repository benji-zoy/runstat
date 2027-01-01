/**
 * Niveau et indice de préparation pour les objectifs à venir (data-raw/goals.json), avec une méthode par catégorie :
 *
 * - Route (jusqu'au marathon) : consensus des modèles (VDOT, Riegel perso, course de référence projetée, vitesse
 *   critique, Tanda et Vickers au marathon), corrigé du profil du parcours (GPX, sinon D+ annoncé).
 * - Trail : tes trails extrapolés en distance « équivalent plat » (ta courbe vitesse / pente, core/terrain.ts), pondérés
 *   par fraîcheur, proximité et ressemblance du terrain ; et ton niveau route actuel × ton coefficient trail.
 * - Ultra (≥ 60 km-effort ou > 45 km) : les mêmes, plus une simulation tronçon par tronçon (core/course.ts) à ta FC
 *   d'endurance, avec l'usure mesurée sur tes sorties longues et les arrêts aux ravitaillements.
 *
 * Niveau projeté au jour J = niveau d'aujourd'hui × entraînement d'ici l'affûtage (`trainingProjection` : ton plan, sinon
 * si tu continues comme ces 4 dernières semaines ; allure par composition des séances, `training-mix.ts` ; rien pendant
 * l'affûtage, mesuré à son début) × ajustements du jour J
 * (fraîcheur, récupération, météo, nuit simulée sur le profil, préparation spécifique) ; incertitude log-normale = dispersion
 * des modèles + variabilité d'un jour de course (2 % sur 5 km à 4 % au marathon, 6 % en trail, 8 % en ultra) + extrapolation
 * au-delà de ta plus longue sortie + projection → confiance = probabilité de passer sous le chrono visé.
 * Objectif « finir » : confiance = préparation pondérée (volume, sortie la plus longue, D+, expérience, nuit, durabilité,
 * régularité, récupération) au début de l'affûtage, avec le plan ou telle qu'aujourd'hui.
 *
 * Calendrier (plan importé ou séances COROS) : s'il couvre la période, la fraîcheur du jour J est projetée sur la charge
 * des séances prévues (jours sans séance = repos), et le niveau et la préparation sur ce qu'elles apportent.
 */
import { Activity, Athlete, Goal, Health, PlannedCalendar, PlannedSession } from './models';
import { isEasy, parseSteps } from '../../engine/plan/plan';
import {
  CriticalSpeed, ExponentEstimate, Reference, SessionType, bestEfforts, criticalSpeed, heatPenalty, kmEffort, goalKmEffort,
  officialDistance, raceDistance, personalExponentFromRaces, references, riegel, tanda, tandaPace, timeForVdot, vickers, efficiency, isComparableEasy,
  wallAnalysis, lastMarathonRace,
} from './science';
import { clock } from './format';
import { RacePlan, racePlan } from './race-plan';
import { pmc } from './insights';
import { Durability, durability, isTrailRun, kmLaps } from './durability';
import { Segment, Waypoint, courseSegments, courseWaypoints, fitTimeline, nightHours, nightWindow, runsAtNight, simulate } from './course';
import { Terrain, activityEffortKm, personalTerrain, segmentsEffortKm } from './terrain';
import { baselineSeries, hrvStatus, rhrStatus, sleepDebt } from './health';
import { addDays, dayMs, daysFromIso, isoDay, parseDay } from './stats';
import { QUALITIES, QUALITY_INFO, Quality, QualityContext, STRENGTH_DOSE, TypicalRates, intenseEfforts, plannedQualities, sessionQualities, speedOfPace, typicalRates } from './qualities';
import { DayDoses, TAU, acquiredAt, acquiredHolding, levelOf, raceDemand, targetOf } from './quality-load';
import { reachableVolume, recentPains } from './plan';
import { Mix, PaceClass, PaceTable, modelOfPlanned, modelOfRuns, paceTable, tandaWindow } from './training-mix';

const DAY_MS = 86_400_000;
const daysBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / DAY_MS);

/**
 * Exposant de Riegel appliqué à la distance équivalent plat pour extrapoler un trail, selon la durée de l'effort. La courbe
 * des meilleures vitesses en trail (≈ 21 km-effort/h sur 40 km-effort, 19 sur la SaintéLyon, 15,5 sur l'UTMB) donne ≈ 1,10
 * jusqu'à 6 h environ (40 → SaintéLyon), mais ≈ 1,19 au-delà (SaintéLyon → UTMB, 6 → 20 h) : nuit, arrêts, gestion.
 * D'où 1,10 jusqu'à 6 h, puis une hausse proportionnelle au logarithme de la durée jusqu'à 1,20 à 20 h, constant ensuite.
 */
export const TRAIL_EXPONENT = 1.1;
const ULTRA_EXPONENT = 1.2;

/** Exposant local de Riegel à la durée `sec` */
export function trailExponent(sec: number): number {
  const h = sec / 3600;
  if (h <= 6) return TRAIL_EXPONENT;
  if (h >= 20) return ULTRA_EXPONENT;
  return TRAIL_EXPONENT + (ULTRA_EXPONENT - TRAIL_EXPONENT) * Math.log(h / 6) / Math.log(20 / 6);
}

/**
 * Temps sur `d2` d'après `t1` sur `d1` (mêmes unités), avec l'exposant qui suit la durée : d ln t / d ln d = k(t), intégré
 * pas à pas (dans les deux sens). Sous 6 h de bout en bout, c'est Riegel avec k = 1,10. Un 160 km ramené à 80 km n'est plus
 * extrapolé comme une course de 4 h : il garde sa valeur pour un objectif de même durée, sans fausser un plus court.
 */
export function trailTime(t1: number, d1: number, d2: number): number {
  const steps = 48;
  const dl = Math.log(d2 / d1) / steps;
  let lt = Math.log(t1);
  for (let i = 0; i < steps; i++) {
    const mid = lt + (trailExponent(Math.exp(lt)) * dl) / 2;
    lt += trailExponent(Math.exp(mid)) * dl;
  }
  return Math.exp(lt);
}

export type RaceCategory = 'road' | 'trail' | 'ultra';

/** Km-effort à partir duquel une course est traitée comme un ultra */
const ULTRA_KE = 60;

export function raceCategory(goal: Goal): RaceCategory {
  return goalKmEffort(goal) >= ULTRA_KE || goal.distanceKm > 45 ? 'ultra' : goal.kind;
}

/** Variabilité d'un jour de course à l'autre (écart-type relatif) : 2 % sur 5 km à 4 % au marathon, 6 % en trail, 8 % en ultra */
export function daySd(cat: RaceCategory, distanceKm: number): number {
  if (cat === 'ultra') return 0.08;
  if (cat === 'trail') return 0.06;
  return 0.02 + 0.02 * Math.max(0, Math.min(1, Math.log(distanceKm / 5) / Math.log(42.195 / 5)));
}

export interface GoalContext {
  /** Sorties antérieures à l'objectif */
  acts: Activity[];
  types: Map<string, SessionType>;
  athlete: Athlete;
  /** Date d'évaluation : aujourd'hui, ou la veille pour un objectif passé */
  ref: Date;
  /**
   * Date à laquelle se mesure l'entraînement (volume, allure, sortie longue…) : `ref`, mais au plus le début de l'affûtage.
   * Pendant l'affûtage, la baisse voulue du volume et de l'intensité ne doit pas faire baisser le niveau ni la préparation.
   */
  trainingRef?: Date;
  refs: Reference[];
  exponent: ExponentEstimate | null;
  cs: CriticalSpeed | null;
  /** Prédictions Coros (uniquement pour un objectif à venir : c'est un instantané du jour) */
  coros: Record<string, string | null>;
  health: Health | null;
  /** Ta courbe vitesse / pente (trail pour un trail, route pour la route) */
  terrain: Terrain;
  /** Séances prévues d'ici la course (objectif à venir, calendrier de moins de 14 jours), sinon null */
  calendar: GoalCalendar | null;
  /** Assiduité du plan suivi (`planFollow`) ; null ou absente sans plan suivi depuis 3 semaines */
  follow?: PlanFollow | null;
  /** Repères des qualités (allure au seuil, LT1, LT2) ; absent : vitesse critique et seuils de l'athlète */
  quality?: Omit<QualityContext, 'goal'>;
  /** Séances de renfo faites (cochées dans le suivi du plan) et leur dose d'économie (`strengthDose`) */
  strength?: { date: string; dose: number }[];
  /** Renfo prévu par le plan d'ici la course (hors calendrier de l'évaluation, qui ne compte que la course) */
  strengthPlanned?: { date: string; dose: number }[];
}

/** Plan suivi : assiduité des séances clés des 4 dernières semaines, qui tempère ce que le calendrier promet */
export interface PlanFollow {
  /** Séances clés faites / échues sur 4 semaines */
  done: number;
  due: number;
  /** Multiplicateur des volumes projetés, borné à [0,6 ; 1] */
  factor: number;
}

/** Recul minimal (jours) avant de juger l'assiduité : 3 semaines */
export const FOLLOW_MIN_DAYS = 21;

/** Première séance clé non faite : presque rien ; une séance passée exprès compte pour moitié d'une manquée */
const FIRST_MISS = 0.01;
const SKIPPED_SHARE = 0.5;

/** Assiduité du plan suivi depuis au moins 3 semaines (première séance prévue), sinon null : une absence isolée ne pèse pas, la répétition oui */
export function planFollow(
  match: { sessions: { date: string; isKey?: boolean; state?: string }[]; adherence: { keyLast4: { done: number; due: number; pct: number | null } } } | null, today: Date,
): PlanFollow | null {
  if (!match?.sessions.length) return null;
  const first = match.sessions.reduce((m, x) => (x.date < m ? x.date : m), match.sessions[0].date);
  const k = match.adherence.keyLast4;
  if (!k.due || k.pct === null || daysBetween(parseDay(first), today) < FOLLOW_MIN_DAYS) return null;
  const since = isoDay(addDays(today, -28));
  const skipped = match.sessions.filter((x) => x.isKey && x.state === 'skipped' && x.date > since).length;
  const lost = Math.max(0, k.due - k.done - (1 - SKIPPED_SHARE) * skipped);
  const factor = 1 - FIRST_MISS * Math.min(1, lost) - Math.max(0, lost - 1) / k.due;
  return { done: k.done, due: k.due, factor: Math.max(0.6, Math.min(1, factor)) };
}

export interface GoalCalendar {
  fetchedAt: string;
  /** Séances restant à faire avant le jour de la course (celle d'aujourd'hui seulement si aucune sortie aujourd'hui) */
  sessions: PlannedSession[];
  /** Dernière séance prévue avant la course (AAAA-MM-JJ) */
  last: string | null;
}

/** Séances prévues encore à faire avant la course ; null si le calendrier est absent, périmé ou la course passée */
export function goalCalendar(goal: Goal, planned: PlannedCalendar | null | undefined, acts: Activity[], ref: Date, past: boolean): GoalCalendar | null {
  if (past || !planned?.sessions) return null;
  if (daysBetween(new Date(planned.fetchedAt), ref) > 14) return null;
  const today = isoDay(ref);
  const doneToday = acts.some((a) => a.date === today);
  const sessions = planned.sessions
    .filter((x) => x.date < goal.date && (x.date > today || (x.date === today && !doneToday)))
    .sort((a, b) => a.date.localeCompare(b.date));
  return { fetchedAt: planned.fetchedAt, sessions, last: sessions.at(-1)?.date ?? null };
}

/** Le calendrier va jusqu'à `date` (à une semaine près) : au-delà, on retombe sur les hypothèses par défaut */
export function calendarCovers(cal: GoalCalendar | null, date: Date): cal is GoalCalendar & { last: string } {
  return Boolean(cal?.last && parseDay(cal.last) >= addDays(date, -7));
}

/** L'affûtage commence 2 semaines avant (10 jours pour un 10 km / semi) : c'est la date limite des conseils */
export const taperDays = (goal: Goal) => (goal.kind === 'trail' || goal.distanceKm > 30 ? 14 : 10);

const NIGHT_NAME = /nuit|nocturne|frontale|night/i;

export function goalContext(
  goal: Goal,
  all: Activity[],
  types: Map<string, SessionType>,
  athlete: Athlete,
  today: Date,
  coros: Record<string, string | null>,
  health: Health | null,
  planned: PlannedCalendar | null = null,
  follow: PlanFollow | null = null,
  thresholdPace: string | null = null,
  strength: { date: string; dose: number }[] = [],
  strengthPlanned: { date: string; dose: number }[] = [],
): GoalContext {
  const race = parseDay(goal.date);
  const past = race <= today;
  const ref = past ? addDays(race, -1) : today;
  const acts = all.filter((a) => dayMs(a.date) <= ref.getTime());
  const taperStart = addDays(race, -taperDays(goal));
  const efforts = bestEfforts(acts, ref, 112);
  const cs = criticalSpeed([...efforts.entries()].map(([dist, e]) => ({ dist, time: e.time })));
  const thrSpeed = speedOfPace(thresholdPace);
  const lt2 = athlete.lt2Hr ?? Math.round(0.89 * athlete.hrMax);
  const csSpeed = cs && intenseEfforts(efforts, types, lt2) ? cs.cs : null;
  return {
    acts,
    types,
    athlete,
    ref,
    trainingRef: ref < taperStart ? ref : taperStart,
    refs: references(acts, types, ref),
    exponent: personalExponentFromRaces(acts, types, athlete, ref),
    cs,
    coros: past ? {} : coros,
    health,
    terrain: personalTerrain(acts, ref, athlete, goal.kind === 'trail'),
    calendar: goalCalendar(goal, planned, acts, ref, past),
    follow: past ? null : follow,
    strength: strength.filter((x) => x.date <= isoDay(ref)),
    strengthPlanned: past ? [] : strengthPlanned.filter((x) => x.date > isoDay(ref) && x.date < goal.date),
    quality: {
      thresholdSpeed: thrSpeed ?? csSpeed,
      thresholdSource: thrSpeed ? 'coros' : csSpeed ? 'cs' : null,
      lt1: athlete.lt1Hr ?? Math.round(0.8 * athlete.hrMax),
      lt2,
    },
  };
}

// ---------------------------------------------------------------------------
// Statistiques
// ---------------------------------------------------------------------------

/** Fonction de répartition de la loi normale (Abramowitz & Stegun 7.1.26) */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/** Famille d'un modèle, stable d'une course à l'autre (le libellé cite parfois une sortie) : core/model-accuracy.ts */
export type ModelKey = 'coros' | 'reference' | 'vdot' | 'riegel' | 'vdotEf' | 'cs' | 'tanda' | 'vickers' | 'trails' | 'roadCoef' | 'ultra' | 'fromRoad';

export interface Model {
  key: ModelKey;
  label: string;
  seconds: number;
  weight: number;
  note: string;
}

/** Moyenne géométrique pondérée et dispersion (écart-type des logarithmes) */
export function consensus(models: Model[]): { seconds: number; spread: number } | null {
  const w = models.reduce((s, m) => s + m.weight, 0);
  if (!w) return null;
  const mean = models.reduce((s, m) => s + Math.log(m.seconds) * m.weight, 0) / w;
  const variance = models.reduce((s, m) => s + m.weight * (Math.log(m.seconds) - mean) ** 2, 0) / w;
  return { seconds: Math.exp(mean), spread: Math.sqrt(variance) };
}

/** Probabilité de passer sous `target` si le temps suit une loi log-normale centrée sur `median` */
export function chance(target: number, median: number, sigma: number): number {
  return normalCdf(Math.log(target / median) / sigma);
}

// ---------------------------------------------------------------------------
// Modèles de prédiction
// ---------------------------------------------------------------------------

const COROS_KEYS: Record<number, string> = { 5000: '5K', 10000: '10K', 21097.5: 'Semi', 42195: 'Marathon' };
const toSec = (s: string | null | undefined) => (s ? s.split(':').map(Number).reduce((a, b) => a * 60 + b, 0) : null);

/** Fraction de la vitesse critique tenable sur une distance : (d − D′)/CS jusqu'au 10 km, puis 92 % au semi et 85 % au marathon */
export function csTime(cs: CriticalSpeed, distM: number): number {
  if (distM <= 10000) return (distM - cs.dPrime) / cs.cs;
  const f = Math.min(0.99, Math.max(0.8, 0.85 + (0.07 * Math.log(42195 / distM)) / Math.log(2)));
  return distM / (f * cs.cs);
}

// ---------------------------------------------------------------------------
// Courses de référence : les courses déjà faites sur la même distance (trail : km-effort le plus proche)
// ---------------------------------------------------------------------------

export interface RaceReference {
  activity: Activity;
  ageDays: number;
  /** Distance officielle (m) ; pour un trail, la distance GPS */
  dist: number;
  /** Allure moyenne sur la distance officielle (s/km) ; trail : s par km équivalent plat */
  pace: number;
  /** Trail : distance équivalent plat (km) avec ta courbe de pente */
  effortKm: number | null;
  hrPct: number | null;
  /** Allure 2e moitié − 1re moitié (s/km) : négatif = fini plus vite */
  splitDiff: number | null;
  /** Écart de la montre : distance GPS / distance officielle − 1 */
  gpsDrift: number;
  /** Pénalité de chaleur de ce jour-là (%) */
  heatPct: number;
}

/** Dénivelé moyen par km (moyenne du D+ et du D−), 5 m/km au moins */
const elevDensity = (km: number, gain?: number | null, loss?: number | null) =>
  Math.max(5, ((gain ?? 0) + (loss ?? gain ?? 0)) / 2 / Math.max(0.1, km));

/** Ressemblance du terrain (1 = même dénivelé par km ; 0,5 pour deux fois plus raide) */
const terrainSimilarity = (a: Activity, goal: Goal) =>
  Math.exp(-Math.abs(Math.log(elevDensity(a.distanceKm, a.elevGain, a.elevLoss) / elevDensity(goal.distanceKm, goal.elevGain, goal.elevLoss))));

export function raceReferences(goal: Goal, ctx: GoalContext): RaceReference[] {
  const d = officialDistance(goal.distanceKm);
  const trail = goal.kind === 'trail';
  const eqGoal = trail ? segmentsEffortKm(courseSegments(goal), ctx.terrain.cost) : 0;
  const eq = (a: Activity) => activityEffortKm(a, ctx.terrain.cost);
  const age = (a: Activity) => daysFromIso(a.date, ctx.ref);
  const races = ctx.acts.filter((a) => ctx.types.get(a.id) === 'race' && age(a) <= 730 && (trail ? isTrail(a) : !isTrail(a)));
  const closeness = (a: Activity) => Math.abs(Math.log(eqGoal / eq(a))) - Math.log(terrainSimilarity(a, goal));
  const picked = trail
    ? races.sort((a, b) => closeness(a) - closeness(b)).slice(0, 3)
    : races.filter((a) => raceDistance(a) === d).sort((a, b) => b.date.localeCompare(a.date));
  return picked.map((a) => {
    const dist = trail ? a.distanceKm * 1000 : raceDistance(a);
    const effortKm = trail ? eq(a) : null;
    const s = a.splits ?? [];
    const half = s.length >> 1;
    const avg = (xs: number[]) => xs.reduce((t, x) => t + x, 0) / xs.length;
    return {
      activity: a,
      ageDays: age(a),
      dist,
      pace: a.durationSec / (effortKm ?? dist / 1000),
      effortKm,
      hrPct: a.avgHr ? a.avgHr / ctx.athlete.hrMax : null,
      splitDiff: half >= 2 ? avg(s.slice(half, 2 * half)) - avg(s.slice(0, half)) : null,
      gpsDrift: trail ? 0 : (a.distanceKm * 1000) / dist - 1,
      heatPct: a.weather ? heatPenalty(a.weather.temp, a.weather.dew) : 0,
    };
  });
}

// ---------------------------------------------------------------------------
// Progression depuis la course de référence
// ---------------------------------------------------------------------------

export interface ProgressionRow {
  label: string;
  before: string;
  now: string;
  /** Multiplicateur de temps (< 1 = plus rapide) ; null = contexte, non chiffré */
  factor: number | null;
  note: string;
}

export interface Progression {
  reference: Activity;
  /** Temps de référence sans la chaleur du jour */
  neutral: number;
  rows: ProgressionRow[];
  /** Multiplicateur de temps retenu (plafonné à ±10 %) */
  factor: number;
  projected: number;
}

const pct = (x: number) => `${x > 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1).replace('.', ',')} %`;

/**
 * Le niveau du jour de la course de référence sert de base ; on le projette à aujourd'hui en comparant les 8 semaines
 * d'entraînement qui l'ont précédée aux 8 dernières :
 * - volume → effet du kilométrage hebdomadaire dans le modèle de Tanda (2011) ;
 * - forme → l'allure moyenne d'entraînement (l'autre terme de Tanda, qui reflète aussi les séances de qualité) et
 *   l'efficacité aérobie (vitesse / FC en endurance, moitié du gain comme le VDOT actualisé). Les deux mesurent le même
 *   progrès (on court plus vite à l'entraînement parce qu'on est plus efficace) : on prend leur moyenne géométrique.
 * Temps projeté = base × effet volume × effet forme, plafonné à ±10 %.
 */
export function progressionSince(ref: RaceReference, ctx: GoalContext): Progression {
  const a = ref.activity;
  const raceDay = parseDay(a.date);
  const neutral = a.durationSec / (1 + ref.heatPct / 100);
  const rows: ProgressionRow[] = [];
  let volume = 1;
  const fitness: number[] = [];

  const before = tanda(ctx.acts, addDays(raceDay, -1));
  const now = tanda(ctx.acts, ctx.trainingRef ?? ctx.ref);
  if (before && now) {
    const fVol = tandaPace(now.kmPerWeek, before.paceSec) / tandaPace(before.kmPerWeek, before.paceSec);
    const fPace = tandaPace(now.kmPerWeek, now.paceSec) / tandaPace(now.kmPerWeek, before.paceSec);
    rows.push({ label: 'Volume', before: `${fr(before.kmPerWeek)} km/sem`, now: `${fr(now.kmPerWeek)} km/sem`, factor: fVol, note: 'moyenne sur 8 semaines' });
    rows.push({ label: 'Allure moyenne d\'entraînement', before: `${paceStr(before.paceSec)} /km`, now: `${paceStr(now.paceSec)} /km`, factor: fPace, note: 'hors trail : reflète les séances de qualité' });
    volume = fVol;
    fitness.push(fPace);
  }
  const ef = efProgress(ctx, addDays(raceDay, -1));
  if (ef) {
    const fEf = 1 / (1 + ef.gain / 2);
    rows.push({ label: 'Efficacité aérobie', before: ef.before.toFixed(2).replace('.', ','), now: ef.now.toFixed(2).replace('.', ','), factor: fEf, note: `vitesse / FC en endurance, ${pct(ef.gain)} (moitié retenue)` });
    fitness.push(fEf);
  }
  // Contexte : séances de qualité et sorties longues, déjà reflétées par l'allure moyenne et le volume
  const count = (end: Date, test: (x: Activity) => boolean) => {
    const lo = addDays(end, -56).getTime();
    const hi = end.getTime();
    return ctx.acts.filter((x) => { const t = dayMs(x.date); return t > lo && t <= hi && test(x); }).length;
  };
  const quality = (x: Activity) => ['interval', 'tempo'].includes(ctx.types.get(x.id) ?? '');
  const long = (x: Activity) => x.durationSec >= 90 * 60 && !isTrail(x);
  const trainingRef = ctx.trainingRef ?? ctx.ref;
  rows.push({ label: 'Séances de qualité', before: `${count(addDays(raceDay, -1), quality)}`, now: `${count(trainingRef, quality)}`, factor: null, note: 'fractionné et tempo, 8 semaines' });
  rows.push({ label: 'Sorties longues (≥ 1 h 30)', before: `${count(addDays(raceDay, -1), long)}`, now: `${count(trainingRef, long)}`, factor: null, note: 'route, 8 semaines' });

  const form = fitness.length ? Math.exp(fitness.reduce((t, f) => t + Math.log(f), 0) / fitness.length) : 1;
  const raw = volume * form;
  const factor = Math.max(0.9, Math.min(1.1, raw));
  return { reference: a, neutral, rows, factor, projected: neutral * factor };
}

export function roadModels(goal: Goal, ctx: GoalContext): Model[] {
  const d = officialDistance(goal.distanceKm);
  const out: Model[] = [];
  const coros = toSec(ctx.coros[COROS_KEYS[d]]);
  if (coros) out.push({ key: 'coros', label: 'Coros', seconds: coros, weight: 1, note: 'prédiction de la montre' });
  // Course de référence : la dernière course sur la même distance, ramenée à des conditions neutres puis projetée
  // au jour de l'évaluation avec l'entraînement fait depuis. Poids 1,5 : c'est le modèle le plus spécifique.
  const same = raceReferences(goal, ctx)[0];
  if (same) {
    const a = same.activity;
    const p = progressionSince(same, ctx);
    const date = parseDay(a.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
    out.push({
      key: 'reference',
      label: `Référence : ${a.name}`,
      seconds: p.projected,
      weight: same.ageDays <= 400 ? 1.5 : 1,
      note: `${clock(a.durationSec)} le ${date}${same.heatPct > 0.05 ? ` (${clock(p.neutral)} sans la chaleur)` : ''}, `
        + `projeté avec l'entraînement depuis : ${pct(p.factor - 1)}`,
    });
  }
  // Meilleure performance des 12 derniers mois : les meilleurs efforts FIT viennent souvent de l'entraînement
  // (sous-maximaux), ils ne l'emportent que s'ils battent les courses
  const recent = ctx.refs.find((r) => daysFromIso(r.date, ctx.ref) <= 365) ?? ctx.refs[0];
  if (recent) {
    out.push({ key: 'vdot', label: 'VDOT de Daniels', seconds: timeForVdot(recent.vdot, d), weight: 1, note: `d'après ${recent.label}` });
    const k = ctx.exponent?.k;
    if (k && d > recent.dist * 1.2) {
      out.push({ key: 'riegel', label: 'Riegel pondéré', seconds: riegel(recent.time, recent.dist, d, k), weight: 1, note: `exposant perso ${k.toFixed(2).replace('.', ',')}` });
    }
  }
  // Référence actualisée : la moitié du gain d'efficacité aérobie (EF) depuis la référence, plafonnée à ±5 %
  const progress = recent ? efProgress(ctx, parseDay(recent.date)) : null;
  if (recent && progress) {
    const gain = Math.max(-0.05, Math.min(0.05, progress.gain / 2));
    out.push({
      key: 'vdotEf',
      label: 'VDOT actualisé (EF)',
      seconds: timeForVdot(recent.vdot, d) / (1 + gain),
      weight: 1,
      note: `efficacité ${progress.gain >= 0 ? '+' : '−'}${Math.abs(Math.round(progress.gain * 100))} % depuis ${recent.label} (moitié retenue)`,
    });
  }
  // Poids réduit : sans effort maximal récent de 2 à 25 min, la vitesse critique est sous-estimée
  if (ctx.cs && d <= 42195) {
    out.push({ key: 'cs', label: 'Vitesse critique', seconds: csTime(ctx.cs, d), weight: 0.5, note: 'meilleurs efforts de 2 à 25 min (16 sem.), souvent sous-maximaux' });
  }
  if (d === 42195) {
    const t = tanda(ctx.acts, ctx.trainingRef ?? ctx.ref);
    if (t) out.push({ key: 'tanda', label: 'Tanda', seconds: t.seconds, weight: 1, note: 'volume et allure des 8 dernières semaines' });
    if (t && recent) out.push({ key: 'vickers', label: 'Vickers', seconds: vickers(recent.time, recent.dist, t.kmPerWeek), weight: 1, note: 'perf. de référence + volume' });
  }
  return out;
}

/** Gain d'efficacité (vitesse / FC sur les sorties d'endurance comparables) entre les 6 semaines avant `since` et les 6 dernières */
export function efProgress(ctx: GoalContext, since: Date): { gain: number; before: number; now: number } | null {
  if (daysBetween(since, ctx.ref) < 28) return null;
  const median = (from: Date, to: Date) => {
    const xs = ctx.acts
      .filter((a) => dayMs(a.date) > from.getTime() && dayMs(a.date) <= to.getTime() && isComparableEasy(a, ctx.types.get(a.id)))
      .map((a) => efficiency(a)!)
      .sort((x, y) => x - y);
    return xs.length >= 5 ? xs[Math.floor(xs.length / 2)] : null;
  };
  const before = median(addDays(since, -42), since);
  const now = median(addDays(ctx.ref, -42), ctx.ref);
  return before && now ? { gain: now / before - 1, before, now } : null;
}

const isTrail = isTrailRun;

/** Part du temps perdue à l'arrêt (ravitaillements) sur un ultra */
const ULTRA_STOPS = 0.05;

const ageLabel = (days: number) => (days < 60 ? `il y a ${days} j` : `il y a ${Math.round(days / 30.4)} mois`);
const isRaceLike = (a: Activity, ctx: GoalContext) => ctx.types.get(a.id) === 'race' || (!a.journal?.type && /trail (des|de|du)/i.test(a.name));
const notQuality = (a: Activity, ctx: GoalContext) => !['interval', 'tempo'].includes(ctx.types.get(a.id) ?? '');

/** Usure : perte d'efficacité par heure (médiane des sorties régulières de ≥ 1 h 30 sur 16 semaines), 1,5 à 4 %/h */
export function fadeEstimate(ctx: GoalContext): { perHour: number; measured: boolean } {
  const lossPerHour = ctx.acts
    .filter((a) => daysFromIso(a.date, ctx.ref) <= 112 && notQuality(a, ctx))
    .map(durability)
    .filter((d): d is Durability => d !== null && d.steady && d.hours >= 1.5)
    .map((d) => d.efLoss / d.hours)
    .sort((x, y) => x - y);
  return lossPerHour.length >= 2
    ? { perHour: Math.min(0.04, Math.max(0.015, lossPerHour[lossPerHour.length >> 1] / 100)), measured: true }
    : { perHour: 0.025, measured: false };
}

/** Facteur de temps lié au progrès d'efficacité depuis une sortie (moitié du gain, ±5 % au plus) */
function formSince(ctx: GoalContext, date: string): { factor: number; gain: number } | null {
  const p = efProgress(ctx, parseDay(date));
  if (!p) return null;
  const gain = Math.max(-0.05, Math.min(0.05, p.gain / 2));
  return { factor: 1 / (1 + gain), gain: p.gain };
}

/**
 * Ultra : simulation tronçon par tronçon. Vitesse sur le plat que tu tiens à la FC d'ultra (seuil LT1, sinon 80 % de la
 * FC max) sur tes tours plats des sorties longues récentes, ralentie sur les sentiers (ton écart route / trail à FC égale,
 * au prorata du dénivelé du parcours), puis chaque tronçon au coût de sa pente (ta courbe), avec l'usure par heure de tes
 * sorties ≥ 1 h 30, et 5 % du temps aux ravitaillements. Pas besoin d'avoir couru la durée de la course : seules comptent
 * les sorties à cette FC (≥ 1 h cumulée entre la 10e et la 90e minute).
 */
export function ultraModel(goal: Goal, ctx: GoalContext, segs: Segment[] = courseSegments(goal)): Model | null {
  if (raceCategory(goal) !== 'ultra') return null;
  const hrTarget = ctx.athlete.lt1Hr ?? 0.8 * ctx.athlete.hrMax;
  const surface = ctx.terrain.surface ?? 1.08;
  const recent = ctx.acts.filter((a) => daysFromIso(a.date, ctx.ref) <= 84 && a.durationSec >= 5400 && notQuality(a, ctx));
  const laps = recent.flatMap((a) =>
    kmLaps(a)
      .filter((l) => Math.abs(l.hr - hrTarget) <= 6 && l.start >= 600 && l.start < 5400)
      .map((l) => ({ ...l, trail: isTrail(a) })));
  // Tours plats : vitesse réelle, ramenée à la route pour les sorties trail ; sinon allure ajustée de tous les tours
  const flat = laps.filter((l) => (l.up + l.down) / l.d <= 0.012);
  const flatSec = flat.reduce((s, l) => s + l.t, 0);
  const use = flatSec >= 3600 ? flat : laps;
  const sampleSec = use.reduce((s, l) => s + l.t, 0);
  if (sampleSec < 3600) return null;
  const v0 = use.reduce((s, l) => s + (flatSec >= 3600 ? l.d / l.t : 1000 / l.gap) * (l.trail ? surface : 1) * l.t, 0) / sampleSec;
  const t0 = use.reduce((s, l) => s + (l.start + l.t / 2) * l.t, 0) / sampleSec / 3600;
  // Part de sentier : nulle sous 10 m/km de dénivelé, complète au-delà de 40
  const trailShare = (km: number, gain?: number | null, loss?: number | null) =>
    Math.max(0, Math.min(1, (elevDensity(km, gain, loss) - 10) / 30));
  const share = goal.kind === 'trail' ? trailShare(goal.distanceKm, goal.elevGain, goal.elevLoss) : 0;
  const speed = v0 / Math.pow(surface, share);
  const fade = fadeEstimate(ctx);
  const sim = { cost: ctx.terrain.cost, fadePerHour: fade.perHour, fadeFromH: t0 };
  const moving = simulate(segs, { ...sim, speed }).total;

  // Recalage sur tes trails de plus de 2 h de l'année : la même simulation les aurait-elle prédits ? (à forme égale,
  // pondéré comme les références ; rapproché de 1 tant qu'il y en a peu, ±10 % au plus)
  const calib = ctx.acts
    .filter((a) => isTrail(a) && a.durationSec >= 7200 && daysFromIso(a.date, ctx.ref) <= 365)
    .map((a) => {
      const own = courseSegments({ distanceKm: a.distanceKm, elevGain: a.elevGain ?? 0, elevLoss: a.elevLoss ?? a.elevGain ?? 0, kind: 'trail' });
      const predicted = simulate(own, { ...sim, speed: v0 / Math.pow(surface, trailShare(a.distanceKm, a.elevGain, a.elevLoss)) }).total
        * (1 + ULTRA_STOPS * Math.min(1, a.durationSec / 36000));
      const age = daysFromIso(a.date, ctx.ref);
      return {
        name: a.name,
        ratio: (a.durationSec * (formSince(ctx, a.date)?.factor ?? 1)) / predicted,
        weight: Math.exp(-age / 180) * terrainSimilarity(a, goal) * (isRaceLike(a, ctx) ? 1 : 0.4),
      };
    })
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 5);
  const cw = calib.reduce((s, x) => s + x.weight, 0);
  const calibFactor = cw
    ? Math.min(1.1, Math.max(0.9, Math.exp((calib.reduce((s, x) => s + x.weight * Math.log(x.ratio), 0) / cw) * (calib.length / (calib.length + 1)))))
    : 1;
  const eq = segmentsEffortKm(segs, ctx.terrain.cost);
  return {
    key: 'ultra',
    label: 'Simulation à FC d\'ultra',
    seconds: moving * (1 + ULTRA_STOPS) * calibFactor,
    weight: sampleSec >= 7200 ? 1.5 : 0.8,
    note: `${fr(speed * 3.6, 1)} km/h sur le plat à ${Math.round(hrTarget)} bpm (${hm(sampleSec)} de tours ${flatSec >= 3600 ? 'plats' : 'ajustés'} en sortie longue`
      + `${share > 0 && surface > 1.005 ? `, −${fr((Math.pow(surface, share) - 1) * 100)} % pour les sentiers` : ''}), ${fr(eq)} km équivalent plat, `
      + `−${fr(fade.perHour * 100, 1)} %/h d'usure${fade.measured ? '' : ' (valeur type)'}, +${Math.round(ULTRA_STOPS * 100)} % d'arrêts`
      + `${Math.abs(calibFactor - 1) >= 0.005 ? `, recalé de ${pct(calibFactor - 1)} sur ${calib.map((x) => x.name).slice(0, 3).join(', ')}` : ''}`,
  };
}

/**
 * Trail et ultra : chaque trail récent extrapolé à la distance équivalent plat de l'objectif (Riegel, k = 1,10 jusqu'à 6 h puis jusqu'à 1,20 à 20 h, `trailTime`), corrigé
 * du progrès d'efficacité depuis, pondéré par sa fraîcheur, sa proximité, la ressemblance du terrain (dénivelé par km)
 * et le fait d'être une course ; puis ton niveau route actuel (VDOT) × ton coefficient trail mesuré sur ces sorties.
 */
export function trailModels(goal: Goal, ctx: GoalContext): Model[] {
  const segs = courseSegments(goal);
  const eqGoal = segmentsEffortKm(segs, ctx.terrain.cost);
  const ultra = ultraModel(goal, ctx, segs);
  const candidatesWithin = (maxAge: number, only: (a: Activity) => boolean) => ctx.acts
    .filter((a) => isTrail(a) && kmEffort(a) >= 15 && daysFromIso(a.date, ctx.ref) <= maxAge && only(a))
    .map((a) => {
      const age = daysFromIso(a.date, ctx.ref);
      const eq = activityEffortKm(a, ctx.terrain.cost);
      const form = formSince(ctx, a.date);
      const sim = terrainSimilarity(a, goal);
      return {
        activity: a,
        eq,
        label: a.name,
        seconds: trailTime(a.durationSec, eq, eqGoal) * (form?.factor ?? 1),
        weight: Math.exp(-age / 180) * Math.exp(-Math.abs(Math.log(eqGoal / eq))) * sim * (isRaceLike(a, ctx) ? 1 : 0.4),
        note: `${fr(a.distanceKm, 1)} km, ${a.elevGain ?? 0} m D+ en ${hm(a.durationSec)} (${shortYear(parseDay(a.date))}, ${ageLabel(age)}) : `
          + `${fr(eq, 1)} km équivalent plat${sim < 0.7 ? `, terrain ${elevDensity(a.distanceKm, a.elevGain, a.elevLoss) > elevDensity(goal.distanceKm, goal.elevGain, goal.elevLoss) ? 'plus raide' : 'plus roulant'}` : ''}`
          + `${form && Math.abs(form.gain) >= 0.01 ? `, efficacité ${form.gain > 0 ? '+' : '−'}${fr(Math.abs(form.gain) * 100)} % depuis (moitié retenue)` : ''}`,
      };
    })
    .sort((a, b) => b.weight - a.weight);
  let candidates = candidatesWithin(365, () => true);
  // Rien de récent : les courses de 1 à 2 ans, au poids très réduit (elles ne servent qu'à borner)
  if (!candidates.length && !ultra) candidates = candidatesWithin(730, (a) => isRaceLike(a, ctx)).map((m) => ({ ...m, weight: m.weight * 0.5 }));
  const out: Model[] = candidates.slice(0, 4).map(({ label, seconds, weight, note }) => ({ key: 'trails', label, seconds, weight, note }));

  // Niveau route actuel × coefficient trail : rapport entre tes trails et ce que ton VDOT donnerait sur le plat
  const recent = ctx.refs.find((r) => daysFromIso(r.date, ctx.ref) <= 365);
  if (recent && candidates.length) {
    const flatTime = (km: number) => km * 1000 <= 42195
      ? timeForVdot(recent.vdot, km * 1000)
      : trailTime(timeForVdot(recent.vdot, 42195), 42195, km * 1000);
    const used = candidates.slice(0, 6);
    const w = used.reduce((s, c) => s + c.weight, 0);
    const ratio = Math.exp(used.reduce((s, c) => s + c.weight * Math.log(c.activity.durationSec / flatTime(c.eq)), 0) / w);
    out.push({
      key: 'roadCoef',
      label: 'Niveau route × coefficient trail',
      seconds: flatTime(eqGoal) * ratio,
      weight: 1,
      note: `${clock(flatTime(eqGoal))} sur ${fr(eqGoal)} km de plat d'après ${recent.label} (VDOT ${fr(recent.vdot, 1)}), `
        + `× ${fr(ratio, 2)} : ce que tes ${used.length} trails les plus proches t'ont coûté de plus que le plat`,
    });
  }
  if (ultra) out.push(ultra);
  if (out.length) return out;
  // Pas de trail récent : extrapolation depuis la route, majorée de 25 % pour le terrain
  const best = ctx.refs[0];
  return best
    ? [{ key: 'fromRoad', label: 'Depuis la route', seconds: trailTime(best.time, best.dist, eqGoal * 1000) * 1.25, weight: 1, note: `${best.label}, ${fr(eqGoal)} km équivalent plat, +25 % pour le terrain (${ageLabel(daysFromIso(best.date, ctx.ref))})` }]
    : [];
}

// ---------------------------------------------------------------------------
// Ajustements du jour J
// ---------------------------------------------------------------------------

export interface Adjustment {
  label: string;
  /** Effet sur le temps, en % (positif = plus lent) */
  pct: number;
  note: string;
}

/**
 * Fraîcheur (TSB) projetée au matin de la course. Sans calendrier, la charge redescend à `taper` × la forme de fond ;
 * avec, chaque jour couvert prend la charge de ses séances prévues (0 = repos), y compris la séance du jour pas encore
 * faite, et les jours au-delà de la dernière séance restent au repos si elle tombe dans les 4 derniers jours.
 */
export function projectedTsb(
  acts: Activity[], ref: Date, race: Date, taper = 0.5, cal: GoalCalendar | null = null,
): { now: number; race: number; planned: boolean } | null {
  const days = pmc(acts, ref);
  const last = days.at(-1);
  if (!last) return null;
  const kCtl = 1 - Math.exp(-1 / 42), kAtl = 1 - Math.exp(-1 / 7);
  let ctl = last.ctl, atl = last.atl;
  const fallback = taper * last.ctl;
  const planned = new Map<string, number>();
  for (const x of cal?.sessions ?? []) planned.set(x.date, (planned.get(x.date) ?? 0) + (x.load ?? 0));
  const usePlan = Boolean(cal?.last) && planned.size > 0;
  const lastDay = usePlan ? parseDay(cal!.last!) : null;
  const restAfter = lastDay !== null && daysBetween(lastDay, race) <= 4;
  // Séance du jour pas encore faite : l'EWMA du jour reçoit k × sa charge en plus
  const todayLoad = planned.get(isoDay(ref)) ?? 0;
  ctl += todayLoad * kCtl;
  atl += todayLoad * kAtl;
  for (let d = addDays(ref, 1); d < race; d = addDays(d, 1)) {
    const load = lastDay && (d <= lastDay || restAfter) ? (planned.get(isoDay(d)) ?? 0) : fallback;
    ctl += (load - ctl) * kCtl;
    atl += (load - atl) * kAtl;
  }
  return { now: last.ctl - last.atl, race: ctl - atl, planned: usePlan };
}

/** Zone de fraîcheur optimale +5 à +25 ; en dessous on court fatigué, au-dessus on perd du rythme */
export function freshnessPct(tsb: number): number {
  if (tsb < 5) return Math.min(3, (5 - tsb) * 0.1);
  if (tsb > 25) return Math.min(1.5, (tsb - 25) * 0.05);
  return 0;
}

const signed = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(Math.round(x))}`;

function adjustments(goal: Goal, ctx: GoalContext, daysLeft: number, course: CourseModel, base: number): Adjustment[] {
  const out: Adjustment[] = [];
  const race = parseDay(goal.date);
  if (daysLeft <= 21) {
    const tsb = projectedTsb(ctx.acts, ctx.ref, race, 0.5, ctx.calendar);
    if (tsb) {
      const n = ctx.calendar?.sessions.length ?? 0;
      out.push({
        label: 'Fraîcheur',
        pct: freshnessPct(tsb.race),
        note: daysLeft > 0
          ? tsb.planned
            ? `fraîcheur ${signed(tsb.now)} aujourd'hui, ≈ ${signed(tsb.race)} le jour J en suivant ton calendrier (${n} séance${n > 1 ? 's' : ''} prévue${n > 1 ? 's' : ''}, idéal : +5 à +25)`
            : `fraîcheur ${signed(tsb.now)} aujourd'hui, ≈ ${signed(tsb.race)} le jour J si tu réduis à la moitié de ta charge habituelle (idéal : +5 à +25)`
          : `fraîcheur ${signed(tsb.now)} la veille (idéal : +5 à +25)`,
      });
    }
  }
  // Récupération : seulement si les données santé sont fraîches (≤ 4 jours) et la course proche
  const h = ctx.health;
  if (h && daysLeft <= 10) {
    const lastDay = Object.keys(h.days).filter((d) => d <= isoDay(ctx.ref) && h.days[d].hrv).at(-1);
    if (lastDay && daysBetween(parseDay(lastDay), ctx.ref) <= 4) {
      const day = parseDay(lastDay);
      const hrv = hrvStatus(baselineSeries(h, 'hrv', day, day)[0]);
      const rhr = rhrStatus(baselineSeries(h, 'rhr', day, day)[0]);
      const pct = (hrv?.tone === 'critical' ? 1.5 : hrv?.tone === 'warning' ? 0.7 : 0) + (rhr?.tone === 'critical' ? 1 : rhr?.tone === 'warning' ? 0.5 : 0);
      out.push({ label: 'Récupération', pct, note: `VFC ${hrv?.label.toLowerCase() ?? 'inconnue'}, FC de repos ${rhr?.label ?? '?'} (au ${day.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })})` });
    }
  }
  if (goal.forecast) {
    const f = goal.forecast;
    out.push({
      label: 'Météo',
      pct: heatPenalty(f.temp, f.dew),
      note: `prévision : ${Math.round(f.temp)} °C, rosée ${Math.round(f.dew)} °C, vent ${Math.round(f.wind)} km/h (règle de Hadley)`,
    });
  }
  // Route : le profil (GPX, sinon D+ annoncé) coûte face au plat de tes références
  if (goal.kind === 'road' && course.category !== 'ultra' && (course.gpx || (goal.elevGain ?? 0) > 0)) {
    const pct = (course.effortKm / goal.distanceKm - 1) * 100;
    if (Math.abs(pct) >= 0.1) {
      out.push({ label: 'Profil du parcours', pct, note: `${fr(course.effortKm, 1)} km équivalent plat pour ${fr(goal.distanceKm, 1)} km avec ta courbe de pente en côte${course.gpx ? ' (tracé GPX)' : ' (D+ réparti uniformément)'}` });
    }
  }
  // Nuit : simulée sur le profil, de la fin du crépuscule à l'aube (frontale), plus le creux de 2 h à 6 h
  if (goal.kind === 'trail' && course.night && course.startMin !== null) {
    const opts = { cost: course.cost, fadePerHour: course.fadePerHour, fadeFromH: course.fadeFromH };
    const day = fitTimeline(course.segments, base, opts);
    const night = simulate(course.segments, { ...opts, speed: day.speed, startMin: course.startMin, night: course.night }).total;
    const pct = (night / day.total - 1) * 100;
    if (pct >= 0.1) {
      const hours = nightHours(course.startMin, night, course.night);
      out.push({
        label: 'Nuit',
        pct,
        note: `≈ ${hm(hours * 3600)} à la frontale (nuit de ${clockMin(course.night.dusk)} à ${clockMin(course.night.dawn)}) : +3 % sur les parties roulantes, +8 % en descente raide, +2 % de 2 h à 6 h (ordres de grandeur)`,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Préparation
// ---------------------------------------------------------------------------

export interface ReadinessItem {
  label: string;
  value: string;
  target: string;
  /** 0 à 1 */
  score: number;
  /** Score atteignable d'ici le début de l'affûtage : en suivant le conseil, ou ton calendrier s'il couvre la période */
  projected: number;
  /** Ce que prévoit le calendrier d'ici le début de l'affûtage (projection fondée sur les séances prévues) */
  planned?: string;
  weight: number;
  advice: string | null;
  /** Ce que mesure le critère et d'où vient sa cible (affiché dans « Comment se calcule l'indice ») */
  explain?: string;
  /** Score atteignable d'ici le début de l'affûtage en suivant le conseil (leviers) ; rempli par `evaluateGoal` */
  reachable?: number;
  /** Volume seulement : km/sem sur 6 semaines, cible, et ce qui est atteignable à +10 %/sem d'ici l'affûtage */
  volume?: { now: number; aim: number; reach: number };
  /** Qualité travaillée (lot 4 des qualités) : ces critères remplacent sortie longue, D+, km et bloc à l'allure */
  quality?: Quality;
  /** Intitulé du levier (« Plus de seuil : ≈ 35 min par semaine ») ; sinon le libellé du critère */
  leverLabel?: string;
}

const fr = (x: number, digits = 0) => x.toLocaleString('fr-FR', { maximumFractionDigits: digits });
const hm = (sec: number) => {
  const min = Math.round(sec / 60);
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
};
const shortYear = (d: Date) => d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const shortDate = (d: Date) => d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });

/**
 * Exigence de l'objectif face au niveau actuel : `ambition` = chrono probable / chrono visé (> 1 : objectif plus rapide que
 * le niveau ; sans chrono visé, objectif « finir » : 0,97). Les cibles de préparation (volume, sortie longue, D+, km à
 * l'allure) sont multipliées par `factor` = ambition⁵, borné à [0,75 ; 1,5] : d'après Tanda (marathon), doubler le volume
 * ne fait gagner que ≈ 6 % ; viser 5 % au-dessus de son niveau demande donc nettement plus, viser en dessous, moins.
 */
export function goalDemand(goal: Goal, baseSec: number): { ambition: number; factor: number; label: string | null } {
  const ambition = goal.targetSec && baseSec > 0 ? baseSec / goal.targetSec : 0.97;
  const factor = Math.max(0.75, Math.min(1.5, Math.pow(ambition, 5)));
  const pct = Math.round(Math.abs(ambition - 1) * 100);
  const label = !goal.targetSec ? 'objectif « finir » : préparation un peu allégée'
    : pct < 1 ? 'objectif à ton niveau actuel'
    : ambition > 1 ? `objectif ≈ ${pct} % plus rapide que ton niveau actuel : préparation renforcée`
    : `objectif ≈ ${pct} % sous ton niveau actuel : préparation allégée`;
  return { ambition, factor, label };
}

/** Doses d'une sortie face à une course : calcul pur mais répété par les historiques, gardé par sortie et par repères */
const DOSES = new WeakMap<Activity, Map<string, Record<Quality, number>>>();
function dosesOf(a: Activity, q: QualityContext): Record<Quality, number> {
  const key = `${q.thresholdSpeed ?? '-'}|${q.lt1}|${q.lt2}|${q.goal ? Math.round(q.goal.paceSec * 10) : '-'}`;
  let m = DOSES.get(a);
  if (!m) DOSES.set(a, (m = new Map()));
  let d = m.get(key);
  if (!d) {
    d = Object.fromEntries(sessionQualities(a, q).doses.map((x) => [x.quality, x.dose])) as Record<Quality, number>;
    m.set(key, d);
  }
  return d;
}

/** Ce que le coureur peut encaisser : borne les conseils et les leviers */
interface Means {
  /** Petit volume (moins de 15 km/sem) ou objectif « finir » : ni VMA, ni sauts, sortie longue allongée de 15 min au plus */
  gentle: boolean;
  /** Gêne notée ces 60 derniers jours : pas de sauts */
  pain: boolean;
  /** Minutes de course par semaine atteignables d'ici l'affûtage */
  weekMin: number;
  /** Sortie la plus longue des 6 dernières semaines, et la plus longue atteignable d'ici l'affûtage (min) */
  longest: number;
  longMax: number;
}
/** Petit volume (km/sem) */
const SMALL_WEEK = 15;
/** Part de la semaine qu'une même qualité dure peut prendre : 80 % facile (Seiler), moitié moins pour la VMA */
const HARD_SHARE: Partial<Record<Quality, number>> = { threshold: 0.2, specific: 0.2, vo2: 0.1 };

/** Dose par semaine demandée par la course, ramenée à ce que le coureur peut faire */
function doable(q: Quality, w: number, m: Means): number {
  if (q === 'vo2' && m.gentle) return 0;
  if (q === 'durability') return Math.min(w, Math.max(0, m.longMax - LONG_RUN_MIN));
  return Math.min(w, (HARD_SHARE[q] ?? Infinity) * m.weekMin);
}
const LONG_RUN_MIN = 75;

/** Conseil et intitulé de levier de chaque qualité, pour `w` (dose par semaine, déjà ramenée au possible) d'ici `by` ; null : rien à conseiller */
function qualityAdvice(q: Quality, w: number, by: string, paceTxt: string, thrTxt: string | null, trail: boolean, m: Means): { advice: string; lever: string } | null {
  if (q === 'vo2' && w <= 0) return null;
  const n = Math.max(1, Math.round(w));
  switch (q) {
    case 'threshold': return { lever: `Plus de seuil : ≈ ${n} min par semaine`, advice: `Du seuil chaque semaine (ex. ${m.gentle ? '3 × 5 min' : '3 × 8 min ou 20 min continues'}${thrTxt ? ` vers ${thrTxt} /km` : ''}) : ≈ ${n} min par semaine d'ici le ${by}.` };
    case 'vo2': {
      const eff = Math.max(1, Math.round(w / VO2_DOSE_FACTOR));
      return { lever: `De la VMA : ≈ ${eff} min d'effort par semaine`, advice: `Une séance de VMA par semaine (ex. 6 × 3 min un peu plus vite que l'allure 5 km, ou 10 × 1 min) : ≈ ${eff} min d'effort par semaine d'ici le ${by}.` };
    }
    case 'durability':
      // Trop peu d'élan pour la durée visée : allonger la plus longue sortie récente, sans chiffrer plus loin
      if (75 + w >= m.longMax - 1) {
        const to = hm(Math.round(m.longMax / 5) * 300);
        return { lever: `Allonger ta sortie longue, jusqu'à ${to} au plus`, advice: `Allonge ta sortie la plus longue${m.longest ? ` (${hm(m.longest * 60)} ces 6 dernières semaines)` : ''} de 10 à 15 min à la fois${trail ? ', idéalement en trail' : ''}, sans dépasser ${to} d'ici le ${by}.` };
      }
      return { lever: `Des sorties longues : ≈ ${n} min par semaine au-delà de 1 h 15`, advice: `Des sorties longues${trail ? ', idéalement en trail avec le sac' : ''} : ≈ ${n} min par semaine au-delà de 1 h 15 (une sortie de ${hm((75 + n) * 60)}) d'ici le ${by}.` };
    case 'specific': return { lever: `Des blocs à l'allure visée : ≈ ${n} min par semaine`, advice: `Des blocs à l'allure visée (${paceTxt} /km${trail ? ' en équivalent plat' : ''}, ex. ${m.gentle ? '3 × 5 min' : '3 × 3 km'}) : ≈ ${n} min par semaine d'ici le ${by}.` };
    case 'climb': return trail
      ? { lever: `Du dénivelé : ≈ ${n} min de montée par semaine`, advice: `Du dénivelé : côtes en semaine, trail le week-end, ≈ ${n} min de montée par semaine d'ici le ${by}.` }
      : { lever: `Des côtes : ≈ ${n} min par semaine`, advice: `Une séance de côtes (ex. 8 × 45 s, ou un long bloc en montée) : ≈ ${n} min par semaine d'ici le ${by}.` };
    case 'descent': return { lever: `Des descentes : ≈ ${n} min par semaine`, advice: `Des descentes travaillées (pente de 8 % et plus, en relâchant) pour les quadriceps : ≈ ${n} min par semaine d'ici le ${by}.` };
    case 'economy': return m.gentle || m.pain ? {
      lever: 'Renfo des jambes, sans sauts',
      advice: `Renfo des jambes une à deux fois par semaine (squats, fentes, mollets, gainage : 15 à 20 min, sans sauts${m.pain ? ' et sans réveiller ta gêne' : ''}), à cocher dans Plan › Semaine, d'ici le ${by}.`,
    } : {
      lever: 'Renfo et pliométrie 2 fois par semaine',
      advice: `Ce qui améliore le plus l'économie : renfo des jambes et pliométrie 2 fois par semaine (squats, fentes, mollets, sauts : 20 à 30 min, à cocher dans Plan › Semaine), puis le seuil et les intervalles longs, des côtes courtes et intenses, des lignes droites après un footing : ≈ ${n} min équivalentes par semaine d'ici le ${by}.`,
    };
    default: return { lever: QUALITY_INFO[q].label, advice: '' };
  }
}
/** Bonus de vitesse des blocs de VO₂max dans la dose (qualities.ts) */
const VO2_DOSE_FACTOR = 1.5;

/**
 * Qualités travaillées face à la course (spec docs/spec-qualites.md, lot 4) : un critère par qualité de poids non nul, hors
 * base (le volume la dit déjà, et il passe par la projection du niveau). Poids = poids de la qualité × 100. `score` :
 * niveau au début de l'affûtage au plus tard (mémoire exponentielle) ; `projected` : avec le plan (séances prévues d'ici
 * l'affûtage, doses lues dans leurs étapes, × assiduité `f`), sans plan ce que donne le repère tenu chaque semaine (conseil).
 */
function qualityItems(
  goal: Goal, ctx: GoalContext, baseSec: number, factor: number, deadline: Date,
  plan: PlannedSession[] | null, f: number, weeksLeft: number, weekly: number,
): ReadinessItem[] {
  const trail = goal.kind === 'trail';
  const qb = ctx.quality ?? {
    thresholdSpeed: ctx.cs?.cs ?? null, thresholdSource: ctx.cs ? 'cs' : null,
    lt1: ctx.athlete.lt1Hr ?? Math.round(0.8 * ctx.athlete.hrMax), lt2: ctx.athlete.lt2Hr ?? Math.round(0.89 * ctx.athlete.hrMax),
  } satisfies Omit<QualityContext, 'goal'>;
  const paceSec = (goal.targetSec ?? baseSec) / (trail ? goalKmEffort(goal) : goal.distanceKm);
  const qctx: QualityContext = { ...qb, goal: { name: goal.name, paceSec, trail } };
  const refDay = isoDay(ctx.ref);
  const from = isoDay(addDays(ctx.ref, -200));
  const past = ctx.acts.filter((a) => a.date.slice(0, 10) >= from && a.date.slice(0, 10) <= refDay).map((a) => ({ activity: a, doses: dosesOf(a, qctx) }));
  const easy = paceTable(ctx.acts, ctx.types, ctx.ref)?.easy ?? 360;
  const demand = raceDemand(goal, raceCategory(goal), factor, easy);
  const gentle = weekly < SMALL_WEEK || !goal.targetSec;
  const longest = ctx.acts.reduce((m, a) => (daysFromIso(a.date, ctx.ref) < 42 ? Math.max(m, a.durationSec / 60) : m), 0);
  const means: Means = {
    gentle, longest, pain: recentPains(ctx.acts, ctx.ref).length > 0,
    weekMin: (reachableVolume(weekly, weeksLeft) * easy) / 60,
    // 10 à 15 min de plus qu'aujourd'hui pour un petit volume ; sinon +10 % par semaine, le double au plus
    longMax: gentle ? Math.max(longest, 15) + 15 : Math.max(longest + 15, longest * Math.min(2, Math.pow(1.1, weeksLeft))),
  };
  // Renfo coché : économie de course (pas une sortie, donc ni doses types ni autres qualités)
  const strength: DayDoses[] = (ctx.strength ?? []).filter((x) => x.dose > 0 && x.date >= from && x.date <= refDay).map((x) => ({
    date: x.date, doses: { base: 0, threshold: 0, vo2: 0, durability: 0, specific: 0, climb: 0, descent: 0, economy: x.dose },
  }));
  const done = [...past, ...strength];
  const now = acquiredAt(done, isoDay(ctx.trainingRef ?? ctx.ref));
  const today = acquiredAt(done, refDay);
  const end = isoDay(deadline);
  const days = Math.max(0, daysBetween(ctx.ref, deadline));
  let proj: Record<Quality, number> | null = null;
  let planned: Record<Quality, number> | null = null;
  if (plan) {
    const since = isoDay(addDays(ctx.ref, -120));
    const rates: TypicalRates = typicalRates(past.filter((x) => x.activity.date >= since), ctx.types);
    const sessions: DayDoses[] = plan.map((x) => {
      const d = plannedQualities(x, qctx, rates, easy);
      for (const q of QUALITIES) d[q] *= f;
      return { date: x.date, doses: d };
    });
    for (const x of ctx.strengthPlanned ?? []) {
      if (x.date <= end && x.dose > 0) sessions.push({ date: x.date, doses: { base: 0, threshold: 0, vo2: 0, durability: 0, specific: 0, climb: 0, descent: 0, economy: f * x.dose } });
    }
    planned = Object.fromEntries(QUALITIES.map((q) => [q, sessions.reduce((t, x) => t + x.doses[q], 0)])) as Record<Quality, number>;
    proj = acquiredAt([...done, ...sessions], end);
  }
  const by = shortDate(deadline);
  const paceTxt = paceStr(paceSec);
  const thrTxt = qb.thresholdSpeed ? paceStr(1000 / qb.thresholdSpeed) : null;
  const amb = factor === 1 ? '' : `, × ${fr(factor, 2)} (exigence de l'objectif)`;
  const items: ReadinessItem[] = [];
  for (const q of QUALITIES) {
    const w = demand.weights[q];
    if (q === 'base' || w < 0.005) continue;
    const W = demand.weekly[q];
    const K = targetOf(q, W);
    const unit = 'min';
    const perWeek = (a: number) => (a * 7) / TAU[q];
    const said = (x: number) => `${fr(x)} min`;
    const score = levelOf(now[q], K);
    const can = doable(q, W, means);
    const holding = can > 0 ? Math.max(score, levelOf(acquiredHolding(q, today[q], can, days), K)) : score;
    const projected = proj ? levelOf(proj[q], K) : holding;
    const tip = qualityAdvice(q, can, by, paceTxt, thrTxt, trail, means);
    const advice = tip?.advice ?? null;
    const label = QUALITY_INFO[q].label;
    const half = Math.round(TAU[q] * Math.LN2);
    items.push({
      label,
      value: `≈ ${fr(perWeek(now[q]))} ${unit}/sem`,
      target: `${fr(W)} ${unit}/sem`,
      score,
      projected,
      ...(proj && planned ? { planned: `≈ ${fr(perWeek(proj[q]))} ${unit}/sem au ${by} (${fr(planned[q])} ${unit} prévues)` } : {}),
      weight: Math.round(w * 100),
      quality: q,
      ...(tip ? { leverLabel: tip.lever } : {}),
      advice: score >= 0.9 || !weeksLeft || !advice ? null
        : proj ? (projected >= 0.9 || perWeek(proj[q]) >= can ? null : `Ton calendrier mène à ≈ ${said(perWeek(proj[q]))} par semaine, pour ${said(can)} à viser. ${advice}`)
        : advice,
      explain: `${QUALITY_INFO[q].text}${q === 'economy' ? ` En minutes équivalentes, d'après les études : une séance de renfo du bas du corps ou de pliométrie cochée ${STRENGTH_DOSE} min, le gainage seul un tiers, le haut du corps rien (l'effet le plus net, 2 à 8 %), le seuil pour moitié et les intervalles longs aussi (+3 % en 6 semaines), les intervalles courts pour un quart, les côtes en répétitions entièrement, une ligne droite ½ min, des éducatifs 5 min.` : ''} Dose de chaque sortie (le détail est sur sa fiche${q === 'vo2' ? ', blocs comptés × 1,5' : ''}), qui compte pour moitié au bout de ${half} jours ; ramenée à une dose par semaine. Repère : ${fr(W)} ${unit} par semaine pour ${demand.profile}${amb} ; 100 % quand il est tenu chaque semaine, la moitié vaut 61 %. Pèse ${Math.round(w * 100)} % des qualités de la course.`,
    });
  }
  return items;
}

/** Finir un 5 ou un 10 km sur route : il faut pouvoir courir assez longtemps, ni seuil ni VO₂max */
const justFinish = (g: Goal) => g.kind === 'road' && !g.targetSec && g.distanceKm <= 10.5;
/** Part du temps de course à savoir courir d'affilée avant le jour J */
const FINISH_SHARE = 0.8;
/** Plus lent que 9 min/km sur route : surtout de la marche */
const WALK_PACE = 540;
const walkRun = (x: PlannedSession) => !!x.steps && !!parseSteps(x.steps)?.some((p) => 'repeat' in p && p.steps.every(isEasy));

function readiness(goal: Goal, ctx: GoalContext, baseSec: number, daysLeft: number): ReadinessItem[] {
  // Cibles proportionnées à l'exigence de l'objectif (chrono visé face au niveau)
  const { factor } = goalDemand(goal, baseSec);
  const race = parseDay(goal.date);
  // Mesuré au début de l'affûtage au plus tard : la baisse voulue du volume ne fait pas baisser la préparation
  const age = (a: Activity) => daysFromIso(a.date, ctx.trainingRef ?? ctx.ref);
  const window = (days: number) => ctx.acts.filter((a) => age(a) >= 0 && age(a) < days);
  const clamp = (x: number) => Math.max(0, Math.min(1, x));
  const deadline = addDays(race, -taperDays(goal));
  const weeksLeft = Math.max(0, Math.floor(daysBetween(ctx.ref, deadline) / 7));
  const items: ReadinessItem[] = [];
  // Course de jour : ni sorties de nuit, ni frontale dans les conseils
  const atNight = runsAtNight(goal, baseSec);
  // Calendrier : séances prévues d'ici le début de l'affûtage, prises en compte seulement s'il va jusque-là
  const cal = ctx.calendar;
  const planUntil = (end: Date) => (cal?.sessions ?? []).filter((x) => dayMs(x.date) <= end.getTime());
  const usePlan = ctx.ref < deadline && calendarCovers(cal, deadline);
  const beforeTaper = usePlan ? planUntil(deadline) : [];
  // Plan suivi depuis 3 semaines : ce que le calendrier promet est multiplié par l'assiduité des séances clés (4 sem.)
  const fol = usePlan ? ctx.follow ?? null : null;
  const f = fol?.factor ?? 1;

  const weekly = window(42).reduce((s, a) => s + a.distanceKm, 0) / 6;
  const volTarget = Math.round(factor * (goal.kind === 'trail' ? Math.min(100, 0.75 * goal.distanceKm) : Math.min(80, Math.max(25, 1.7 * goal.distanceKm))));
  const reachable = reachableVolume(weekly, weeksLeft);
  const finish = justFinish(goal);
  if (finish) {
    const need = FINISH_SHARE * baseSec;
    const longest = window(42).filter((a) => a.durationSec / a.distanceKm <= WALK_PACE).reduce((m, a) => Math.max(m, a.durationSec), 0);
    const ahead = usePlan ? beforeTaper.filter((x) => !walkRun(x)).reduce((m, x) => Math.max(m, x.durationSec ?? 0), 0) : null;
    const minutes = (sec: number) => `${Math.round(sec / 60)} min`;
    items.push({
      label: 'Courir assez longtemps',
      value: minutes(longest),
      target: minutes(need),
      score: clamp(longest / need),
      projected: clamp((ahead === null ? longest * 1.1 ** weeksLeft : longest + f * Math.max(0, ahead - longest)) / need),
      ...(ahead ? { planned: `${minutes(ahead)} pour la plus longue, d'ici le ${shortDate(deadline)}` } : {}),
      weight: 70,
      leverLabel: 'Allonger une sortie par semaine',
      advice: Math.max(longest, ahead ?? 0) >= need || !weeksLeft ? null : `Allonge une sortie de 5 min à la fois, en aisance, jusqu'à ${minutes(need)}.`,
    });
  }
  // Volume des 6 semaines qui précèdent l'affûtage : sorties faites dans cette fenêtre + séances prévues
  const prepFrom = addDays(deadline, -42).getTime();
  const plannedWeekly = usePlan
    ? (ctx.acts.filter((a) => dayMs(a.date) > prepFrom).reduce((s, a) => s + a.distanceKm, 0)
      + f * beforeTaper.filter((x) => dayMs(x.date) > prepFrom).reduce((s, x) => s + (x.distanceKm ?? 0), 0)) / 6
    : null;
  if (!finish) items.push({
    label: 'Volume',
    value: `${fr(weekly)} km/sem`,
    target: `${fr(volTarget)} km/sem`,
    score: clamp(weekly / volTarget),
    projected: plannedWeekly !== null ? clamp(plannedWeekly / volTarget) : clamp(Math.max(weekly, Math.min(volTarget, reachable)) / volTarget),
    ...(plannedWeekly !== null ? { planned: `≈ ${fr(plannedWeekly)} km/sem sur les 6 semaines avant le ${shortDate(deadline)}` } : {}),
    volume: { now: weekly, aim: volTarget, reach: Math.max(weekly, Math.min(volTarget, reachable)) },
    weight: goal.kind === 'trail' ? 20 : 25,
    advice: weekly >= volTarget || !weeksLeft ? null
      : plannedWeekly !== null
        ? plannedWeekly >= volTarget ? null
          : plannedWeekly >= reachable * 0.95
            ? `Ton calendrier mène à ≈ ${fr(plannedWeekly)} km/sem avant l'affûtage, pour ${fr(volTarget)} visés : c'est déjà le maximum raisonnable d'ici là, n'ajoute rien.`
          : `Ton calendrier mène à ≈ ${fr(plannedWeekly)} km/sem avant l'affûtage, pour ${fr(volTarget)} visés : ${reachable >= volTarget ? 'il y a de la marge pour ajouter du volume' : `vise plutôt ${fr(Math.min(volTarget, reachable))} km/sem`}, sans dépasser +10 % par semaine.`
      : reachable >= volTarget ? `Monter vers ${fr(volTarget)} km/sem d'ici le ${shortDate(deadline)}, sans dépasser +10 % par semaine.`
      : `+10 % par semaine au maximum : vise ${fr(Math.max(weekly, reachable))} km/sem d'ici le ${shortDate(deadline)}.`,
  });

  // Qualités travaillées (sortie longue, dénivelé, allure, seuil…) : une grille par course, avec le plan s'il couvre la préparation
  if (!finish) items.push(...qualityItems(goal, ctx, baseSec, factor, deadline, usePlan ? beforeTaper : null, f, weeksLeft, weekly));

  if (goal.kind === 'trail') {
    const ke = goalKmEffort(goal);
    const best = ctx.acts.reduce<Activity | null>((m, a) => (!m || kmEffort(a) > kmEffort(m) ? a : m), null);
    const ratio = best ? kmEffort(best) / ke : 0;
    items.push({
      label: 'Expérience',
      value: best ? `${fr(kmEffort(best))} km-effort` : '–',
      target: `${fr(0.75 * ke)}`,
      score: clamp(ratio / 0.75),
      projected: clamp(ratio / 0.75),
      weight: 15,
      advice: ratio >= 0.75 ? null : `Ton plus gros effort (${best?.name}) ne fait que ${Math.round(ratio * 100)} % de la course : pars plus lentement que tu ne le penses, la gestion (allure, ravitaillement) comptera double.`,
    });
    const night = window(112).filter((a) => a.start && (new Date(a.start * 1000).getHours() >= 20 || new Date(a.start * 1000).getHours() < 5)).length;
    const nightScore = (n: number) => (n >= 2 ? 1 : n === 1 ? 0.6 : 0.2);
    // Séances de nuit prévues (d'après leur nom), jusqu'à la course : une sortie à la frontale reste utile pendant l'affûtage
    const nightPlanned = calendarCovers(cal, addDays(race, -7)) ? cal.sessions.filter((x) => NIGHT_NAME.test(x.name)).length : null;
    if (atNight) items.push({
      label: 'Sorties de nuit',
      value: `${night} (16 sem.)`,
      target: '2',
      score: nightScore(night),
      projected: nightPlanned !== null ? nightScore(night + nightPlanned) : weeksLeft >= 1 ? 1 : nightScore(night),
      ...(nightPlanned ? { planned: `${nightPlanned} séance${nightPlanned > 1 ? 's' : ''} de nuit` } : {}),
      weight: 5,
      advice: night + (nightPlanned ?? 0) >= 2 ? null : 'Une ou deux sorties à la frontale pour régler l\'éclairage et la vigilance.',
    });
  }

  // Durabilité (dès que la course dépasse 75 min) : perte d'efficacité médiane des 5 dernières sorties régulières
  // comparables sur 16 semaines : trail pour un trail, route pour la route, d'une durée proche de celle de la course
  if (baseSec >= 75 * 60) {
    const comparable = (minHours: number) =>
      window(112)
        .filter((a) => !['interval', 'tempo'].includes(ctx.types.get(a.id) ?? ''))
        .map(durability)
        .filter((d): d is Durability => d !== null && d.steady && d.trail === (goal.kind === 'trail') && d.hours >= minHours);
    let runs = comparable(Math.max(1.25, (0.8 * baseSec) / 3600));
    if (runs.length < 2) runs = comparable(1.25);
    runs = runs.slice(-5);
    if (runs.length) {
      // La dérive cardiaque croît avec la durée : la perte tolérée est proportionnelle à celle de chaque sortie
      // (2,5 %/h), on ne juge que l'excédent. Sur un ultra, on ne s'entraîne jamais à la durée de la course :
      // la mesure sur des sorties de 3 h dit peu de chose sur 10 h, son poids est donc réduit.
      const TOL_PER_HOUR = 2.5;
      const ultra = baseSec > 5 * 3600;
      const loss = [...runs.map((r) => r.efLoss)].sort((x, y) => x - y)[runs.length >> 1];
      const excess = [...runs.map((r) => r.efLoss - TOL_PER_HOUR * r.hours)].sort((x, y) => x - y)[runs.length >> 1];
      const score = clamp((10 - excess) / 10);
      const longest = Math.max(...runs.map((r) => r.hours));
      items.push({
        label: `Tenue en fin de sortie longue${goal.kind === 'trail' ? ' (trail)' : ''}`,
        value: `${loss > 0 ? '−' : '+'}${fr(Math.abs(loss), 1)} % (${runs.length} sorties)`,
        target: `≤ ${fr(TOL_PER_HOUR, 1)} % par heure`,
        score,
        projected: weeksLeft >= 3 ? clamp(score + 0.3) : score,
        weight: ultra ? 6 : goal.kind === 'trail' ? 15 : 10,
        advice: excess <= 0
          ? null
          : ultra
            ? `Ton efficacité baisse de ${fr(loss)} % en fin de sortie longue, un peu plus que la dérive normale : ravitaille-toi dès la première heure et enchaîne deux longues sorties sur un week-end plutôt que d'en allonger une seule.`
            : `Ton efficacité baisse de ${fr(loss)} % en fin de sortie longue${goal.kind === 'trail' ? ' en trail' : ''}, plus que la dérive normale pour cette durée : allonge progressivement les sorties en endurance fondamentale, ravitaille-toi dès la première heure, et finis certaines sorties par 20 min à allure course.`,
      });
      if (baseSec > longest * 3600 * 1.3) {
        const note = `Durabilité mesurée jusqu'à ${hm(longest * 3600)} seulement, pour une course d'environ ${hm(baseSec)} : au-delà, c'est une extrapolation.`;
        const it = items.at(-1)!;
        it.advice = it.advice ? `${it.advice} ${note}` : note;
        it.score = Math.min(it.score, 0.99);
      }
    }
  }

  // Régularité : semaines (glissantes) avec au moins 3 sorties (2 pour finir un 5 ou un 10 km) sur les 8 dernières
  const often = finish ? 2 : 3;
  let regular = 0;
  for (let w = 0; w < 8; w++) {
    const n = ctx.acts.filter((a) => age(a) >= w * 7 && age(a) < (w + 1) * 7).length;
    if (n >= often) regular++;
  }
  items.push({
    label: 'Régularité',
    value: `${regular} sem. sur 8`,
    target: `7 sem. à ${often} sorties`,
    score: clamp(regular / 7),
    projected: clamp(regular / 7),
    weight: goal.kind === 'trail' ? 10 : 15,
    advice: null,
  });

  // Récupération (si les données santé sont récentes)
  const h = ctx.health;
  const lastDay = h ? Object.keys(h.days).filter((d) => d <= isoDay(ctx.ref) && (h.days[d].hrv || h.days[d].sleepMin)).at(-1) : undefined;
  if (h && lastDay && daysBetween(parseDay(lastDay), ctx.ref) <= 7) {
    const day = parseDay(lastDay);
    const hrv = hrvStatus(baselineSeries(h, 'hrv', day, day)[0]);
    const rhr = rhrStatus(baselineSeries(h, 'rhr', day, day)[0]);
    const sleep = sleepDebt(h, day);
    const toneScore = (t?: string) => (t === 'critical' ? 0.2 : t === 'warning' ? 0.6 : 1);
    const sleepScore = sleep ? clamp(sleep.avg / 420) : 1;
    const score = (toneScore(hrv?.tone) + toneScore(rhr?.tone) + sleepScore) / 3;
    items.push({
      label: 'Récupération',
      value: `VFC ${hrv?.label.toLowerCase() ?? '?'}, ${sleep ? hm(sleep.avg * 60) : '?'}`,
      target: 'base, 7 h',
      score,
      projected: score,
      weight: goal.kind === 'trail' ? 5 : 10,
      advice: sleepScore < 0.95 ? 'Le sommeil des derniers jours est court : priorité aux nuits de 7 h et plus d\'ici la course.' : null,
    });
  }
  const followNote = fol
    ? ` Plan suivi : ce que le calendrier ajoute est multiplié par ${fr(f, 2)} (${fol.done} séance${fol.done > 1 ? 's clés faites' : ' clé faite'} sur ${fol.due} ces 4 dernières semaines ; une absence isolée ne compte presque pas, une séance passée exprès compte pour moitié ; 0,6 au moins).`
    : '';
  const amb = factor === 1 ? '' : `, puis × ${fr(factor, 2)} (exigence de l'objectif)`;
  const explain = (label: string): string => {
    if (label === 'Volume') return `Kilomètres par semaine sur les 6 dernières semaines. Cible : ${goal.kind === 'trail' ? '0,75 × la distance de la course, 100 km au plus' : '1,7 × la distance de la course, entre 25 et 80 km'}${amb}.`;
    if (label === 'Courir assez longtemps') return `Ta plus longue sortie des 6 dernières semaines, hors marche. Cible : ${Math.round(FINISH_SHARE * 100)} % du temps que la course devrait te prendre. Pour finir, c'est ce qui compte le plus : ni seuil ni VO₂max.`;
    if (label === 'Expérience') return 'Ton plus gros effort en km-effort (distance + D+/100 + D−/300) face à la course. Cible : 75 % de son km-effort. Ne dépend pas du chrono visé.';
    if (label === 'Sorties de nuit') return 'Sorties commencées entre 20 h et 5 h sur 16 semaines, quand la course passe la nuit. Cible : 2.';
    if (label.startsWith('Tenue')) return 'Perte d\'efficacité (vitesse / FC) entre le début et la fin de tes 5 dernières sorties longues régulières et comparables. Tolérance : 2,5 % par heure de sortie, seul l\'excédent est pénalisé.';
    if (label === 'Régularité') return `Semaines avec au moins ${often} sorties parmi les 8 dernières. Cible : 7.`;
    if (label === 'Récupération') return 'VFC et FC de repos face à ta base, et sommeil moyen des derniers jours. Cible : base, 7 h.';
    return '';
  };
  return items.map((i) => ({ ...i, explain: (i.explain ?? explain(i.label)) + (i.planned && i.label !== 'Sorties de nuit' ? followNote : '') }));
}

// ---------------------------------------------------------------------------
// Évaluation complète
// ---------------------------------------------------------------------------

export type Tone = 'good' | 'neutral' | 'warning' | 'serious';

/**
 * Objectif face au niveau : le chrono médian (ton niveau un jour ordinaire) donne 50 %. « À ton niveau » couvre
 * ± ½ écart-type autour de lui (≈ 30-70 %), au-delà c'est de la marge ; sous 10 %, hors de portée. Jugé sur le pourcentage
 * arrondi, celui qui est affiché : jamais « 10 % » et « hors de portée » ensemble.
 */
export function targetVerdict(p: number): { label: string; tone: Tone } {
  const pct = Math.round(p * 100);
  return pct >= 70 ? { label: 'Avec de la marge', tone: 'good' }
    : pct >= 30 ? { label: 'À ton niveau', tone: 'good' }
    : pct >= 10 ? { label: 'Au-delà de ton niveau', tone: 'warning' }
    : { label: 'Hors de portée', tone: 'serious' };
}

/** Barrière horaire : même lecture que le chrono pour le ton, mais ce qui est mesuré est « finir à temps » */
export const CUTOFF_LABEL = 'Finir à temps';

/** Lecture de la préparation projetée (0-100, jamais montrée en chiffre) : objectif « finir » sans barrière */
export function readinessVerdict(index: number): { label: string; tone: Tone } {
  return index >= 80 ? { label: 'Prêt', tone: 'good' }
    : index >= 60 ? { label: 'En bonne voie', tone: 'good' }
    : index >= 40 ? { label: 'À consolider', tone: 'warning' }
    : { label: 'Insuffisant', tone: 'serious' };
}

/** Probabilité en mots : « 1 chance sur 2 », « 3 chances sur 4 »… */
export function oddsWords(p: number): string {
  const pct = Math.round(p * 100);
  if (pct >= 99) return 'quasi certain';
  if (pct <= 1) return 'quasi aucune chance';
  const fr = [[1, 2], [1, 3], [2, 3], [1, 4], [3, 4], [1, 5], [4, 5], [1, 10], [9, 10]] as const;
  const [a, b] = fr.reduce((best, f) => Math.abs(f[0] / f[1] - p) < Math.abs(best[0] / best[1] - p) ? f : best);
  return Math.abs(a / b - p) <= 0.04 ? `${a} chance${a > 1 ? 's' : ''} sur ${b}` : `${pct} % de chances`;
}

/** Parcours de l'objectif tel que le voient les modèles : tronçons, coût des pentes, usure, nuit */
export interface CourseModel {
  category: RaceCategory;
  segments: Segment[];
  waypoints: Waypoint[];
  /** Tracé GPX importé (sinon profil synthétique) */
  gpx: boolean;
  cost: (grade: number) => number;
  terrain: Terrain;
  /** Distance équivalent plat (km) avec ta courbe de pente */
  effortKm: number;
  /** Usure par heure (0 sur route : le plan d'allure est régulier) */
  fadePerHour: number;
  fadeFromH: number;
  /** Part du temps aux ravitaillements */
  stopShare: number;
  /** Heure de départ (minutes) et nuit civile du jour de la course */
  startMin: number | null;
  night: { dusk: number; dawn: number } | null;
}

export const METHODS: Record<RaceCategory, string> = {
  road: 'Route : consensus de modèles calés sur tes courses et tes meilleurs efforts (VDOT, Riegel avec ton exposant, '
    + 'dernière course sur la distance projetée avec l\'entraînement depuis, vitesse critique ; Tanda et Vickers au marathon), '
    + 'corrigé du profil du parcours.',
  trail: 'Trail : tes trails récents extrapolés en distance équivalent plat (ta courbe vitesse / pente), pondérés par '
    + 'fraîcheur, proximité et ressemblance du terrain, et ton niveau route actuel multiplié par ton coefficient trail.',
  ultra: 'Ultra : les modèles du trail, plus une simulation tronçon par tronçon à ta FC d\'endurance avec ton usure par '
    + 'heure, les sentiers et les ravitaillements ; incertitude élargie (8 % d\'un jour à l\'autre, plus l\'extrapolation '
    + 'au-delà de ta plus longue sortie).',
};

export function courseModel(goal: Goal, ctx: GoalContext): CourseModel {
  const category = raceCategory(goal);
  const segments = courseSegments(goal);
  const fade = goal.kind === 'trail' || category === 'ultra' ? fadeEstimate(ctx).perHour : 0;
  const startMin = goal.startTime ? Number(goal.startTime.slice(0, 2)) * 60 + Number(goal.startTime.slice(3, 5)) : null;
  return {
    category,
    segments,
    waypoints: courseWaypoints(goal),
    gpx: !!goal.course,
    cost: ctx.terrain.cost,
    terrain: ctx.terrain,
    effortKm: segmentsEffortKm(segments, ctx.terrain.cost),
    fadePerHour: fade,
    fadeFromH: 1,
    stopShare: category === 'ultra' ? ULTRA_STOPS : 0,
    startMin,
    night: startMin !== null ? nightWindow(goal.date, goal.lat ?? 45, goal.lon ?? 3) : null,
  };
}

const clockMin = (min: number) => {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
};

// ---------------------------------------------------------------------------
// Entraînement d'ici l'affûtage : niveau projeté au jour J
// ---------------------------------------------------------------------------

/** `plan` : séances prévues (plan importé ou calendrier COROS) ; `trend` : si tu continues comme ces 4 dernières semaines ; `taper` : affûtage */
export type ProjectionScenario = 'plan' | 'trend' | 'taper';

export interface TrainingProjection {
  scenario: ProjectionScenario;
  /** Multiplicateur de temps (< 1 : plus rapide), borné à ±5 % */
  factor: number;
  /** Début de l'affûtage (AAAA-MM-JJ) : l'entraînement se mesure jusque-là */
  taperStart: string;
  /** Volume et allure moyenne des 8 semaines d'entraînement : aujourd'hui (au plus tard au début de l'affûtage), et au début de l'affûtage */
  now: { kmPerWeek: number; paceSec: number } | null;
  future: { kmPerWeek: number; paceSec: number } | null;
  /**
   * Composition des 8 semaines d'entraînement (part des km : footing, sortie longue, qualité, course), aujourd'hui et
   * jusqu'à l'affûtage : c'est elle, pas l'allure des dernières sorties, qui fait bouger l'allure projetée (`training-mix.ts`)
   */
  mix: { now: Mix; future: Mix } | null;
  /** Tes allures habituelles par nature de séance (médianes des 8 dernières semaines) */
  paces: PaceTable | null;
  /** Km/sem des semaines restant avant l'affûtage (séances prévues, ou rythme des 4 dernières semaines) */
  aheadKmPerWeek: number | null;
  /** Assiduité appliquée aux séances prévues (1 sans plan suivi) */
  follow: number;
  note: string;
}

/** Effet de l'entraînement à venir sur le temps : ±5 % au plus */
const MAX_PROJECTION = 0.05;

/** Poids de l'effet du volume selon la distance (Tanda vaut au marathon) : ½ sur 5 km, entier dès le marathon et en trail */
const volumeWeight = (goal: Goal) =>
  goal.kind === 'trail' ? 1 : 0.5 + 0.5 * Math.max(0, Math.min(1, Math.log(goal.distanceKm / 5) / Math.log(42.195 / 5)));

/**
 * Effet de l'entraînement d'ici le début de l'affûtage sur le temps (modèle de Tanda : volume et allure moyenne des
 * 8 semaines) : les 8 semaines qui précéderont l'affûtage (sorties déjà faites dans cette fenêtre + semaines à venir)
 * face aux 8 dernières. Semaines à venir : les séances prévues × l'assiduité (`plan`), ou le rythme des 4 dernières
 * semaines (`trend`, « si tu continues comme maintenant ») ; `aheadKmPerWeek` les remplace (leviers). L'allure des
 * semaines à venir est celle des 4 dernières (le calendrier la donne rarement). Effet atténué sous le marathon
 * (`volumeWeight`), borné à ±5 %. Pendant l'affûtage : aucun effet, l'entraînement est mesuré à son début.
 */
/** Composition de deux ensembles de km */
function blend(k1: number, m1: Mix, k2: number, m2: Mix): Mix {
  const t = k1 + k2;
  const at = (c: PaceClass) => (k1 * m1[c] + k2 * m2[c]) / t;
  return { easy: at('easy'), long: at('long'), quality: at('quality'), race: at('race') };
}

/** « d'après la composition : 22 % de qualité, 25 % de sorties longues (18 % et 24 % ces 8 semaines) » */
function mixText(mix: { now: Mix; future: Mix } | null): string {
  if (!mix) return '';
  const p = (x: number) => `${Math.round(x * 100)} %`;
  const same = Math.abs(mix.future.quality - mix.now.quality) < 0.005 && Math.abs(mix.future.long - mix.now.long) < 0.005;
  return ` d'après la composition des séances (${p(mix.future.quality)} de qualité, ${p(mix.future.long)} de sorties longues`
    + (same ? ', comme ces 8 semaines)' : ` ; ${p(mix.now.quality)} et ${p(mix.now.long)} ces 8 semaines)`);
}

export function trainingProjection(
  goal: Goal, ctx: GoalContext, opts: { scenario: 'plan' | 'trend'; aheadKmPerWeek?: number; follow?: number },
): TrainingProjection {
  const deadline = addDays(parseDay(goal.date), -taperDays(goal));
  const taperStart = isoDay(deadline);
  const t = tanda(ctx.acts, ctx.trainingRef ?? ctx.ref);
  const now = t ? { kmPerWeek: t.kmPerWeek, paceSec: t.paceSec } : null;
  if (ctx.ref >= deadline) {
    return {
      scenario: 'taper', factor: 1, taperStart, now, future: now, mix: null, paces: null, aheadKmPerWeek: null, follow: 1,
      note: `Affûtage depuis le ${shortDate(deadline)} : l'entraînement est fait. Ton niveau se mesure à cette date, la baisse voulue du volume et de l'intensité ne compte pas contre toi.`,
    };
  }
  if (!now) {
    return {
      scenario: opts.scenario, factor: 1, taperStart, now, future: null, mix: null, paces: null, aheadKmPerWeek: null, follow: 1,
      note: 'Pas assez de sorties ces 8 dernières semaines (8 au moins) pour projeter l\'effet de l\'entraînement d\'ici la course.',
    };
  }
  const from = addDays(deadline, -56);
  const start = from > ctx.ref ? from : ctx.ref;
  const aheadDays = daysBetween(start, deadline);
  const km = (xs: Activity[]) => xs.reduce((s, a) => s + a.distanceKm, 0);
  const done = ctx.acts.filter((a) => dayMs(a.date) > from.getTime() && dayMs(a.date) <= ctx.ref.getTime());
  const recent = ctx.acts.filter((a) => { const d = daysFromIso(a.date, ctx.ref); return d >= 0 && d < 28; });
  const follow = opts.scenario === 'plan' ? (opts.follow ?? ctx.follow?.factor ?? 1) : 1;
  const today = isoDay(ctx.ref);
  // Allure par composition : chaque séance à ton allure habituelle pour sa nature (ou à celle de ses étapes), jamais
  // l'allure brute des dernières sorties (une séance de côtes avec ses récupérations n'est pas un footing lent)
  const nowRef = ctx.trainingRef ?? ctx.ref;
  const paces = paceTable(ctx.acts, ctx.types, nowRef);
  const nowModel = paces ? modelOfRuns(tandaWindow(ctx.acts, nowRef), ctx.types, paces) : null;
  const usual = nowModel && nowModel.km > 0 ? nowModel.sec / nowModel.km : now.paceSec;
  const doneModel = paces ? modelOfRuns(done, ctx.types, paces) : { km: 0, sec: 0, mix: nowModel?.mix ?? null };
  const asNow = (k: number) => ({ km: k, sec: k * usual, mix: nowModel?.mix ?? null });
  const sessions = (ctx.calendar?.sessions ?? [])
    .filter((x) => x.date >= today && dayMs(x.date) > from.getTime() && dayMs(x.date) <= deadline.getTime());
  const ahead = opts.aheadKmPerWeek !== undefined
    ? asNow((opts.aheadKmPerWeek * aheadDays) / 7)
    : opts.scenario === 'plan'
      ? paces ? modelOfPlanned(sessions, paces, follow)
        : asNow(follow * sessions.reduce((s, x) => s + (x.distanceKm ?? (x.durationSec ? x.durationSec / now.paceSec : 0)), 0))
      // Si tu continues comme maintenant : volume des 4 dernières semaines, même composition que tes 8 semaines
      : asNow((km(recent) / 4) * (aheadDays / 7));
  const aheadKm = ahead.km;
  const K = (km(done) + aheadKm) / 8;
  const windowKm = doneModel.km + ahead.km;
  const modelPace = windowKm > 0 ? (doneModel.sec + ahead.sec) / windowKm : usual;
  // Calé sur l'allure réelle de Tanda : seul l'écart de composition compte
  const P = now.paceSec * (modelPace / usual);
  const futureMix = paces && windowKm > 0 && ahead.mix && doneModel.mix ? blend(doneModel.km, doneModel.mix, ahead.km, ahead.mix) : null;
  const mix = nowModel && futureMix ? { now: nowModel.mix, future: futureMix } : null;
  const w = volumeWeight(goal);
  const raw = Math.pow(tandaPace(K, P) / tandaPace(now.kmPerWeek, now.paceSec), w);
  const factor = Math.max(1 - MAX_PROJECTION, Math.min(1 + MAX_PROJECTION, raw));
  const aheadKmPerWeek = aheadDays >= 7 ? aheadKm / (aheadDays / 7) : null;
  const effect = Math.abs(factor - 1) < 0.0005 ? 'sans effet sur le temps' : `${pct(factor - 1)} sur le temps`;
  const head = opts.aheadKmPerWeek !== undefined ? `≈ ${fr(opts.aheadKmPerWeek)} km/sem`
    : opts.scenario === 'plan'
      ? `Avec ton plan : ≈ ${fr(aheadKmPerWeek ?? aheadKm)} km/sem prévus${follow < 1 ? ` (× ${fr(follow, 2)}, ton assiduité aux séances clés)` : ''}`
      : `Si tu continues comme ces 4 dernières semaines (≈ ${fr(km(recent) / 4)} km/sem)`;
  return {
    scenario: opts.scenario, factor, taperStart, now, future: { kmPerWeek: K, paceSec: P }, mix, paces, aheadKmPerWeek, follow,
    note: `${head} d'ici le ${shortDate(deadline)} : ${fr(K)} km/sem sur les 8 semaines avant l'affûtage, pour ${fr(now.kmPerWeek)} aujourd'hui, `
      + `allure moyenne ${paceStr(P)} /km${mixText(mix)} : ${effect} (modèle de Tanda${w < 0.99 ? `, effet réduit de ${Math.round((1 - w) * 100)} % sur ${fr(goal.distanceKm, 1)} km` : ''}, ±${Math.round(MAX_PROJECTION * 100)} % au plus).`,
  };
}

/** Ce qui ferait le plus monter la confiance : effet simulé, en points */
export interface Lever {
  label: string;
  detail: string;
  /** Points de confiance gagnés */
  gain: number;
}

export interface GoalEvaluation {
  goal: Goal;
  daysLeft: number;
  ke: number;
  models: Model[];
  /** Consensus brut des modèles : ton niveau aujourd'hui */
  base: number;
  /** Effet de l'entraînement d'ici l'affûtage (plan, ou si tu continues comme maintenant) */
  projection: TrainingProjection;
  adjustments: Adjustment[];
  /** Ton niveau le jour J : chrono médian (une chance sur deux de faire mieux), entraînement à venir et ajustements compris */
  predicted: number;
  sigma: number;
  /** Intervalle à 80 % */
  low: number;
  high: number;
  /** Chrono avec 8 chances sur 10 de faire mieux, et avec 1 chance sur 4 */
  safe: number;
  bold: number;
  /** Probabilité (0-1) de passer sous le chrono visé ou la barrière horaire, avec le niveau projeté au jour J (abandons ignorés) ; null pour « finir » sans barrière */
  probability: number | null;
  /** Probabilité de passer sous le chrono ambitieux de la fourchette */
  stretchProbability: number | null;
  /** Écart-type relatif retenu, et ses parts : modèles, jour de course, extrapolation, projection jusqu'à l'affûtage */
  uncertainty: { models: number; day: number; extrapolation: number; projection: number };
  category: RaceCategory;
  method: string;
  /** Distance équivalent plat (km) avec ta courbe de pente */
  effortKm: number;
  course: CourseModel;
  /** Critères de préparation : `score` aujourd'hui, `projected` au début de l'affûtage avec le plan (sans plan : comme aujourd'hui), `reachable` en suivant le conseil */
  readiness: ReadinessItem[];
  readinessScore: number;
  readinessProjected: number;
  /** Exigence de l'objectif face au niveau, qui proportionne les cibles de préparation */
  demand: ReturnType<typeof goalDemand>;
  /** Séances prévues d'ici la course (calendrier de la montre), null sans calendrier */
  calendar: GoalCalendar | null;
  /** Le plan (calendrier qui couvre la préparation) sert à la projection */
  plannedPrep: boolean;
  /**
   * Confiance (0-100) : chances de faire le chrono visé, ou d'arriver avant la barrière, le jour J avec le niveau projeté
   * (plan, sinon ce que tu fais) ; « finir » sans barrière : préparation projetée, à dire en un mot (`confidenceText`)
   */
  index: number;
  /** Lecture de la confiance */
  verdict: { label: string; tone: Tone };
  /** Chrono visé face au niveau projeté (null pour « finir ») */
  targetVerdict: { label: string; tone: Tone } | null;
  /** Avec un plan : la même évaluation « si tu continues comme maintenant » (ce que vaut le plan) */
  withoutPlan: { predicted: number; probability: number | null; index: number } | null;
  /** Ce qui ferait le plus monter la confiance d'ici l'affûtage */
  levers: Lever[];
  advice: string[];
  /** Courses déjà faites sur la distance (trail : les plus proches en distance équivalent plat et en terrain) */
  raceRefs: RaceReference[];
  /** Projection de la dernière course sur la distance jusqu'à aujourd'hui (route) */
  progression: Progression | null;
  /** Stratégie de course : allure, cardio, ravitaillement, veille, échauffement, conditions */
  plan: RacePlan;
  result: Activity | null;
}

/** Confiance écrite : « 41 % » pour un chrono visé ou une barrière horaire, sinon un mot sur la préparation (« En bonne voie »), sans chiffre */
export const confidenceText = (e: { index: number; probability: number | null }) =>
  e.probability !== null ? `${e.index} %` : readinessVerdict(e.index).label;

/** Ce que dit cette confiance, à écrire dessous : « À ton niveau », « Finir à temps », « Pour finir » */
export const confidenceNote = (e: Pick<GoalEvaluation, 'probability' | 'verdict'>) => (e.probability !== null ? e.verdict.label : 'Pour finir');

/** La même, dans une phrase */
export function confidencePhrase(e: Pick<GoalEvaluation, 'index' | 'probability' | 'verdict' | 'goal'>): string {
  if (e.goal.targetSec) return `confiance ${confidenceText(e)} pour ${clock(e.goal.targetSec)} (${e.verdict.label.toLowerCase()})`;
  if (e.goal.cutoffSec) return `${confidenceText(e)} de chances de finir avant la barrière de ${clock(e.goal.cutoffSec)}`;
  return `préparation : ${confidenceText(e).toLowerCase()} (pas de barrière horaire)`;
}

/** Objectif écrit : « 1:45:00 », « finir avant 4:30:00 », « finir » */
export const goalAim = (g: Pick<Goal, 'targetSec' | 'cutoffSec'>) =>
  g.targetSec ? clock(g.targetSec) : g.cutoffSec ? `finir avant ${clock(g.cutoffSec)}` : 'finir';

/** Le plan n'apporte rien (un point au plus) : le dire, avec les deux manques qui pèsent le plus ; null sinon */
export function planGap(e: Pick<GoalEvaluation, 'index' | 'probability' | 'withoutPlan' | 'readiness'>): string | null {
  const w = e.withoutPlan;
  // Déjà prêt à finir : rien à reprocher au plan
  if (!w || e.index - w.index > 1 || (e.probability === null && e.index >= 80)) return null;
  const missing = (i: ReadinessItem) => i.weight * ((i.reachable ?? i.projected) - i.projected);
  const lacks = e.readiness.filter((i) => (i.reachable ?? 0) > i.projected + 0.05).sort((a, b) => missing(b) - missing(a)).slice(0, 2).map((i) => i.label.toLowerCase());
  return `Ce plan ne change presque rien à ta confiance (${confidenceText(e)}, et ${confidenceText(w)} sans lui). ${
    lacks.length ? `Ce qui lui manque surtout : ${lacks.join(' et ')}.` : 'Il entretient ton niveau : il ne lui manque rien que tu puisses ajouter sans risque.'}`;
}

/** Km par semaine sur les 6 semaines avant l'affûtage : ce qui est fait, puis `ahead` pendant les `days` jours qui restent */
const blendWeeks = (now: number, ahead: number, days: number) => {
  const left = Math.max(0, Math.min(1, days / 42));
  return now * (1 - left) + ahead * left;
};

/** Coût d'une préparation spécifique vide (%) : proportionnel à ce qui manque */
const PREP_COST = 4;

/** Moyenne pondérée des critères (`key`) ; 1 sans critère */
const weighted = (items: ReadinessItem[], key: (i: ReadinessItem) => number) => {
  const w = items.reduce((s, i) => s + i.weight, 0);
  return w ? items.reduce((s, i) => s + key(i) * i.weight, 0) / w : 1;
};

/** Réglages de « Et si… ? » : km par semaine d'ici l'affûtage, part des séances du plan tenues (0,6 à 1, comme `planFollow`) */
export interface WhatIf {
  kmPerWeek?: number;
  follow?: number;
}

/** Km par semaine que la projection prend avant l'assiduité : le plan tel qu'écrit, sinon ton rythme actuel ; null en affûtage */
export const plannedKmPerWeek = (e: Pick<GoalEvaluation, 'projection'>): number | null =>
  e.projection.scenario === 'taper' || e.projection.aheadKmPerWeek === null ? null : e.projection.aheadKmPerWeek / e.projection.follow;

/**
 * « Et si… ? » : la même évaluation avec d'autres entrées. Avec un plan, le volume étire ses séances (même composition) et
 * l'assiduité remplace la sienne ; sans plan, `evaluateGoal` prend ce volume au lieu de celui des 4 dernières semaines.
 */
export function evaluateWhatIf(
  goal: Goal, ctx: GoalContext, today: Date, base: Pick<GoalEvaluation, 'plannedPrep' | 'projection'>, w: WhatIf, levers = true,
): GoalEvaluation | null {
  if (!base.plannedPrep) return evaluateGoal(goal, ctx, today, [], w.kmPerWeek, levers);
  const km = plannedKmPerWeek(base);
  const x = w.kmPerWeek !== undefined && km ? w.kmPerWeek / km : 1;
  const by = (v: number | null) => (v === null ? null : v * x);
  return evaluateGoal(goal, {
    ...ctx,
    calendar: ctx.calendar && x !== 1
      ? { ...ctx.calendar, sessions: ctx.calendar.sessions.map((s) => (s.date > base.projection.taperStart ? s
          : { ...s, distanceKm: by(s.distanceKm), durationSec: by(s.durationSec), load: by(s.load) })) }
      : ctx.calendar,
    follow: w.follow === undefined ? ctx.follow : { done: 0, due: 0, ...ctx.follow, factor: w.follow },
  }, today, [], undefined, levers);
}

/** Chrono réaliste à annoncer : le probable, arrondi à la minute du dessus */
export const realisticTime = (predicted: number) => Math.ceil(predicted / 60) * 60;

/** `all` : toutes les sorties, pour retrouver le résultat d'un objectif passé ; `kmPerWeek` : volume à venir essayé dans « Et si… ? », sans plan ; `withLevers` faux : sans les leviers (l'un d'eux rappelle cette fonction) */
export function evaluateGoal(goal: Goal, ctx: GoalContext, today: Date, all: Activity[], kmPerWeek?: number, withLevers = true): GoalEvaluation | null {
  const race = parseDay(goal.date);
  const daysLeft = daysBetween(today, race);
  const ke = goalKmEffort(goal);
  const course = courseModel(goal, ctx);
  const models = goal.kind === 'trail' ? trailModels(goal, ctx) : roadModels(goal, ctx);
  const ultraRoad = goal.kind === 'road' && course.category === 'ultra' ? ultraModel(goal, ctx, course.segments) : null;
  if (ultraRoad) models.push(ultraRoad);
  const c = consensus(models);
  if (!c) return null;
  const left = Math.max(0, daysLeft);
  const deadline = addDays(race, -taperDays(goal));

  // Préparation : avec le plan quand il couvre la préparation, sinon telle qu'aujourd'hui (« si tu continues comme
  // maintenant ») ; ce qu'apporterait le conseil suivi (`reachable`) sert aux leviers
  const raw = readiness(goal, ctx, c.seconds, left);
  const planned = raw.some((i) => i.planned) && daysLeft > taperDays(goal);
  const advised = planned ? readiness(goal, { ...ctx, calendar: null }, c.seconds, left) : raw;
  const items: ReadinessItem[] = raw.map((i) => {
    const projected = planned ? i.projected
      : kmPerWeek !== undefined && i.volume ? Math.min(1, blendWeeks(i.volume.now, kmPerWeek, daysBetween(ctx.ref, deadline)) / i.volume.aim)
      : i.score;
    const adv = advised.find((a) => a.label === i.label)?.projected ?? i.score;
    return { ...i, projected, reachable: Math.max(projected, adv) };
  });
  const readinessScore = weighted(items, (i) => i.score);
  const readinessProjected = weighted(items, (i) => i.projected);
  // Préparation spécifique (sortie longue, allure, durabilité…) : le volume est déjà dans le niveau projeté
  const prepOf = (list: ReadinessItem[]) => weighted(list.filter((i) => i.label !== 'Volume'), (i) => i.projected);

  const projection = trainingProjection(goal, ctx, { scenario: planned ? 'plan' : 'trend', aheadKmPerWeek: kmPerWeek });
  const fixedAdj = adjustments(goal, ctx, left, course, c.seconds);
  // Extrapolation : au-delà de ta plus longue sortie de l'année, +4 % d'écart-type par facteur e de durée (ultra)
  const longest = ctx.acts.filter((a) => daysFromIso(a.date, ctx.ref) <= 365).reduce((m, a) => Math.max(m, a.durationSec), 0);
  // Projection : plus l'affûtage est loin, plus le niveau projeté est incertain (0,6 % × √semaines, 2,5 % au plus)
  const weeksAhead = Math.max(0, daysBetween(ctx.ref, deadline)) / 7;
  const projectionSd = Math.min(0.025, 0.006 * Math.sqrt(weeksAhead));
  const outcome = (trainFactor: number, prep: number, ready: number) => {
    const adj = [...fixedAdj];
    // Préparation spécifique incomplète : +4 % × ce qui manque (+1 % à 75 %), sans seuil, pour que chaque critère compte
    if (prep < 0.995) {
      adj.push({
        label: 'Préparation',
        pct: PREP_COST * (1 - prep),
        note: `préparation spécifique faite à ${Math.round(prep * 100)} % au début de l'affûtage${planned ? ' avec ton plan' : ', si tu continues comme maintenant'} (hors volume, déjà compté dans l'entraînement)`,
      });
    }
    const predicted = c.seconds * trainFactor * adj.reduce((f, a) => f * (1 + a.pct / 100), 1);
    const uncertainty = {
      models: c.spread,
      day: daySd(course.category, goal.distanceKm),
      extrapolation: course.category === 'ultra' && longest > 0 ? 0.04 * Math.max(0, Math.log(predicted / longest)) : 0,
      projection: projectionSd,
    };
    const sigma = Math.hypot(uncertainty.models, uncertainty.day, uncertainty.extrapolation, uncertainty.projection);
    // Chrono visé, ou barrière horaire d'un objectif « finir » (le chrono visé passe devant) : même loi, sans modèle d'abandon
    const limit = goal.targetSec ?? goal.cutoffSec;
    const probability = limit ? chance(limit, predicted, sigma) : null;
    const index = Math.round(100 * (probability ?? ready));
    return { adj, predicted, uncertainty, sigma, probability, index };
  };
  const main = outcome(projection.factor, prepOf(items), readinessProjected);
  const { predicted, sigma, probability, index } = main;

  // Ce que vaut le plan : la même évaluation si tu continues comme ces dernières semaines
  let withoutPlan: GoalEvaluation['withoutPlan'] = null;
  if (planned) {
    const trend = trainingProjection(goal, ctx, { scenario: 'trend' });
    const asNow = items.map((i) => ({ ...i, projected: i.score }));
    const o = outcome(trend.factor, prepOf(asNow), weighted(asNow, (i) => i.projected));
    withoutPlan = { predicted: o.predicted, probability: o.probability, index: o.index };
  }

  // Leviers : chaque piste simulée, gardée si elle fait gagner au moins un point
  const levers: Lever[] = [];
  if (withLevers && projection.scenario !== 'taper' && daysLeft > taperDays(goal)) {
    const push = (label: string, detail: string, o: { index: number }) => {
      if (o.index - index >= 1) levers.push({ label, detail, gain: o.index - index });
    };
    const v = items.find((i) => i.label === 'Volume');
    if (v?.volume && v.volume.reach > v.volume.now && projection.aheadKmPerWeek !== null) {
      // Montée progressive (+10 %/sem au plus) jusqu'à ce qui est atteignable : la moyenne des semaines à venir
      const ahead = (v.volume.now + v.volume.reach) / 2;
      const planKm = projection.aheadKmPerWeek / projection.follow;
      if (ahead > planKm * 1.05) {
        // Le calcul de « Et si… ? » à ce volume moyen : les deux écrans disent le même gain
        const what = evaluateWhatIf(goal, ctx, today, { plannedPrep: planned, projection }, { kmPerWeek: Math.round(ahead) }, false);
        if (what) push(`Monter vers ${fr(v.volume.reach)} km/sem`,
          `Progressivement (+10 % par semaine au plus) d'ici le ${shortDate(deadline)} : ≈ ${fr(ahead)} km/sem en moyenne au lieu de ${fr(planKm)}${planned ? ' prévus' : ''} (c'est cette moyenne que règle « Et si… ? »).`,
          what);
      }
    }
    const fol = ctx.follow;
    if (planned && fol && fol.factor < 1) {
      const full = readiness(goal, { ...ctx, follow: null }, c.seconds, left);
      const li = items.map((i) => ({ ...i, projected: full.find((x) => x.label === i.label)?.projected ?? i.projected }));
      const tp = trainingProjection(goal, ctx, { scenario: 'plan', follow: 1 });
      push('Faire toutes les séances clés du plan',
        `${fol.done} sur ${fol.due} ces 4 dernières semaines : ce que le plan prévoit n'est compté qu'à ${Math.round(fol.factor * 100)} %.`,
        outcome(tp.factor, prepOf(li), weighted(li, (i) => i.projected)));
    }
    for (const it of items) {
      if (it.label === 'Volume' || (it.reachable ?? 0) <= it.projected + 0.05) continue;
      const li = items.map((i) => (i === it ? { ...i, projected: i.reachable! } : i));
      push(it.leverLabel ?? it.label, it.advice ?? `Atteindre ${it.target} (aujourd'hui ${it.value}).`, outcome(projection.factor, prepOf(li), weighted(li, (i) => i.projected)));
    }
    levers.sort((a, b) => b.gain - a.gain);
    levers.splice(4);
  }

  const advice: string[] = [];
  if (goal.targetSec) {
    const pace = goal.targetSec / goal.distanceKm;
    if (ctx.cs && goal.distanceKm > 15 && 1000 / pace / ctx.cs.cs > 0.94) {
      advice.push(`Ta vitesse critique mesurée (${paceStr(1000 / ctx.cs.cs)} /km) est à peine plus lente que l'allure visée : soit elle est sous-estimée faute d'effort maximal récent de 3 à 20 min, soit l'objectif frôle ton seuil actuel. Dans les deux cas, pas d'excès d'optimisme sur les 5 premiers km.`);
    }
    if (probability !== null && probability < 0.4) {
      advice.push(goal.kind === 'trail'
        ? `Plan B réaliste : ${hm(Math.ceil(predicted / 600) * 600)}. Pars sur ce rythme : ${course.category === 'ultra' ? 'en ultra, ' : ''}le temps se gagne dans la seconde moitié en ralentissant moins que les autres, pas au départ.`
        : `Plan B réaliste : ${clock(realisticTime(predicted))} (${paceStr(realisticTime(predicted) / goal.distanceKm)} /km). Tu peux partir sur ce rythme et décider ${goal.distanceKm > 15 ? 'au 10e km' : 'à mi-course'}.`);
    } else if (probability !== null && goal.kind === 'road') {
      advice.push(`Allure cible ${paceStr(pace)} /km : les 3 premiers km 2 à 3 s plus lents, puis régulier ; le dernier tiers dira s'il reste de la marge.`);
    }
  }
  const lastMarathon = lastMarathonRace(ctx.acts, ctx.types);
  if (lastMarathon && wallAnalysis(lastMarathon)?.wall && (goal.distanceKm >= 30 || goal.kind === 'trail')) {
    advice.push(`Ton marathon s'est terminé au mur : vise au moins 60 g de glucides par heure dès la première heure, et teste ton ravitaillement sur les sorties longues.`);
  }
  // Les conseils des critères deviennent des leviers quand ils sont chiffrés : pas deux fois
  const inLevers = new Set(levers.map((l) => l.detail));
  for (const i of items) if (i.advice && i.score < 1 && !inLevers.has(i.advice)) advice.push(i.advice);

  const raceRefs = raceReferences(goal, ctx);
  return {
    goal, daysLeft, ke, models, base: c.seconds, projection, adjustments: main.adj, predicted, sigma,
    low: predicted * Math.exp(-1.2816 * sigma), high: predicted * Math.exp(1.2816 * sigma),
    safe: predicted * Math.exp(0.8416 * sigma), bold: predicted * Math.exp(-0.6745 * sigma),
    probability, stretchProbability: goal.stretchSec ? chance(goal.stretchSec, predicted, sigma) : null,
    uncertainty: main.uncertainty, category: course.category, method: METHODS[course.category],
    effortKm: course.effortKm, course, readiness: items, readinessScore, readinessProjected, demand: goalDemand(goal, c.seconds), calendar: ctx.calendar, plannedPrep: planned,
    index,
    verdict: probability === null ? readinessVerdict(index) : goal.targetSec ? targetVerdict(probability) : { label: CUTOFF_LABEL, tone: targetVerdict(probability).tone },
    targetVerdict: probability !== null && goal.targetSec ? targetVerdict(probability) : null, withoutPlan, levers, advice, raceRefs,
    progression: goal.kind === 'road' && raceRefs.length ? progressionSince(raceRefs[0], ctx) : null,
    plan: racePlan({ goal, daysLeft, ke, predicted, probability, raceRefs, athlete: ctx.athlete, acts: ctx.acts, course }),
    result: race <= today ? goalResult(goal, all) : null,
  };
}

/** Sortie correspondant à un objectif passé (même jour ou lendemain, distance à ±15 %) */
export function goalResult(goal: Goal, acts: Activity[]): Activity | null {
  const race = parseDay(goal.date);
  // Jamais la veille (un déblocage de 5 km avant un 5 km passait sinon pour la course) ; le jour même avant le lendemain,
  // puis la distance la plus proche
  let best: Activity | null = null, bestKey = Infinity;
  for (const a of acts) {
    const d = daysBetween(race, parseDay(a.date));
    const gap = Math.abs(a.distanceKm - goal.distanceKm) / goal.distanceKm;
    if (d < 0 || d > 1 || gap >= 0.15) continue;
    const key = d + gap;
    if (key < bestKey) (best = a), (bestKey = key);
  }
  return best;
}

function paceStr(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return s === 60 ? `${m + 1}:00` : `${m}:${String(s).padStart(2, '0')}`;
}
