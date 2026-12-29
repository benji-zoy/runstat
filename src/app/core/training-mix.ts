// Allure d'entraînement par composition des séances (projection de Tanda, `trainingProjection` de goals.ts).
//
// Le modèle de Tanda prend l'allure moyenne de toutes les sorties. Pour projeter l'entraînement à venir, prendre
// l'allure moyenne des dernières semaines rend la confiance sensible au moindre détail : une séance de côtes
// (6:48 /km de moyenne avec les récupérations) ralentit la moyenne comme un footing lent, et une sortie rapide qui
// sort de la fenêtre la fait varier sans raison. Ici, chaque séance compte pour sa nature : footing, sortie longue,
// qualité ou course, chacune à TON allure habituelle pour cette nature (médiane des 8 dernières semaines). Seule la composition (part de qualité, de
// sorties longues…) fait bouger l'allure projetée, pas le hasard des dernières sorties.

import { Activity, PlannedSession } from './models';
import { SessionType } from './science';
import { addDays, dayMs } from './stats';
import { inferKind } from '../../engine/plan/match';

export type PaceClass = 'easy' | 'long' | 'quality' | 'race';
export const PACE_CLASSES: readonly PaceClass[] = ['easy', 'long', 'quality', 'race'];

/** Allure habituelle (s/km) par nature de séance */
export type PaceTable = Record<PaceClass, number>;

/** Part des km par nature (somme 1) */
export type Mix = Record<PaceClass, number>;

/** Nature d'une sortie faite ; null : trail (hors allure, comme dans Tanda) */
export function classOfRun(a: Activity, type: SessionType | undefined): PaceClass | null {
  if (a.kind === 'trail' || type === 'trail') return null;
  if (type === 'race') return 'race';
  if (type === 'interval' || type === 'tempo') return 'quality';
  // Une sortie porte souvent le nom de la séance prévue (« Côte 8 × 120 m », « Sortie longue courte ») : sans FIT,
  // le nom reconnaît mieux la qualité que la FC moyenne, diluée par les récupérations
  const named = a.journal?.type ? null : inferKind(a.name);
  if (named === 'quality') return 'quality';
  if (type === 'long' || named === 'long') return 'long';
  return 'easy';
}

/** Nature d'une séance prévue ; null : renfo et autres (pas de course à pied) */
export function classOfPlanned(s: PlannedSession): PaceClass | null {
  const k = s.kind ?? inferKind(s.name);
  return k === 'easy' || k === 'long' || k === 'quality' || k === 'race' ? k : null;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const inWindow = (a: Activity, ref: Date, days: number) => {
  const t = dayMs(a.date);
  return t > addDays(ref, -days).getTime() && t <= ref.getTime();
};

/**
 * Allure habituelle par nature : médiane des allures de séance des 8 semaines avant `ref` (16 s'il y en a moins de
 * deux), sorties d'au moins 1 km. Nature absente : déduite des autres (longue ≈ footing, qualité ≈ footing − 8 %,
 * course ≈ qualité − 5 %). null sans aucune sortie sur le plat.
 */
export function paceTable(acts: Activity[], types: Map<string, SessionType>, ref: Date): PaceTable | null {
  const pacesOf = (days: number) => {
    const by: Record<PaceClass, number[]> = { easy: [], long: [], quality: [], race: [] };
    for (const a of acts) {
      if (a.distanceKm < 1 || a.durationSec <= 0 || !inWindow(a, ref, days)) continue;
      const c = classOfRun(a, types.get(a.id));
      if (c) by[c].push(a.durationSec / a.distanceKm);
    }
    return by;
  };
  const short = pacesOf(56);
  const long = pacesOf(112);
  const pick = (c: PaceClass) => (short[c].length >= 2 ? median(short[c]) : long[c].length ? median(long[c]) : null);
  const raw = { easy: pick('easy'), long: pick('long'), quality: pick('quality'), race: pick('race') };
  const all = [...long.easy, ...long.long, ...long.quality, ...long.race];
  if (!all.length) return null;
  const easy = raw.easy ?? raw.long ?? median(all);
  const quality = raw.quality ?? easy * 0.92;
  return { easy, long: raw.long ?? easy, quality, race: raw.race ?? quality * 0.95 };
}

/**
 * Allure prévue d'une séance : ton allure habituelle pour sa nature. Pas celle de ses étapes : « 6×(1000 m @ 4:10 /
 * 2' Z1) » ne dit ni la vraie allure des récupérations ni les arrêts, que la moyenne de tes séances faites contient ;
 * comparer l'une à l'autre inventerait un gain.
 */
export function plannedPace(s: PlannedSession, table: PaceTable): number | null {
  const c = classOfPlanned(s);
  return c ? table[c] : null;
}

/** Km et temps d'un ensemble de sorties faites, chacune à l'allure habituelle de sa nature */
export function modelOfRuns(acts: Activity[], types: Map<string, SessionType>, table: PaceTable): { km: number; sec: number; mix: Mix } {
  const kmBy: Mix = { easy: 0, long: 0, quality: 0, race: 0 };
  let sec = 0;
  for (const a of acts) {
    const c = classOfRun(a, types.get(a.id));
    if (!c) continue;
    kmBy[c] += a.distanceKm;
    sec += a.distanceKm * table[c];
  }
  return { km: sum(kmBy), sec, mix: shares(kmBy) };
}

/** Km et temps des séances prévues (× `follow`), à l'allure prévue de chacune ; km d'une séance sans distance = durée ÷ allure */
export function modelOfPlanned(sessions: PlannedSession[], table: PaceTable, follow = 1): { km: number; sec: number; mix: Mix } {
  const kmBy: Mix = { easy: 0, long: 0, quality: 0, race: 0 };
  let sec = 0;
  for (const s of sessions) {
    const c = classOfPlanned(s);
    const p = plannedPace(s, table);
    if (!c || !p) continue;
    const km = follow * (s.distanceKm ?? (s.durationSec ? s.durationSec / p : 0));
    kmBy[c] += km;
    sec += km * p;
  }
  return { km: sum(kmBy), sec, mix: shares(kmBy) };
}

const sum = (m: Mix) => m.easy + m.long + m.quality + m.race;
function shares(m: Mix): Mix {
  const t = sum(m);
  return t > 0
    ? { easy: m.easy / t, long: m.long / t, quality: m.quality / t, race: m.race / t }
    : { easy: 0, long: 0, quality: 0, race: 0 };
}

/** Sorties de la fenêtre de Tanda (8 semaines jusqu'à `ref`, `tanda` de science.ts) */
export const tandaWindow = (acts: Activity[], ref: Date) => acts.filter((a) => inWindow(a, ref, 56));
