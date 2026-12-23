// Cartes de coureur générées (data-raw/runner-cards.json) : une par année. Seulement des chiffres et des choix de calques,
// jamais un nom de sortie, un lieu ni une donnée de santé : la carte est faite pour être partagée.

export const CARD_TYPES = ['ultra', 'trail', 'fond', 'tapis', 'vitesse', 'regulier', 'voyageur', 'route'] as const;
export type CardType = (typeof CARD_TYPES)[number];
export const CARD_SEASONS = ['winter', 'spring', 'summer', 'autumn'] as const;
export type CardSeason = (typeof CARD_SEASONS)[number];
export const CARD_MOMENTS = ['dawn', 'day', 'night'] as const;
export type CardMoment = (typeof CARD_MOMENTS)[number];
export const CARD_SKIES = ['clear', 'heat', 'frost', 'wind'] as const;
export type CardSky = (typeof CARD_SKIES)[number];
export const CARD_FORMS = ['up', 'steady', 'rest'] as const;
export type CardForm = (typeof CARD_FORMS)[number];
export const CARD_GEAR = ['crown', 'poles', 'watch', 'bottle', 'compass', 'lamp', 'glasses', 'bib'] as const;
export type CardGear = (typeof CARD_GEAR)[number];
export const CARD_STAMPS = ['ultra', 'marathon', 'first', 'record'] as const;
export type CardStamp = (typeof CARD_STAMPS)[number];
export const CARD_TRAITS = ['heat', 'climb', 'descent', 'finish', 'pace'] as const;
export type CardTrait = (typeof CARD_TRAITS)[number];
export const CARD_ATTACKS = ['long', 'climb', '400', '800', '1000', '1609', '3000', '5000', '10000', '15000', '21097', '30000', '42195'] as const;

export interface CardAttack {
  id: (typeof CARD_ATTACKS)[number];
  /** Temps (s) ; en `climb`, D+ (m) en une heure */
  value: number;
  /** `long` : distance (km) */
  km?: number;
  /** Pourcentage du niveau mondial */
  pct?: number;
  /** Record battu dans l'année */
  pr?: boolean;
}

/** Ce que le coureur craint ou encaisse : mesure de l'année et écart au repère (en écarts types, positif = mieux) */
export interface CardTraitScore {
  id: CardTrait;
  value: number;
  score: number;
}

export interface RunnerCard {
  year: number;
  /** Générée pendant l'année : ses chiffres bougent encore jusqu'au 31 décembre */
  partial: boolean;
  type: CardType;
  /** Niveau de distance cumulée à la fin de l'année (rang dans `LEVELS`) */
  level: number;
  /** Points de vie : jours courus dans l'année */
  hp: number;
  km: number;
  runs: number;
  dplus: number;
  /** Jours de repos par semaine */
  rest: number;
  attacks: CardAttack[];
  strength: CardTraitScore | null;
  weakness: CardTraitScore | null;
  /** Meilleur niveau FFA d'une course de l'année */
  ffa: string | null;
  /** Rareté : 1 (commune) à 5 (légendaire) */
  stars: number;
  season: CardSeason;
  moment: CardMoment;
  sky: CardSky;
  form: CardForm;
  gear: CardGear | null;
  stamp: CardStamp | null;
}

export interface RunnerCardsFile {
  v: 1;
  cards: RunnerCard[];
}
