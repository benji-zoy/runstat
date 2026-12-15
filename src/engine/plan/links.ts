// Liens saisis à la main entre séances prévues et sorties faites (data-raw/plan-links.json) : types et clé des séances,
// partagés par la validation de la saisie (entries.ts) et le rapprochement (match.ts).

/** Un lien manuel. Une séance ou une sortie n'apparaît que dans un seul lien. */
export interface PlanLink {
  /** Clé de la séance prévue (`sessionKey`) */
  session?: string;
  /** Sortie déclarée non prévue (`unplanned`) */
  activity?: string;
  /** Sorties imposées à la séance (1 à 3) ; vide avec `missed` */
  activities?: string[];
  /** Séance déclarée manquée */
  missed?: boolean;
  /** Séance sautée volontairement (feu rouge, gêne…) */
  skipped?: boolean;
  reason?: string;
  /** Sortie jamais rapprochée d'une séance */
  unplanned?: boolean;
  /** Renfo ou autre séance sans sortie de course, cochée faite */
  done?: boolean;
  /** Date de la saisie (ISO) */
  at: string;
}

export interface PlanLinksFile {
  v: 1;
  links: PlanLink[];
}

export const PLAN_LINKS_MAX = 2000;

/** Nom d'une séance comparable d'une source à l'autre : minuscules, espaces réduits (comme mergeCalendars) */
export const normalizeName = (name: string) => name.replace(/\s+/g, ' ').trim().toLowerCase();

/** Identité d'une séance prévue : ni COROS ni le plan importé n'en donnent une stable */
export const sessionKey = (date: string, name: string) => `${date}|${normalizeName(name)}`;
