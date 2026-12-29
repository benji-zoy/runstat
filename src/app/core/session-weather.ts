import type { WeekForecast } from '../../engine/week-forecast';
import type { IconName } from '../ui/icon';
import type { PlannedSession } from './models';

/** Météo d'une séance prévue, prête à afficher : « 18 h : 7 °C, vent 25 km/h » puis « Mieux à 12 h 30 » */
export interface SessionWeather {
  icon: IconName;
  text: string;
  /** Meilleur créneau du jour, s'il change vraiment quelque chose */
  better?: string;
  /** À signaler (vent fort, chaleur, pluie soutenue) */
  warn: boolean;
}

// shortcut: pas encore calculée, remplie par le lot Plan
export function sessionWeather(_s: PlannedSession, _f: WeekForecast | undefined, _usualHour: number | null): SessionWeather | null {
  return null;
}
