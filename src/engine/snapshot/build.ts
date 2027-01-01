// Construit le snapshot de l'appli (coros.json, nom historique, et routes.json) à partir des données brutes des
// sources choisies (sources.json, COROS + Google Health par défaut) :
//   records.txt      -> sortie brute de querySportRecords (liste des activités COROS)
//   strava/activities.json -> sorties Strava (archive et API, parsers/strava.ts), à la place de records.txt
//   garmin/activities.json -> sorties Garmin (Personal API, parsers/garmin.ts), à la place de records.txt
//   garmin/heart-rate.json -> FC max, de repos et au seuil réglées dans Garmin Connect
//   details/*.jsonl  -> une ligne JSON par activité (dénivelé, cadence, charge…)
//   fitness.txt      -> sortie brute de queryEvoLab section overview (ex-queryFitnessAssessmentOverview)
//   load.txt         -> sortie brute de queryEvoLab section trainingLoad (ex-queryTrainingLoadAssessment)
//   evolab.txt       -> historique quotidien de queryEvoLab section overview (VO2max, niveau, seuil), fusionné par date
//   athlete.json     -> FC max / repos, sexe, poids (réglages)
//   fit-derived/     -> analyses des fichiers FIT (pipeline/build-fit.ts), chronologies tous les 10 m recopiées dans la
//                       zone snapshot (timelines/<clé>.json.gz, comparaison de tracés) par writeSnapshot
//   splits/, laps/   -> splits et tours au km Coros des sorties sans FIT
//   results/         -> classements officiels
//   run-notes/       -> ressenti, type corrigé et paire d'une sortie, dans `journal` ; shoes.json -> `shoes` ; pause.json -> `pauses` ; course-names.json -> `courseNames` ; gear.json -> paire de la montre, `gear`
//   weather/         -> météo horaire Open-Meteo (scripts/fetch-weather.mjs), altitude, prévisions des objectifs
//   health.json      -> santé & sommeil (scripts/import-health.mjs, export Google Takeout)
//   health-api.json  -> santé & sommeil synchronisés par l'API Google Health, prioritaires
//   health-coros.json -> santé & sommeil COROS (source de santé « coros »)
//   health-garmin.json -> santé & sommeil Garmin (source de santé « garmin »)
//   goals.json       -> objectifs de course
//   planned.json     -> séances prévues au calendrier de la montre (COROS), recopiées dans `planned`
//   planned-history.json -> séances COROS passées, dans `planned.history` ; plan-links.json -> liens manuels, dans `planLinks` ; runner-cards.json -> cartes générées, dans `runnerCards`
//   plans/<goal>.json -> plan d'entraînement importé (rendu par une IA), recopié dans `plan` de l'objectif ou du cycle
//   cycles.json      -> cycles d'entraînement sans course, recopiés dans `cycles`
// Tout passe par un FileStore : le même code tourne sur le NAS (Node) et dans le navigateur (IndexedDB).
import type { FitDerived } from '../fit/types.ts';
import { firstPoint } from '../fit/analyse.ts';
import { trimpOf } from '../fit/trimp.ts';
import { timelinePath } from '../pipeline/build-fit.ts';
import { combineHealth, type Health, type HealthFile } from '../parsers/google.ts';
import type { WatchHr } from '../parsers/garmin.ts';
import type { StravaActivity } from '../parsers/strava.ts';
import type { PlannedFile, PlannedSession } from '../parsers/coros.ts';
import type { PlanLinksFile } from '../plan/links.ts';
import type { WeekForecast } from '../week-forecast.ts';
import type { RunNote, Shoe, PauseFile, Pause, ShoesFile, CourseNamesFile } from '../journal.ts';
import type { RunnerCard, RunnerCardsFile } from '../runner-card.ts';
import { fileKey, normalizeSources, snapshotTimelinePath, type ActivitySource, type Sources } from '../sources.ts';
import { readJson, type FileStore, type Storage } from '../storage/types.ts';
import { parseEvoLab, parseFitness, parseLoad, parseRecords, rawText, SPORTS, toSeconds, type EvoLabDay, type Fitness, type LoadDay } from './coros-text.ts';

/** Réglages de l'athlète (athlete.json) */
export interface Athlete {
  hrMax: number;
  hrRest: number;
  sex?: 'M' | 'F';
  lt1Hr?: number | null;
  lt2Hr?: number | null;
  [key: string]: unknown;
}

/** Analyse FIT dans le snapshot : sans la trace (routes.json), les splits ni les tours (portés par la sortie) */
export type SnapshotFit = Omit<FitDerived, 'v' | 'route' | 'splits' | 'km' | 'timeline'>;

/** Résumé en cache (fit-derived/<clé>.json) : la chronologie est à part, seule son empreinte reste */
type CachedFit = Omit<FitDerived, 'timeline'> & { timeline?: string | null; empty?: boolean };

export interface Weather {
  temp: number;
  dew: number;
  rh: number;
  wind: number;
  dir?: number;
}

/** Sortie du snapshot (voir Activity dans src/app/core/models.ts) */
export interface SnapshotActivity {
  id: string;
  source: ActivitySource;
  sportType: number;
  kind: string;
  date: string;
  name: string;
  start: number | null;
  durationSec: number;
  distanceKm: number;
  avgHr: number | null;
  calories: number | null;
  lat: number | null;
  lon: number | null;
  elevGain?: number | null;
  elevLoss?: number | null;
  cadence?: number | null;
  stride?: number | null;
  power?: number | null;
  trainingLoad?: number | null;
  aerobicTE?: number | null;
  anaerobicTE?: number | null;
  focus?: string | null;
  bestKmSec?: number | null;
  race?: boolean;
  splits?: number[];
  km?: number[][];
  fit?: SnapshotFit;
  result?: Record<string, unknown>;
  weather?: Weather;
  startAlt?: number;
  /** Saisi par l'athlète (run-notes/<clé>.json) */
  journal?: RunNote;
  /** Paire choisie sur la montre en fin de sortie (gear.json) */
  gear?: string;
}

/** Objectif de course (goals.json), plus la prévision météo du jour J */
export interface Goal {
  id: string;
  name: string;
  date: string;
  startTime?: string;
  distanceKm: number;
  targetSec?: number;
  kind: 'road' | 'trail';
  forecast?: Weather & { fetchedAt?: string };
  [key: string]: unknown;
}

export interface Snapshot {
  generatedAt: string;
  sources: Sources;
  athlete: Athlete | null;
  activities: SnapshotActivity[];
  fitness: Fitness | null;
  load: LoadDay[];
  health: Health | null;
  goals: Goal[];
  /** Séances prévues au calendrier de la montre (planned.json), absent sans calendrier */
  planned?: PlannedSnapshot;
  /** Cycles d'entraînement sans course (cycles.json), absent sans cycle */
  cycles?: Record<string, unknown>[];
  /** Liens manuels séances prévues ↔ sorties (plan-links.json), absent sans lien */
  planLinks?: PlanLinksFile;
  /** Cartes de coureur générées (runner-cards.json), absent sans carte */
  runnerCards?: RunnerCard[];
  /** Prévision des prochains jours pour les séances du plan (weather/week.json) */
  weekForecast?: WeekForecast;
  /** Arrêts déclarés (pause.json), absent sans arrêt */
  pauses?: Pause[];
  /** Paires de chaussures (shoes.json), absent sans paire */
  shoes?: Shoe[];
  /** Noms des parcours (course-names.json) */
  courseNames?: Record<string, string>;
  /** Historique EvoLab de la montre (evolab.txt) : VO2max, niveau et seuil jour par jour ; absent sans historique */
  evolab?: EvoLabDay[];
  /** FC max, de repos et au seuil réglées dans Garmin Connect (garmin/heart-rate.json), si Garmin est une des sources */
  watchHr?: WatchHr;
}

export interface PlannedSnapshot {
  source: 'coros';
  fetchedAt: string;
  from: string;
  to: string;
  sessions: PlannedSession[];
  /** Séances passées gardées (planned-history.json) */
  history?: PlannedSession[];
}

export interface SnapshotStats {
  withFit: number;
  withLaps: number;
  withWeather: number;
  withResult: number;
}

export interface SnapshotResult {
  snapshot: Snapshot;
  /** Traces GPS (polyline) par sortie, chargées à la demande */
  routes: Record<string, string>;
  /** Chronologies tous les 10 m (fit-derived/<clé>.timeline.json.gz) : empreinte par sortie, copiées par writeSnapshot */
  timelines: Record<string, string>;
  /** Activités COROS sans détail (`<labelId> <sportType> <date>`) ; null avec Strava */
  missing: string[] | null;
  stats: SnapshotStats;
  warnings: string[];
}

interface Detail {
  id?: string | number;
  elevGain?: number | null;
  elevLoss?: number | null;
  cadence?: number | null;
  stride?: number | null;
  power?: number | null;
  trainingLoad?: number | null;
  aerobicTE?: number | null;
  anaerobicTE?: number | null;
  focus?: string | null;
  bestKm?: string | null;
}

/** Sorties Strava ou Garmin (<source>/activities.json) au format Activity ; la foulée est déduite de la cadence */
function externalActivities(list: StravaActivity[], source: ActivitySource): SnapshotActivity[] {
  return list.map((s) => ({
    id: s.id,
    source,
    sportType: s.sportType,
    kind: SPORTS[s.sportType] ?? 'other',
    date: s.date,
    name: s.name,
    start: s.start ?? null,
    durationSec: s.durationSec,
    distanceKm: s.distanceKm,
    avgHr: s.avgHr ?? null,
    calories: s.calories ?? null,
    lat: s.lat ?? null,
    lon: s.lon ?? null,
    elevGain: s.elevGain ?? null,
    elevLoss: s.elevLoss ?? null,
    cadence: s.cadence ?? null,
    stride: s.cadence ? Math.round(((s.distanceKm * 1000) / s.durationSec / (s.cadence / 60)) * 100) / 100 : null,
    power: s.power ?? null,
    ...(s.race && { race: true }),
  }));
}

async function readDetails(raw: FileStore, warnings: string[]): Promise<Map<string, Detail>> {
  const map = new Map<string, Detail>();
  for (const f of (await raw.list('details')).filter((f) => f.endsWith('.jsonl'))) {
    for (const line of (await raw.readText(`details/${f}`))!.split('\n')) {
      if (!line.trim()) continue;
      try {
        const d = JSON.parse(line) as Detail;
        if (d.id) map.set(String(d.id), d);
      } catch {
        warnings.push(`Ligne ignorée dans ${f}: ${line.slice(0, 80)}`);
      }
    }
  }
  return map;
}

/** Clé horaire Open-Meteo (« AAAA-MM-JJTHH:00 ») d'une date dont les champs locaux sont l'heure voulue */
const hourKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:00`;

const utcHourKey = (d: Date) => `${d.toISOString().slice(0, 13)}:00`;

type Hourly = Record<string, { t?: number | null; dew?: number; rh?: number; wind?: number; dir?: number | null; [k: string]: unknown }>;

export async function buildSnapshot(raw: FileStore, { now = new Date() }: { now?: Date } = {}): Promise<SnapshotResult> {
  const warnings: string[] = [];
  const sources = normalizeSources((await readJson(raw, 'sources.json')) ?? {});
  const athlete = await readJson<Athlete>(raw, 'athlete.json');
  // Strava ou Garmin : sorties d'une API ou d'une archive, sans les détails, la forme ni la charge COROS
  const external = sources.activities !== 'coros';

  const recordsText = external ? null : await raw.readText('records.txt');
  const activities: SnapshotActivity[] = external
    ? externalActivities((await readJson<StravaActivity[]>(raw, `${sources.activities}/activities.json`)) ?? [], sources.activities)
    : recordsText != null
      ? parseRecords(rawText(recordsText))
      : [];
  const details = external ? new Map<string, Detail>() : await readDetails(raw, warnings);
  const missing: string[] = [];
  for (const a of activities) {
    if (external) continue;
    const d = details.get(a.id);
    if (!d) {
      missing.push(`${a.id} ${a.sportType} ${a.date}`);
      continue;
    }
    a.elevGain = d.elevGain ?? null;
    a.elevLoss = d.elevLoss ?? null;
    a.cadence = d.cadence ?? null;
    a.stride = d.stride ?? null;
    a.power = d.power ?? null;
    a.trainingLoad = d.trainingLoad ?? null;
    a.aerobicTE = d.aerobicTE ?? null;
    a.anaerobicTE = d.anaerobicTE ?? null;
    a.focus = d.focus ?? null;
    a.bestKmSec = d.bestKm ? toSeconds(d.bestKm) : null;
  }
  activities.sort((a, b) => (a.start ?? 0) - (b.start ?? 0));

  // Analyses FIT : les traces GPS partent dans un fichier séparé, chargé à la demande
  const routes: Record<string, string> = {};
  const timelines: Record<string, string> = {};
  let withFit = 0;
  for (const a of activities) {
    const derived = await readJson<CachedFit>(raw, `fit-derived/${fileKey(a.id)}.json`);
    if (!derived) continue;
    const { route, v, empty, splits, km, timeline, ...fit } = derived;
    if (empty) continue;
    if (route) routes[a.id] = route;
    if (timeline) timelines[a.id] = timeline;
    if (splits?.length) a.splits = splits;
    if (km?.length) a.km = km;
    a.fit = fit;
    withFit++;
  }

  // Splits au kilomètre saisis à part (données de tours Coros) pour les courses sans fichier FIT
  for (const a of activities) {
    if (a.splits) continue;
    const s = await readJson<{ km: number[] }>(raw, `splits/${fileKey(a.id)}.json`);
    if (s) a.splits = s.km;
  }

  // Notes des sorties et paire de la montre (gear.json : { "<id>": nom, ou null si aucune paire n'a été choisie })
  const noted = new Set(await raw.list('run-notes'));
  const gear = (await readJson<Record<string, string | null>>(raw, 'gear.json')) ?? {};
  for (const a of activities) {
    const f = `${fileKey(a.id)}.json`;
    if (noted.has(f)) a.journal = (await readJson<RunNote>(raw, `run-notes/${f}`)) ?? undefined;
    if (gear[a.id]) a.gear = gear[a.id]!;
  }

  // Classements officiels (results/<id>.json, ou date-AAAA-MM-JJ-<km>.json rattaché par la date et la distance)
  let withResult = 0;
  for (const f of (await raw.list('results')).filter((x) => x.endsWith('.json'))) {
    const { activityId, ...res } = (await readJson<Record<string, unknown>>(raw, `results/${f}`))!;
    const m = f.match(/^date-(\d{4}-\d{2}-\d{2})-(\d+)\.json$/);
    const a = activityId
      ? activities.find((x) => x.id === activityId)
      : m && activities.filter((x) => x.date === m[1]).sort((x, y) => Math.abs(x.distanceKm - +m[2]) - Math.abs(y.distanceKm - +m[2]))[0];
    // Catégorie : « SE H » / « SEH » (chronométreurs) → « SEM » (notation FFA)
    if (typeof res['category'] === 'string') res['category'] = res['category'].replace(/^SE ?[HM]$/, 'SEM').replace(/^SE ?[FD]$/, 'SEF');
    delete res['date'];
    // Fichier rattaché par la date : remplacé par <id>.json à la première saisie depuis le site
    if (m) res['file'] = f;
    if (a) (a.result = res), withResult++;
    else warnings.push(`Classement sans sortie correspondante : ${f}`);
  }

  // Tours au km Coros (queryActivityLapData) pour les sorties longues sans fichier FIT : durabilité
  let withLaps = 0;
  for (const a of activities) {
    if (a.km) continue;
    const laps = await readJson<{ km?: number[][] }>(raw, `laps/${fileKey(a.id)}.json`);
    if (laps?.km?.length) (a.km = laps.km), withLaps++;
  }

  // Sans COROS : charge = TRIMP (même calcul que trimp() de src/app/core/science.ts), meilleur km et lieu de départ
  // tirés du tracé
  if (external) {
    for (const a of activities) {
      if (a.fit?.trimp) a.trainingLoad = a.fit.trimp;
      else if (a.avgHr && athlete) {
        const hrr = Math.max(0, Math.min(1, (a.avgHr - athlete.hrRest) / (athlete.hrMax - athlete.hrRest)));
        a.trainingLoad = Math.round(trimpOf(a.durationSec / 60, hrr, athlete.sex));
      } else a.trainingLoad = null;
      if (a.fit?.efforts?.['1000']) a.bestKmSec = a.fit.efforts['1000'];
      const p = a.lat == null && routes[a.id] ? firstPoint(routes[a.id]) : null;
      if (p) [a.lat, a.lon] = p.map((v) => Math.round(v * 1e4) / 1e4);
    }
  }

  // Météo moyenne pendant la sortie (heures pleines couvertes par la sortie)
  const weatherCache = new Map<string, { hourly: Hourly; utc: boolean } | null>();
  let withWeather = 0;
  for (const a of activities) {
    if (a.lat == null || !a.start) continue;
    const key = `${a.lat.toFixed(1)}_${a.lon!.toFixed(1)}`;
    if (!weatherCache.has(key)) {
      const file = await readJson<{ hourly: Hourly; utc?: boolean }>(raw, `weather/${key}.json`);
      weatherCache.set(key, file ? { hourly: file.hourly, utc: file.utc === true } : null);
    }
    const cell = weatherCache.get(key);
    if (!cell) continue;
    const hourly = cell.hourly;
    const hours: Hourly[string][] = [];
    for (let t = a.start; t <= a.start + a.durationSec; t += 3600) {
      // Clés en UTC (cache actuel, weather.ts) ; ancien cache : heures de Paris
      const d = new Date(t * 1000);
      const k = cell.utc ? utcHourKey(d) : hourKey(new Date(d.toLocaleString('en-US', { timeZone: 'Europe/Paris' })));
      if (hourly[k]?.t != null) hours.push(hourly[k]);
    }
    if (!hours.length) continue;
    const avg = (f: string) => Math.round((hours.reduce((s, h) => s + ((h[f] as number | undefined) ?? 0), 0) / hours.length) * 10) / 10;
    a.weather = { temp: avg('t'), dew: avg('dew'), rh: avg('rh'), wind: avg('wind') };
    // Direction d'où vient le vent : moyenne vectorielle pondérée par la vitesse
    const withDir = hours.filter((h) => h.dir != null);
    if (withDir.length) {
      const rad = Math.PI / 180;
      const x = withDir.reduce((s, h) => s + h.wind! * Math.sin(h.dir! * rad), 0);
      const y = withDir.reduce((s, h) => s + h.wind! * Math.cos(h.dir! * rad), 0);
      if (x || y) a.weather.dir = Math.round(((Math.atan2(x, y) / rad) + 360) % 360);
    }
    withWeather++;
  }

  // Altitude du point de départ (weather/elevation.json, npm run weather) : altitude des sorties sans FIT
  const elevation = (await readJson<Record<string, number | null>>(raw, 'weather/elevation.json')) ?? {};
  for (const a of activities) {
    if (a.lat == null || a.lon == null) continue;
    // Clé à 0,01° : cache d'avant, gardé ; sinon la case de 0,1°
    const z = elevation[`${a.lat.toFixed(2)}_${a.lon.toFixed(2)}`] ?? elevation[`${a.lat.toFixed(1)}_${a.lon.toFixed(1)}`];
    if (z != null) a.startAlt = Math.round(z);
  }

  // Objectifs : météo moyenne prévue entre le départ et l'arrivée estimée (heure locale de la machine, comme sur
  // le NAS réglé sur Europe/Paris)
  const goals = (await readJson<Goal[]>(raw, 'goals.json')) ?? [];
  for (const g of goals) {
    const plan = await readJson<Record<string, unknown>>(raw, `plans/${g.id}.json`);
    if (plan) g['plan'] = plan;
  }
  for (const g of goals) {
    const forecast = await readJson<{ hourly: Hourly; fetchedAt?: string }>(raw, `weather/forecast-${g.id}.json`);
    if (!forecast) continue;
    const { hourly, fetchedAt } = forecast;
    const [h, m] = (g.startTime ?? '09:00').split(':').map(Number);
    const hoursLong = Math.max(1, Math.ceil((g.targetSec ?? g.distanceKm * (g.kind === 'trail' ? 540 : 330)) / 3600));
    const hours: Hourly[string][] = [];
    for (let i = 0; i < hoursLong; i++) {
      const d = new Date(`${g.date}T00:00:00`);
      d.setMinutes(h * 60 + m + i * 60);
      const k = hourKey(d);
      if (hourly[k]?.t != null) hours.push(hourly[k]);
    }
    if (!hours.length) continue;
    const avg = (k: string) => Math.round((hours.reduce((s, x) => s + ((x[k] as number | undefined) ?? 0), 0) / hours.length) * 10) / 10;
    g.forecast = { temp: avg('t'), dew: avg('dew'), rh: avg('rh'), wind: avg('wind'), fetchedAt };
  }

  // Santé : Google (Takeout + API), COROS, Garmin ou aucune
  const health = async (): Promise<Health | null> => {
    if (sources.health === 'none') return null;
    if (sources.health === 'coros' || sources.health === 'garmin') {
      const h = await readJson<HealthFile>(raw, `health-${sources.health}.json`);
      return h ? { importedAt: h.updatedAt, syncedAt: h.updatedAt, days: h.days, weight: h.weight ?? [] } : null;
    }
    return combineHealth(await readJson<Health>(raw, 'health.json'), await readJson<HealthFile>(raw, 'health-api.json')) ?? null;
  };

  // Forme et charge COROS : seulement avec les activités COROS
  const corosText = async (file: string) => (external ? null : await raw.readText(file));
  const fitnessText = await corosText('fitness.txt');
  const loadText = await corosText('load.txt');
  const snapshot: Snapshot = {
    generatedAt: now.toISOString(),
    sources,
    athlete,
    activities,
    fitness: fitnessText != null ? parseFitness(rawText(fitnessText)) : null,
    load: loadText != null ? parseLoad(rawText(loadText)) : [],
    health: await health(),
    goals,
  };
  const evolabText = await corosText('evolab.txt');
  const evolab = evolabText != null ? parseEvoLab(rawText(evolabText)) : [];
  if (evolab.length) snapshot.evolab = evolab;
  const watchHr = sources.activities === 'garmin' || sources.health === 'garmin' ? await readJson<WatchHr>(raw, 'garmin/heart-rate.json') : null;
  if (watchHr) snapshot.watchHr = watchHr;
  // Calendrier : indépendant de la source d'activités (une montre COROS synchronisée par Strava garde son calendrier)
  const cycles = (await readJson<Record<string, unknown>[]>(raw, 'cycles.json')) ?? [];
  for (const c of cycles) {
    const plan = await readJson<Record<string, unknown>>(raw, `plans/${c['id']}.json`);
    if (plan) c['plan'] = plan;
  }
  if (cycles.length) snapshot.cycles = cycles;
  const planned = await readJson<PlannedFile>(raw, 'planned.json');
  if (planned?.sessions) {
    snapshot.planned = { source: planned.source, fetchedAt: planned.fetchedAt, from: planned.from, to: planned.to, sessions: planned.sessions };
  }
  const history = await readJson<{ sessions?: PlannedSession[] }>(raw, 'planned-history.json');
  // L'historique accompagne le calendrier en cours (planned.json existe dès la première synchro du calendrier)
  if (snapshot.planned && history?.sessions?.length) snapshot.planned.history = history.sessions;
  const links = await readJson<PlanLinksFile>(raw, 'plan-links.json');
  if (links?.links?.length) snapshot.planLinks = links;
  const cards = await readJson<RunnerCardsFile>(raw, 'runner-cards.json');
  if (cards?.cards?.length) snapshot.runnerCards = cards.cards;
  const pause = await readJson<PauseFile>(raw, 'pause.json');
  if (pause?.pauses?.length) snapshot.pauses = pause.pauses;
  const shoes = await readJson<ShoesFile>(raw, 'shoes.json');
  if (shoes?.shoes?.length) snapshot.shoes = shoes.shoes;
  const named = await readJson<CourseNamesFile>(raw, 'course-names.json');
  if (named?.names && Object.keys(named.names).length) snapshot.courseNames = named.names;
  const week = await readJson<WeekForecast>(raw, 'weather/week.json');
  if (week?.hours?.length) snapshot.weekForecast = week;
  return { snapshot, routes, timelines, missing: external ? null : missing, stats: { withFit, withLaps, withWeather, withResult }, warnings };
}

/**
 * Écrit coros.json et routes.json (zone snapshot) et missing-details.txt (données brutes, COROS seulement), et met à jour
 * les chronologies de la zone snapshot (timelines/<clé>.json.gz) : seules celles dont l'empreinte a changé sont recopiées
 * depuis le cache, celles des sorties disparues sont effacées (timelines/index.json : empreinte par clé de fichier).
 */
export async function writeSnapshot(storage: Storage, { snapshot, routes, timelines = {}, missing }: SnapshotResult): Promise<void> {
  await storage.snapshot.write('coros.json', JSON.stringify(snapshot));
  await storage.snapshot.write('routes.json', JSON.stringify(routes));
  await writeTimelines(storage, timelines);
  if (missing) await storage.raw.write('missing-details.txt', missing.join('\n') + (missing.length ? '\n' : ''));
}

export const TIMELINE_INDEX = 'timelines/index.json';
export { snapshotTimelinePath };

async function writeTimelines(storage: Storage, timelines: Record<string, string>): Promise<void> {
  const before = (await readJson<Record<string, string>>(storage.snapshot, TIMELINE_INDEX)) ?? {};
  const after: Record<string, string> = {};
  let changed = false;
  for (const [id, sig] of Object.entries(timelines)) {
    const key = fileKey(id);
    if (before[key] === sig) {
      after[key] = sig;
      continue;
    }
    const bytes = await storage.raw.read(timelinePath(key));
    if (!bytes) continue;
    await storage.snapshot.write(snapshotTimelinePath(id), bytes);
    after[key] = sig;
    changed = true;
  }
  for (const key of Object.keys(before)) {
    if (after[key]) continue;
    await storage.snapshot.remove(`timelines/${key}.json.gz`);
    changed = true;
  }
  if (changed) {
    await storage.snapshot.write(TIMELINE_INDEX, JSON.stringify(after));
  }
}

/** Résumé d'une construction, une ligne */
export function snapshotSummary({ snapshot, missing, stats }: SnapshotResult): string {
  const { activities, sources, load } = snapshot;
  const km = activities.reduce((s, a) => s + a.distanceKm, 0);
  return (
    `${activities.length} activités ${sources.activities.toUpperCase()}, ${km.toFixed(1)} km, ` +
    (missing
      ? `${activities.length - missing.length} enrichies, ${missing.length} sans détail (voir data-raw/missing-details.txt), `
      : '') +
    `${load.length} jours de charge, ` +
    `${stats.withFit} avec FIT, ${stats.withLaps} avec tours Coros, ${stats.withWeather} avec météo, ${stats.withResult} avec classement`
  );
}
