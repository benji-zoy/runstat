import type { CorosData } from './models';
import { addDays, isoDay } from './stats';

/** Valeurs de FC du formulaire des Réglages */
export interface HrSettings {
  hrMax: number | null;
  hrRest: number | null;
  lt2Hr: number | null;
}

export interface HrSuggestion {
  field: keyof HrSettings;
  label: string;
  value: number;
  /** D'où vient la valeur */
  why: string;
}

/** FC max : dépassée ou atteinte sur ce nombre de sorties (un pic isolé vient souvent du capteur) */
const MAX_RUNS = 3;
const MAX_DAYS = 730;
/** Au-delà, ce n'est plus un cœur mais un capteur */
const MAX_PLAUSIBLE = 220;
/** FC de repos : moyenne des dernières mesures récentes */
const REST_COUNT = 30;
const REST_DAYS = 60;
const REST_MIN_COUNT = 7;
const THRESHOLD_DAYS = 180;
/** Écart (bpm) à partir duquel la valeur mérite d'être proposée */
const REST_GAP = 3;
const THRESHOLD_GAP = 2;

/**
 * FC max, de repos et seuil 2 mesurés ou réglés sur la montre, quand ils s'écartent des Réglages. Proposés, jamais appliqués
 * d'office : ils recalculent toutes les zones. Une FC max vue plus basse que le réglage ne prouve rien : pas proposée.
 */
export function measuredHr(data: Pick<CorosData, 'activities' | 'health' | 'evolab' | 'watchHr'>, current: HrSettings, today: Date): HrSuggestion[] {
  const out: HrSuggestion[] = [];
  const since = (days: number) => isoDay(addDays(today, -days));
  const watch = data.watchHr;
  const garmin = 'réglée dans Garmin Connect';

  const peaks = data.activities
    .filter((a) => a.date >= since(MAX_DAYS) && a.fit?.maxHr && a.fit.maxHr <= MAX_PLAUSIBLE)
    .map((a) => a.fit!.maxHr!)
    .sort((a, b) => b - a);
  const seen = peaks[MAX_RUNS - 1] ?? 0;
  const seenWhy = `atteinte sur ${MAX_RUNS} sorties en deux ans`;
  if (seen > Math.max(current.hrMax ?? 0, watch?.max ?? 0)) out.push({ field: 'hrMax', label: 'FC max', value: seen, why: seenWhy });
  else if (watch?.max && watch.max !== current.hrMax && watch.max >= seen) out.push({ field: 'hrMax', label: 'FC max', value: watch.max, why: garmin });

  const nights = Object.entries(data.health?.days ?? {})
    .filter(([date, d]) => date >= since(REST_DAYS) && d.rhr)
    .sort(([a], [b]) => b.localeCompare(a))
    .slice(0, REST_COUNT)
    .map(([, d]) => d.rhr!);
  const measured = nights.length >= REST_MIN_COUNT ? Math.round(nights.reduce((a, b) => a + b, 0) / nights.length) : null;
  const rest = measured ?? watch?.rest ?? null;
  if (rest && (current.hrRest == null || Math.abs(rest - current.hrRest) >= REST_GAP))
    out.push({ field: 'hrRest', label: 'FC de repos', value: rest, why: measured ? `moyenne de tes ${nights.length} dernières mesures` : garmin });

  const evolab = (data.evolab ?? []).filter((d) => d.thresholdHr && d.date >= since(THRESHOLD_DAYS)).at(-1);
  const threshold = watch?.threshold ?? evolab?.thresholdHr ?? null;
  const lt2 = current.lt2Hr ?? (current.hrMax ? Math.round(0.89 * current.hrMax) : null);
  if (threshold && (lt2 == null || Math.abs(threshold - lt2) >= THRESHOLD_GAP))
    out.push({ field: 'lt2Hr', label: 'Seuil 2', value: threshold, why: watch?.threshold ? 'FC au seuil lactique de Garmin Connect' : 'FC au seuil estimée par ta montre COROS' });
  return out;
}
