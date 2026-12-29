// Prévision heure par heure des prochains jours au lieu de sortie habituel (data-raw/weather/week.json), pour les séances du plan.

/** [heure locale « AAAA-MM-JJTHH », température °C, vent km/h, pluie mm] */
export type HourForecast = [string, number, number, number];
export interface WeekForecast {
  fetchedAt: string;
  hours: HourForecast[];
}

/** Au-delà, la prévision ne s'affiche plus */
export const WEEK_STALE_MS = 24 * 3_600_000;
/** En deçà, elle n'est pas redemandée */
export const WEEK_REFRESH_MS = 3 * 3_600_000;

/** Âge de la prévision (ms) ; infini si elle manque ou si sa date est illisible */
export function forecastAge(f: WeekForecast | null | undefined, now: Date): number {
  const age = f ? now.getTime() - Date.parse(f.fetchedAt) : NaN;
  return Number.isNaN(age) ? Infinity : age;
}
