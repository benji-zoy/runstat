// Notes d'une sortie (data-raw/run-notes/<clé>.json) et paires de chaussures (data-raw/shoes.json) : saisies par l'athlète,
// validées dans entries.ts, recopiées dans le snapshot (`journal` et `gear` de la sortie, `shoes`).

export const LEGS = ['light', 'normal', 'heavy', 'empty'] as const;
export type Legs = (typeof LEGS)[number];
/**
 * Zone d'une gêne, du pied au dos ; absente = aucune douleur. Avant l'ajout des autres zones, `knee` se lisait « Genou, tibia » et
 * `hip` « Hanche, dos » : ces notes se lisent désormais genou et hanche.
 */
export const PAINS = ['foot', 'achilles', 'calf', 'shin', 'knee', 'thigh', 'hip', 'back'] as const;
export type Pain = (typeof PAINS)[number];
/** Arrêt déclaré (data-raw/pause.json) ; sans `until`, il est en cours */
export interface Pause {
  kind: 'injury' | 'break';
  /** Premier et dernier jour de l'arrêt, compris (AAAA-MM-JJ) */
  since: string;
  until?: string;
  zone?: Pain;
}
export const PAUSES_MAX = 200;
export interface PauseFile {
  v: 1;
  pauses: Pause[];
}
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
  /** Paire choisie à la main (id de shoes.json, ou NO_SHOE) ; prioritaire sur celle de la montre */
  shoe?: string;
}

/** Choix « aucune paire » d'une sortie : jamais un identifiant de paire (GOAL_ID) */
export const NO_SHOE = '-';

export const SHOE_USES = ['daily', 'recovery', 'long', 'speed', 'hills', 'race', 'trail'] as const;
export type ShoeUse = (typeof SHOE_USES)[number];
export const SHOES_MAX = 100;

export interface Shoe {
  id: string;
  name: string;
  uses?: ShoeUse[];
  /** Avant les usages multiples : un seul, relu par `usesOf` */
  use?: ShoeUse;
  /** Kilomètres d'avant les sorties comptées */
  startKm?: number;
  limitKm: number;
  /** Nom de la paire dans COROS ou Strava (`gear` des sorties) */
  gear?: string;
  /** Jour d'ajout (AAAA-MM-JJ) : aucune sortie d'avant ne lui est comptée d'office ; absent = jamais d'office */
  since?: string;
  /** Retirée : plus conseillée */
  retired?: boolean;
  /** Dernier jour avant d'être retirée : les sorties déjà comptées d'office restent les siennes */
  until?: string;
}
export const usesOf = (s: Pick<Shoe, 'uses' | 'use'>): ShoeUse[] => s.uses ?? (s.use ? [s.use] : []);

export interface ShoesFile {
  v: 1;
  shoes: Shoe[];
}

/** Noms donnés aux parcours habituels (course-names.json), par identifiant de sortie */
export interface CourseNamesFile {
  v: 1;
  names: Record<string, string>;
}
