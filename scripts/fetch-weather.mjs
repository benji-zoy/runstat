// Météo horaire des lieux de départ, altitude et prévisions des objectifs (Open-Meteo) : src/engine/weather.ts, sur les
// dossiers de l'utilisateur du run (scripts/paths.mjs). Résultat dans data-raw/weather/.
// Usage : node scripts/fetch-weather.mjs
import { fetchWeather } from '#engine/weather.ts';
import { nodeStorage } from './node-storage.mjs';

const { raw, snapshot } = nodeStorage();
// Météo incomplète (une case, l'altitude ou une prévision en échec) : ce qui a été téléchargé est gardé et la reconstruction
// qui suit s'en sert ; l'erreur est seulement journalisée
try {
  await fetchWeather(raw, snapshot, { log: (line) => console.log(line) });
} catch (e) {
  console.error(`Météo : ÉCHEC — ${e.message}`);
}
