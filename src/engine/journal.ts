// Notes d'une sortie (data-raw/run-notes/<clé>.json) et paires de chaussures (data-raw/shoes.json) : saisies par l'athlète,
// validées dans entries.ts, recopiées dans le snapshot (`journal` et `gear` de la sortie, `shoes`).

export const LEGS = ['light', 'normal', 'heavy', 'empty'] as const;
export type Legs = (typeof LEGS)[number];
/** Zone d'une gêne ; absente = aucune douleur */
export const PAINS = ['foot', 'knee', 'hip'] as const;
export type Pain = (typeof PAINS)[number];
/** Mêmes types que la classification automatique (core/science.ts) */
export const RUN_TYPES = ['race', 'interval', 'tempo', 'long', 'trail', 'recovery', 'easy'] as const;
export type RunType = (typeof RUN_TYPES)[number];

export interface RunNote {
  /** Effort ressenti, de 1 (très facile) à 10 (maximal) */
  rpe?: number;
  legs?: Legs;
  pain?: Pain;
  note?: string;
  /** Type corrigé à la main ; absent = détection automatique */
  type?: RunType;
  /** Paire choisie à la main (id de shoes.json) ; prioritaire sur celle de la montre */
  shoe?: string;
}

export const SHOE_USES = ['daily', 'speed', 'race', 'trail'] as const;
export type ShoeUse = (typeof SHOE_USES)[number];
export const SHOES_MAX = 100;

export interface Shoe {
  id: string;
  name: string;
  use: ShoeUse;
  /** Kilomètres faits avant COROS et RunStat */
  startKm?: number;
  limitKm: number;
  /** Nom de la paire dans COROS (`gear` des sorties) */
  gear?: string;
  /** Rangée : plus comptée ni conseillée */
  retired?: boolean;
}
export interface ShoesFile {
  v: 1;
  shoes: Shoe[];
}
