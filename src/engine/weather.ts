// Météo horaire (Open-Meteo, gratuit, sans clé, CORS ouvert) pour chaque lieu de départ, coordonnées arrondies à 0,1°
// (≈ 10 km) : weather/<lat>_<lon>.json ; altitude des points de départ sans altitude mesurée (API elevation, 0,1° aussi) : weather/elevation.json ;
// prévision des objectifs des 15 prochains jours : weather/forecast-<id>.json ; prévision de la semaine au lieu habituel, pour
// les séances du plan : weather/week.json (week-forecast.ts). Sur le NAS (scripts/fetch-weather.mjs) comme
// dans le navigateur (mode local-first), avec le cache déjà présent : seuls les jours manquants sont demandés.
import { readJson, type FileStore } from './storage/types.ts';
import { WEEK_REFRESH_MS, forecastAge, type HourForecast, type WeekForecast } from './week-forecast.ts';

const HOURLY = 'temperature_2m,dew_point_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m';

interface Hour {
  t: number;
  dew: number;
  rh: number;
  wind: number;
  dir: number;
}
interface OpenMeteoHourly {
  hourly: {
    time: string[];
    temperature_2m: number[];
    dew_point_2m: number[];
    relative_humidity_2m: number[];
    wind_speed_10m: number[];
    wind_direction_10m: number[];
  };
}
interface Place {
  lat: number | null;
  lon: number | null;
  date: string;
  fit?: { altMean?: number | null } | null;
}
interface Goal {
  id: string;
  name: string;
  date: string;
  lat?: number | null;
  lon?: number | null;
}

export interface WeatherOptions {
  fetch?: typeof fetch;
  now?: Date;
  log?: (line: string) => void;
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

function hours(data: OpenMeteoHourly): Record<string, Hour> {
  const out: Record<string, Hour> = {};
  data.hourly.time.forEach((t, i) => {
    out[t] = {
      t: data.hourly.temperature_2m[i],
      dew: data.hourly.dew_point_2m[i],
      rh: data.hourly.relative_humidity_2m[i],
      wind: data.hourly.wind_speed_10m[i],
      dir: data.hourly.wind_direction_10m[i],
    };
  });
  return out;
}

/** Délai maximal d'une requête Open-Meteo */
const TIMEOUT_MS = 30_000;

/**
 * Ancien cache (clés en heure locale du lieu, timezone=auto) : converti en UTC si la case suit l'heure de Paris (Europe de
 * l'Ouest et centrale, mêmes changements d'heure), sinon oublié (retéléchargé). L'appariement le lisait en heure de Paris :
 * une sortie à New York ou à la Réunion prenait la météo de 6 h plus tôt ou plus tard.
 */
function migrate(hourly: Record<string, Hour>, lat: number, lon: number): Record<string, Hour> {
  const cet = lat >= 35 && lat <= 60 && lon >= -10 && lon <= 20;
  if (!cet) return {};
  const out: Record<string, Hour> = {};
  for (const [k, h] of Object.entries(hourly)) {
    // Heure de Paris → instant : on essaie les deux décalages possibles (+1 h, +2 h)
    for (const off of [1, 2]) {
      const utc = new Date(Date.parse(`${k}:00Z`) - off * 3_600_000);
      const back = new Date(utc.toLocaleString('en-US', { timeZone: 'Europe/Paris' }));
      const again = `${back.getFullYear()}-${String(back.getMonth() + 1).padStart(2, '0')}-${String(back.getDate()).padStart(2, '0')}T${String(back.getHours()).padStart(2, '0')}:00`;
      if (again === k) {
        out[`${utc.toISOString().slice(0, 13)}:00`] = h;
        break;
      }
    }
  }
  return out;
}

/** Heures gardées d'une case : jours de sortie (en UTC, sortie tardive : le lendemain aussi) */
function keepDays(hourly: Record<string, Hour>, dates: Set<string>): Record<string, Hour> {
  return Object.fromEntries(Object.entries(hourly).filter(([k]) => dates.has(k.slice(0, 10))));
}

/**
 * Complète le cache météo de `raw` d'après les sorties du snapshot (coros.json) et les objectifs (goals.json). Une case en
 * échec n'arrête pas les autres ni l'altitude et les prévisions : les erreurs sont levées ensemble à la fin.
 */
export async function fetchWeather(raw: FileStore, snapshot: FileStore, { fetch: get = globalThis.fetch, now = new Date(), log = () => {} }: WeatherOptions = {}): Promise<void> {
  const json = async <T>(url: string): Promise<T> => {
    const res = await get(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
    return res.json() as Promise<T>;
  };
  const errors: string[] = [];
  const activities = (await readJson<{ activities: Place[] }>(snapshot, 'coros.json'))?.activities ?? [];

  const groups = new Map<string, { lat: string; lon: string; dates: string[] }>();
  for (const a of activities) {
    if (a.lat == null || a.lon == null) continue;
    const key = `${a.lat.toFixed(1)}_${a.lon.toFixed(1)}`;
    const g = groups.get(key) ?? { lat: a.lat.toFixed(1), lon: a.lon.toFixed(1), dates: [] };
    g.dates.push(a.date);
    groups.set(key, g);
  }

  // Les archives (réanalyse ERA5) ont environ 5 jours de retard : le reste vient de l'API de prévision.
  const archiveEnd = isoDay(new Date(now.getTime() - 6 * 86_400_000));
  const nextDay = (d: string) => isoDay(new Date(Date.parse(`${d}T12:00:00Z`) + 86_400_000));
  const prevDay = (d: string) => isoDay(new Date(Date.parse(`${d}T12:00:00Z`) - 86_400_000));

  for (const [key, g] of groups) {
    try {
      const file = `weather/${key}.json`;
      const stored = await readJson<{ hourly: Record<string, Hour>; utc?: boolean }>(raw, file);
      const hourly = stored?.utc ? stored.hourly : migrate(stored?.hourly ?? {}, Number(g.lat), Number(g.lon));
      const migrated = Boolean(stored && !stored.utc);
      // Jours à garder (en UTC) : ceux des sorties, leur veille (sortie du matin à l'est de Greenwich, ou à Paris entre minuit
      // et 2 h) et leur lendemain (sortie du soir à l'ouest)
      const days = new Set(g.dates.flatMap((d) => [prevDay(d), d, nextDay(d)]));
      // Re-téléchargé : jour sans direction du vent (cache d'avant son ajout) ou sans sa veille (cache d'avant son ajout)
      const missing = [...new Set(g.dates)].filter((d) => hourly[`${d}T12:00`]?.dir == null || !hourly[`${prevDay(d)}T23:00`]).sort();
      if (missing.length) {
        const start = prevDay(missing[0]);
        const end = nextDay(missing[missing.length - 1]);
        const merge = (data: OpenMeteoHourly) => Object.assign(hourly, keepDays(hours(data), days));
        if (start <= archiveEnd) {
          const to = end < archiveEnd ? end : archiveEnd;
          merge(await json(`https://archive-api.open-meteo.com/v1/archive?latitude=${g.lat}&longitude=${g.lon}&start_date=${start}&end_date=${to}&hourly=${HOURLY}&timezone=GMT`));
        }
        if (end > archiveEnd) {
          merge(await json(`https://api.open-meteo.com/v1/forecast?latitude=${g.lat}&longitude=${g.lon}&past_days=14&forecast_days=2&hourly=${HOURLY}&timezone=GMT`));
        }
      }
      if (missing.length || migrated) {
        // Seuls les jours de sortie sont gardés (avant : toutes les heures entre la première et la dernière date)
        await raw.write(file, JSON.stringify({ utc: true, hourly: keepDays(hourly, days) }));
        log(`${key} : ${missing.length ? `${missing.length} jours (${missing[0]} → ${missing.at(-1)})` : 'cache converti en UTC'}`);
      } else log(`${key} : à jour`);
    } catch (e) {
      errors.push(`${key} : ${(e as Error).message}`);
    }
  }

  // Altitude des points de départ (modèle numérique de terrain Copernicus, 90 m), par lots de 100
  const elevFile = 'weather/elevation.json';
  const elevation = (await readJson<Record<string, number>>(raw, elevFile)) ?? {};
  // Rien n'est demandé pour une sortie à l'altitude mesurée ; sinon 0,1° seulement (les anciennes clés à 0,01° restent lues)
  const toFetch = [
    ...new Set(
      activities
        .filter((a) => a.lat != null && a.lon != null && a.fit?.altMean == null && elevation[`${a.lat.toFixed(2)}_${a.lon.toFixed(2)}`] == null)
        .map((a) => `${a.lat!.toFixed(1)}_${a.lon!.toFixed(1)}`),
    ),
  ].filter((k) => elevation[k] == null);
  let fetched = 0;
  for (let i = 0; i < toFetch.length; i += 100) {
    const batch = toFetch.slice(i, i + 100);
    const lats = batch.map((k) => k.split('_')[0]).join(',');
    const lons = batch.map((k) => k.split('_')[1]).join(',');
    try {
      const data = await json<{ elevation: number[] }>(`https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`);
      batch.forEach((k, j) => (elevation[k] = data.elevation[j]));
      fetched += batch.length;
    } catch (e) {
      errors.push(`altitude : ${(e as Error).message}`);
      break;
    }
  }
  if (fetched) {
    await raw.write(elevFile, JSON.stringify(elevation));
    log(`Altitude : ${fetched} points de départ`);
  }

  // Prévisions pour les objectifs des 15 prochains jours : lieu indiqué, sinon la case de 0,1° où l'on court le plus souvent.
  // Fichier séparé, pour ne pas mélanger prévision et archive.
  const goals = (await readJson<Goal[]>(raw, 'goals.json')) ?? [];
  const home = [...groups.values()].sort((a, b) => b.dates.length - a.dates.length)[0];
  for (const g of goals) {
    const days = (new Date(g.date).getTime() - new Date(isoDay(now)).getTime()) / 86_400_000;
    if (days < 0 || days > 15) continue;
    const lat = g.lat != null ? g.lat.toFixed(1) : home?.lat;
    const lon = g.lon != null ? g.lon.toFixed(1) : home?.lon;
    if (!lat) continue;
    // Heure locale du lieu (timezone=auto) : la stratégie de course lit l'heure de départ de l'objectif, locale elle aussi
    try {
      const data = await json<OpenMeteoHourly>(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&forecast_days=16&hourly=${HOURLY}&timezone=auto`);
      await raw.write(`weather/forecast-${g.id}.json`, JSON.stringify({ fetchedAt: now.toISOString(), lat, lon, hourly: hours(data) }));
      log(`Prévision ${g.name} (${g.date}) : ${lat}, ${lon}${g.lat == null ? ' (lieu habituel)' : ''}`);
    } catch (e) {
      errors.push(`prévision ${g.name} : ${(e as Error).message}`);
    }
  }

  // Semaine à venir au lieu habituel, en heure locale du lieu. Une saisie relance une reconstruction : pas de nouvel appel
  // tant que la prévision est récente.
  const weekFile = 'weather/week.json';
  if (home && !(forecastAge(await readJson<WeekForecast>(raw, weekFile), now) < WEEK_REFRESH_MS)) {
    try {
      const { hourly: h } = await json<{ hourly: { time: string[]; temperature_2m: (number | null)[]; wind_speed_10m: (number | null)[]; precipitation: (number | null)[] } }>(
        `https://api.open-meteo.com/v1/forecast?latitude=${home.lat}&longitude=${home.lon}&forecast_days=8&hourly=temperature_2m,wind_speed_10m,precipitation&timezone=auto`,
      );
      // Open-Meteo donne la pluie de l'heure écoulée : celle qui tombe à partir de 18 h est sur la ligne de 19 h
      const week = h.time.flatMap((t, i): HourForecast[] => {
        const [temp, wind] = [h.temperature_2m[i], h.wind_speed_10m[i]];
        return temp == null || wind == null ? [] : [[t.slice(0, 13), temp, wind, h.precipitation[i + 1] ?? 0]];
      });
      await raw.write(weekFile, JSON.stringify({ fetchedAt: now.toISOString(), hours: week } satisfies WeekForecast));
      log(`Prévision de la semaine : ${week.length} heures`);
    } catch (e) {
      errors.push(`prévision de la semaine : ${(e as Error).message}`);
    }
  }
  if (errors.length) throw new Error(`météo incomplète : ${errors.join(' | ')}`);
}
