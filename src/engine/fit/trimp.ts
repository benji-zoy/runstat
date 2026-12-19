// TRIMP de Banister : une seule définition pour l'analyse FIT (seconde par seconde), le snapshot et l'interface (FC moyenne).
// Coefficients de Banister : hommes 0,64·e^(1,92·x), femmes 0,86·e^(1,67·x), x = fraction de la FC de réserve.

export type Sex = 'M' | 'F' | string | null | undefined;

/** Coefficients [k, b] selon le sexe (masculins par défaut) */
export const trimpCoef = (sex: Sex): [number, number] => (sex === 'F' ? [0.86, 1.67] : [0.64, 1.92]);

/** TRIMP de `minutes` à la fraction de FC de réserve `hrr` (0 à 1) */
export const trimpOf = (minutes: number, hrr: number, sex: Sex): number => {
  const [k, b] = trimpCoef(sex);
  return minutes * hrr * k * Math.exp(b * hrr);
};

/**
 * Empreinte des réglages de l'athlète utilisés par l'analyse FIT (zones, TRIMP) : la changer relance tout build-fit.
 * Le sexe n'y figure que pour « F » : l'empreinte des autres ne change pas (pas de recalcul inutile).
 */
export function athleteFitKey(a: { hrMax?: number; hrRest?: number; lt1Hr?: number | null; lt2Hr?: number | null; sex?: Sex }): string {
  return JSON.stringify([a.hrMax, a.hrRest, a.lt1Hr ?? null, a.lt2Hr ?? null, ...(a.sex === 'F' ? ['F'] : [])]);
}
