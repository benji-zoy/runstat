/** Âge des données : une donnée ancienne ne doit pas passer pour actuelle, ni une panne de synchro pour du repos. */
import { isoDay, parseDay } from './stats';

/** Au-delà de ce nombre de jours, une donnée « du jour » est atténuée et ne donne plus de conseil */
export const STALE_DAYS = 3;

const DAY_MS = 86_400_000;
const shortFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });

export interface DataAge {
  /** Jours entiers entre la donnée et aujourd'hui (0 = aujourd'hui, jamais négatif) */
  days: number;
  /** Plus de STALE_DAYS jours : à atténuer, pas de conseil du jour */
  stale: boolean;
  /** « au 24 oct. » quand la donnée n'est ni d'aujourd'hui ni d'hier, sinon null */
  label: string | null;
}

/** Jours calendaires entre deux dates (heure locale ignorée) */
export function daysBetween(from: Date, to: Date): number {
  const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.max(0, Math.round((b - a) / DAY_MS));
}

export function dataAge(date: Date | null | undefined, today: Date): DataAge | null {
  if (!date) return null;
  const days = daysBetween(date, today);
  return { days, stale: days > STALE_DAYS, label: days > 1 ? `au ${shortFmt.format(date)}` : null };
}

/** Clé Garmin expirée ou qui expire dans moins de 14 jours : la phrase à afficher, sinon null */
export function garminKeyWarning(expiresOn: string | null | undefined, today: Date): string | null {
  if (!expiresOn) return null;
  const end = parseDay(expiresOn);
  if (end < today) return 'Ta clé Garmin a expiré : crées-en une autre.';
  return daysBetween(today, end) < 14 ? `Ta clé Garmin expire le ${shortFmt.format(end)} : crées-en une autre.` : null;
}

export interface KnownInput {
  /** Dernière synchro réussie de la source d'activités (ou dernier import d'archive), horodatage ISO */
  lastSuccess?: string | null;
  /** Génération de l'instantané affiché, horodatage ISO */
  generatedAt?: string | null;
  /** Date de la dernière sortie : une sortie reçue prouve que les données vont au moins jusque-là */
  lastRun?: string | null;
  today: Date;
}

/**
 * Jour jusqu'où les données sont connues (AAAA-MM-JJ) : la synchro, jamais le repos. Sans sortie depuis dix jours mais avec une
 * synchro d'hier, on sait qu'il n'y a pas eu de sortie. Sans date de synchro (service injoignable), celle de l'instantané.
 */
export function knownUntil(i: KnownInput): string {
  const today = isoDay(i.today);
  const days = [i.lastSuccess, i.generatedAt].filter((x): x is string => !!x && !Number.isNaN(Date.parse(x))).map((x) => isoDay(new Date(x)));
  if (!days.length) return today;
  const known = days.sort()[0];
  const last = i.lastRun && i.lastRun > known ? i.lastRun : known;
  return last < today ? last : today;
}

/** Plus de STALE_DAYS jours sans synchro réussie : calculs figés, pas de conseil du jour */
export const isFrozen = (known: string, today: Date) => daysBetween(parseDay(known), today) > STALE_DAYS;

export interface StaleInput {
  /** L'état de la synchro a pu être lu */
  reachable: boolean;
  /** Réseau local d'une instance à comptes : lecture seule */
  readOnly: boolean;
  /** « COROS » */
  source: string;
  /** Source connectée par une clé collée dans Réglages (Garmin), pas par une autorisation */
  byKey: boolean;
  connected: boolean;
  /** Sorties venues d'une archive importée, sans connexion : rien n'est en panne */
  archive?: boolean;
  reauth: boolean;
  lastError?: string | null;
  buildError?: string | null;
}

/** Ce que fait le bouton du bandeau : relire l'état, ouvrir l'adresse Tailscale, reconnecter, ouvrir les réglages, synchroniser */
export type Repair = 'retry' | 'tailnet' | 'connect' | 'settings' | 'sync';
export interface StaleCause {
  text: string;
  button: string;
  repair: Repair;
}

/** Pourquoi les données sont en retard, et le geste qui répare */
export function staleCause(i: StaleInput): StaleCause {
  if (i.archive) return { text: 'Elles viennent d’une archive : importe la plus récente pour voir la suite.', button: 'Importer une archive', repair: 'settings' };
  if (!i.reachable) return { text: 'Le service de synchro ne répond pas.', button: 'Réessayer', repair: 'retry' };
  const text = i.reauth
    ? i.byKey ? `${i.source} refuse ta clé, ou elle a expiré.` : `${i.source} demande une nouvelle connexion.`
    : !i.connected ? `${i.source} n’est pas connecté.`
    : i.lastError ? `La synchro ${i.source} échoue : ${i.lastError.replace(/\.$/, '')}.`
    : i.buildError ? 'Tes sorties arrivent, mais le calcul échoue.'
    : `La synchro ${i.source} ne s’est pas faite.`;
  if (i.readOnly) return { text, button: 'Ouvrir l’adresse Tailscale', repair: 'tailnet' };
  if (i.byKey && (i.reauth || !i.connected)) return { text, button: i.reauth ? 'Changer la clé' : `Connecter ${i.source}`, repair: 'settings' };
  if (i.reauth) return { text, button: `Reconnecter ${i.source}`, repair: 'connect' };
  if (!i.connected) return { text, button: 'Ouvrir les réglages', repair: 'settings' };
  return { text, button: 'Synchroniser', repair: 'sync' };
}

export interface DayVerdictInput {
  /** Âge de la donnée qui porte le verdict (santé, sinon instantané) ; null = inconnu */
  age: DataAge | null;
  freshLabel: string;
  freshTone: 'good' | 'neutral' | 'warning' | 'critical';
  freshText: string;
  hrvTone?: string;
  rhrTone?: string;
  /** Préparation du jour (0-100) */
  readiness?: number | null;
  /** Fragments déjà formatés (« fraîcheur +20 (désentraînement) », « VFC basse »…) */
  parts: string[];
}

export interface DayVerdict {
  /** Le verdict en un mot, pour la réponse de Comprendre (core/answers.ts) */
  state: 'stale' | 'tired' | 'detrained' | 'fresh' | 'normal';
  title: string;
  line: string;
  stale: boolean;
}

/** Préparation en dessous de laquelle on ne parle pas de « séance normale » */
export const LOW_READINESS = 50;

/**
 * Verdict du jour. Aucune phrase rassurante si un signal la contredit (VFC, FC de repos, surcharge, préparation basse,
 * désentraînement) ; aucun conseil si les données ont plus de STALE_DAYS jours.
 */
export function dayVerdict(i: DayVerdictInput): DayVerdict | null {
  if (!i.parts.length) return null;
  const summary = capitalize(i.parts.join(', '));
  if (i.age?.stale) {
    return {
      state: 'stale',
      title: `Dernières données ${i.age.label ?? ''} : synchronise pour un conseil du jour`.replace('  ', ' '),
      line: `${summary}.`,
      stale: true,
    };
  }
  const bad = (t?: string) => t !== undefined && t !== 'good' && t !== 'neutral';
  const lowReady = typeof i.readiness === 'number' && i.readiness < LOW_READINESS;
  if (bad(i.hrvTone) || (i.rhrTone !== undefined && i.rhrTone !== 'good') || i.freshTone === 'critical' || lowReady) {
    return { state: 'tired', title: 'Journée à prendre en douceur', line: `${summary}. Privilégie une sortie facile ou le repos.`, stale: false };
  }
  if (i.freshLabel === 'Désentraînement') {
    return { state: 'detrained', title: 'Tu as levé le pied : reprends progressivement', line: `${summary}. ${i.freshText}`, stale: false };
  }
  return {
    state: i.freshLabel === 'Frais' ? 'fresh' : 'normal',
    title: i.freshLabel === 'Frais' ? 'Tu es frais' : 'Rien ne s’oppose à une séance normale',
    line: `${summary}. ${i.freshText}`,
    stale: false,
  };
}

export interface AcwrReading {
  /** Ratio à aujourd'hui */
  ratio: number;
  /** Ratio au dernier jour de données (avant l'arrêt), pour comparer avec la source */
  atLastData: number;
  /** Jours sans charge depuis la dernière donnée */
  idleDays: number;
  /** Charge aiguë quasi nulle parce que les données s'arrêtent : le ratio ne mesure plus que l'arrêt */
  stale: boolean;
}

/**
 * Lecture du ratio aigu / chronique à partir de ses valeurs quotidiennes (`ratios`, la dernière = aujourd'hui) et de
 * la charge quotidienne. On garde le ratio du jour, mais on le déclare « ancien » dès que plus de STALE_DAYS jours
 * sans charge ont fait fondre la charge aiguë : il vaut alors 0,01 sans que ce soit un état d'entraînement.
 */
export function acwrReading(ratios: number[], daily: number[]): AcwrReading | null {
  if (!ratios.length) return null;
  let last = daily.length - 1;
  while (last >= 0 && !(daily[last] > 0)) last--;
  if (last < 0) return null;
  const idleDays = daily.length - 1 - last;
  return { ratio: ratios.at(-1)!, atLastData: ratios[last] ?? 0, idleDays, stale: idleDays > STALE_DAYS };
}

/**
 * Variation de l'indice entre les deux points d'une fenêtre : mêmes valeurs que celles affichées, arrondies avant la
 * soustraction (sinon « ±0 pts » à côté de « 38 → 32 »).
 */
export function indexTrend(indexes: number[], weeks: number): { from: number; to: number; diff: number; weeks: number } | null {
  if (indexes.length < weeks + 1) return null;
  const from = Math.round(indexes[indexes.length - 1 - weeks]);
  const to = Math.round(indexes.at(-1)!);
  return { from, to, diff: to - from, weeks };
}
function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
