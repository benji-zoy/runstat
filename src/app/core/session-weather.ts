import { WEEK_STALE_MS, forecastAge, type HourForecast, type WeekForecast } from '../../engine/week-forecast';
import type { IconName } from '../ui/icon';
import { num } from './format';
import type { PlannedSession } from './models';
import { isoDay } from './stats';

/** Météo d'une séance prévue, prête à afficher : « 18 h : 7 °C, vent 25 km/h » puis « Mieux à 12 h » */
export interface SessionWeather {
  icon: IconName;
  text: string;
  /** Meilleur créneau du jour, s'il change vraiment quelque chose */
  better?: string;
  /** À signaler (vent fort, chaleur, pluie soutenue) */
  warn: boolean;
}

const WINDY = 25; // km/h
const HOT = 25; // °C
const RAINY = 1; // mm/h
/** Heures de départ proposées */
const FIRST_START = 7;
const LAST_START = 20;
/** Gêne en moins (voir `cost`) à partir de laquelle un autre créneau vaut le changement */
const WORTH_IT = 0.7;

interface Slot {
  hour: number;
  temp: number;
  wind: number;
  /** Pluie moyenne (mm/h) */
  rain: number;
}

const warns = (s: Slot) => s.wind >= WINDY || s.temp >= HOT || s.rain >= RAINY;
/** Gêne d'un créneau, vent, pluie et écart au confort (4 à 20 °C) ajoutés : ≈ 1 pour 25 km/h de vent, 1 mm/h ou 25 °C */
const cost = (s: Slot) => Math.max(0, s.wind - 15) / 10 + s.rain + Math.max(0, Math.abs(s.temp - 12) - 8) / 5;

/** Météo à l'heure de départ habituelle, sur la durée de la séance ; null sans prévision récente, pour le renfo et une course (sa fiche a la sienne) */
export function sessionWeather(s: PlannedSession, f: WeekForecast | undefined, usualHour: number | null, now = new Date()): SessionWeather | null {
  if (usualHour === null || s.kind === 'strength' || s.kind === 'race' || forecastAge(f, now) > WEEK_STALE_MS) return null;
  const byHour = new Map(f!.hours.map((h): [string, HourForecast] => [h[0], h]));
  const hours = Math.max(1, Math.ceil((s.durationSec ?? 3600) / 3600));
  const slot = (hour: number): Slot | null => {
    const hs = Array.from({ length: hours }, (_, i) => byHour.get(`${s.date}T${String(hour + i).padStart(2, '0')}`));
    if (hs.some((h) => !h)) return null;
    const mean = (k: 1 | 3) => hs.reduce((t, h) => t + h![k], 0) / hours;
    return { hour, temp: mean(1), wind: Math.max(...hs.map((h) => h![2])), rain: mean(3) };
  };
  // Aujourd'hui, un départ déjà passé ne sert plus à rien
  const from = s.date === isoDay(now) ? now.getHours() : 0;
  const at = slot(Math.max(usualHour, from));
  if (!at) return null;
  const warn = warns(at);
  const best = warn
    ? Array.from({ length: LAST_START - FIRST_START + 1 }, (_, i) => FIRST_START + i)
        .filter((h) => h >= from)
        .map(slot)
        .filter((x): x is Slot => !!x && !warns(x) && cost(x) <= cost(at) - WORTH_IT)
        .sort((a, b) => cost(a) - cost(b) || Math.abs(a.hour - at.hour) - Math.abs(b.hour - at.hour))[0]
    : undefined;
  const wet = at.rain >= RAINY ? 'pluie soutenue' : at.rain >= 0.2 ? 'pluie' : null;
  const windy = at.wind >= 20 ? `vent ${num(at.wind)} km/h` : null;
  return {
    icon: wet ? 'cloud' : windy ? 'wind' : at.temp >= HOT ? 'heat' : 'sun',
    text: `${at.hour} h : ${num(at.temp)} °C, ${[wet, windy].filter(Boolean).join(', ') || 'sec'}`,
    ...(best ? { better: `Mieux à ${best.hour} h` } : {}),
    warn,
  };
}
