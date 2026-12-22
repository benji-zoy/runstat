// Liens saisis à la main entre séances prévues et sorties faites (data-raw/plan-links.json) : types et clé des séances,
// partagés par la validation de la saisie (entries.ts) et le rapprochement (match.ts).

/** Rôle des blocs d'une sortie : [chrono de départ (s), répétition prévue à partir de 1, ou 0 : ignoré] ; bloc absent : aucune répétition */
export type BlockRoles = [number, number][];

/** Un lien manuel. Une séance ou une sortie n'apparaît que dans un seul lien. */
export interface PlanLink {
  /** Clé de la séance prévue (`sessionKey`) */
  session?: string;
  /** Sortie déclarée non prévue (`unplanned`) */
  activity?: string;
  /** Sorties imposées à la séance (1 à 3) ; vide avec `missed` */
  activities?: string[];
  /** Blocs corrigés à la main, par sortie de `activities` : remplacent l'appariement automatique des répétitions */
  blocks?: Record<string, BlockRoles>;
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
/** Blocs corrigés par sortie, et répétitions prévues, au plus */
export const BLOCK_ROLES_MAX = 60;

/** Nom d'une séance comparable d'une source à l'autre : minuscules, espaces réduits (comme mergeCalendars) */
export const normalizeName = (name: string) => name.replace(/\s+/g, ' ').trim().toLowerCase();

/** Identité d'une séance prévue : ni COROS ni le plan importé n'en donnent une stable */
export const sessionKey = (date: string, name: string) => `${date}|${normalizeName(name)}`;

/**
 * Séances du même nom le même jour (deux « Footing » COROS) : la deuxième devient « Footing (2) », la troisième « (3) »…
 * L'identité `sessionKey` reste ainsi unique (sinon une seule était gardée, l'assiduité était fausse et un lien manuel ne
 * pouvait viser la première). La première garde son nom : les liens déjà posés tiennent.
 */
export function uniqueNames<T extends { date: string; name: string }>(sessions: T[]): T[] {
  const seen = new Map<string, number>();
  const taken = new Set(sessions.map((s) => sessionKey(s.date, s.name)));
  return sessions.map((s) => {
    const key = sessionKey(s.date, s.name);
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    if (n === 1) return s;
    let k = n, name = `${s.name} (${k})`;
    while (taken.has(sessionKey(s.date, name))) name = `${s.name} (${++k})`;
    taken.add(sessionKey(s.date, name));
    return { ...s, name };
  });
}

/**
 * Liens après qu'une séance a changé de clé (`to`) ou disparu (`to` null). Le lien suit la séance ; si la nouvelle clé a déjà
 * un lien, celui de la séance modifiée est abandonné (une séance n'apparaît que dans un seul lien). Même fichier si rien ne change.
 */
export function remapPlanLinks(file: PlanLinksFile, from: string, to: string | null): PlanLinksFile {
  if (!file.links.some((l) => l.session === from)) return file;
  const taken = to !== null && file.links.some((l) => l.session === to);
  const links = file.links.flatMap((l) => (l.session !== from ? [l] : to === null || taken ? [] : [{ ...l, session: to }]));
  return { ...file, links };
}
