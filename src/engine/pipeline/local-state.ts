// État du calcul sur l'appareil (local-first), dans local-state.json de la zone raw : écrit par rebuild.ts, lu à
// l'ouverture de l'appli (needsUpgrade). Module léger, sans l'analyse FIT : importé par le fil principal.
import { FIT_VERSION } from '../fit/analyse.ts';
import { readJson, type Storage } from '../storage/types.ts';

export const LOCAL_STATE = 'local-state.json';

export interface LocalState {
  athleteFit?: string;
  /**
   * Version de l'analyse FIT (FIT_VERSION) du dernier calcul réussi : plus ancienne (ou absente) = snapshot calculé par
   * une version précédente de l'appli, à reconstruire à l'ouverture (needsUpgrade ; nouvelles chronologies…)
   */
  fitVersion?: number;
  lastBuild?: string;
  lastBuildError?: string;
  lastWeatherError?: string;
}

/** Snapshot présent mais calculé par une version plus ancienne de l'analyse FIT : à reconstruire */
export async function needsUpgrade(storage: Storage): Promise<boolean> {
  if ((await storage.snapshot.read('coros.json')) == null) return false;
  const state = (await readJson<LocalState>(storage.raw, LOCAL_STATE)) ?? {};
  return (state.fitVersion ?? 0) < FIT_VERSION;
}
