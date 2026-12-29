// Prévision heure par heure des prochains jours au lieu de sortie habituel (data-raw/weather/week.json), pour les séances du plan.

/** [heure locale « AAAA-MM-JJTHH », température °C, vent km/h, pluie mm] */
export type HourForecast = [string, number, number, number];
export interface WeekForecast {
  fetchedAt: string;
  hours: HourForecast[];
}
