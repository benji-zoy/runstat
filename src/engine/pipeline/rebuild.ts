// Reconstruction complète d'une instance, sur l'appareil (mode local-first, Web Worker de l'appli), comme run.mjs --rebuild
// sur le NAS : analyse des FIT et tracés (recalcul forcé si FC max, FC repos ou seuils ont changé), snapshot, météo, snapshot.
// État dans local-state.json de la zone raw (empreinte des réglages FIT, dernière reconstruction, dernière erreur météo).
import { buildFit, buildFitSummary } from './build-fit.ts';
import { FIT_VERSION } from '../fit/analyse.ts';
import { athleteFitKey } from '../fit/trimp.ts';
import { LOCAL_STATE, type LocalState } from './local-state.ts';
import { buildSnapshot, snapshotSummary, writeSnapshot } from '../snapshot/build.ts';
import { fetchWeather } from '../weather.ts';
import { readJson, type Storage } from '../storage/types.ts';

export { LOCAL_STATE, needsUpgrade, type LocalState } from './local-state.ts';

interface FitAthlete {
  hrMax: number;
  hrRest: number;
  lt1Hr?: number | null;
  lt2Hr?: number | null;
  sex?: string | null;
}


export interface RebuildOptions {
  /** Météo Open-Meteo (réseau) ; sans elle, le snapshot garde le cache déjà présent */
  weather?: boolean;
  fetch?: typeof fetch;
  now?: Date;
  log?: (line: string) => void;
}

export async function rebuild(storage: Storage, { weather = true, fetch: get = globalThis.fetch, now = new Date(), log = () => {} }: RebuildOptions = {}): Promise<{ summary: string; state: LocalState }> {
  const raw = storage.raw;
  const state = (await readJson<LocalState>(raw, LOCAL_STATE)) ?? {};
  const athlete = await readJson<FitAthlete>(raw, 'athlete.json');
  try {
    // Sans réglages de l'athlète, pas d'analyse FIT (zones de FC) : le snapshot se construit quand même
    if (athlete) {
      const fitKey = athleteFitKey(athlete);
      const fit = await buildFit(raw, { force: state.athleteFit !== undefined && state.athleteFit !== fitKey });
      log(buildFitSummary(fit));
      fit.warnings.forEach(log);
      state.athleteFit = fitKey;
    }
    let result = await buildSnapshot(raw, { now });
    await writeSnapshot(storage, result);
    if (weather) {
      try {
        await fetchWeather(raw, storage.snapshot, { fetch: get, now, log });
        delete state.lastWeatherError;
      } catch (e) {
        // Hors ligne ou une case en échec : le snapshot reste valable, la météo sera complétée la prochaine fois ; ce qui a
        // été téléchargé sert quand même (une case en échec n'arrête plus les autres)
        state.lastWeatherError = (e as Error).message;
        log(`Météo : ${state.lastWeatherError}`);
      }
      result = await buildSnapshot(raw, { now });
      await writeSnapshot(storage, result);
    }
    state.lastBuild = now.toISOString();
    state.fitVersion = FIT_VERSION;
    delete state.lastBuildError;
    const summary = snapshotSummary(result);
    log(summary);
    return { summary, state };
  } catch (e) {
    state.lastBuildError = (e as Error).message;
    throw e;
  } finally {
    await raw.write(LOCAL_STATE, JSON.stringify(state));
  }
}

